// Draws a few pictures through a real Chrome against a Binodex site.
//   CHROME=/path/to/chrome BINODEX_HOST=http://localhost:5173 \
//   BINODEX_API_KEY=... OUT=/tmp/shots npm run smoke
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { createChartSnapshots } from "../dist/index.js";

const executablePath =
  process.env.CHROME ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const out = process.env.OUT ?? "smoke-out";
mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({ executablePath, headless: true });
const snapshots = createChartSnapshots({
  key: process.env.BINODEX_API_KEY ?? "local",
  host: process.env.BINODEX_HOST ?? "http://localhost:5173",
  browser,
  pages: 2,
  width: 1290,
  height: 808,
  dpr: 1,
  look: { theme: "classic", lang: "en", tz: "UTC", bg: "none" },
});

const jobs = [
  ["forex", "XAUUSD", { tf: "15m", lines: [{ price: 3650, color: "#22c55e" }, { price: 3620, color: "#ef4444" }], long: true, at: "2026-12-16T15:10:00Z", indicators: ["volume:pane=1"], pane: 0.15 }],
  ["futures", "ETHUSDT", { tf: "5m", short: true, lines: [{ price: 1300, color: "#22c55e" }, { price: 1380, color: "#ef4444" }] }],
  ["forex", "EURUSD", { tf: "1h", center: true, marks: [{ time: Date.now() - 6 * 3600_000, price: 1.067, color: "#3b82f6", shape: "star" }] }],
  ["futures", "BTCUSDT", { tf: "1h", theme: "white" }],
  ["futures", "BTCUSDT", { tf: "1h", long: true, short: true, lines: "1" }],
];

const started = Date.now();
const results = await Promise.all(
  jobs.map(async ([market, symbol, params], i) => {
    const t0 = Date.now();
    try {
      const shot = await snapshots.render({ market, symbol, params });
      const file = join(out, `${i}-${symbol}.${shot.format}`);
      writeFileSync(file, shot.image);
      return { i, symbol, ok: true, ms: Date.now() - t0, renderMs: shot.renderMs, price: shot.info.price, bytes: shot.image.length, warnings: shot.warnings, file };
    } catch (error) {
      return { i, symbol, ok: false, ms: Date.now() - t0, code: error.code, retry: error.retry, message: error.message };
    }
  }),
);
console.log(JSON.stringify({ totalMs: Date.now() - started, version: snapshots.version, results }, null, 2));
await snapshots.close();
await browser.close();
