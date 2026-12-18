import { TIMEFRAMES, type Timeframe } from "../services/barAggregator.ts";
import type { StoredCandle } from "../store/sqliteStore.ts";

const TF_SEC: Record<Timeframe, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
  "1w": 604800,
};

/**
 * Per-symbol simulation parameters. `vol1m` is the 1-minute return standard
 * deviation (as a fraction of price); higher timeframes scale it by sqrt(tf).
 * These produce candles whose size, wick-to-body ratio and up/down mix look
 * like a real TradingView chart rather than a flat sine wave.
 */
interface SeedConfig {
  price: number;
  vol1m: number;
  spread: number;
  digits: number;
}

const SEED: Record<string, SeedConfig> = {
  XAUUSD: { price: 2650.0, vol1m: 0.0006, spread: 0.12, digits: 2 },
  XAGUSD: { price: 31.25, vol1m: 0.0009, spread: 0.015, digits: 3 },
  EURUSD: { price: 1.056, vol1m: 0.0002, spread: 0.00004, digits: 5 },
  GBPUSD: { price: 1.274, vol1m: 0.00025, spread: 0.00006, digits: 5 },
  EURJPY: { price: 159.4, vol1m: 0.00018, spread: 0.008, digits: 3 },
  GBPJPY: { price: 192.1, vol1m: 0.00022, spread: 0.012, digits: 3 },
};

const FALLBACK_SEED: SeedConfig = { price: 100, vol1m: 0.0004, spread: 0.02, digits: 4 };

/** Number of historical bars generated per timeframe (enough to scroll). */
const HISTORY_COUNT: Record<Timeframe, number> = {
  "1m": 500,
  "5m": 500,
  "15m": 400,
  "30m": 400,
  "1h": 300,
  "4h": 300,
  "1d": 200,
  "1w": 150,
};

const TICK_INTERVAL_MS = 750;

/** Standard normal sample via Box–Muller. */
function gauss(): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function round(v: number, digits: number): number {
  return Number(v.toFixed(digits));
}

/** Slow, wandering regime drift so the walk trends instead of staying dead flat. */
function driftAt(tSec: number, vol: number): number {
  return Math.sin(tSec / 3600 / 7) * vol * 0.5 + Math.cos(tSec / 3600 / 23) * vol * 0.35;
}

/**
 * Generate `count` bars for `tf`, walking BACKWARD from `anchorPrice` (so every
 * timeframe ends at the same current price — switching TFs never jumps), then
 * reversed into ascending time order. Continuity holds: each bar's open equals
 * the previous bar's close.
 */
function generateHistory(
  cfg: SeedConfig,
  tf: Timeframe,
  count: number,
  endTimeSec: number,
  anchorPrice: number,
): StoredCandle[] {
  const barSec = TF_SEC[tf];
  const vol = cfg.vol1m * Math.sqrt(barSec / 60);
  const bars: StoredCandle[] = [];

  let nextClose = anchorPrice;
  for (let i = 0; i < count; i++) {
    const t = endTimeSec - i * barSec;
    const ret = driftAt(t, vol) + gauss() * vol;
    const close = nextClose;
    const open = close / (1 + ret);
    const wick = Math.abs(anchorPrice * vol);
    const high = Math.max(open, close) + wick * (0.25 + Math.random() * 1.5);
    const low = Math.min(open, close) - wick * (0.25 + Math.random() * 1.5);
    bars.push({
      time: t,
      open: round(open, cfg.digits),
      high: round(high, cfg.digits),
      low: round(low, cfg.digits),
      close: round(close, cfg.digits),
      volume: 30 + Math.floor(Math.random() * 150),
    });
    nextClose = open;
  }

  bars.reverse();
  return bars;
}

/**
 * Optional offline simulator (`SIM_FALLBACK=1`) for UI verification when MT5
 * is not running. Never masquerades as live Exness data.
 * Seeds only the 8 base timeframes; custom intervals derive from those
 * bars + live sim ticks through the aggregator like any other feed.
 */
export class SimProvider {
  private timer: NodeJS.Timeout | null = null;
  private prices = new Map<string, number>();

  constructor(
    private readonly symbols: readonly string[],
    private readonly onBars: (symbol: string, tf: Timeframe, bars: StoredCandle[]) => void,
    private readonly onTick: (tick: { symbol: string; bid: number; ask: number; timestamp: number }) => void,
  ) {}

  start(): void {
    if (this.timer) return;
    const nowSec = Math.floor(Date.now() / 1000);

    for (const sym of this.symbols) {
      const cfg = SEED[sym] ?? FALLBACK_SEED;
      // Single anchor price per symbol keeps every timeframe aligned at the
      // right edge, and live ticks continue smoothly from it.
      this.prices.set(sym, cfg.price);

      for (const tf of TIMEFRAMES) {
        const count = HISTORY_COUNT[tf];
        const latestBucket = Math.floor(nowSec / TF_SEC[tf]) * TF_SEC[tf];
        const bars = generateHistory(cfg, tf, count, latestBucket, cfg.price);
        this.onBars(sym, tf, bars);
      }
    }

    this.timer = setInterval(() => {
      const ts = Date.now();
      for (const sym of this.symbols) {
        const cfg = SEED[sym] ?? FALLBACK_SEED;
        const prev = this.prices.get(sym) ?? cfg.price;
        // Per-tick volatility scaled to the 750ms interval so a full candle of
        // ticks accumulates the SAME range as its historical counterparts.
        const volTick = cfg.vol1m * Math.sqrt(TICK_INTERVAL_MS / 60_000);
        const move = gauss() * volTick;
        const bid = round(prev * (1 + move), cfg.digits);
        const ask = round(bid + cfg.spread, cfg.digits);
        this.prices.set(sym, bid);
        this.onTick({ symbol: sym, bid, ask, timestamp: ts });
      }
    }, TICK_INTERVAL_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
