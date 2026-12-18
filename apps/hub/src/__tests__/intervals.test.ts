import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import type { HubConfig } from "../config.ts";
import { InstrumentRegistry } from "../instruments.ts";
import { createHubServer } from "../server.ts";
import { AlertEngine } from "../services/alertEngine.ts";
import {
  BarAggregator,
  MAX_LIVE_TIMEFRAMES,
  TIMEFRAMES,
  resampleHourlyBars,
} from "../services/barAggregator.ts";
import { FanoutBus } from "../services/fanoutBus.ts";
import {
  CATALOGUE_INTERVALS,
  bucketTimeSec,
  getNyCloseShiftSec,
  parseInterval,
  resampleBars,
  sourceCandidatesFor,
  upstreamTimeframeFor,
  type SessionAlignment,
} from "../services/intervals.ts";
import { SqliteStore, type StoredCandle } from "../store/sqliteStore.ts";

const tempDirs: string[] = [];
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-intervals-test-"));
  tempDirs.push(d);
  return d;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

const utc = (...args: [number, number, number, number?, number?, number?]) =>
  Date.UTC(args[0], args[1], args[2], args[3] ?? 0, args[4] ?? 0, args[5] ?? 0);

describe("interval parsing / validation caps", () => {
  it("accepts catalogue + custom ids within caps, canonicalizes leading zeros", () => {
    for (const id of CATALOGUE_INTERVALS) {
      expect(parseInterval(id)?.id).toBe(id);
    }
    expect(parseInterval("1440m")?.value).toBe(1440);
    expect(parseInterval("48h")?.value).toBe(48);
    expect(parseInterval("90d")?.value).toBe(90);
    expect(parseInterval("52w")?.value).toBe(52);
    expect(parseInterval("60M")?.value).toBe(60);
    expect(parseInterval("07m")?.id).toBe("7m");
    // m = minutes, M = months — distinct intervals.
    expect(parseInterval("1m")?.approxSeconds).toBe(60);
    expect(parseInterval("1M")?.approxSeconds).toBeGreaterThan(28 * 86400);
    expect(parseInterval("1m")?.isBase).toBe(true);
    expect(parseInterval("1M")?.isBase).toBe(false);
  });

  it("rejects out-of-cap and malformed ids", () => {
    for (const bad of [
      "0m", "1441m", "0h", "49h", "91d", "53w", "61M", "0M",
      "1x", "60", "m", "", "1H", "1D", "-5m", "1.5h", " 15m", "15m ",
      "1s", "1y", null, undefined, 15, {},
    ]) {
      expect(parseInterval(bad)).toBeNull();
    }
  });

  it("maps derived intervals to dividing base sources, preferred first", () => {
    expect(sourceCandidatesFor("15m")).toEqual(["15m"]); // base = itself
    expect(sourceCandidatesFor("2m")).toEqual(["1m"]);
    expect(sourceCandidatesFor("45m")).toEqual(["1m", "15m", "5m"]);
    expect(sourceCandidatesFor("90m")).toEqual(["1m", "30m", "15m", "5m"]);
    expect(sourceCandidatesFor("2h")).toEqual(["1h", "30m", "1m"]);
    expect(sourceCandidatesFor("12h")).toEqual(["1h", "4h", "30m", "1m"]);
    expect(sourceCandidatesFor("24h")).toEqual(["1h", "1d", "4h", "30m", "1m"]);
    // Epoch-aligned minute intervals must not source session-aligned 4h/1d bars.
    expect(sourceCandidatesFor("240m")).toEqual(["1h", "30m", "1m"]);
    expect(sourceCandidatesFor("1440m")).toEqual(["1h", "30m", "1m"]);
    expect(sourceCandidatesFor("2d")).toEqual(["1d", "4h", "1h"]);
    expect(sourceCandidatesFor("2w")).toEqual(["1d", "1w", "4h", "1h"]);
    expect(sourceCandidatesFor("1M")).toEqual(["1d", "4h", "1h"]);
    expect(sourceCandidatesFor("bogus")).toEqual([]);
    expect(upstreamTimeframeFor("2h")).toBe("1h");
    expect(upstreamTimeframeFor("1M")).toBe("1d");
    expect(upstreamTimeframeFor("45m")).toBe("1m");
    expect(upstreamTimeframeFor("4h")).toBe("4h");
    expect(upstreamTimeframeFor("bogus")).toBeNull();
  });
});

