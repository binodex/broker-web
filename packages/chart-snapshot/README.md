# @binopartner/chart-snapshot

Binodex chart pictures rendered in your own headless Chrome. The package opens the Binodex chart page once, then draws every picture in that page without reloading it. You get the same charts as the snapshot API and `/og`, without sending a request to Binodex for each picture.

- **Same look as binodex.app.** The chart code lives on binodex.app. When Binodex ships a change, open pages notice the new build and reload once. You do not need to update the package.
- **One page load, many pictures.** The page loads once and is reused for every picture. Each picture still downloads its own candles: forex from the Binodex market-data API, crypto from Bybit's public API.
- **Your browser, your capacity.** Pictures are drawn by puppeteer on your server. `pages` sets how many are drawn at the same time.

## Install

```sh
npm install @binopartner/chart-snapshot puppeteer
```

puppeteer 24.27 or newer is needed: the package opens each page in its own browser window. In headless Chrome a background tab gets no animation frames, so a chart in a background tab does not draw. `puppeteer-core` with your own Chrome works too.

## Quick start

```ts
import { writeFile } from "node:fs/promises";
import puppeteer from "puppeteer";
import { createChartSnapshots } from "@binopartner/chart-snapshot";

const browser = await puppeteer.launch();
const snapshots = createChartSnapshots({
  key: process.env.BINODEX_API_KEY!,
  browser,
  pages: 2,
  look: { theme: "classic", lang: "en", tz: "UTC" },
});

const shot = await snapshots.forex("XAUUSD", {
  tf: "15m",
  lines: [
    { price: 3650.26, color: "#22c55e" },
    { price: 3619.63, color: "#ef4444" },
  ],
  long: true,
  entryTime: "2026-12-16T13:00:00Z",
});

await writeFile("xauusd.png", shot.image);
console.log(shot.info.price, shot.info.priceMin, shot.info.priceMax, shot.warnings);

await snapshots.close();
await browser.close();
```

The key is the same one `/og` and the snapshot API take: a trader-profile API key, or a partner key (`binp_…`) from the binopartner cabinet. Binodex checks it once, when a page opens.

## How it works

1. A page opens `https://binodex.app/snapshot-kit?key=…`. Binodex checks the key and serves its chart app, which loads TradingView and the chart code once.
2. For each picture the package calls `render()` inside that page. The page draws the chart for that request in place and reports back when every pixel is on screen.
3. The package takes a screenshot of the page.

Every minute the package asks `binodex.app/version.json` for the current build. A page on an older build reloads before its next picture. A page also reloads after `maxRendersPerPage` pictures, after it hangs, or after it fails.

## API

### `createChartSnapshots(options)`

