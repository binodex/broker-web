import { afterEach, describe, expect, it, vi } from "vitest";
import { createChartSnapshots } from "./client.js";
import { ChartSnapshotError } from "./errors.js";
import type { BrowserLike, KitRenderResult, PageLike } from "./types.js";

const INFO = {
  pair: "XAU/USD",
  price: 3633.61,
  priceText: "3,633.61",
  time: "2026-12-16T15:10:00.000Z",
  timeZone: "Etc/GMT",
  bars: 1000,
  lastBarTime: "2026-12-16T15:00:00.000Z",
  warnings: ["foo: unknown parameter"],
};

type RenderCall = { market: string; symbol: string; query: string };

class FakeBrowser implements BrowserLike {
  pages: FakePage[] = [];
  status = 200;
  version = "v1";
  results: Array<KitRenderResult | (() => Promise<KitRenderResult>)> = [];
  renders: RenderCall[] = [];
  closed = false;
  active = 0;
  maxActive = 0;

  hidden = false;
  pageTypes: Array<string | undefined> = [];

  async newPage(options?: { type?: string }) {
    this.pageTypes.push(options?.type);
    const page = new FakePage(this);
    this.pages.push(page);
    return page;
  }

  async close() {
    this.closed = true;
  }

  get gotos(): string[] {
    return this.pages.flatMap((p) => p.gotos);
  }
}

class FakePage implements PageLike {
  gotos: string[] = [];
  viewports: string[] = [];
  closed = false;
  version: string | null = null;

  constructor(private readonly browser: FakeBrowser) {}

  async goto(url: string) {
    this.gotos.push(url);
    this.version = this.browser.version;
    const status = this.browser.status;
    return { status: () => status };
  }

  async waitForFunction() {
    return true;
  }

  async evaluate<T>(expression: string): Promise<T> {
    if (expression.includes(".version"))
      return { version: this.version, hidden: this.browser.hidden } as T;
    const json = expression.match(/render\((.*)\)$/)?.[1] ?? "{}";
    this.browser.renders.push(JSON.parse(json) as RenderCall);
    const next = this.browser.results.shift() ?? {
      ok: true,
      info: INFO,
      renderMs: 1200,
    };
    this.browser.active += 1;
    this.browser.maxActive = Math.max(
      this.browser.maxActive,
      this.browser.active,
    );
    try {
      return (typeof next === "function" ? await next() : next) as T;
    } finally {
      this.browser.active -= 1;
    }
  }

  async setViewport(v: {
    width: number;
    height: number;
    deviceScaleFactor?: number;
  }) {
    this.viewports.push(`${v.width}x${v.height}@${v.deviceScaleFactor}`);
  }

  async screenshot() {
    return new Uint8Array([137, 80, 78, 71]);
  }

  async close() {
    this.closed = true;
  }

  isClosed() {
    return this.closed;
  }
}

const setup = (options: Record<string, unknown> = {}) => {
  const browser = new FakeBrowser();
  const client = createChartSnapshots({
    key: "binp_test",
    host: "https://binodex.test",
    browser,
    versionCheckMs: 0,
    ...options,
  });
  return { browser, client };
};

afterEach(() => {
  vi.useRealTimers();
});