/**
 * Reference copy of the pre-customization bucket implementation.
 * The generalized interval math must reproduce it exactly for the
 * original 8 timeframes under every alignment.
 */
function legacyBucketTimeSec(
  tsMs: number,
  tf: (typeof TIMEFRAMES)[number],
  alignment: SessionAlignment,
): number {
  const TF_SECONDS: Record<string, number> = {
    "1m": 60, "5m": 300, "15m": 900, "30m": 1800,
    "1h": 3600, "4h": 14400, "1d": 86400, "1w": 604800,
  };
  const sec = Math.floor(tsMs / 1000);
  if (alignment === "ny_close" && (tf === "4h" || tf === "1d" || tf === "1w")) {
    const shift = getNyCloseShiftSec(sec);
    if (tf === "1w") {
      const offset = 4 * 86400;
      const shiftedStart = Math.floor((sec + shift - offset) / 604800) * 604800 + offset;
      const startShift = getNyCloseShiftSec(shiftedStart - shift);
      return shiftedStart - startShift;
    }
    const step = TF_SECONDS[tf]!;
    const shiftedStart = Math.floor((sec + shift) / step) * step;
    const startShift = getNyCloseShiftSec(shiftedStart - shift);
    return shiftedStart - startShift;
  }
  if (tf === "1w") {
    const offset = alignment === "crypto_utc" ? 4 * 86400 : 3 * 86400;
    return Math.floor((sec - offset) / 604800) * 604800 + offset;
  }
  const step = TF_SECONDS[tf]!;
  return Math.floor(sec / step) * step;
}

