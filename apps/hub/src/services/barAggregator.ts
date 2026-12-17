import type { SqliteStore, StoredCandle } from "../store/sqliteStore.ts";

export const TIMEFRAMES = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];
/**
 * Candle session alignment:
 * - `ny_close`: 17:00 America/New_York (4H/1D/1W, Sunday 17:00 NY week start) — Forex/Metals/Indices.
 * - `utc`: 00:00 UTC (4H/1D) with Sunday 00:00 UTC week start (MT5/Exness legacy).
 * - `crypto_utc`: 00:00 UTC (4H/1D) with Monday 00:00 UTC week start (Binance / TradingView Crypto 24/7).
 */
export type SessionAlignment = "ny_close" | "utc" | "crypto_utc";

const TF_SECONDS: Record<Timeframe, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
  "1w": 604800,
};

export interface TickData {
  symbol: string;
  bid: number;
  ask: number;
  timestamp: number; // epoch ms
}

export interface CandleUpdateEvent {
  type: "candle";
  symbol: string;
  timeframe: Timeframe;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  timestamp: number; // epoch seconds (matching Lightweight Charts / OpenCharts)
}

const nyOffsetFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  timeZoneName: "shortOffset",
});

// Cache NY-close shift (in seconds) per UTC hour bucket so tick processing stays O(1)
const nyShiftHourCache = new Map<number, number>();

/**
 * Returns the shift in seconds that maps 17:00 America/New_York to 00:00
 * (+7200 / GMT+2 during US EST winter; +10800 / GMT+3 during US EDT summer).
 * This matches OANDA, TradingView FX/Gold, and NY-close broker 4H/1D candles.
 */
export function getNyCloseShiftSec(utcSec: number): number {
  const hourBucket = Math.floor(utcSec / 3600);
  const cached = nyShiftHourCache.get(hourBucket);
  if (cached !== undefined) return cached;

  const parts = nyOffsetFormatter.formatToParts(new Date(hourBucket * 3600 * 1000));
  const tzPart = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT-5";
  const match = /GMT([+-])(\d+)(?::(\d+))?/i.exec(tzPart);
  let nyUtcOffsetSec = -5 * 3600;
  if (match) {
    const sign = match[1] === "-" ? -1 : 1;
    const hours = Number(match[2] || 0);
    const mins = Number(match[3] || 0);
    nyUtcOffsetSec = sign * (hours * 3600 + mins * 60);
  }
  // 17:00 NY -> 00:00 shifted time means +7h relative to NY local time:
  // EST (-5h) -> +2h (+7200s); EDT (-4h) -> +3h (+10800s)
  const shiftSec = 7 * 3600 + nyUtcOffsetSec;

  if (nyShiftHourCache.size > 4096) {
    nyShiftHourCache.clear();
  }
  nyShiftHourCache.set(hourBucket, shiftSec);
  return shiftSec;
}

export function bucketTimeSec(
  tsMs: number,
  tf: Timeframe,
  alignment: SessionAlignment = "utc",
): number {
  const sec = Math.floor(tsMs / 1000);
  if (alignment === "ny_close" && (tf === "4h" || tf === "1d" || tf === "1w")) {
    const shift = getNyCloseShiftSec(sec);
    if (tf === "1w") {
      // Forex week opens Sunday 17:00 NY (Monday 00:00 in NY+7h shifted time).
      // 1970-01-05 (Monday) is offset by 4 days from epoch Thursday (1970-01-01).
      const offset = 4 * 86400;
      const shiftedStart = Math.floor((sec + shift - offset) / 604800) * 604800 + offset;
      const startShift = getNyCloseShiftSec(shiftedStart - shift);
      return shiftedStart - startShift;
    }
    const step = TF_SECONDS[tf];
    const shiftedStart = Math.floor((sec + shift) / step) * step;
    const startShift = getNyCloseShiftSec(shiftedStart - shift);
    return shiftedStart - startShift;
  }

  if (tf === "1w") {
    // `crypto_utc` (Binance / TradingView Crypto) opens weekly candles on MONDAY 00:00 UTC
    // (1970-01-05 = offset 4 days from Thursday epoch).
    // Legacy MT5/Exness `utc` publishes PERIOD_W1 bars aligned to SUNDAY 00:00 UTC (offset 3 days).
    const offset = alignment === "crypto_utc" ? 4 * 86400 : 3 * 86400;
    return Math.floor((sec - offset) / 604800) * 604800 + offset;
  }
  const step = TF_SECONDS[tf];
  return Math.floor(sec / step) * step;
}