describe("chart snapshots", () => {
  it("opens the chart page once and draws every picture in it", async () => {
    const { browser, client } = setup({ look: { theme: "black", tz: "UTC" } });
    const first = await client.forex("XAUUSD", {
      tf: "15m",
      lines: [{ price: 3650, color: "#22c55e" }],
      long: true,
    });
    await client.futures("BTCUSDT", { tf: "1h" });

    expect(browser.gotos).toHaveLength(1);
    const kit = new URL(browser.gotos[0]);
    expect(kit.pathname).toBe("/snapshot-kit");
    expect(kit.searchParams.get("key")).toBe("binp_test");
    expect(kit.searchParams.get("theme")).toBe("black");
    expect(kit.searchParams.get("tz")).toBe("UTC");

    expect(browser.renders.map((r) => [r.market, r.symbol])).toEqual([
      ["forex", "XAUUSD"],
      ["futures", "BTCUSDT"],
    ]);
    const query = new URLSearchParams(browser.renders[0].query);
    expect(query.get("lines")).toBe("3650:#22c55e");
    expect(query.get("long")).toBe("1");
    expect(query.get("theme")).toBe("black");

    expect(first.image).toBeInstanceOf(Buffer);
    expect(first.contentType).toBe("image/png");
    expect(first.info.price).toBe(3633.61);
    expect(first.warnings).toEqual(["foo: unknown parameter"]);
    expect(first.version).toBe("v1");
  });

  it("draws a picture in another look on a page opened with it", async () => {
    const { browser, client } = setup({ pages: 2 });
    await client.futures("BTCUSDT");
    await client.futures("BTCUSDT", { theme: "white" });
    await client.futures("ETHUSDT", { theme: "white" });
    await client.futures("ETHUSDT");

    expect(browser.gotos).toHaveLength(2);
    expect(new URL(browser.gotos[1]).searchParams.get("theme")).toBe("white");
  });

  it("sizes the page for each picture", async () => {
    const { browser, client } = setup({ width: 1290, height: 808, dpr: 1 });
    await client.forex("EURUSD");
    await client.forex("EURUSD", {}, { width: 800, height: 600, dpr: 2 });
    await client.forex("EURUSD", {}, { width: 800, height: 600, dpr: 2 });
    expect(browser.pages[0].viewports).toEqual(["1290x808@1", "800x600@2"]);
  });

  it("stops at a rejected key", async () => {
    const { browser, client } = setup();
    browser.status = 401;
    const error = await client.forex("EURUSD").catch((e) => e);
    expect(error).toBeInstanceOf(ChartSnapshotError);
    expect(error).toMatchObject({ code: "KEY_INVALID", retry: false });
    expect(browser.gotos).toHaveLength(1);
  });

  it("opens each page in a window of its own", async () => {
    const { browser, client } = setup({ pages: 2 });
    await client.warmUp();
    expect(browser.pageTypes).toEqual(["window", "window"]);
  });

  it("refuses a page that the browser keeps hidden", async () => {
    const { browser, client } = setup();
    browser.hidden = true;
    await expect(client.forex("EURUSD")).rejects.toMatchObject({
      code: "PAGE_HIDDEN",
      retry: false,
    });
    expect(browser.pages[0].closed).toBe(true);
  });

  it("takes a revalidated page", async () => {
    const { browser, client } = setup();
    browser.status = 304;
    await client.forex("EURUSD");
    expect(browser.renders).toHaveLength(1);
  });

  it("asks again after a passing failure", async () => {
    const { browser, client } = setup();
    browser.results.push({
      ok: false,
      code: "MARKET_DATA_UNAVAILABLE",
      message: "venue down",
      retry: true,
    });
    const shot = await client.futures("BTCUSDT");
    expect(shot.info.pair).toBe("XAU/USD");
    expect(browser.renders).toHaveLength(2);
  });

  it("gives up after the retries", async () => {
    const { browser, client } = setup({ retries: 0 });
    browser.results.push({
      ok: false,
      code: "MARKET_DATA_UNAVAILABLE",
      message: "venue down",
      retry: true,
    });
    await expect(client.futures("BTCUSDT")).rejects.toMatchObject({
      code: "MARKET_DATA_UNAVAILABLE",
      retry: true,
    });
  });

  it("does not repeat a bad request", async () => {
    const { browser, client } = setup();
    browser.results.push({
      ok: false,
      code: "POSITION_INVALID",
      message: "long and short are both set: pick one",
      retry: false,
    });
    await expect(
      client.futures("BTCUSDT", { long: true, short: true, lines: "1" }),
    ).rejects.toMatchObject({ code: "POSITION_INVALID", retry: false });
    expect(browser.renders).toHaveLength(1);
  });

  it("reopens the page when the site has a new build", async () => {
    let version = "v1";
    const fetch = vi.fn(
      async () => new Response(JSON.stringify({ version })),
    ) as unknown as typeof globalThis.fetch;
    const { browser, client } = setup({ fetch });
    await client.forex("EURUSD");
    await client.forex("EURUSD");
    expect(browser.gotos).toHaveLength(1);

    version = "v2";
    browser.version = "v2";
    await client.checkVersion();
    const shot = await client.forex("EURUSD");
    expect(browser.gotos).toHaveLength(2);
    expect(shot.version).toBe("v2");
    expect(client.version).toBe("v2");
  });

  it("reopens a page after its share of pictures", async () => {
    const { browser, client } = setup({ maxRendersPerPage: 2 });
    for (let i = 0; i < 5; i++) await client.forex("EURUSD");
    expect(browser.gotos).toHaveLength(3);
  });

  it("draws no more pictures at once than it has pages", async () => {
    const { browser, client } = setup({ pages: 2 });
    const slow = () =>
      new Promise<KitRenderResult>((resolve) =>
        setTimeout(() => resolve({ ok: true, info: INFO, renderMs: 5 }), 10),
      );
    browser.results.push(slow, slow, slow, slow, slow);
    await Promise.all(
      Array.from({ length: 5 }, () => client.futures("BTCUSDT")),
    );
    expect(browser.renders).toHaveLength(5);
    expect(browser.maxActive).toBe(2);
    expect(browser.pages).toHaveLength(2);
  });

  it("drops a page that hangs", async () => {
    vi.useFakeTimers();
    const { browser, client } = setup({ retries: 0, timeout: 5_000 });
    browser.results.push(() => new Promise<KitRenderResult>(() => undefined));
    const outcome = client.forex("EURUSD").catch((e) => e);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(await outcome).toMatchObject({ code: "TIMEOUT", retry: true });
    expect(browser.pages[0].closed).toBe(true);

    vi.useRealTimers();
    await client.forex("EURUSD");
    expect(browser.pages).toHaveLength(2);
  });

  it("checks the request before it reaches a page", async () => {
    const { browser, client } = setup();
    await expect(client.forex(" ")).rejects.toMatchObject({
      code: "PAIR_REQUIRED",
    });
    await expect(
      client.render({ market: "binary" as "forex", symbol: "BTC" }),
    ).rejects.toMatchObject({ code: "MARKET_INVALID" });
    await expect(
      client.forex("EURUSD", {}, { format: "gif" as "png" }),
    ).rejects.toMatchObject({ code: "BAD_FORMAT" });
    expect(browser.pages).toHaveLength(0);
  });

  it("needs a key", () => {
    expect(() => createChartSnapshots({ key: "" })).toThrow(ChartSnapshotError);
  });

  it("closes its pages, and the browser only when it launched it", async () => {
    const { browser, client } = setup();
    await client.forex("EURUSD");
    await client.close();
    expect(browser.pages[0].closed).toBe(true);
    expect(browser.closed).toBe(false);
    await expect(client.forex("EURUSD")).rejects.toMatchObject({
      code: "CLOSED",
    });
  });

  it("opens every page ahead with warmUp", async () => {
    const { browser, client } = setup({ pages: 3 });
    await client.warmUp();
    expect(browser.gotos).toHaveLength(3);
    await client.forex("EURUSD");
    expect(browser.gotos).toHaveLength(3);
  });
});