describe("bucket boundaries", () => {
  it("regression: existing 8 TF buckets are byte-identical to the legacy implementation", () => {
    const alignments: SessionAlignment[] = ["ny_close", "utc", "crypto_utc"];
    const stamps: number[] = [];
    // Hourly across all of 2026 (both DST transitions included).
    for (let t = utc(2026, 0, 1); t < utc(2027, 0, 1); t += 3600_000) stamps.push(t);
    // Dense sweep across the spring-forward and fall-back weekends.
    for (let t = utc(2026, 2, 6); t < utc(2026, 2, 11); t += 37 * 60_000) stamps.push(t);
    for (let t = utc(2026, 9, 30); t < utc(2026, 10, 4); t += 37 * 60_000) stamps.push(t);
    let mismatches = 0;
    let firstMismatch = "";
    for (const alignment of alignments) {
      for (const tf of TIMEFRAMES) {
        for (const ts of stamps) {
          const got = bucketTimeSec(ts, tf, alignment);
          const want = legacyBucketTimeSec(ts, tf, alignment);
          if (got !== want) {
            mismatches++;
            if (!firstMismatch) {
              firstMismatch = `${tf}/${alignment} @ ${new Date(ts).toISOString()}: got ${got}, want ${want}`;
            }
          }
        }
      }
    }
    expect(mismatches, firstMismatch).toBe(0);
  });

  it("anchors 2h/3h/6h/12h/2d to 17:00 NY in winter and summer", () => {
    // Winter (EST): NY close = 22:00 UTC. 2h opens 22,00,02,... UTC.
    expect(bucketTimeSec(utc(2026, 11, 16, 23, 30), "2h", "ny_close")).toBe(utc(2026, 11, 16, 22) / 1000);
    expect(bucketTimeSec(utc(2026, 11, 17, 1, 30), "2h", "ny_close")).toBe(utc(2026, 11, 17, 0) / 1000);
    // Summer (EDT): NY close = 21:00 UTC. 2h opens 21,23,01,... UTC.
    expect(bucketTimeSec(utc(2026, 6, 15, 22, 30), "2h", "ny_close")).toBe(utc(2026, 6, 15, 21) / 1000);
    expect(bucketTimeSec(utc(2026, 6, 16, 0, 30), "2h", "ny_close")).toBe(utc(2026, 6, 15, 23) / 1000);
    // 3h winter opens 22,01,04,...; summer 21,00,03,...
    expect(bucketTimeSec(utc(2026, 11, 17, 4, 15), "3h", "ny_close")).toBe(utc(2026, 11, 17, 4) / 1000);
    expect(bucketTimeSec(utc(2026, 6, 16, 3, 0), "3h", "ny_close")).toBe(utc(2026, 6, 16, 3) / 1000);
    // 6h/12h winter open 22,04,10,16 / 22,10.
    expect(bucketTimeSec(utc(2026, 11, 17, 12), "6h", "ny_close")).toBe(utc(2026, 11, 17, 10) / 1000);
    expect(bucketTimeSec(utc(2026, 11, 17, 12), "12h", "ny_close")).toBe(utc(2026, 11, 17, 10) / 1000);
    // 2d pairs NY-close trading days.
    expect(bucketTimeSec(utc(2026, 11, 17, 12), "2d", "ny_close")).toBe(utc(2026, 11, 16, 22) / 1000);
    expect(bucketTimeSec(utc(2026, 11, 18, 12), "2d", "ny_close")).toBe(utc(2026, 11, 16, 22) / 1000);
    expect(bucketTimeSec(utc(2026, 11, 19, 12), "2d", "ny_close")).toBe(utc(2026, 11, 18, 22) / 1000);
    // Minutes stay epoch-aligned even under ny_close.
    expect(bucketTimeSec(utc(2026, 11, 17, 12, 7), "45m", "ny_close")).toBe(utc(2026, 11, 17, 12, 0) / 1000);
    // UTC alignments anchor hours/days to 00:00 UTC.
    expect(bucketTimeSec(utc(2026, 11, 17, 12, 30), "2h", "crypto_utc")).toBe(utc(2026, 11, 17, 12) / 1000);
    expect(bucketTimeSec(utc(2026, 11, 17, 12, 30), "3d", "utc")).toBe(
      bucketTimeSec(utc(2026, 11, 17, 12, 30), "3d", "crypto_utc"),
    );
  });

  it("keeps 2h NY buckets DST-correct across spring-forward and fall-back", () => {
    // Spring forward Sun 2026-03-08 07:00 UTC (02:00 NY -> 03:00 NY):
    // boundaries flip from even UTC hours (EST) to odd (EDT).
    expect(bucketTimeSec(utc(2026, 2, 8, 5, 30), "2h", "ny_close")).toBe(utc(2026, 2, 8, 4) / 1000);
    expect(bucketTimeSec(utc(2026, 2, 8, 6, 30), "2h", "ny_close")).toBe(utc(2026, 2, 8, 6) / 1000);
    expect(bucketTimeSec(utc(2026, 2, 8, 7, 30), "2h", "ny_close")).toBe(utc(2026, 2, 8, 7) / 1000);
    expect(bucketTimeSec(utc(2026, 2, 8, 8, 30), "2h", "ny_close")).toBe(utc(2026, 2, 8, 7) / 1000);
    expect(bucketTimeSec(utc(2026, 2, 8, 9, 30), "2h", "ny_close")).toBe(utc(2026, 2, 8, 9) / 1000);
    // Fall back Sun 2026-11-01 06:00 UTC (02:00 NY -> 01:00 NY):
    // boundaries flip from odd UTC hours (EDT) to even (EST).
    expect(bucketTimeSec(utc(2026, 10, 1, 4, 30), "2h", "ny_close")).toBe(utc(2026, 10, 1, 3) / 1000);
    expect(bucketTimeSec(utc(2026, 10, 1, 5, 30), "2h", "ny_close")).toBe(utc(2026, 10, 1, 5) / 1000);
    expect(bucketTimeSec(utc(2026, 10, 1, 6, 30), "2h", "ny_close")).toBe(utc(2026, 10, 1, 6) / 1000);
    expect(bucketTimeSec(utc(2026, 10, 1, 7, 30), "2h", "ny_close")).toBe(utc(2026, 10, 1, 6) / 1000);
    expect(bucketTimeSec(utc(2026, 10, 1, 8, 30), "2h", "ny_close")).toBe(utc(2026, 10, 1, 8) / 1000);
  });

  it("anchors 2w to the same week start as 1w per alignment", () => {
    // ny_close: Sunday 17:00 NY; the Dec 6 + Dec 13 weeks pair up.
    expect(bucketTimeSec(utc(2026, 11, 9, 15), "2w", "ny_close")).toBe(utc(2026, 11, 6, 22) / 1000);
    expect(bucketTimeSec(utc(2026, 11, 16, 15), "2w", "ny_close")).toBe(utc(2026, 11, 6, 22) / 1000);
    expect(bucketTimeSec(utc(2026, 11, 23, 15), "2w", "ny_close")).toBe(utc(2026, 11, 20, 22) / 1000);
    // crypto_utc: Monday 00:00 UTC.
    expect(bucketTimeSec(utc(2026, 11, 17, 12), "2w", "crypto_utc")).toBe(utc(2026, 11, 7) / 1000);
    // utc: Sunday 00:00 UTC.
    expect(bucketTimeSec(utc(2026, 11, 17, 12), "2w", "utc")).toBe(utc(2026, 11, 6) / 1000);
  });

  it("starts months at 17:00 NY on the last day of the previous month (ny_close)", () => {
    // April 2026 bucket opens Mar 31 17:00 EDT = 21:00 UTC.
    expect(bucketTimeSec(utc(2026, 3, 15, 12), "1M", "ny_close")).toBe(utc(2026, 2, 31, 21) / 1000);
    expect(bucketTimeSec(utc(2026, 2, 31, 21, 0), "1M", "ny_close")).toBe(utc(2026, 2, 31, 21) / 1000);
    expect(bucketTimeSec(utc(2026, 2, 31, 20, 59), "1M", "ny_close")).toBe(utc(2026, 1, 28, 22) / 1000);
    // March bucket opens Feb 28 17:00 EST = 22:00 UTC (DST starts inside March).
    expect(bucketTimeSec(utc(2026, 2, 15, 12), "1M", "ny_close")).toBe(utc(2026, 1, 28, 22) / 1000);
    // Multi-month groups from January: 3M = quarters, 12M = years.
    expect(bucketTimeSec(utc(2026, 4, 15), "3M", "ny_close")).toBe(utc(2026, 2, 31, 21) / 1000);
    expect(bucketTimeSec(utc(2026, 1, 15), "3M", "ny_close")).toBe(utc(2025, 11, 31, 22) / 1000);
    expect(bucketTimeSec(utc(2026, 5, 15), "12M", "ny_close")).toBe(utc(2025, 11, 31, 22) / 1000);
  });

  it("starts months at 00:00 UTC on the 1st (crypto_utc / utc)", () => {
    expect(bucketTimeSec(utc(2026, 3, 15, 12), "1M", "crypto_utc")).toBe(utc(2026, 3, 1) / 1000);
    expect(bucketTimeSec(utc(2026, 3, 15, 12), "1M", "utc")).toBe(utc(2026, 3, 1) / 1000);
    expect(bucketTimeSec(utc(2026, 4, 15), "3M", "crypto_utc")).toBe(utc(2026, 3, 1) / 1000);
    expect(bucketTimeSec(utc(2026, 7, 15), "6M", "crypto_utc")).toBe(utc(2026, 6, 1) / 1000);
    expect(bucketTimeSec(utc(2026, 5, 15), "12M", "crypto_utc")).toBe(utc(2026, 0, 1) / 1000);
  });
});