/**
 * Resample sorted 1h candles into higher timeframe candles (4h, 1d, 1w)
 * using the requested session alignment (e.g. NY 5pm close / OANDA alignment).
 */
export function resampleHourlyBars(
  hourlyBars: readonly StoredCandle[],
  targetTf: "4h" | "1d" | "1w",
  alignment: SessionAlignment,
): StoredCandle[] {
  if (hourlyBars.length === 0) return [];
  const sorted = [...hourlyBars].sort((a, b) => a.time - b.time);
  const buckets = new Map<number, StoredCandle>();

  for (const bar of sorted) {
    const t = bucketTimeSec(bar.time * 1000, targetTf, alignment);
    const cur = buckets.get(t);
    if (!cur) {
      buckets.set(t, {
        time: t,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
      });
    } else {
      if (bar.high > cur.high) cur.high = bar.high;
      if (bar.low < cur.low) cur.low = bar.low;
      cur.close = bar.close;
      cur.volume += bar.volume;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

/**
 * Check whether an incoming batch of higher-timeframe candles matches NY-close
 * boundaries (vs UTC+0 boundaries like Exness MT5).
 */
export function isNyCloseAlignedBatch(bars: readonly StoredCandle[], tf: "4h" | "1d" | "1w"): boolean {
  if (bars.length === 0) return false;
  const sample = bars.slice(-Math.min(bars.length, 20));
  let matched = 0;
  for (const b of sample) {
    if (bucketTimeSec(b.time * 1000, tf, "ny_close") === b.time) {
      matched++;
    }
  }
  return matched >= Math.ceil(sample.length * 0.8);
}

export class BarAggregator {
  private readonly active = new Map<string, StoredCandle>();
  private readonly latestQuotes = new Map<string, TickData>();
  private readonly symbolAlignments = new Map<string, SessionAlignment>();
  private readonly exchangeCandleSymbols = new Set<string>();
  private dirtyBars = new Map<string, { symbol: string; tf: Timeframe; bar: StoredCandle }>();
  private readonly flushTimer: NodeJS.Timeout;

  constructor(
    private readonly store: SqliteStore,
    private readonly alignment: SessionAlignment = "utc",
  ) {
    // Flush active bars every 2 seconds so SQLite stays durable without hammering disk on every tick
    this.flushTimer = setInterval(() => this.flush(), 2000);
    this.flushTimer.unref();
  }

  getAlignment(): SessionAlignment {
    return this.alignment;
  }

  /** Override session alignment for a specific symbol (e.g. `crypto_utc` for Binance 24/7 pairs). */
  setSymbolAlignment(symbol: string, alignment: SessionAlignment): void {
    this.symbolAlignments.set(symbol.toUpperCase(), alignment);
  }

  getSymbolAlignment(symbol: string): SessionAlignment {
    return this.symbolAlignments.get(symbol.toUpperCase()) ?? this.alignment;
  }

  /**
   * Mark a symbol whose OHLCV candles are driven directly by authoritative
   * exchange kline streams (e.g. Binance `@kline_1m`) so `@bookTicker` bid ticks
   * update live quotes/alerts without distorting exchange OHLCV highs/lows.
   */
  setExchangeCandleDriven(symbol: string, enabled = true): void {
    const sym = symbol.toUpperCase();
    if (enabled) this.exchangeCandleSymbols.add(sym);
    else this.exchangeCandleSymbols.delete(sym);
  }

  seedFromStore(symbols: readonly string[]): void {
    for (const rawSym of symbols) {
      const sym = rawSym.toUpperCase();
      const symAlignment = this.getSymbolAlignment(sym);
      if (symAlignment === "ny_close") {
        // Ensure 4h/1d bars are seeded from 1h bars if 4h/1d were cleared on alignment switch
        const hourly = this.store.getCandles(sym, "1h", { limit: 2000 });
        if (hourly.length > 0) {
          for (const targetTf of ["4h", "1d"] as const) {
            if (!this.store.getLatestCandle(sym, targetTf)) {
              const resampled = resampleHourlyBars(hourly, targetTf, "ny_close");
              if (resampled.length > 0) {
                this.store.upsertCandles(sym, targetTf, resampled);
              }
            }
          }
        }
      }
      // Always heal the current in-progress weekly bar from stored daily bars on startup
      // so a mid-week restart or omitted forming W1 bar from the upstream feed never
      // leaves 1w missing earlier days of the week.
      this.syncLatestWeeklyFromDaily(sym);
      for (const tf of TIMEFRAMES) {
        const latest = this.store.getLatestCandle(sym, tf);
        if (latest) {
          this.active.set(`${sym}:${tf}`, { ...latest });
        }
      }
    }
  }

  ingestHistory(symbol: string, tf: Timeframe, bars: readonly StoredCandle[]): CandleUpdateEvent | null {
    if (bars.length === 0) return null;
    const sym = symbol.toUpperCase();
    const symAlignment = this.getSymbolAlignment(sym);

    // In ny_close mode, ignore UTC-aligned broker 4h/1d history (e.g. Exness MT5)
    // so it never pollutes NY 5pm aligned candles resampled from 1h.
    // For 1w, Sunday 00:00 UTC covers the same Mon–Fri trading week as Sunday 17:00 NY,
    // so re-anchor each weekly bar's timestamp to Sunday 17:00 NY to preserve full multi-year history.
    let effectiveBars = bars;
    if (symAlignment === "ny_close") {
      if ((tf === "4h" || tf === "1d") && !isNyCloseAlignedBatch(bars, tf)) {
        return null;
      }
      if (tf === "1w" && !isNyCloseAlignedBatch(bars, "1w")) {
        effectiveBars = bars.map((b) => ({
          ...b,
          time: bucketTimeSec((b.time + 86400) * 1000, "1w", "ny_close"),
        }));
      }
    }

    const result = this.upsertAndMergeActive(sym, tf, effectiveBars);

    // When 1h history arrives in ny_close mode, derive authoritative NY-5pm 4h & 1d candles
    // from stored 1h bars so every feed (Exness, Deriv, cTrader, OANDA) renders identical 4H/1D open/close.
    if (symAlignment === "ny_close" && tf === "1h") {
      const allHourly = this.store.getCandles(sym, "1h", { limit: 2000 });
      if (allHourly.length > 0) {
        const h4 = resampleHourlyBars(allHourly, "4h", "ny_close");
        if (h4.length > 0) {
          this.upsertAndMergeActive(sym, "4h", h4);
        }
        const d1 = resampleHourlyBars(allHourly, "1d", "ny_close");
        if (d1.length > 0) {
          this.upsertAndMergeActive(sym, "1d", d1);
        }
      }
      this.syncLatestWeeklyFromDaily(sym);
    } else if (tf === "1d" || tf === "1w") {
      // Keep the forming weekly bar in sync with authoritative daily bars even if
      // the upstream broker omits the still-forming W1 candle from history responses.
      this.syncLatestWeeklyFromDaily(sym);
    }

    return result;
  }

  private syncLatestWeeklyFromDaily(sym: string): void {
    const symAlignment = this.getSymbolAlignment(sym);
    const recentDaily = this.store.getCandles(sym, "1d", { limit: 14 });
    const activeDaily = this.active.get(`${sym}:1d`);
    const combined = [...recentDaily];
    if (activeDaily) {
      const last = combined[combined.length - 1];
      if (!last || activeDaily.time > last.time) {
        combined.push(activeDaily);
      } else if (activeDaily.time === last.time) {
        combined[combined.length - 1] = activeDaily;
      }
    }
    if (combined.length === 0) return;

    const newestDaily = combined[combined.length - 1]!;
    const latestWeekTime = bucketTimeSec(newestDaily.time * 1000, "1w", symAlignment);
    const weekDailies = combined.filter(
      (b) => bucketTimeSec(b.time * 1000, "1w", symAlignment) === latestWeekTime,
    );
    if (weekDailies.length === 0) return;

    // Only synthesize the weekly bar when we know we have the opening day of the week
    // (either the first bar lands on the week start or we also have bars from the prior week).
    const hasWeekStart =
      weekDailies[0]!.time === latestWeekTime ||
      combined.some((b) => b.time < latestWeekTime);
    if (!hasWeekStart) return;

    let high = weekDailies[0]!.high;
    let low = weekDailies[0]!.low;
    let volume = 0;
    for (const d of weekDailies) {
      if (d.high > high) high = d.high;
      if (d.low < low) low = d.low;
      volume += d.volume;
    }

    const weekBar: StoredCandle = {
      time: latestWeekTime,
      open: weekDailies[0]!.open,
      high,
      low,
      close: weekDailies[weekDailies.length - 1]!.close,
      volume,
    };
    this.upsertAndMergeActive(sym, "1w", [weekBar]);
  }

  private upsertAndMergeActive(
    sym: string,
    tf: Timeframe,
    bars: readonly StoredCandle[],
  ): CandleUpdateEvent | null {
    this.store.upsertCandles(sym, tf, bars);
    const newest = bars[bars.length - 1];
    if (!newest) return null;

    const key = `${sym}:${tf}`;
    const cur = this.active.get(key);
    if (!cur || newest.time > cur.time) {
      this.active.set(key, { ...newest });
      this.dirtyBars.delete(key);
      return {
        type: "candle",
        symbol: sym,
        timeframe: tf,
        open: newest.open,
        high: newest.high,
        low: newest.low,
        close: newest.close,
        volume: newest.volume,
        timestamp: newest.time,
      };
    }

    if (newest.time === cur.time) {
      const nextHigh = Math.max(cur.high, newest.high, newest.open, cur.close);
      const nextLow = Math.min(cur.low, newest.low, newest.open, cur.close);
      const nextVolume = Math.max(cur.volume, newest.volume);
      const changed =
        cur.open !== newest.open ||
        nextHigh !== cur.high ||
        nextLow !== cur.low ||
        nextVolume !== cur.volume;

      // Always trust authoritative history open while preserving the latest live tick close
      cur.open = newest.open;
      cur.high = nextHigh;
      cur.low = nextLow;
      cur.volume = nextVolume;
      this.dirtyBars.set(key, { symbol: sym, tf, bar: { ...cur } });

      if (changed) {
        return {
          type: "candle",
          symbol: sym,
          timeframe: tf,
          open: cur.open,
          high: cur.high,
          low: cur.low,
          close: cur.close,
          volume: cur.volume,
          timestamp: cur.time,
        };
      }
    }

    return null;
  }

  /**
   * Apply an authoritative live 1m OHLCV bar from an exchange stream (e.g. Binance `@kline_1m`),
   * persisting closed bars immediately and rolling its exact trade highs/lows/close into 5m..1w.
   */
  onExchange1mBar(symbol: string, incoming: StoredCandle, isClosed = false): CandleUpdateEvent[] {
    const sym = symbol.toUpperCase();
    const symAlignment = this.getSymbolAlignment(sym);
    const updates: CandleUpdateEvent[] = [];

    // 1. Authoritative 1m bar — exact exchange open/high/low/close/volume
    const m1Key = `${sym}:1m`;
    const prevM1 = this.active.get(m1Key);
    if (prevM1 && incoming.time < prevM1.time) {
      return [];
    }
    const volDelta =
      prevM1 && prevM1.time === incoming.time
        ? Math.max(0, incoming.volume - prevM1.volume)
        : incoming.volume;

    if (prevM1 && prevM1.time < incoming.time) {
      this.store.upsertCandles(sym, "1m", [prevM1]);
    }
    const nextM1: StoredCandle = { ...incoming };
    this.active.set(m1Key, nextM1);
    if (isClosed) {
      this.store.upsertCandles(sym, "1m", [nextM1]);
      this.dirtyBars.delete(m1Key);
    } else {
      this.dirtyBars.set(m1Key, { symbol: sym, tf: "1m", bar: { ...nextM1 } });
    }
    updates.push({
      type: "candle",
      symbol: sym,
      timeframe: "1m",
      open: nextM1.open,
      high: nextM1.high,
      low: nextM1.low,
      close: nextM1.close,
      volume: nextM1.volume,
      timestamp: nextM1.time,
    });

    // 2. Roll exact exchange OHLCV into higher timeframes (5m..1w)
    for (const tf of TIMEFRAMES) {
      if (tf === "1m") continue;
      const barTime = bucketTimeSec(incoming.time * 1000, tf, symAlignment);
      const key = `${sym}:${tf}`;
      let bar = this.active.get(key);

      if (!bar || bar.time < barTime) {
        if (bar) {
          this.store.upsertCandles(sym, tf, [bar]);
        }
        bar = {
          time: barTime,
          open: incoming.open,
          high: incoming.high,
          low: incoming.low,
          close: incoming.close,
          volume: incoming.volume,
        };
        this.active.set(key, bar);
      } else if (bar.time === barTime) {
        if (incoming.high > bar.high) bar.high = incoming.high;
        if (incoming.low < bar.low) bar.low = incoming.low;
        bar.close = incoming.close;
        bar.volume += volDelta;
      } else {
        continue;
      }

      this.dirtyBars.set(key, { symbol: sym, tf, bar: { ...bar } });
      updates.push({
        type: "candle",
        symbol: sym,
        timeframe: tf,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
        timestamp: bar.time,
      });
    }

    return updates;
  }

  onTick(tick: TickData): CandleUpdateEvent[] {
    const sym = tick.symbol.toUpperCase();
    this.latestQuotes.set(sym, { ...tick, symbol: sym });

    // For exchange-kline-driven symbols (Binance), `@kline_1m` is the single
    // authoritative source of OHLCV bars so bookTicker bid ticks never introduce
    // spread artifacts or drift from TradingView/Binance candles.
    if (this.exchangeCandleSymbols.has(sym)) {
      return [];
    }

    const symAlignment = this.getSymbolAlignment(sym);
    // Forex/MT5/cTrader charts build OHLC bars from Bid price
    const price = tick.bid;
    const updates: CandleUpdateEvent[] = [];

    for (const tf of TIMEFRAMES) {
      const barTime = bucketTimeSec(tick.timestamp, tf, symAlignment);
      const key = `${sym}:${tf}`;
      let bar = this.active.get(key);

      if (!bar || bar.time < barTime) {
        // Persist completed previous bar immediately
        if (bar) {
          this.store.upsertCandles(sym, tf, [bar]);
        }
        bar = {
          time: barTime,
          open: price,
          high: price,
          low: price,
          close: price,
          volume: 1,
        };
        this.active.set(key, bar);
      } else if (bar.time === barTime) {
        if (price > bar.high) bar.high = price;
        if (price < bar.low) bar.low = price;
        bar.close = price;
        bar.volume += 1;
      } else {
        // Out-of-order stale tick; ignore for candle formation
        continue;
      }

      this.dirtyBars.set(key, { symbol: sym, tf, bar: { ...bar } });
      updates.push({
        type: "candle",
        symbol: sym,
        timeframe: tf,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
        timestamp: bar.time,
      });
    }

    return updates;
  }

  getActiveCandle(symbol: string, tf: Timeframe): StoredCandle | null {
    const bar = this.active.get(`${symbol.toUpperCase()}:${tf}`);
    return bar ? { ...bar } : null;
  }

  getQuote(symbol: string): TickData | null {
    const sym = symbol.toUpperCase();
    const q = this.latestQuotes.get(sym);
    if (q) return q;
    const latest = this.store.getLatestCandle(sym, "1m");
    if (!latest) return null;
    return {
      symbol: sym,
      bid: latest.close,
      ask: latest.close,
      timestamp: latest.time * 1000,
    };
  }

  getAllQuotes(): TickData[] {
    return Array.from(this.latestQuotes.values());
  }

  getTickHealth(symbols: readonly string[], staleAfterMs = 30_000): {
    lastTickAgeMs: number;
    staleCount: number;
    totalSymbols: number;
  } {
    const now = Date.now();
    let newestTs = 0;
    let staleCount = 0;
    for (const sym of symbols) {
      const q = this.latestQuotes.get(sym.toUpperCase());
      if (!q) {
        staleCount++;
        continue;
      }
      if (q.timestamp > newestTs) newestTs = q.timestamp;
      if (now - q.timestamp > staleAfterMs) staleCount++;
    }
    return {
      lastTickAgeMs: newestTs > 0 ? Math.max(0, now - newestTs) : -1,
      staleCount,
      totalSymbols: symbols.length,
    };
  }

  flush(): void {
    if (this.dirtyBars.size === 0) return;
    const pending = Array.from(this.dirtyBars.values());
    this.dirtyBars.clear();
    for (const item of pending) {
      this.store.upsertCandles(item.symbol, item.tf, [item.bar]);
    }
  }

  close(): void {
    clearInterval(this.flushTimer);
    this.flush();
  }
}
