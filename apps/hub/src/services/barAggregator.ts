import type { SqliteStore, StoredCandle } from "../store/sqliteStore.ts";

export const TIMEFRAMES = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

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

export function bucketTimeSec(tsMs: number, tf: Timeframe): number {
  const sec = Math.floor(tsMs / 1000);
  if (tf === "1w") {
    // Align weekly candles to SUNDAY 00:00 UTC — that is how MT5 (and Exness)
    // publishes PERIOD_W1 bars. The epoch (1970-01-01) was a Thursday, so
    // Sunday-aligned buckets are offset by 3 days from a plain 604800 floor.
    // Using Monday here made the aggregator open a second, tick-only weekly
    // bar next to the broker's real one (a tiny 4-point candle).
    const offset = 3 * 86400;
    return Math.floor((sec - offset) / 604800) * 604800 + offset;
  }
  const step = TF_SECONDS[tf];
  return Math.floor(sec / step) * step;
}

export class BarAggregator {
  private readonly active = new Map<string, StoredCandle>();
  private readonly latestQuotes = new Map<string, TickData>();
  private dirtyBars = new Map<string, { symbol: string; tf: Timeframe; bar: StoredCandle }>();
  private readonly flushTimer: NodeJS.Timeout;

  constructor(private readonly store: SqliteStore) {
    // Flush active bars every 2 seconds so SQLite stays durable without hammering disk on every tick
    this.flushTimer = setInterval(() => this.flush(), 2000);
    this.flushTimer.unref();
  }

  seedFromStore(symbols: readonly string[]): void {
    for (const sym of symbols) {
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

      // Always trust MT5's authoritative open while preserving the latest live tick close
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

  onTick(tick: TickData): CandleUpdateEvent[] {
    const sym = tick.symbol.toUpperCase();
    this.latestQuotes.set(sym, { ...tick, symbol: sym });

    // MT5 charts build OHLC bars from Bid price
    const price = tick.bid;
    const updates: CandleUpdateEvent[] = [];

    for (const tf of TIMEFRAMES) {
      const barTime = bucketTimeSec(tick.timestamp, tf);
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