describe("resampleBars", () => {
  it("resamples 1h into NY-close 2h", () => {
    const start = utc(2026, 11, 16, 22) / 1000; // 17:00 NY winter
    const hourly: StoredCandle[] = [0, 1, 2, 3].map((i) => ({
      time: start + i * 3600,
      open: 100 + i,
      high: 110 + i,
      low: 90 + i,
      close: 101 + i,
      volume: 10,
    }));
    expect(resampleBars(hourly, "2h", "ny_close")).toEqual([
      { time: start, open: 100, high: 111, low: 90, close: 102, volume: 20 },
      { time: start + 7200, open: 102, high: 113, low: 92, close: 104, volume: 20 },
    ]);
  });

  it("resamples 1d into 1M under crypto_utc and ny_close", () => {
    // Crypto: January 2026 daily bars at 00:00 UTC.
    const janDaily: StoredCandle[] = Array.from({ length: 31 }, (_, i) => ({
      time: utc(2026, 0, 1 + i) / 1000,
      open: 100 + i,
      high: 200 + i,
      low: 50 + i,
      close: 101 + i,
      volume: 2,
    }));
    expect(resampleBars(janDaily, "1M", "crypto_utc")).toEqual([
      { time: utc(2026, 0, 1) / 1000, open: 100, high: 230, low: 50, close: 131, volume: 62 },
    ]);

    // NY-close: January trading days open 22:00 UTC the prior evening,
    // Dec 31 22:00 through Jan 30 22:00 — all inside the January bucket.
    const nyDaily: StoredCandle[] = Array.from({ length: 31 }, (_, i) => ({
      time: utc(2025, 11, 31, 22) / 1000 + i * 86400,
      open: 100 + i,
      high: 200 + i,
      low: 50 + i,
      close: 101 + i,
      volume: 2,
    }));
    expect(resampleBars(nyDaily, "1M", "ny_close")).toEqual([
      { time: utc(2025, 11, 31, 22) / 1000, open: 100, high: 230, low: 50, close: 131, volume: 62 },
    ]);
  });

  it("matches resampleHourlyBars for 4h/1d/1w", () => {
    const start = utc(2026, 11, 14, 22) / 1000;
    const hourly: StoredCandle[] = Array.from({ length: 24 * 9 }, (_, i) => ({
      time: start + i * 3600,
      open: 100 + (i % 7),
      high: 110 + (i % 5),
      low: 90 + (i % 3),
      close: 101 + (i % 7),
      volume: i,
    }));
    for (const tf of ["4h", "1d", "1w"] as const) {
      expect(resampleBars(hourly, tf, "ny_close")).toEqual(resampleHourlyBars(hourly, tf, "ny_close"));
    }
  });
});

