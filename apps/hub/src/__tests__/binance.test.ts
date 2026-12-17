import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BinanceBridgeSource,
  decodeBinanceKlines,
  parseBinanceTickSize,
} from "../bridge/binanceBridge.ts";
import { CompositeBridge } from "../bridge/compositeBridge.ts";
import { inferInstrumentMetadata } from "../instruments.ts";
import type { FeedStatusProvider } from "../server.ts";
import { BarAggregator, bucketTimeSec } from "../services/barAggregator.ts";
import { SqliteStore } from "../store/sqliteStore.ts";

const tempDirs: string[] = [];
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-binance-test-"));
  tempDirs.push(d);
  return d;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("BinanceBridge helpers & metadata", () => {
  it("parses Binance PRICE_FILTER tickSize into exact decimal precision", () => {
    expect(parseBinanceTickSize("0.01000000")).toEqual({ tickSize: 0.01, digits: 2 });
    expect(parseBinanceTickSize("0.00010000")).toEqual({ tickSize: 0.0001, digits: 4 });
    expect(parseBinanceTickSize("0.00001000")).toEqual({ tickSize: 0.00001, digits: 5 });
    expect(parseBinanceTickSize("0.00000001")).toEqual({ tickSize: 0.00000001, digits: 8 });
    expect(parseBinanceTickSize("1.00000000")).toEqual({ tickSize: 1, digits: 0 });
    expect(parseBinanceTickSize("0")).toBeNull();
    expect(parseBinanceTickSize(undefined)).toBeNull();
  });

  it("decodes Binance klines sorted oldest-first in unix seconds", () => {
    const bars = decodeBinanceKlines([
      [1797523260000, "57.15", "57.20", "57.12", "57.18", "1234.5"],
      [1797523200000, "57.10", "57.16", "57.09", "57.15", "980.25"],
      ["bad", "NaN", "0", "0", "0", "0"],
    ]);
    expect(bars).toEqual([
      { time: 1797523200, open: 57.1, high: 57.16, low: 57.09, close: 57.15, volume: 980.25 },
      { time: 1797523260, open: 57.15, high: 57.2, low: 57.12, close: 57.18, volume: 1234.5 },
    ]);
  });

  it("infers crisp 2-digit precision for SOLUSDT and INDICES category for USTECH100", () => {
    const sol = inferInstrumentMetadata("SOLUSDT");
    expect(sol.category).toBe("CRYPTO");
    expect(sol.digits).toBe(2);
    expect(sol.tickSize).toBe(0.01);

    const nq = inferInstrumentMetadata("USTECH100");
    expect(nq.category).toBe("INDICES");
    expect(nq.digits).toBe(2);
  });
});

describe("BarAggregator per-symbol crypto_utc vs ny_close alignment", () => {
  it("aligns crypto_utc 1w to Monday 00:00 UTC while keeping ny_close FX on Sunday 17:00 NY", () => {
    // Thu 2026-12-17 16:00:00 UTC
    const ts = Date.UTC(2026, 11, 17, 16, 0, 0);
    // Monday 2026-12-14 00:00:00 UTC
    expect(bucketTimeSec(ts, "1w", "crypto_utc")).toBe(Date.UTC(2026, 11, 14, 0, 0, 0) / 1000);
    // Crypto 1d -> 2026-12-17 00:00:00 UTC
    expect(bucketTimeSec(ts, "1d", "crypto_utc")).toBe(Date.UTC(2026, 11, 17, 0, 0, 0) / 1000);
    // NY close 1d -> 2026-12-16 22:00:00 UTC (17:00 EST)
    expect(bucketTimeSec(ts, "1d", "ny_close")).toBe(Date.UTC(2026, 11, 16, 22, 0, 0) / 1000);
  });

  it("drives exchange-kline symbols strictly from onExchange1mBar while ticks only update quotes", () => {
    const store = new SqliteStore(tmpDir());
    const agg = new BarAggregator(store, "ny_close");
    agg.setSymbolAlignment("SOLUSDT", "crypto_utc");
    agg.setExchangeCandleDriven("SOLUSDT", true);

    const t0 = Date.UTC(2026, 11, 17, 16, 0, 0) / 1000;
    // Ingest Binance 1d/4h history (UTC aligned) — must NOT be rejected despite hub default ny_close
    const dayStart = Date.UTC(2026, 11, 17, 0, 0, 0) / 1000;
    agg.ingestHistory("SOLUSDT", "1d", [
      { time: dayStart, open: 56.5, high: 57.6, low: 56.1, close: 57.1, volume: 100_000 },
    ]);
    expect(store.getCandles("SOLUSDT", "1d")).toHaveLength(1);

    // BookTicker ticks update quotes without spawning/mutating candles
    const tickEvents = agg.onTick({
      symbol: "SOLUSDT",
      bid: 57.03,
      ask: 57.04,
      timestamp: t0 * 1000 + 500,
    });
    expect(tickEvents).toHaveLength(0);
    expect(agg.getQuote("SOLUSDT")?.bid).toBe(57.03);

    // Authoritative @kline_1m bar updates 1m directly and rolls up into 5m..1w
    const barEvents = agg.onExchange1mBar(
      "SOLUSDT",
      { time: t0, open: 57.1, high: 57.25, low: 57.02, close: 57.14, volume: 450.5 },
      false,
    );
    const m1 = barEvents.find((e) => e.timeframe === "1m");
    const d1 = barEvents.find((e) => e.timeframe === "1d");
    expect(m1).toMatchObject({ open: 57.1, high: 57.25, low: 57.02, close: 57.14, volume: 450.5 });
    expect(d1).toMatchObject({ timestamp: dayStart, open: 56.5, high: 57.6, low: 56.1, close: 57.14 });

    agg.close();
    store.close();
  });
});

