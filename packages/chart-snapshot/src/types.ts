import type { SnapshotParams } from "./params.js";

export type Market = "forex" | "futures";
export type ImageFormat = "png" | "jpeg" | "webp";

// What the picture shows, for code that cannot read pixels.
export interface SnapshotInfo {
  pair: string;
  market?: Market;
  // The close of the last bar on the chart (at `at` for a past moment).
  price: number | null;
  priceText: string | null;
  // The moment the chart shows, ISO.
  time: string;
  timeZone: string;
  bars: number | null;
  lastBarTime: string | null;
  // The visible price and time span of the frame.
  priceMin?: number | null;
  priceMax?: number | null;
  timeFrom?: string | null;
  timeTo?: string | null;
  // What the request asked for that the picture did not take.
  warnings?: string[];
  [field: string]: unknown;
}

export interface ChartSnapshot {
  image: Buffer;
  contentType: string;
  info: SnapshotInfo;
  warnings: string[];
  // Time the chart page took to draw the picture.
  renderMs: number;
  width: number;
  height: number;
  dpr: number;
  format: ImageFormat;
  // The Binodex build that drew it.
  version: string | null;
}

// The look of the chart page: one page draws in one look, so pictures that
// ask for another one are drawn by a page opened with it.
export interface ChartLook {
  // classic | black | white
  theme?: string;
  // en, ru, es, ...
  lang?: string;
  // IANA zone or UTC offset: Europe/Moscow, UTC+3.
  tz?: string;
  // none, alt, a hex colour or an image URL, as on the API.
  bg?: string;
  // 0-100: darkening over an image background.
  veil?: number;
}

export interface PictureOptions {
  width?: number;
  height?: number;
  dpr?: number;
  format?: ImageFormat;
  // jpeg and webp only, 1-100.
  quality?: number;
  // Milliseconds for one picture, 5000-60000.
  timeout?: number;
}

export interface RenderRequest extends PictureOptions {
  market: Market;
  symbol: string;
  params?: SnapshotParams;
}

// The part of a puppeteer Browser the package uses.
export interface BrowserLike {
  newPage(options?: { type?: "tab" | "window" }): Promise<unknown>;
  close?(): Promise<void>;
  readonly connected?: boolean;
}

export interface ResponseLike {
  status(): number;
}

// The part of a puppeteer Page the package uses.
export interface PageLike {
  goto(
    url: string,
    options?: { waitUntil?: "domcontentloaded"; timeout?: number },
  ): Promise<ResponseLike | null>;
  waitForFunction(
    expression: string,
    options?: { timeout?: number; polling?: number },
  ): Promise<unknown>;
  evaluate<T>(expression: string): Promise<T>;
  setViewport(viewport: {
    width: number;
    height: number;
    deviceScaleFactor?: number;
  }): Promise<void>;
  screenshot(options: {
    type: ImageFormat;
    quality?: number;
  }): Promise<Uint8Array | string>;
  close(): Promise<void>;
  isClosed(): boolean;
}

export interface ChartSnapshotOptions extends PictureOptions {
  // Your Binodex API key: the trader-profile key or the partner `binp_…` key.
  key: string;
  // The Binodex site the chart page loads from.
  host?: string;
  // A puppeteer Browser, or a function that returns one. Left out, the
  // package launches headless Chrome with `puppeteer` (install it).
  browser?: BrowserLike | (() => BrowserLike | Promise<BrowserLike>);
  // puppeteer.launch() options, when the package launches the browser.
  launch?: Record<string, unknown>;
  // Pictures drawn at the same time: one browser page each.
  pages?: number;
  // A failure marked `retry` is tried again this many times.
  retries?: number;
  // A page is reopened after this many pictures.
  maxRendersPerPage?: number;
  // How often to ask the site for its build; 0 turns it off.
  versionCheckMs?: number;
  // The default look; a picture can ask for another one in its params.
  look?: ChartLook;
  fetch?: typeof fetch;
}

export type KitRenderResult =
  | { ok: true; info: SnapshotInfo; renderMs: number }
  | { ok: false; code: string; message: string; retry: boolean };
