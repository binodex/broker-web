// The picture's parameters, the same ones the Binodex snapshot API and /og
// take. Typed fields are turned into the query syntax; any other key is sent
// as it is, so a parameter added on the Binodex side works before the typings
// catch up.

export type Instant = Date | string | number;

export interface SnapshotLine {
  price: number;
  // Hex colour, `#22c55e` or `22c55e`. Grey when left out.
  color?: string;
  // A plaque left of the price on the scale: `TP1`, `SL`, up to 16 letters,
  // digits, spaces and `._-+#%/()`.
  label?: string;
  // A check mark in the plaque: the level was reached.
  check?: boolean;
  // A second plaque by the candle where the price first reached the level
  // after `entryTime`.
  touch?: boolean;
  // This line's width, 1 to 4, instead of `lineWidth`.
  width?: number;
}

export interface SnapshotMark {
  time: Instant;
  price: number;
  color: string;
  shape?: "dot" | "star" | "check";
}

export type PriceRange =
  readonly [number, number] | { min: number; max: number };

export type ParamValue = string | number | boolean | null | undefined;

export interface SnapshotParams {
  // Candle size: 1m 3m 5m 15m 30m 1h 2h 4h 6h 12h 1d 1w 1mo.
  tf?: string;
  // How much history is in view, e.g. `4h`, `2d`.
  range?: string;
  // candles | line | bars | heikin.
  type?: string;
  // `volume`, `rsi:14`, `volume:pane=1`, ... as a list or one string.
  indicators?: string | readonly string[];
  // Dashed full-width levels with a price label on the scale.
  lines?: string | readonly SnapshotLine[];
  // Position zones from the entry to the farthest profit and stop lines.
  long?: boolean;
  short?: boolean;
  entry?: number;
  entryTime?: Instant;
  // A plaque on the entry line, as on `lines`.
  entryLabel?: string;
  // Empty space right of the last candle: in candles of the timeframe, or
  // as a share of the chart width in % (`rightPct`, up to 90).
  right?: number;
  rightPct?: number;
  // Where the position zones stop: a moment, or candles from the entry's
  // one. Without them the zones run to the right edge.
  zoneEnd?: Instant;
  zoneBars?: number;
  // The levels' and the entry's line width, 1 to 4.
  lineWidth?: number;
  // The size of the levels' plaques and prices, 1 to 4.
  labelSize?: number;
  // The price and time scales' font, px.
  scaleFont?: number;
  // A plaque by the touching candle for every line with a check mark.
  touchLabels?: boolean;
  // Centre the scale on the price, unless that stretches it more than
  // `centerMax` times (1.5 by default).
  center?: boolean;
  centerMax?: number;
  priceRange?: string | PriceRange;
  // The chart as it was at that moment.
  at?: Instant;
  marks?: string | readonly SnapshotMark[];
  // Height of the lower panes: px (`120`) or a share of the chart (`0.18`).
  pane?: number;
  // Turn every warning into an error.
  strict?: boolean;
  timer?: boolean;
  scale?: number;
  [param: string]:
    | ParamValue
    | readonly string[]
    | readonly SnapshotLine[]
    | readonly SnapshotMark[]
    | PriceRange
    | Date;
}

const SNAKE: Record<string, string> = {
  entryTime: "entry_time",
  entryLabel: "entry_label",
  rightPct: "right_pct",
  zoneEnd: "zone_end",
  zoneBars: "zone_bars",
  lineWidth: "line_width",
  labelSize: "label_size",
  scaleFont: "scale_font",
  touchLabels: "touch_labels",
  centerMax: "center_max",
  priceRange: "price_range",
};

// Unix seconds and milliseconds both pass as numbers, as on the API.
export const instantParam = (value: Instant): string => {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new TypeError("Invalid Date");
    return value.toISOString();
  }
  return String(value);
};

const markTime = (value: Instant): string => {
  if (value instanceof Date) return instantParam(value);
  if (typeof value === "number") {
    const ms = value >= 1e11 ? value : value * 1000;
    return new Date(ms).toISOString();
  }
  return value;
};

const colorParam = (color: string): string => color.trim();

const lineWidth = (width: number): number =>
  Math.min(4, Math.max(1, Math.round(width)));

// price[:color[:label]][:check][:touch][:w1-4]; an empty colour is the
// default grey.
export const linesParam = (lines: readonly SnapshotLine[]): string =>
  lines
    .map((l) => {
      const parts = [String(l.price), l.color ? colorParam(l.color) : ""];
      if (l.label?.trim()) parts.push(l.label.trim());
      if (l.check) parts.push("check");
      if (l.touch) parts.push("touch");
      if (l.width !== undefined && Number.isFinite(l.width))
        parts.push(`w${lineWidth(l.width)}`);
      while (parts.length > 1 && parts[parts.length - 1] === "") parts.pop();
      return parts.join(":");
    })
    .join(",");

export const marksParam = (marks: readonly SnapshotMark[]): string =>
  marks
    .map((m) => {
      const parts = [markTime(m.time), String(m.price), colorParam(m.color)];
      if (m.shape && m.shape !== "dot") parts.push(m.shape);
      return parts.join(":");
    })
    .join(",");

export const priceRangeParam = (range: PriceRange): string => {
  const [min, max] = Array.isArray(range)
    ? range
    : [(range as { min: number }).min, (range as { max: number }).max];
  return `${min}:${max}`;
};

const valueOf = (name: string, value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? "1" : "0";
  if (value instanceof Date) return instantParam(value);
  if (Array.isArray(value)) {
    if (name === "lines") return linesParam(value as SnapshotLine[]);
    if (name === "marks") return marksParam(value as SnapshotMark[]);
    if (name === "priceRange" || name === "price_range")
      return priceRangeParam(value as unknown as PriceRange);
    return value.map(String).join(",");
  }
  if (typeof value === "object") {
    if (name === "priceRange" || name === "price_range")
      return priceRangeParam(value as PriceRange);
    throw new TypeError(`${name}: unsupported value`);
  }
  return String(value);
};

// Keys the package sets itself: the page owns them, the caller does not.
const RESERVED = new Set(["key", "token", "noredirect", "readyTimeout"]);

export const toQuery = (params: SnapshotParams = {}): string => {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (RESERVED.has(name)) continue;
    const text = valueOf(name, value);
    if (text === null) continue;
    query.set(SNAKE[name] ?? name, text);
  }
  return query.toString();
};