describe("CompositeBridge routing", () => {
  it("routes crypto symbols (including SOLUSD -> SOLUSDT alias) to Binance and FX/indices to primary", async () => {
    const primary: FeedStatusProvider = {
      getStatus: () => ({ connected: true, lastTickAt: 100, lastHeartbeatAt: 100 }),
      requestHistory: vi.fn(() => true),
      searchCatalog: () => [
        {
          symbolId: 1,
          name: "US500",
          brokerSymbol: "US 500",
          displayName: "S&P 500 Index",
          description: "US 500",
          category: "INDICES",
          subscribed: false,
        },
      ],
      subscribeSymbol: vi.fn(async (sym) => ({
        symbol: sym,
        brokerSymbol: "US 500",
        digits: 2,
        tickSize: 0.01,
        contractSize: 1,
        category: "INDICES",
      })),
    };

    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/exchangeInfo")) {
        return new Response(
          JSON.stringify({
            symbols: [
              {
                symbol: "SOLUSDT",
                status: "TRADING",
                baseAsset: "SOL",
                quoteAsset: "USDT",
                filters: [{ filterType: "PRICE_FILTER", tickSize: "0.01000000" }],
              },
              {
                symbol: "SUIUSDT",
                status: "TRADING",
                baseAsset: "SUI",
                quoteAsset: "USDT",
                filters: [{ filterType: "PRICE_FILTER", tickSize: "0.00010000" }],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify([[1797523200000, "57.10", "57.20", "57.05", "57.15", "100"]]),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const crypto = new BinanceBridgeSource(
      ["SOLUSDT"],
      {
        onHello: vi.fn(),
        onDisconnect: vi.fn(),
        onTick: vi.fn(),
        onLive1mBar: vi.fn(),
        onBars: vi.fn(),
      },
      {
        restBases: ["https://mock.binance.local/api/v3"],
        wsBases: ["ws://127.0.0.1:1/unused"],
        fetchImpl: mockFetch,
      },
    );

    // Load catalog without opening real WS
    await (crypto as unknown as { loadExchangeInfo: () => Promise<void> }).loadExchangeInfo();
    const onCryptoSub = vi.fn();
    const composite = new CompositeBridge(primary, crypto, onCryptoSub);

    // Search "SOL" returns SOLUSDT from Binance catalog
    const solMatches = composite.searchCatalog("SOL", 10);
    expect(solMatches[0]?.name).toBe("SOLUSDT");

    // Subscribing "SOLUSD" resolves cleanly to Binance "SOLUSDT" with 2 digits
    const subSol = await composite.subscribeSymbol("SOLUSD", "1m");
    expect(subSol?.symbol).toBe("SOLUSDT");
    expect(subSol?.digits).toBe(2);
    expect(onCryptoSub).toHaveBeenCalledWith("SOLUSDT");

    // Subscribing "US500" routes to primary cTrader bridge
    const subSp = await composite.subscribeSymbol("US500", "15m");
    expect(subSp?.symbol).toBe("US500");
    expect(primary.subscribeSymbol).toHaveBeenCalledWith("US500", "15m");

    await crypto.stop();
  });
});
