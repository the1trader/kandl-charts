import type { SqliteStore, StoredCandle } from "../store/sqliteStore.ts";
import {
  BASE_TIMEFRAMES,
  bucketTimeSec,
  intervalApproxSeconds,
  isBaseTimeframe,
  parseInterval,
  resampleBars,
  sourceCandidatesFor,
  type BaseTimeframe,
  type SessionAlignment,
} from "./intervals.ts";

export { bucketTimeSec, getNyCloseShiftSec, resampleBars } from "./intervals.ts";
export type { SessionAlignment } from "./intervals.ts";

/** Base timeframes: fetched upstream, persisted, always live-aggregated. */
export const TIMEFRAMES = BASE_TIMEFRAMES;
export type Timeframe = BaseTimeframe;

/**
 * Cap on simultaneously live-aggregated timeframes (8 base + derived).
 * Derived intervals register on demand (see `registerTimeframe`); when
 * the cap is hit the least-recently-registered derived timeframe is
 * evicted — base timeframes are never evicted.
 */
export const MAX_LIVE_TIMEFRAMES = 64;

export interface TickData {
  symbol: string;
  bid: number;
  ask: number;
  timestamp: number; // epoch ms
}

/**
 * Feed-integrity thresholds (security slice C). Deliberately conservative:
 * only clearly-broken data is dropped, real news spikes must survive.
 * - XAUUSD NFP/CPI moves are ~1-2% over seconds across many ticks; a single
 *   tick >10% from the last accepted mid is a decimal-shift/bad print, not
 *   a market move. Even then it is not eaten forever: 3 consecutive ticks
 *   confirming the new level (within 1%) accept it as a regime change
 *   (flash crash / gap), so a genuine repricing is delayed by 2 ticks.
 * - Crossed book (ask<bid) never occurs on spot FX/metals/crypto feeds.
 * - Spread >5% of mid: news-widened XAU spread is ~0.3% worst case.
 * - Future timestamp >120s: clock-skew allowance; a far-future tick would
 *   otherwise create a future bar and make every real tick "out of order"
 *   until wall-clock catches up (feed poisoning / DoS on candle formation).
 * - Replay/out-of-order: tick >2s older than last accepted tick is dropped
 *   (2s jitter allowance for multi-source interleaving).
 * - Jump check skipped after >1h silence (weekend/holiday gap reopen).
 */
export const TICK_MAX_JUMP_PCT = 0.1;
export const TICK_JUMP_CONFIRM_TICKS = 3;
export const TICK_MAX_SPREAD_PCT = 0.05;
export const TICK_MAX_FUTURE_MS = 120_000;
export const TICK_MAX_OUT_OF_ORDER_MS = 2_000;
export const TICK_JUMP_SILENCE_MS = 3_600_000;

export function isSaneBar(b: StoredCandle): boolean {
  return (
    Number.isFinite(b.time) && b.time > 0 &&
    [b.open, b.high, b.low, b.close].every((v) => Number.isFinite(v) && v > 0) &&
    b.high >= Math.max(b.open, b.close) &&
    b.low <= Math.min(b.open, b.close) &&
    b.high >= b.low &&
    Number.isFinite(b.volume) && b.volume >= 0
  );
}

export interface CandleUpdateEvent {
  type: "candle";
  symbol: string;
  /** Base timeframe or registered derived interval id (e.g. "2h", "1M"). */
  timeframe: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  timestamp: number; // epoch seconds (matching Lightweight Charts / OpenCharts)
}

/**
 * Resample sorted 1h candles into higher timeframe candles (4h, 1d, 1w)
 * using the requested session alignment (e.g. NY 5pm close / OANDA alignment).
 * Kept for compatibility; new code should use `resampleBars` (any interval).
 */
