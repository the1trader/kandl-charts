import {
  compareIntervals,
  intervalMs,
  isTimeframe,
} from "../../pages/trading/intervals.ts";
import { getCandleBucketTime } from "../../pages/trading/utils.ts";
import type { Candle } from "../schemas.ts";

/**
 * Loads the bundled REAL OHLC history and serves it to the chart / feed.
 *
 * The series are imported lazily, one `<SYMBOL>_<tf>.json` chunk at a time.
 * Bundling all 48 files eagerly put ~4 MB of candle data into the entry chunk,
 * which every visitor downloaded before the terminal could paint — even though
 * a session typically touches two or three of them.
 *
 * History is time-shifted at runtime so the most recent bar aligns to the
 * current period, making the demo feel "live" while every OHLC value remains
 * genuine market data (never synthetic). The demo feed (feed.ts) then streams
 * replayed real ticks forward from "now".
 */

const loaders = import.meta.glob<{ default: Candle[] }>("./data/*.json");

/** Resolved series, keyed "BTCUSD_1h". */
const cache = new Map<string, Candle[]>();
/** In-flight loads, so concurrent callers share one network/chunk request. */
const inflight = new Map<string, Promise<Candle[]>>();

function isUsableBar(bar: unknown): bar is Candle {
  if (!bar || typeof bar !== "object") return false;
  const c = bar as Partial<Candle>;
  return (
    Number.isFinite(c.time) &&
    Number.isFinite(c.open) &&
    Number.isFinite(c.high) &&
    Number.isFinite(c.low) &&
    Number.isFinite(c.close)
  );
}

function seriesKey(symbol: string, timeframe: string): string {
  return `${symbol}_${timeframe}`;
}

/**
 * Load one series, caching both the result and the in-flight promise. Missing
 * or corrupt bundles resolve to an empty series rather than rejecting — a
 * missing timeframe must not blank the terminal.
 */
export function loadSeries(symbol: string, timeframe: string): Promise<Candle[]> {
  const key = seriesKey(symbol, timeframe);
  const cached = cache.get(key);
  if (cached) return Promise.resolve(cached);

  const pending = inflight.get(key);
  if (pending) return pending;

  const loader = loaders[`./data/${key}.json`];
  if (!loader) {
    cache.set(key, []);
    return Promise.resolve([]);
  }

  const promise = loader()
    .then((mod) => {
      const bars = Array.isArray(mod.default) ? mod.default.filter(isUsableBar) : [];
      cache.set(key, bars);
      return bars;
    })
    .catch(() => {
      cache.set(key, []);
      return [] as Candle[];
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, promise);
  return promise;
}

/** Start of the current period (seconds) for a timeframe. */
function currentBucketSec(timeframe: string): number {
  return getCandleBucketTime(Date.now(), timeframe, "utc");
}

/**
 * Aggregate base bars up to a coarser interval (UTC buckets, calendar
 * months) — how demo serves intervals with no bundled series of their
 * own (2h, 45m, 1M, custom): derived from the finest bundled base
 * (1m when present) instead of returning a dead empty chart.
 */
export function aggregateCandles(bars: readonly Candle[], timeframe: string): Candle[] {
  const out: Candle[] = [];
  for (const bar of bars) {
    const bucket = getCandleBucketTime(bar.time * 1000, timeframe, "utc");
    const last = out[out.length - 1];
    if (last && last.time === bucket) {
      last.high = Math.max(last.high, bar.high);
      last.low = Math.min(last.low, bar.low);
      last.close = bar.close;
      last.volume = (last.volume ?? 0) + (bar.volume ?? 0);
    } else {
      out.push({ ...bar, time: bucket, volume: bar.volume ?? 0 });
    }
  }
  return out;
}

/** Bundled base series, finest first, usable for aggregation. */
const BASE_TIMEFRAMES = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"] as const;

async function loadAggregated(symbol: string, timeframe: string): Promise<Candle[]> {
  if (!isTimeframe(timeframe)) return [];
  for (const base of BASE_TIMEFRAMES) {
    if (compareIntervals(base, timeframe) >= 0) continue;
    // Only aggregate when the target is a whole multiple of the base
    // (months excepted: calendar buckets absorb any finer base).
    const multiple = intervalMs(timeframe) / intervalMs(base);
    if (!timeframe.endsWith("M") && Math.abs(multiple - Math.round(multiple)) > 1e-9) {
      continue;
    }
    const baseBars = await loadSeries(symbol, base);
    if (baseBars.length === 0) continue;
    const delta = shiftDelta(baseBars, base);
    const shifted = baseBars.map((c) => ({ ...c, time: c.time + delta }));
    return aggregateCandles(shifted, timeframe);
  }
  return [];
}

/** Per-(symbol,timeframe) time delta that maps the last real bar onto "now". */
function shiftDelta(bars: Candle[], timeframe: string): number {
  if (bars.length === 0) return 0;
  const lastReal = bars[bars.length - 1]!.time;
  return currentBucketSec(timeframe) - lastReal;
}

export interface HistoryRange {
  /** Inclusive lower bound in epoch milliseconds. */
  fromMs?: number;
  /** Exclusive upper bound in epoch milliseconds. */
  toMs?: number;
}

/**
 * Real history for a symbol/timeframe, shifted so the last bar is the current
 * period. `range` narrows to a window (used by the chart's scroll-back
 * pagination); `limit` keeps the most recent N bars of whatever remains.
 */
export async function getHistory(
  symbol: string,
  timeframe: string,
  limit?: number,
  range?: HistoryRange,
): Promise<Candle[]> {
  const raw = await loadSeries(symbol, timeframe);
  let bars: Candle[];
  if (raw.length > 0) {
    const delta = shiftDelta(raw, timeframe);
    bars = raw.map((c) => ({ ...c, time: c.time + delta }));
  } else {
    // No bundled series for this interval (2h / 1M / custom): derive
    // it from the finest bundled base so the picker has no dead rows.
    bars = await loadAggregated(symbol, timeframe);
    if (bars.length === 0) return [];
  }

  if (range) {
    const fromSec = range.fromMs != null ? Math.floor(range.fromMs / 1000) : null;
    const toSec = range.toMs != null ? Math.floor(range.toMs / 1000) : null;
    bars = bars.filter(
      (c) => (fromSec == null || c.time >= fromSec) && (toSec == null || c.time < toSec),
    );
  }

  if (limit != null && Number.isFinite(limit) && limit > 0 && limit < bars.length) {
    return bars.slice(-Math.floor(limit));
  }
  return bars;
}

/** Fine-grained close series (1m) the feed replays as ticks. Empty until loaded. */
export function getTickPrices(symbol: string): number[] {
  const bars = cache.get(seriesKey(symbol, "1m")) ?? [];
  return bars.map((c) => c.close).filter((price) => Number.isFinite(price) && price > 0);
}

/** Preload the 1m series the feed needs before it starts ticking. */
export async function primeTickPrices(symbols: readonly string[]): Promise<void> {
  await Promise.all(symbols.map((s) => loadSeries(s, "1m")));
}

/** Latest real close — seed price before the feed starts streaming. */
export function getSeedPrice(symbol: string): number {
  const prices = getTickPrices(symbol);
  return prices[prices.length - 1] ?? 0;
}
