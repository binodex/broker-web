import { describe, expect, it } from "vitest";
import { linesParam, marksParam, priceRangeParam, toQuery } from "./params.js";

const parse = (query: string) => Object.fromEntries(new URLSearchParams(query));

describe("toQuery", () => {
  it("writes the typed fields in the API syntax", () => {
    const query = parse(
      toQuery({
        tf: "15m",
        indicators: ["volume:pane=1", "rsi:14"],
        lines: [{ price: 3650.26, color: "#22c55e" }, { price: 3619.63 }],
        long: true,
        entry: 3633.5,
        entryTime: new Date("2026-12-16T13:00:00Z"),
        entryLabel: "ENTRY",
        rightPct: 25,
        center: true,
        centerMax: 1.8,
        priceRange: [3600, 3700],
        at: 1_797_440_000,
        marks: [
          { time: "2026-12-16T13:00:00Z", price: 3640, color: "3b82f6" },
          {
            time: 1_797_440_000,
            price: 3645,
            color: "#f59e0b",
            shape: "star",
          },
        ],
        pane: 0.15,
        strict: false,
      }),
    );
    expect(query).toEqual({
      tf: "15m",
      indicators: "volume:pane=1,rsi:14",
      lines: "3650.26:#22c55e,3619.63",
      long: "1",
      entry: "3633.5",
      entry_time: "2026-12-16T13:00:00.000Z",
      entry_label: "ENTRY",
      right_pct: "25",
      center: "1",
      center_max: "1.8",
      price_range: "3600:3700",
      at: "1797440000",
      marks:
        "2026-12-16T13:00:00Z:3640:3b82f6,2026-12-16T16:53:20.000Z:3645:#f59e0b:star",
      pane: "0.15",
      strict: "0",
    });
  });

  it("passes strings and unknown keys as they are", () => {
    expect(
      parse(toQuery({ lines: "100:ff0000", price_range: "1:2", foo: "bar" })),
    ).toEqual({ lines: "100:ff0000", price_range: "1:2", foo: "bar" });
  });

  it("leaves out empty values and the keys the package owns", () => {
    expect(
      toQuery({
        tf: undefined,
        foo: null,
        key: "secret",
        token: "secret",
        readyTimeout: 1,
        noredirect: "1",
      }),
    ).toBe("");
  });

  it("serializes each list helper on its own", () => {
    expect(linesParam([{ price: 1.0712, color: "22c55e" }])).toBe(
      "1.0712:22c55e",
    );
    expect(
      linesParam([
        { price: 2.263, color: "22c55e", label: "TP1" },
        { price: 2.235, color: "#22c55e", label: "TP3", check: true },
        { price: 2.3, label: "SL" },
        { price: 2.2, check: true },
        { price: 2.1 },
      ]),
    ).toBe("2.263:22c55e:TP1,2.235:#22c55e:TP3:check,2.3::SL,2.2::check,2.1");
    expect(
      linesParam([
        {
          price: 8.006,
          color: "22c55e",
          label: "TP1",
          check: true,
          touch: true,
          width: 3,
        },
        { price: 8.04, color: "22c55e", width: 7 },
        { price: 7.9, touch: true, width: 0.4 },
      ]),
    ).toBe("8.006:22c55e:TP1:check:touch:w3,8.04:22c55e:w4,7.9::touch:w1");
    expect(
      marksParam([
        {
          time: new Date("2026-12-16T10:00:00Z"),
          price: 1,
          color: "fff",
          shape: "dot",
        },
      ]),
    ).toBe("2026-12-16T10:00:00.000Z:1:fff");
    expect(
      marksParam([
        { time: 1765882800, price: 2.235, color: "22c55e", shape: "check" },
      ]),
    ).toBe("2025-12-16T11:00:00.000Z:2.235:22c55e:check");
    expect(priceRangeParam({ min: 1, max: 2 })).toBe("1:2");
  });

  it("names the zone, line, label and touch parameters", () => {
    const query = new URLSearchParams(
      toQuery({
        zoneEnd: new Date("2026-12-19T09:45:00Z"),
        zoneBars: 20,
        lineWidth: 3,
        labelSize: 2,
        scaleFont: 18,
        touchLabels: true,
      }),
    );
    expect(Object.fromEntries(query)).toEqual({
      zone_end: "2026-12-19T09:45:00.000Z",
      zone_bars: "20",
      line_width: "3",
      label_size: "2",
      scale_font: "18",
      touch_labels: "1",
    });
  });

  it("refuses an invalid date", () => {
    expect(() => toQuery({ at: new Date("nope") })).toThrow(TypeError);
  });
});