export function resampleHourlyBars(
  hourlyBars: readonly StoredCandle[],
  targetTf: "4h" | "1d" | "1w",
  alignment: SessionAlignment,
): StoredCandle[] {
  return resampleBars(hourlyBars, targetTf, alignment);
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
  private readonly pendingJump = new Map<string, { mid: number; count: number }>();
  private droppedTicks = 0;
  private readonly symbolAlignments = new Map<string, SessionAlignment>();
  private readonly exchangeCandleSymbols = new Set<string>();
  /**
   * Derived (non-base) intervals registered for live aggregation, in
   * least-to-most-recently-used order. Derived bars are NEVER persisted:
   * they are re-derived from stored base bars on demand, so a restart
   * loses nothing but the registration itself (the next /api/candles
   * request for the interval re-registers and re-seeds it). This keeps
   * the candles table free of derived rows that could drift from their
   * source bars.
   */
  private readonly derivedTimeframes: string[] = [];
  private liveTimeframesCache: string[] | null = null;
  private readonly knownSymbols = new Set<string>();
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

  /** All live-aggregated timeframes: the 8 base TFs + registered derived intervals. */
  getLiveTimeframes(): string[] {
    return [...this.liveTfs()];
  }

  private liveTfs(): readonly string[] {
    if (!this.liveTimeframesCache) {
      this.liveTimeframesCache = [...TIMEFRAMES, ...this.derivedTimeframes];
    }
    return this.liveTimeframesCache;
  }

  isLiveTimeframe(tf: string): boolean {
    return isBaseTimeframe(tf) || this.derivedTimeframes.includes(tf);
  }

  /**
   * Register a derived interval for live tick/exchange aggregation.
   * Called from /api/candles (and symbol subscribe) so the forming bar
   * streams over WS like a base timeframe. Seeds the active bar for
   * every known symbol from resampled stored bars so the first live
   * update continues the real bucket instead of starting mid-bucket.
   * Total live timeframes are capped at MAX_LIVE_TIMEFRAMES; the
   * least-recently-registered derived interval is evicted (base TFs
   * never are). Returns false only for an invalid interval id.
   */
  registerTimeframe(rawTf: string): boolean {
    const parsed = parseInterval(rawTf);
    if (!parsed) return false;
    if (parsed.isBase) return true;
    const tf = parsed.id;
    const existing = this.derivedTimeframes.indexOf(tf);
    if (existing >= 0) {
      // Touch: most-recently-used, so actively viewed intervals survive eviction.
      this.derivedTimeframes.splice(existing, 1);
      this.derivedTimeframes.push(tf);
      return true;
    }
    while (TIMEFRAMES.length + this.derivedTimeframes.length >= MAX_LIVE_TIMEFRAMES) {
      const evicted = this.derivedTimeframes.shift();
      if (!evicted) break;
      for (const key of Array.from(this.active.keys())) {
        if (key.endsWith(`:${evicted}`)) this.active.delete(key);
      }
    }
    this.derivedTimeframes.push(tf);
    this.liveTimeframesCache = null;
    for (const sym of this.knownSymbols) {
      this.seedDerivedActive(sym, tf);
    }
    return true;
  }

  /**
   * Derive candles for a non-base interval by resampling stored base
   * bars. Sources are tried in `sourceCandidatesFor` order: the first
   * source yielding at least `limit` bars wins; otherwise the source
   * yielding the most bars (deepest history) wins, so a shallow 1m
   * store falls back to e.g. 15m for 45m instead of truncating.
   * The active (forming) source bar is merged in before resampling so
   * the latest bucket is healed/current. `fromMs`/`toMs` mirror the
   * base /api/candles semantics (from inclusive, to exclusive, applied
   * to bucket start times).
   */
  getDerivedCandles(
    symbol: string,
    tf: string,
    opts: { limit: number; fromMs?: number; toMs?: number },
  ): StoredCandle[] {
    const sym = symbol.toUpperCase();
    const parsed = parseInterval(tf);
    if (!parsed || parsed.isBase) return [];
    const alignment = this.getSymbolAlignment(sym);
    const { limit, fromMs, toMs } = opts;
    // Fetch source bars from the start of the bucket containing fromMs
    // so the first returned bucket is computed from its full span, then
    // filter bucket starts to the requested window below.
    const fetchFromMs =
      fromMs != null ? bucketTimeSec(fromMs, parsed.id, alignment) * 1000 : undefined;
    const fromSec = fromMs != null ? Math.floor(fromMs / 1000) : null;
    const toSec = toMs != null ? Math.ceil(toMs / 1000) : null;

    let best: StoredCandle[] = [];
    for (const sourceTf of sourceCandidatesFor(parsed.id)) {
      const ratio = Math.max(
        1,
        Math.ceil(parsed.approxSeconds / intervalApproxSeconds(sourceTf)),
      );
      // Enough source bars for `limit` target buckets plus two buckets
      // of edge buffer; the store caps a single fetch at 10,000 rows.
      const sourceLimit = Math.min(10_000, limit * ratio + ratio * 2);
      const bars = this.store.getCandles(sym, sourceTf, {
        limit: sourceLimit,
        fromMs: fetchFromMs,
        toMs,
      });
      // Merge the forming source bar (it may be newer than the last
      // flushed row, or carry fresher OHLC for the same bucket).
      const activeSource = this.active.get(`${sym}:${sourceTf}`);
      if (activeSource) {
        const inWindow =
          (fetchFromMs == null || activeSource.time >= Math.floor(fetchFromMs / 1000)) &&
          (toSec == null || activeSource.time < toSec);
        if (inWindow) {
          const last = bars[bars.length - 1];
          if (last && last.time === activeSource.time) {
            bars[bars.length - 1] = { ...activeSource };
          } else if (!last || activeSource.time > last.time) {
            bars.push({ ...activeSource });
          }
        }
      }
      if (bars.length === 0) continue;
      const derived = resampleBars(bars, parsed.id, alignment).filter(
        (b) =>
          (fromSec == null || b.time >= fromSec) && (toSec == null || b.time < toSec),
      );
      if (derived.length >= limit) return derived.slice(-limit);
      if (derived.length > best.length) best = derived;
    }
    return best.slice(-limit);
  }

  /** Seed/refresh the active bar of a derived interval from stored bars. */
  private seedDerivedActive(sym: string, tf: string): void {
    const derived = this.getDerivedCandles(sym, tf, { limit: 1 });
    const latest = derived[derived.length - 1];
    if (!latest) return;
    const key = `${sym}:${tf}`;
    const cur = this.active.get(key);
    if (!cur || latest.time > cur.time) {
      this.active.set(key, { ...latest });
    } else if (latest.time === cur.time) {
      // Heal open/high/low/volume from source bars; keep the live close
      // if ticks have already moved it past the resampled value.
      cur.open = latest.open;
      cur.high = Math.max(cur.high, latest.high);
      cur.low = Math.min(cur.low, latest.low);
      cur.volume = Math.max(cur.volume, latest.volume);
    }
  }

  seedFromStore(symbols: readonly string[]): void {
    for (const rawSym of symbols) {
      const sym = rawSym.toUpperCase();
      this.knownSymbols.add(sym);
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
      // Registered derived intervals re-derive their forming bar from
      // stored base bars (they are never persisted themselves).
      for (const tf of this.derivedTimeframes) {
        this.seedDerivedActive(sym, tf);
      }
    }
  }

  ingestHistory(symbol: string, tf: Timeframe, barsIn: readonly StoredCandle[]): CandleUpdateEvent | null {
    const bars = barsIn.filter(isSaneBar);
    if (bars.length === 0) return null;
    const sym = symbol.toUpperCase();
    this.knownSymbols.add(sym);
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

    // Heal registered derived intervals whose preferred source just
    // received history (e.g. a 1h backfill completing the forming 2h
    // bucket's open/high/low after registration seeded it partially).
    for (const derivedTf of this.derivedTimeframes) {
      if (sourceCandidatesFor(derivedTf)[0] === tf) {
        this.seedDerivedActive(sym, derivedTf);
      }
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
    if (!isSaneBar(incoming)) return [];
    const sym = symbol.toUpperCase();
    this.knownSymbols.add(sym);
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

    // 2. Roll exact exchange OHLCV into higher timeframes (5m..1w + registered derived)
    for (const tf of this.liveTfs()) {
      if (tf === "1m") continue;
      const barTime = bucketTimeSec(incoming.time * 1000, tf, symAlignment);
      const key = `${sym}:${tf}`;
      let bar = this.active.get(key);

      if (!bar || bar.time < barTime) {
        // Derived bars are never persisted (re-derived from base bars).
        if (bar && isBaseTimeframe(tf)) {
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

      if (isBaseTimeframe(tf)) {
        this.dirtyBars.set(key, { symbol: sym, tf, bar: { ...bar } });
      }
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

  /** Count of ticks dropped by the integrity filter (health/diagnostics). */
  getDroppedTickCount(): number {
    return this.droppedTicks;
  }

  private dropTick(sym: string, reason: string, tick: TickData): CandleUpdateEvent[] {
    this.droppedTicks++;
    if (this.droppedTicks <= 20 || this.droppedTicks % 100 === 0) {
      console.warn(
        `[BarAggregator] dropped tick ${sym} (${reason}) bid=${tick.bid} ask=${tick.ask} ts=${tick.timestamp} total=${this.droppedTicks}`,
      );
    }
    return [];
  }

  onTick(tick: TickData): CandleUpdateEvent[] {
    const sym = tick.symbol.toUpperCase();
    const now = Date.now();
    if (
      !Number.isFinite(tick.bid) || !Number.isFinite(tick.ask) ||
      tick.bid <= 0 || tick.ask <= 0 || !Number.isFinite(tick.timestamp) || tick.timestamp <= 0
    ) {
      return this.dropTick(sym, "non-finite/non-positive", tick);
    }
    if (tick.ask < tick.bid) return this.dropTick(sym, "crossed book", tick);
    const mid = (tick.bid + tick.ask) / 2;
    if ((tick.ask - tick.bid) / mid > TICK_MAX_SPREAD_PCT) {
      return this.dropTick(sym, "absurd spread", tick);
    }
    if (tick.timestamp > now + TICK_MAX_FUTURE_MS) {
      return this.dropTick(sym, "future timestamp", tick);
    }
    const prev = this.latestQuotes.get(sym);
    if (prev) {
      if (tick.timestamp < prev.timestamp - TICK_MAX_OUT_OF_ORDER_MS) {
        return this.dropTick(sym, "replay/out-of-order", tick);
      }
      const prevMid = (prev.bid + prev.ask) / 2;
      const silentMs = tick.timestamp - prev.timestamp;
      if (
        prevMid > 0 && silentMs <= TICK_JUMP_SILENCE_MS &&
        Math.abs(mid - prevMid) / prevMid > TICK_MAX_JUMP_PCT
      ) {
        const pending = this.pendingJump.get(sym);
        if (pending && Math.abs(mid - pending.mid) / pending.mid <= 0.01) {
          pending.count++;
          pending.mid = mid;
          if (pending.count < TICK_JUMP_CONFIRM_TICKS) {
            return this.dropTick(sym, "jump unconfirmed", tick);
          }
          this.pendingJump.delete(sym); // confirmed regime change: accept
        } else {
          this.pendingJump.set(sym, { mid, count: 1 });
          return this.dropTick(sym, "jump unconfirmed", tick);
        }
      } else {
        this.pendingJump.delete(sym);
      }
    }
    this.knownSymbols.add(sym);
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

    for (const tf of this.liveTfs()) {
      const barTime = bucketTimeSec(tick.timestamp, tf, symAlignment);
      const key = `${sym}:${tf}`;
      let bar = this.active.get(key);

      if (!bar || bar.time < barTime) {
        // Persist completed previous bar immediately (base TFs only;
        // derived bars are re-derived from base bars, never stored).
        if (bar && isBaseTimeframe(tf)) {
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

      if (isBaseTimeframe(tf)) {
        this.dirtyBars.set(key, { symbol: sym, tf, bar: { ...bar } });
      }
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

  getActiveCandle(symbol: string, tf: string): StoredCandle | null {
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