describe("BarAggregator derived intervals", () => {
  it("seeds registered 2h from stored 1h, streams ticks, never persists derived rows", () => {
    const store = new SqliteStore(tmpDir());
    const agg = new BarAggregator(store, "ny_close");
    const start = utc(2026, 11, 16, 22) / 1000; // 17:00 NY
    store.upsertCandles("XAUUSD", "1h", [
      { time: start, open: 2650, high: 2660, low: 2645, close: 2655, volume: 100 },
      { time: start + 3600, open: 2655, high: 2665, low: 2652, close: 2662, volume: 120 },
      { time: start + 7200, open: 2662, high: 2664, low: 2658, close: 2660, volume: 80 },
    ]);
    agg.seedFromStore(["XAUUSD"]);
    expect(agg.registerTimeframe("2h")).toBe(true);
    // Forming 2h bucket (00:00 UTC) seeded from the single stored 1h bar.
    expect(agg.getActiveCandle("XAUUSD", "2h")).toMatchObject({
      time: start + 7200, open: 2662, high: 2664, low: 2658, close: 2660,
    });

    const updates = agg.onTick({
      symbol: "XAUUSD", bid: 2670, ask: 2670.1, timestamp: (start + 7200 + 1800) * 1000,
    });
    const twoHour = updates.find((u) => u.timeframe === "2h");
    expect(twoHour).toMatchObject({ timestamp: start + 7200, open: 2662, high: 2670, close: 2670 });

    // Rollover into the next 2h bucket + flush: still no derived rows stored.
    agg.onTick({ symbol: "XAUUSD", bid: 2671, ask: 2671.1, timestamp: (start + 14400 + 60) * 1000 });
    agg.flush();
    expect(store.getCandles("XAUUSD", "2h")).toEqual([]);
    expect(agg.getActiveCandle("XAUUSD", "2h")).toMatchObject({ time: start + 14400, open: 2671 });

    agg.close();
    store.close();
  });

  it("rolls exchange 1m bars into registered derived intervals", () => {
    const store = new SqliteStore(tmpDir());
    const agg = new BarAggregator(store, "crypto_utc");
    agg.setSymbolAlignment("BTCUSDT", "crypto_utc");
    agg.setExchangeCandleDriven("BTCUSDT", true);
    agg.registerTimeframe("3m");
    const t0 = utc(2026, 11, 17, 12, 0) / 1000;
    agg.onExchange1mBar("BTCUSDT", { time: t0, open: 100, high: 105, low: 99, close: 104, volume: 10 });
    agg.onExchange1mBar("BTCUSDT", { time: t0 + 60, open: 104, high: 108, low: 103, close: 107, volume: 12 });
    const updates = agg.onExchange1mBar("BTCUSDT", {
      time: t0 + 120, open: 107, high: 107, low: 101, close: 102, volume: 8,
    });
    expect(updates.find((u) => u.timeframe === "3m")).toMatchObject({
      timestamp: t0, open: 100, high: 108, low: 99, close: 102, volume: 30,
    });
    agg.flush();
    expect(store.getCandles("BTCUSDT", "3m")).toEqual([]);
    agg.close();
    store.close();
  });

  it("caps live timeframes at 64, evicting least-recently-registered derived only", () => {
    const store = new SqliteStore(tmpDir());
    const agg = new BarAggregator(store);
    for (let v = 2; v <= 70; v++) agg.registerTimeframe(`${v}m`);
    const live = agg.getLiveTimeframes();
    expect(live.length).toBe(MAX_LIVE_TIMEFRAMES);
    for (const tf of TIMEFRAMES) expect(live).toContain(tf);
    expect(agg.isLiveTimeframe("2m")).toBe(false); // evicted first
    expect(agg.isLiveTimeframe("70m")).toBe(true);
    // Re-registering touches LRU order instead of duplicating.
    agg.registerTimeframe("70m");
    expect(agg.getLiveTimeframes().length).toBe(MAX_LIVE_TIMEFRAMES);
    expect(agg.registerTimeframe("bogus")).toBe(false);
    expect(agg.registerTimeframe("15m")).toBe(true); // base no-op
    agg.close();
    store.close();
  });

  it("getDerivedCandles falls back to deeper source when preferred is too shallow", () => {
    const store = new SqliteStore(tmpDir());
    const agg = new BarAggregator(store, "utc");
    const t0 = utc(2026, 11, 1) / 1000;
    // 45m: only 90 stored 1m bars (2 buckets) but 300 stored 15m bars (100 buckets).
    store.upsertCandles("EURUSD", "1m", Array.from({ length: 90 }, (_, i) => ({
      time: t0 + i * 60, open: 1.1, high: 1.101, low: 1.099, close: 1.1005, volume: 1,
    })));
    store.upsertCandles("EURUSD", "15m", Array.from({ length: 300 }, (_, i) => ({
      time: t0 + i * 900, open: 1.1, high: 1.102, low: 1.098, close: 1.1005, volume: 3,
    })));
    const derived = agg.getDerivedCandles("EURUSD", "45m", { limit: 50 });
    expect(derived).toHaveLength(50);
    expect(derived[derived.length - 1]!.time).toBe(t0 + 99 * 2700);
    agg.close();
    store.close();
  });

  it("getDerivedCandles respects limit/fromMs/toMs and heals forming bar from active source", () => {
    const store = new SqliteStore(tmpDir());
    const agg = new BarAggregator(store, "ny_close");
    const start = utc(2026, 11, 16, 22) / 1000;
    store.upsertCandles("XAUUSD", "1h", Array.from({ length: 8 }, (_, i) => ({
      time: start + i * 3600, open: 2600 + i, high: 2610 + i, low: 2590 + i, close: 2605 + i, volume: 10,
    })));
    agg.seedFromStore(["XAUUSD"]);

    const all = agg.getDerivedCandles("XAUUSD", "2h", { limit: 100 });
    expect(all.map((b) => b.time)).toEqual([start, start + 7200, start + 14400, start + 21600]);
    expect(agg.getDerivedCandles("XAUUSD", "2h", { limit: 2 }).map((b) => b.time)).toEqual([
      start + 14400, start + 21600,
    ]);
    const windowed = agg.getDerivedCandles("XAUUSD", "2h", {
      limit: 100,
      fromMs: (start + 7200) * 1000,
      toMs: (start + 21600) * 1000,
    });
    expect(windowed.map((b) => b.time)).toEqual([start + 7200, start + 14400]);

    // Live tick inside the last bucket heals the derived forming bar.
    agg.onTick({ symbol: "XAUUSD", bid: 2700, ask: 2700.1, timestamp: (start + 7 * 3600 + 600) * 1000 });
    const healed = agg.getDerivedCandles("XAUUSD", "2h", { limit: 100 });
    expect(healed[healed.length - 1]).toMatchObject({
      time: start + 21600, high: 2700, close: 2700,
    });
    agg.close();
    store.close();
  });
});

