import { ChartSnapshotError } from "./errors.js";
import { toQuery, type SnapshotParams } from "./params.js";
import type {
  BrowserLike,
  ChartSnapshot,
  ChartSnapshotOptions,
  ImageFormat,
  KitRenderResult,
  Market,
  PageLike,
  PictureOptions,
  RenderRequest,
} from "./types.js";

export const DEFAULT_HOST = "https://binodex.app";

const DEFAULTS = {
  pages: 2,
  width: 1600,
  height: 900,
  dpr: 2,
  format: "png" as ImageFormat,
  quality: 90,
  timeout: 30_000,
  retries: 1,
  maxRendersPerPage: 200,
  versionCheckMs: 60_000,
};

const MIN_PX = 200;
const MAX_PX = 4096;
// The kit answers within its own timeout; this is for a page that hangs.
const EVALUATE_SLACK_MS = 5_000;
const OPEN_TIMEOUT_MS = 45_000;

const CONTENT_TYPE: Record<ImageFormat, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

// The kit page's own look: fixed for the page, so pictures in another look
// go to a page opened with it.
const CONTEXT_KEYS: ReadonlyArray<readonly [string, ...string[]]> = [
  ["theme"],
  ["lang"],
  ["tz", "timezone"],
  ["bg", "background"],
  ["veil"],
];

type Context = Record<string, string>;

const contextOf = (query: URLSearchParams, defaults: Context): Context => {
  const context: Context = {};
  for (const [name, ...aliases] of CONTEXT_KEYS) {
    const asked = [name, ...aliases]
      .map((n) => query.get(n))
      .find((v) => v !== null && v !== "");
    const value = asked ?? defaults[name];
    if (value !== undefined && value !== "") context[name] = value;
  }
  return context;
};

const contextKey = (context: Context): string =>
  CONTEXT_KEYS.map(([name]) => `${name}=${context[name] ?? ""}`).join("&");

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round(value)));

const pageFailure = (error: unknown): ChartSnapshotError =>
  error instanceof ChartSnapshotError
    ? error
    : new ChartSnapshotError(
        "BROWSER_FAILED",
        `The browser page failed: ${(error as Error)?.message ?? error}`,
        true,
      );