| Option | Default | |
| --- | --- | --- |
| `key` | required | Your Binodex API key. |
| `browser` | launches puppeteer | A puppeteer `Browser`, or a function that returns one. If you pass your own browser, `close()` leaves it open. |
| `launch` | `{}` | `puppeteer.launch()` options, used when the package launches the browser itself. |
| `pages` | `2` | How many pictures are drawn at the same time, one browser window each. |
| `width`, `height` | `1600`, `900` | Picture size in CSS pixels, 200 to 4096. |
| `dpr` | `2` | Device pixel ratio, 1 to 3. |
| `format` | `png` | `png`, `jpeg` or `webp`. |
| `quality` | `90` | For `jpeg` and `webp` only. |
| `timeout` | `30000` | Time limit for one picture, in ms, 5000 to 60000. |
| `retries` | `1` | How many more attempts a failure marked `retry` gets. |
| `look` | the page default | `{ theme, lang, tz, bg, veil }`, see [Look](#look). |
| `maxRendersPerPage` | `200` | A page is reopened after this many pictures. |
| `versionCheckMs` | `60000` | How often to check the Binodex build. `0` turns the check off. |
| `host` | `https://binodex.app` | The Binodex site to load the chart page from. |

### Methods

- `forex(symbol, params?, picture?)`: forex pairs, metals, indices and oil. Examples: `EURUSD`, `XAUUSD`.
- `futures(symbol, params?, picture?)`: crypto perpetuals. Examples: `BTCUSDT`, `ETHUSDT`.
- `render({ market, symbol, params, ...picture })`: the same call in one object.
- `warmUp()`: opens every page ahead of time, so the first pictures do not wait for page loads.
- `checkVersion()`: asks for the Binodex build right away.
- `version`: the Binodex build the pages run.
- `close()`: closes the pages, and closes the browser if the package launched it.

`picture` overrides `width`, `height`, `dpr`, `format`, `quality` and `timeout` for one call.

### Parameters

These are the snapshot API parameters. The typed fields below are converted to the query syntax for you. Any other key is passed through unchanged, so a new Binodex parameter works before the typings include it.

| Field | Query | |
| --- | --- | --- |
| `tf` | `tf` | Candle size: `1m` `3m` `5m` `15m` `30m` `1h` `2h` `4h` `6h` `12h` `1d` `1w` `1mo`. |
| `range` | `range` | How much history is in view, e.g. `4h`, `2d`. |
| `type` | `type` | `candles`, `line`, `bars` or `heikin`. |
| `indicators` | `indicators` | A list or one string: `volume`, `rsi:14`, `ema:50`. Add `pane=0` to draw an indicator over the price or `pane=1` to give it its own pane: `volume:pane=1`. |
| `pane` | `pane` | Height of each lower pane: pixels (`120`) or a share of the chart (`0.18`). |
| `lines` | `lines` | `[{ price, color?, label?, check?, touch?, width? }]`: dashed full-width lines with a price label in the line's colour. `label` puts a plaque left of the price (`TP1`, `SL`; up to 16 letters, digits, spaces and `._-+#%/()`), `check: true` adds a check mark to it for a level that was reached. Labels of close levels are spread apart so they never overlap; a label that had to move gets a short leader back to its line. `touch: true` adds a second plaque (`✓ TP1 8.006`) by the candle where the price first reached the level after `entryTime`, with a short leader to the line; no touch in the window, no plaque. `width` (1 to 4) is this line's width instead of `lineWidth`. |
| `long` / `short` | `long` / `short` | Position zones: green from the entry to the farthest line on the profit side, red to the farthest line on the stop side. Needs `lines`. Use one or the other, not both. |
| `entry` | `entry` | Entry price. Defaults to the current price. |
| `entryTime` | `entry_time` | Entry moment: `Date`, ISO string or unix seconds. Defaults to the current candle. The zones start there and run to the right edge, or to `zoneEnd` / `zoneBars`. |
| `entryLabel` | `entry_label` | A plaque on the entry line, as on `lines`: `ENTRY`. |
| `right` | `right` | Empty space right of the last candle, in candles of the timeframe (0 to 500). The position zones stretch to the right edge. |
| `rightPct` | `right_pct` | The same as a share of the chart width in % (0 to 90). `right` wins when both are given. |
| `zoneEnd` | `zone_end` | Where the position zones stop: `Date`, ISO string or unix seconds after `entryTime`. An end past the right edge runs to the edge. Lines stay full width. |
| `zoneBars` | `zone_bars` | The same in candles of the timeframe from the entry's candle: `20`. `zoneEnd` wins when both are given. |
| `lineWidth` | `line_width` | Width of the `lines` dashes and the entry line, 1 to 4. Default `1`. |
| `labelSize` | `label_size` | Size of the levels' plaques, their prices on the scale and the touch plaques, 1 to 4: `2` is twice as large. Nothing else grows; prices wider than the scale reach into the chart. |
| `scaleFont` | `scale_font` | Font of the price and time scales in px (8 to 40, default 12). The scale widens with it. |
| `touchLabels` | `touch_labels` | `touch` for every line with `check`. |
| `center` | `center` | Centre the price scale on the price, unless that would stretch the scale more than `centerMax` times. |
| `centerMax` | `center_max` | Default `1.5`. |
| `priceRange` | `price_range` | `[min, max]`: a fixed price scale. |
| `at` | `at` | Draw the chart as it was at that moment (`Date`, ISO or unix seconds). The last candle is cut at `at`, the minute that holds `at` included, and `info.price` is the price at `at`. Forex builds that minute from 1-second candles. Futures build it from the venue's latest 1000 trades: when they no longer reach back to the start of that minute, it is left out and `info.warnings` says so. |
| `marks` | `marks` | `[{ time, price, color, shape? }]`: dots, stars or check marks (`shape: "star"`, `"check"`) drawn over the candles. |
| `strict` | `strict` | Turn every warning into an error (`PARAMS_INVALID`). |
| `timer` | `timer` | Countdown to the candle close on the price label. |
| `scale` | `scale` | Zoom of the whole picture. |

When `lines`, an entry, `center` or `priceRange` is given, the price scale is fitted. It covers the candles in view, the price, the entry and every line, with 5% padding above and below. The time window is widened back to `entryTime` when the entry is earlier than the window.

### Look

`theme` (`classic`, `black`, `white`), `lang`, `tz`, `bg` and `veil` are set when a page loads and stay fixed for that page. Set the default look in `options.look`. A picture can ask for a different look in its `params`, for example `{ theme: "white" }`. The package then draws it in a page opened with that look, loading a page if none is open. Pictures in a few looks are fine. If every picture asks for a different look, every picture loads a page.

### Result

```ts
interface ChartSnapshot {
  image: Buffer;
  contentType: string;       // image/png, image/jpeg, image/webp
  info: SnapshotInfo;
  warnings: string[];        // parameters the picture did not take
  renderMs: number;          // time the page took to draw the picture
  width: number; height: number; dpr: number; format: "png" | "jpeg" | "webp";
  version: string | null;    // the Binodex build that drew it
}
```

`info` has the same fields as the API's `X-Snapshot-*` headers:

- `pair`
- `price`: the close of the last bar on the chart, or the price at `at`
- `priceText`
- `time`
- `timeZone`
- `bars`
- `lastBarTime`
- `priceMin` and `priceMax`: the visible price span
- `timeFrom` and `timeTo`: the visible time span

### Errors

Every failure is a `ChartSnapshotError` with a `code`, a `message` and `retry`. If `retry` is `true`, the same request may succeed later. The package retries these on its own `retries` times before it throws.

| Code | Retry | |
| --- | --- | --- |
| `KEY_INVALID` | no | Binodex did not accept the key. |
| `PAIR_NOT_FOUND`, `PAIR_NOT_AVAILABLE`, `SYMBOL_UNAVAILABLE` | no | Unknown pair, or a pair not traded here. |
| `LINES_INVALID`, `POSITION_INVALID`, `ENTRY_INVALID`, `ENTRY_TIME_INVALID`, `PRICE_RANGE_INVALID`, `AT_INVALID`, `MARKS_INVALID`, `PANE_INVALID`, `PARAMS_INVALID` | no | A parameter is wrong. The message names it. |
| `NO_HISTORY` | no | The pair has no candles for this time frame. |
| `STALE_HISTORY` | no | The pair's history stopped long ago: the market is not trading. |
| `TIMEOUT` | yes | The picture was not ready in time. |
| `MARKET_DATA_UNAVAILABLE`, `HISTORY_UNAVAILABLE`, `PAIRS_UNAVAILABLE` | yes | Market data did not arrive. |
| `RATE_LIMITED` | yes | Too many pages opened with this key. |
| `KIT_UNAVAILABLE`, `BROWSER_FAILED`, `CHART_FAILED` | yes | The page did not load or broke. It is reopened for the next picture. |
| `PAGE_HIDDEN` | no | The browser opened the page as a background tab. Use puppeteer 24.27 or newer, or `headless: "shell"`. |
| `PUPPETEER_MISSING` | no | Install `puppeteer` or pass `browser`. |

## Limits

- Opening a page counts against your key, separately from `/og` pictures. A pool that stays open opens a page only after a Binodex deploy or after `maxRendersPerPage` pictures.
- Each picture loads its candles from your server's IP address: forex pairs from the Binodex market-data API, crypto pairs from Bybit's public API, which limits requests per IP. Keep `pages` at what you need.
- One page holds about 60 MB. Pictures take 1–3 s each.

## Running in containers

Follow puppeteer's guide for Docker. Pass `--no-sandbox` in `launch.args` only if your container cannot run the Chrome sandbox.

## Develop

```sh
npm install
npm test -w @binopartner/chart-snapshot
npm run build -w @binopartner/chart-snapshot
# Real Chrome against a site, pictures written to OUT:
CHROME=/path/to/chrome BINODEX_HOST=https://binodex.app BINODEX_API_KEY=… OUT=/tmp/shots \
  npm run smoke -w @binopartner/chart-snapshot
```