function makeConfig(dataDir: string, overrides?: Partial<HubConfig>): HubConfig {
  return {
    brandName: "Kandl",
    port: 0,
    host: "127.0.0.1",
    bridgeHost: "127.0.0.1",
    bridgePort: 0,
    bridgeToken: "secret-bridge",
    feedMode: "mt5",
    candleSessionAlignment: "ny_close",
    ctrader: { env: "demo", clientId: "", clientSecret: "", accessToken: "", refreshToken: "" },
    simFallback: false,
    symbols: ["XAUUSD", "EURUSD"],
    binanceCryptoEnabled: false,
    cryptoSymbols: [],
    dataDir,
    webDistDir: path.join(dataDir, "dist"),
    bridgeFileDir: path.join(dataDir, "mt5-files"),
    bridgeTransport: "tcp",
    remoteHubUrl: "",
    allowedOrigins: [],
    accessTokens: new Map(),
    allowOpenAccess: false,
    fanoutCoalesceMs: 0,
    telegramBotToken: "",
    telegramBotUsername: "kandlchartsbot",
    telegramChatId: "",
    telegramCooldownSec: 60,
    telegramPollEnabled: false,
    adminUsers: new Set(["owner"]),
    ...overrides,
  };
}

describe("/api/candles derived intervals", () => {
  it("serves 2h/1M, rejects invalid, backfills source TF, maps subscribe priority, snapshots registered TF", async () => {
    const dir = tmpDir();
    const config = makeConfig(dir, { publicWatchEnabled: true });
    const store = new SqliteStore(dir);
    const aggregator = new BarAggregator(store, "ny_close");
    const registry = new InstrumentRegistry(config.symbols);
    const bus = new FanoutBus({ coalesceMs: 0 });
    const alerts = new AlertEngine(store, config);

    const start = utc(2026, 11, 16, 22) / 1000;
    store.upsertCandles("XAUUSD", "1h", Array.from({ length: 8 }, (_, i) => ({
      time: start + i * 3600, open: 2600 + i, high: 2610 + i, low: 2590 + i, close: 2605 + i, volume: 10,
    })));
    // EURUSD daily bars across Jan-Mar 2026 (NY-close opens) for 1M.
    store.upsertCandles("EURUSD", "1d", Array.from({ length: 90 }, (_, i) => ({
      time: utc(2025, 11, 31, 22) / 1000 + i * 86400,
      open: 1.1, high: 1.11, low: 1.09, close: 1.105, volume: 5,
    })));
    aggregator.seedFromStore(config.symbols);

    const historyRequests: Array<{ sym: string; tf: string; count: number }> = [];
    let subscribePriority: string | undefined;
    const hub = createHubServer({
      config,
      registry,
      store,
      aggregator,
      bus,
      alerts,
      bridge: {
        getStatus: () => ({ connected: true, lastTickAt: Date.now(), lastHeartbeatAt: Date.now() }),
        requestHistory: (sym, tf, count) => {
          historyRequests.push({ sym, tf, count: count ?? 0 });
          return true;
        },
        subscribeSymbol: async (sym, priorityTf) => {
          subscribePriority = priorityTf;
          return {
            symbol: sym, brokerSymbol: sym, digits: 3, tickSize: 0.001,
            contractSize: 100000, displayName: sym, category: "FOREX",
          };
        },
      },
      getFeedSource: () => "ctrader",
    });
    await hub.start();
    const addr = hub.server.address() as net.AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const twoHour = (await (await fetch(
        `${base}/api/candles?symbol=XAUUSD&timeframe=2h&limit=10`,
      )).json()) as StoredCandle[];
      expect(twoHour.map((b) => b.time)).toEqual([start, start + 7200, start + 14400, start + 21600]);
      expect(aggregator.isLiveTimeframe("2h")).toBe(true);

      const monthly = (await (await fetch(
        `${base}/api/candles?symbol=EURUSD&timeframe=1M&limit=10`,
      )).json()) as StoredCandle[];
      expect(monthly.map((b) => b.time)).toEqual([
        utc(2025, 11, 31, 22) / 1000, // January
        utc(2026, 0, 31, 22) / 1000, // February (17:00 EST Jan 31)
        utc(2026, 1, 28, 22) / 1000, // March (17:00 EST Feb 28)
      ]);

      expect((await fetch(`${base}/api/candles?symbol=XAUUSD&timeframe=9999m`)).status).toBe(400);
      expect((await fetch(`${base}/api/candles?symbol=XAUUSD&timeframe=61M`)).status).toBe(400);
      expect((await fetch(`${base}/api/candles?symbol=XAUUSD&timeframe=2x`)).status).toBe(400);

      // Deep-history backfill for a derived TF requests the source TF.
      const toMs = (start + 3600) * 1000;
      await fetch(`${base}/api/candles?symbol=XAUUSD&timeframe=2h&limit=500&toMs=${toMs}`);
      expect(historyRequests).toContainEqual(
        expect.objectContaining({ sym: "XAUUSD", tf: "1h" }),
      );

      // Subscribe with a custom TF: upstream priority maps to source, TF registers live.
      const subRes = await fetch(`${base}/api/symbols/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: "USDJPY", timeframe: "3h" }),
      });
      expect(subRes.status).toBe(200);
      expect(subscribePriority).toBe("1h");
      expect(aggregator.isLiveTimeframe("3h")).toBe(true);

      // WS snapshot includes active candles for registered derived TFs.
      const snapshot = await new Promise<{ candles: Array<{ symbol: string; timeframe: string }> }>(
        (resolve, reject) => {
          const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws/market`);
          ws.once("message", (data) => {
            ws.close();
            resolve(JSON.parse(String(data)));
          });
          ws.once("error", reject);
        },
      );
      expect(snapshot.candles).toContainEqual(
        expect.objectContaining({ symbol: "XAUUSD", timeframe: "2h" }),
      );
    } finally {
      await hub.stop();
      aggregator.close();
      store.close();
    }
  });

  it("keeps anon bar caps and deep-history auth gate for derived intervals", async () => {
    const dir = tmpDir();
    // Access tokens configured => headerless requests are anonymous;
    // public watch still allows the plain candles read.
    const config = makeConfig(dir, {
      publicWatchEnabled: true,
      accessTokens: new Map([["owner-token", "owner"]]),
    });
    const store = new SqliteStore(dir);
    const aggregator = new BarAggregator(store, "ny_close");
    const registry = new InstrumentRegistry(config.symbols);
    const bus = new FanoutBus({ coalesceMs: 0 });
    const alerts = new AlertEngine(store, config);
    const start = utc(2026, 10, 1, 22) / 1000;
    store.upsertCandles("XAUUSD", "1h", Array.from({ length: 800 }, (_, i) => ({
      time: start + i * 3600, open: 2600, high: 2610, low: 2590, close: 2605, volume: 10,
    })));
    aggregator.seedFromStore(config.symbols);
    const hub = createHubServer({
      config, registry, store, aggregator, bus, alerts,
      bridge: {
        getStatus: () => ({ connected: true, lastTickAt: Date.now(), lastHeartbeatAt: Date.now() }),
        requestHistory: vi.fn(() => true),
      },
      getFeedSource: () => "ctrader",
    });
    await hub.start();
    const addr = hub.server.address() as net.AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      // 800 hourly bars -> 400 2h bars; anon cap (300) still applies.
      const anon = (await (await fetch(
        `${base}/api/candles?symbol=XAUUSD&timeframe=2h&limit=1000`,
      )).json()) as StoredCandle[];
      expect(anon.length).toBeLessThanOrEqual(300);
      // Deep history (fromMs/toMs) stays auth-gated for derived TFs.
      const gated = await fetch(
        `${base}/api/candles?symbol=XAUUSD&timeframe=2h&toMs=${Date.now()}`,
      );
      expect(gated.status).toBe(401);
      // Authenticated request gets the full derived depth.
      const authed = (await (await fetch(`${base}/api/candles?symbol=XAUUSD&timeframe=2h&limit=1000`, {
        headers: { Authorization: "Bearer owner-token" },
      })).json()) as StoredCandle[];
      expect(authed).toHaveLength(400);
    } finally {
      await hub.stop();
      aggregator.close();
      store.close();
    }
  });
});