const withTimeout = <T>(
  promise: Promise<T>,
  ms: number,
  onTimeout: () => ChartSnapshotError,
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(onTimeout()), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Slot {
  page: PageLike | null;
  context: string | null;
  version: string | null;
  renders: number;
  viewport: string | null;
  busy: boolean;
}

type Waiter = (slot: Slot) => void;

export class ChartSnapshots {
  readonly host: string;
  private readonly key: string;
  private readonly options: Required<
    Omit<
      ChartSnapshotOptions,
      "key" | "host" | "browser" | "launch" | "fetch" | "look"
    >
  >;
  private readonly look: Context;
  private readonly slots: Slot[];
  private readonly waiters: Waiter[] = [];
  private readonly fetcher: typeof fetch;
  private browserSource: ChartSnapshotOptions["browser"];
  private readonly launchOptions: Record<string, unknown>;
  private browserPromise: Promise<BrowserLike> | null = null;
  private ownsBrowser = false;
  private latestVersion: string | null = null;
  private versionTimer: ReturnType<typeof setInterval> | null = null;
  private closed = false;

  constructor(options: ChartSnapshotOptions) {
    if (!options?.key) {
      throw new ChartSnapshotError(
        "KEY_REQUIRED",
        "Pass your Binodex API key: createChartSnapshots({ key })",
      );
    }
    this.key = options.key;
    this.host = (options.host ?? DEFAULT_HOST).replace(/\/+$/, "");
    this.options = {
      pages: clamp(options.pages ?? DEFAULTS.pages, 1, 32),
      width: options.width ?? DEFAULTS.width,
      height: options.height ?? DEFAULTS.height,
      dpr: options.dpr ?? DEFAULTS.dpr,
      format: options.format ?? DEFAULTS.format,
      quality: options.quality ?? DEFAULTS.quality,
      timeout: options.timeout ?? DEFAULTS.timeout,
      retries: Math.max(0, options.retries ?? DEFAULTS.retries),
      maxRendersPerPage:
        options.maxRendersPerPage ?? DEFAULTS.maxRendersPerPage,
      versionCheckMs: options.versionCheckMs ?? DEFAULTS.versionCheckMs,
    };
    const look: Context = {};
    for (const [name, value] of Object.entries(options.look ?? {})) {
      if (value !== undefined && value !== null) look[name] = String(value);
    }
    this.look = contextOf(new URLSearchParams(look), {});
    this.slots = Array.from({ length: this.options.pages }, () => ({
      page: null,
      context: null,
      version: null,
      renders: 0,
      viewport: null,
      busy: false,
    }));
    this.fetcher = options.fetch ?? globalThis.fetch;
    this.browserSource = options.browser;
    this.launchOptions = options.launch ?? {};
    if (this.options.versionCheckMs > 0) {
      this.versionTimer = setInterval(
        () => void this.checkVersion(),
        this.options.versionCheckMs,
      );
      this.versionTimer.unref?.();
    }
  }

  // A picture of a forex, metals, indices or oil instrument: EURUSD, XAUUSD.
  forex(
    symbol: string,
    params?: SnapshotParams,
    picture?: PictureOptions,
  ): Promise<ChartSnapshot> {
    return this.render({ market: "forex", symbol, params, ...picture });
  }

  // A picture of a crypto perpetual: BTCUSDT, ETHUSDT.
  futures(
    symbol: string,
    params?: SnapshotParams,
    picture?: PictureOptions,
  ): Promise<ChartSnapshot> {
    return this.render({ market: "futures", symbol, params, ...picture });
  }

  async render(request: RenderRequest): Promise<ChartSnapshot> {
    if (this.closed) {
      throw new ChartSnapshotError("CLOSED", "The snapshot client is closed");
    }
    const market: Market = request.market;
    if (market !== "forex" && market !== "futures") {
      throw new ChartSnapshotError(
        "MARKET_INVALID",
        'market must be "forex" or "futures"',
      );
    }
    const symbol = String(request.symbol ?? "").trim();
    if (!symbol) {
      throw new ChartSnapshotError(
        "PAIR_REQUIRED",
        "Pass a symbol, e.g. EURUSD",
      );
    }
    const query = new URLSearchParams(toQuery(request.params));
    const context = contextOf(query, this.look);
    for (const [name, value] of Object.entries(context)) {
      for (const [canonical, ...aliases] of CONTEXT_KEYS) {
        if (canonical !== name) continue;
        for (const alias of aliases) query.delete(alias);
      }
      query.set(name, value);
    }
    const picture = {
      width: clamp(request.width ?? this.options.width, MIN_PX, MAX_PX),
      height: clamp(request.height ?? this.options.height, MIN_PX, MAX_PX),
      dpr: Math.min(3, Math.max(1, request.dpr ?? this.options.dpr)),
      format: request.format ?? this.options.format,
      quality: clamp(request.quality ?? this.options.quality, 1, 100),
      timeout: clamp(request.timeout ?? this.options.timeout, 5_000, 60_000),
    };
    if (!(picture.format in CONTENT_TYPE)) {
      throw new ChartSnapshotError(
        "BAD_FORMAT",
        "format must be png, jpeg or webp",
      );
    }

    let attempt = 0;
    for (;;) {
      try {
        return await this.renderOnce(market, symbol, query, context, picture);
      } catch (error) {
        const failure = pageFailure(error);
        if (!failure.retry || attempt >= this.options.retries || this.closed) {
          throw failure;
        }
        attempt += 1;
        await sleep(500 * attempt);
      }
    }
  }

  // Opens the pages ahead of the first picture, in the default look.
  async warmUp(): Promise<void> {
    const context = contextKey(this.look);
    await Promise.all(
      this.slots.map(async () => {
        const slot = await this.acquire(context);
        try {
          await this.ensureOpen(slot, this.look, context);
        } finally {
          this.release(slot);
        }
      }),
    );
  }

  // The Binodex build the pages run; null until a page is open.
  get version(): string | null {
    return (
      this.slots.find((s) => s.version !== null)?.version ?? this.latestVersion
    );
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.versionTimer) clearInterval(this.versionTimer);
    await Promise.all(
      this.slots.map(async (slot) => {
        const page = slot.page;
        slot.page = null;
        if (page && !page.isClosed()) await page.close().catch(() => undefined);
      }),
    );
    if (this.ownsBrowser && this.browserPromise) {
      const browser = await this.browserPromise.catch(() => null);
      await browser?.close?.().catch(() => undefined);
    }
  }

  // Asks the Binodex site for its current build; a page on an older one is
  // reopened before its next picture.
  async checkVersion(): Promise<string | null> {
    try {
      const res = await this.fetcher(`${this.host}/version.json`, {
        cache: "no-store",
      } as RequestInit);
      if (!res.ok) return this.latestVersion;
      const body = (await res.json()) as { version?: unknown };
      if (typeof body?.version === "string" && body.version) {
        this.latestVersion = body.version;
      }
    } catch {
      // The next check asks again; the pages keep their build meanwhile.
    }
    return this.latestVersion;
  }

  private async renderOnce(
    market: Market,
    symbol: string,
    query: URLSearchParams,
    contextValues: Context,
    picture: {
      width: number;
      height: number;
      dpr: number;
      format: ImageFormat;
      quality: number;
      timeout: number;
    },
  ): Promise<ChartSnapshot> {
    const context = contextKey(contextValues);
    const slot = await this.acquire(context);
    try {
      const page = await this.ensureOpen(slot, contextValues, context);
      const viewport = `${picture.width}x${picture.height}@${picture.dpr}`;
      if (slot.viewport !== viewport) {
        await page.setViewport({
          width: picture.width,
          height: picture.height,
          deviceScaleFactor: picture.dpr,
        });
        slot.viewport = viewport;
      }
      const request = {
        market,
        symbol,
        query: query.toString(),
        timeoutMs: picture.timeout,
      };
      const result = await withTimeout(
        page.evaluate<KitRenderResult>(
          `window.binodexSnapshot.render(${JSON.stringify(request)})`,
        ),
        picture.timeout + EVALUATE_SLACK_MS,
        () =>
          new ChartSnapshotError(
            "TIMEOUT",
            `No picture within ${picture.timeout} ms`,
            true,
          ),
      );
      slot.renders += 1;
      if (!result || typeof result !== "object") {
        throw new ChartSnapshotError(
          "KIT_STALE",
          "The chart page gave no answer",
          true,
        );
      }
      if (!result.ok) {
        if (result.code === "KIT_STALE" || result.code === "KIT_CONTEXT") {
          slot.context = null;
        }
        throw new ChartSnapshotError(
          result.code,
          result.message,
          result.retry || result.code === "KIT_CONTEXT",
        );
      }
      const shot = await page.screenshot({
        type: picture.format,
        quality: picture.format === "png" ? undefined : picture.quality,
      });
      const image =
        typeof shot === "string"
          ? Buffer.from(shot, "base64")
          : Buffer.from(shot);
      return {
        image,
        contentType: CONTENT_TYPE[picture.format],
        info: result.info,
        warnings: result.info.warnings ?? [],
        renderMs: result.renderMs,
        width: picture.width,
        height: picture.height,
        dpr: picture.dpr,
        format: picture.format,
        version: slot.version,
      };
    } catch (error) {
      const failure = pageFailure(error);
      // A page that hung or broke is not trusted with the next picture.
      if (failure.code === "BROWSER_FAILED" || failure.code === "TIMEOUT") {
        await this.discard(slot);
      }
      throw failure;
    } finally {
      this.release(slot);
    }
  }

  private async ensureOpen(
    slot: Slot,
    contextValues: Context,
    context: string,
  ): Promise<PageLike> {
    const fresh =
      slot.page &&
      !slot.page.isClosed() &&
      slot.context === context &&
      slot.renders < this.options.maxRendersPerPage &&
      (this.latestVersion === null || slot.version === this.latestVersion);
    if (fresh) return slot.page as PageLike;

    if (!slot.page || slot.page.isClosed()) {
      const browser = await this.browser();
      // A window each: in headless Chrome a background tab is hidden and
      // gets no animation frames, so its chart would not draw.
      slot.page = (await browser.newPage({ type: "window" })) as PageLike;
      slot.viewport = null;
    }
    const page = slot.page;
    slot.context = null;
    slot.version = null;
    if (slot.viewport === null) {
      await page.setViewport({
        width: this.options.width,
        height: this.options.height,
        deviceScaleFactor: this.options.dpr,
      });
      slot.viewport = `${this.options.width}x${this.options.height}@${this.options.dpr}`;
    }
    const url = new URL("/snapshot-kit", this.host);
    url.searchParams.set("key", this.key);
    for (const [name, value] of Object.entries(contextValues)) {
      url.searchParams.set(name, value);
    }
    let response;
    try {
      response = await page.goto(url.toString(), {
        waitUntil: "domcontentloaded",
        timeout: OPEN_TIMEOUT_MS,
      });
    } catch (error) {
      throw new ChartSnapshotError(
        "KIT_UNAVAILABLE",
        `Could not open ${this.host}/snapshot-kit: ${(error as Error).message}`,
        true,
      );
    }
    const status = response?.status() ?? 0;
    if (status === 401 || status === 403) {
      throw new ChartSnapshotError(
        "KEY_INVALID",
        "Binodex did not accept the API key",
      );
    }
    if (status === 429) {
      throw new ChartSnapshotError(
        "RATE_LIMITED",
        "Too many chart pages opened with this key",
        true,
      );
    }
    // 304: the browser revalidated its cached copy of the page.
    if (status >= 400) {
      throw new ChartSnapshotError(
        "KIT_UNAVAILABLE",
        `${this.host}/snapshot-kit answered HTTP ${status}`,
        true,
      );
    }
    try {
      await page.waitForFunction(
        "window.binodexSnapshot && window.binodexSnapshot.kit >= 1",
        { timeout: OPEN_TIMEOUT_MS, polling: 100 },
      );
    } catch {
      throw new ChartSnapshotError(
        "KIT_UNAVAILABLE",
        "The chart page did not start",
        true,
      );
    }
    const meta = await page.evaluate<{ version: string; hidden: boolean }>(
      "({ version: window.binodexSnapshot.version, hidden: document.hidden })",
    );
    if (meta?.hidden) {
      await this.discard(slot);
      throw new ChartSnapshotError(
        "PAGE_HIDDEN",
        "The browser opened the chart page as a background tab, which does " +
          "not draw: use puppeteer 24.27 or newer, or launch Chrome with " +
          'headless: "shell"',
      );
    }
    slot.version = meta?.version ?? null;
    slot.context = context;
    slot.renders = 0;
    // The page just opened runs the newest build there is.
    if (slot.version) this.latestVersion = slot.version;
    return page;
  }

  private async discard(slot: Slot): Promise<void> {
    const page = slot.page;
    slot.page = null;
    slot.context = null;
    slot.version = null;
    slot.viewport = null;
    if (page && !page.isClosed()) await page.close().catch(() => undefined);
  }

  private browser(): Promise<BrowserLike> {
    if (this.browserPromise) {
      return this.browserPromise.then(async (browser) => {
        if (browser.connected === false && this.ownsBrowser) {
          this.browserPromise = null;
          return this.browser();
        }
        if (browser.connected === false) {
          throw new ChartSnapshotError(
            "BROWSER_FAILED",
            "The browser is disconnected",
          );
        }
        return browser;
      });
    }
    const source = this.browserSource;
    if (typeof source === "function") {
      this.browserPromise = Promise.resolve(source());
    } else if (source) {
      this.browserPromise = Promise.resolve(source);
    } else {
      this.ownsBrowser = true;
      this.browserPromise = launchPuppeteer(this.launchOptions);
    }
    this.browserPromise.catch(() => {
      this.browserPromise = null;
    });
    return this.browserPromise;
  }

  private acquire(context: string): Promise<Slot> {
    const slot = this.pick(context);
    if (slot) {
      slot.busy = true;
      return Promise.resolve(slot);
    }
    return new Promise<Slot>((resolve) => this.waiters.push(resolve));
  }

  private pick(context: string): Slot | null {
    const idle = this.slots.filter((s) => !s.busy);
    return (
      idle.find((s) => s.context === context && s.page) ??
      idle.find((s) => !s.page) ??
      idle[0] ??
      null
    );
  }

  private release(slot: Slot): void {
    const next = this.waiters.shift();
    if (next) {
      next(slot);
      return;
    }
    slot.busy = false;
  }
}

const launchPuppeteer = async (
  options: Record<string, unknown>,
): Promise<BrowserLike> => {
  let puppeteer: { launch: (o: Record<string, unknown>) => Promise<unknown> };
  try {
    const name = "puppeteer";
    const mod = (await import(name)) as {
      default?: typeof puppeteer;
    } & typeof puppeteer;
    puppeteer = mod.default ?? mod;
  } catch {
    throw new ChartSnapshotError(
      "PUPPETEER_MISSING",
      "Install puppeteer (npm install puppeteer) or pass your own browser: " +
        "createChartSnapshots({ key, browser })",
    );
  }
  return (await puppeteer.launch({
    headless: true,
    ...options,
  })) as BrowserLike;
};

export const createChartSnapshots = (
  options: ChartSnapshotOptions,
): ChartSnapshots => new ChartSnapshots(options);
