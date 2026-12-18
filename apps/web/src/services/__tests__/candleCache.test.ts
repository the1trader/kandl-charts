import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetCandleCacheForTests,
  deriveCandlesSync,
  getCachedCandlesSync,
  loadCandlesCached,
  mergeCandles,
  patchLiveCandleInCache,
  saveCachedCandles,
} from "../candleCache.ts";
import type { Candle } from "../schemas.ts";

function makeBars(startSec: number, count: number, stepSec = 900): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const base = 100 + i;
    out.push({
      time: startSec + i * stepSec,
      open: base,
      high: base + 2,
      low: base - 1,
      close: base + 1,
      volume: 10 + i,
    });
  }
  return out;
}

describe("candleCache (L1/L2 device cache + delta fetch + client resampling)", () => {
  beforeEach(() => {
    __resetCandleCacheForTests();
  });

  it("merges overlapping bars ascending with incoming winning on ties", () => {
    const a = makeBars(1000, 3, 60);
    const b: Candle[] = [
      { time: 1060, open: 200, high: 210, low: 195, close: 205, volume: 99 },
      { time: 1180, open: 205, high: 215, low: 200, close: 212, volume: 50 },
    ];
    const merged = mergeCandles(a, b);
    expect(merged.map((c) => c.time)).toEqual([1000, 1060, 1120, 1180]);
    expect(merged[1]?.close).toBe(205);
    expect(merged[1]?.volume).toBe(99);
  });

  it("fetches full window on cold miss and serves 0-network hit when fresh", async () => {
    const nowSec = 1_700_000_000;
    const bars = makeBars(nowSec - 99 * 900, 100, 900);
    const fetcher = vi.fn().mockResolvedValue(bars);

    const first = await loadCandlesCached("XAUUSD", "15m", 1000, fetcher, {
      scope: "test",
      nowMs: nowSec * 1000,
    });
    expect(first).toHaveLength(100);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(1000);

    expect(getCachedCandlesSync("XAUUSD", "15m", "test")).toHaveLength(100);

    const second = await loadCandlesCached("XAUUSD", "15m", 1000, fetcher, {
      scope: "test",
      nowMs: (nowSec + 600) * 1000,
    });
    expect(second).toHaveLength(100);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("patches L1 live candles from WS and avoids refetching when kept current", async () => {
    const startSec = 1_700_000_000;
    const bars = makeBars(startSec, 50, 900);
    const lastSec = bars[bars.length - 1]!.time;
    const fetcher = vi.fn().mockResolvedValue(bars);

    await loadCandlesCached("XAUUSD", "15m", 1000, fetcher, {
      scope: "test",
      nowMs: lastSec * 1000,
    });

    patchLiveCandleInCache(
      "XAUUSD",
      "15m",
      { timestamp: lastSec * 1000, open: 149, high: 155, low: 148, close: 154, volume: 77 },
      "test",
    );
    const nextSec = lastSec + 900;
    patchLiveCandleInCache(
      "XAUUSD",
      "15m",
      { timestamp: nextSec * 1000, open: 154, high: 156, low: 153, close: 155, volume: 12 },
      "test",
    );
    patchLiveCandleInCache(
      "XAUUSD",
      "15m",
      { timestamp: (lastSec - 900) * 1000, open: 1, high: 1, low: 1, close: 1, volume: 1 },
      "test",
    );

    const synced = getCachedCandlesSync("XAUUSD", "15m", "test")!;
    expect(synced).toHaveLength(51);
    expect(synced[49]?.close).toBe(154);
    expect(synced[50]?.time).toBe(nextSec);
    expect(synced[50]?.close).toBe(155);

    const reloaded = await loadCandlesCached("XAUUSD", "15m", 1000, fetcher, {
      scope: "test",
      nowMs: (nextSec + 300) * 1000,
    });
    expect(reloaded).toHaveLength(51);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("never manufactures a fake 1-bar cache entry for uncached symbols", () => {
    patchLiveCandleInCache(
      "EURUSD",
      "1h",
      { timestamp: 1_700_000_000_000, open: 1.1, high: 1.11, low: 1.09, close: 1.105 },
      "test",
    );
    expect(getCachedCandlesSync("EURUSD", "1h", "test")).toBeUndefined();
  });

  it("delta-fetches only the missing tail bars when cache is slightly behind", async () => {
    const t0 = 1_700_000_000;
    const initial = makeBars(t0, 100, 900);
    const lastInitial = initial[initial.length - 1]!.time;
    const delta = makeBars(lastInitial, 6, 900);

    const fetcher = vi.fn().mockResolvedValueOnce(initial).mockResolvedValueOnce(delta);

    await loadCandlesCached("BTCUSDT", "15m", 1000, fetcher, {
      scope: "test",
      nowMs: lastInitial * 1000,
    });

    const laterMs = (lastInitial + 5 * 900) * 1000;
    const merged = await loadCandlesCached("BTCUSDT", "15m", 1000, fetcher, {
      scope: "test",
      nowMs: laterMs,
    });

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenNthCalledWith(2, 20);
    expect(merged).toHaveLength(105);
    expect(merged[merged.length - 1]?.time).toBe(lastInitial + 5 * 900);
  });

  it("falls back to cached bars if a delta refresh fails offline", async () => {
    const t0 = 1_700_000_000;
    const initial = makeBars(t0, 50, 900);
    const lastInitial = initial[initial.length - 1]!.time;

    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new Error("network down"));

    await loadCandlesCached("XAUUSD", "15m", 1000, fetcher, {
      scope: "test",
      nowMs: lastInitial * 1000,
    });

    const fallback = await loadCandlesCached("XAUUSD", "15m", 1000, fetcher, {
      scope: "test",
      nowMs: (lastInitial + 4 * 900) * 1000,
    });
    expect(fallback).toHaveLength(50);
  });

  it("deepens cache with a full fetch if requestedLimit increases (anon -> signed-in)", async () => {
    const t0 = 1_700_000_000;
    const anonBars = makeBars(t0 + 700 * 900, 300, 900);
    const fullBars = makeBars(t0, 1000, 900);
    const lastSec = fullBars[fullBars.length - 1]!.time;

    const fetcher = vi.fn().mockResolvedValueOnce(anonBars).mockResolvedValueOnce(fullBars);

    const r1 = await loadCandlesCached("XAUUSD", "15m", 300, fetcher, {
      scope: "test",
      nowMs: lastSec * 1000,
    });
    expect(r1).toHaveLength(300);

    const r2 = await loadCandlesCached("XAUUSD", "15m", 1000, fetcher, {
      scope: "test",
      nowMs: (lastSec + 60) * 1000,
    });
    expect(fetcher).toHaveBeenNthCalledWith(2, 1000);
    expect(r2).toHaveLength(1000);
  });

  it("derives 2h/3h/6h/45m locally from canonical base cache with 0 extra server requests", async () => {
    // 600 hourly bars aligned on exact UTC hours
    const start1h = Math.floor(1_700_000_000 / 3600) * 3600;
    const bars1h = makeBars(start1h, 600, 3600);
    const lastSec = bars1h[bars1h.length - 1]!.time;

    const fetchByTf = vi.fn(async (tf: string, _limit: number) => {
      if (tf === "1h") return bars1h;
      throw new Error(`Unexpected server request for custom timeframe ${tf}`);
    });

    // Cold 2h request fetches canonical 1h ONCE (CDN-cacheable) and folds locally.
    const bars2h = await loadCandlesCached(
      "BTCUSDT",
      "2h",
      1000,
      () => fetchByTf("2h", 1000),
      { scope: "test", nowMs: lastSec * 1000, alignment: "crypto_utc", fetchByTimeframe: fetchByTf },
    );
    expect(fetchByTf).toHaveBeenCalledTimes(1);
    expect(fetchByTf).toHaveBeenCalledWith("1h", 1000);
    expect(bars2h.length).toBeGreaterThanOrEqual(300);

    // Synchronous instant derivation for 3h and 6h works immediately (0ms)
    const sync3h = deriveCandlesSync("BTCUSDT", "3h", { scope: "test", alignment: "crypto_utc" });
    expect(sync3h?.length).toBeGreaterThanOrEqual(200);

    // Subsequent 3h and 6h loads make ZERO HTTP requests because 1h is warm!
    const bars3h = await loadCandlesCached(
      "BTCUSDT",
      "3h",
      1000,
      () => fetchByTf("3h", 1000),
      { scope: "test", nowMs: (lastSec + 120) * 1000, alignment: "crypto_utc", fetchByTimeframe: fetchByTf },
    );
    expect(bars3h.length).toBeGreaterThanOrEqual(200);
    expect(fetchByTf).toHaveBeenCalledTimes(1);

    // Live 1h WS update also rolls the cached 2h bar in L1!
    const prev2hLast = getCachedCandlesSync("BTCUSDT", "2h", "test")!;
    const last2hCloseBefore = prev2hLast[prev2hLast.length - 1]!.close;
    patchLiveCandleInCache(
      "BTCUSDT",
      "1h",
      {
        timestamp: lastSec * 1000,
        open: 700,
        high: 999,
        low: 690,
        close: last2hCloseBefore + 50,
        volume: 42,
      },
      "test",
    );
    const updated2h = getCachedCandlesSync("BTCUSDT", "2h", "test")!;
    expect(updated2h[updated2h.length - 1]!.close).toBe(last2hCloseBefore + 50);
    expect(updated2h[updated2h.length - 1]!.high).toBe(999);
  });

  it("picks the cached dividing base that yields the deepest derived window (15m over 1m for 45m)", () => {
    const t0 = Math.floor(1_700_000_000 / 2700) * 2700;
    // 60 x 1m bars = only ~2 bars of 45m; 300 x 15m bars = 100 bars of 45m
    saveCachedCandles("XAUUSD", "1m", makeBars(t0 + 299 * 900, 60, 60), 1000, "test", (t0 + 300 * 900) * 1000);
    saveCachedCandles("XAUUSD", "15m", makeBars(t0, 300, 900), 1000, "test", (t0 + 300 * 900) * 1000);

    const derived45m = deriveCandlesSync("XAUUSD", "45m", { scope: "test", alignment: "ny_close" });
    expect(derived45m).toBeDefined();
    expect(derived45m!.length).toBeGreaterThanOrEqual(100);
  });
});
