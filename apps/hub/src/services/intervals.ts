/**
 * TradingView-style interval ids and candle bucket math.
 *
 * Shared contract with the web client:
 * - Interval id: `^(\d+)(m|h|d|w|M)$` — `m` = minutes, `M` = months.
 * - Valid caps: m 1..1440, h 1..48, d 1..90, w 1..52, M 1..60.
 * - The 8 base timeframes (1m/5m/15m/30m/1h/4h/1d/1w) are the only ones
 *   fetched from upstream bridges and persisted in SQLite. Every other
 *   valid interval is derived locally by resampling stored base bars
 *   (see `sourceCandidatesFor`) and aggregated live in memory only.
 * - Catalogue served to the UI: minutes 1,2,3,5,10,15,30,45; hours
 *   1,2,3,4,6,8,12; days 1,2,3; weeks 1,2; months 1,3,6,12 — plus any
 *   other custom interval within the caps above.
 *
 * Bucket alignment:
 * - Minutes are epoch-aligned.
 * - Hours/days/weeks follow the symbol's session alignment:
 *   `ny_close` anchors boundaries to 17:00 America/New_York via the
 *   shift math below (DST-correct, generalized from the original
 *   4h/1d/1w implementation — those outputs are unchanged);
 *   `crypto_utc`/`utc` anchor to 00:00 UTC, weeks starting
 *   Monday/Sunday respectively.
 * - Months are calendar months in alignment-shifted time: under
 *   `ny_close` a month starts 17:00 NY on the last day of the previous
 *   month; under `crypto_utc`/`utc` at 00:00 UTC on the 1st.
 *   Multi-month intervals group from January (3M = quarters, 6M =
 *   half-years, 12M = years; other counts group on the same
 *   epoch-anchored grid).
 */

/**
 * Candle session alignment:
 * - `ny_close`: 17:00 America/New_York (Sunday 17:00 NY week start) — Forex/Metals/Indices.
 * - `utc`: 00:00 UTC with Sunday 00:00 UTC week start (MT5/Exness legacy).
 * - `crypto_utc`: 00:00 UTC with Monday 00:00 UTC week start (Binance / TradingView Crypto 24/7).
 */
export type SessionAlignment = "ny_close" | "utc" | "crypto_utc";

/** Base timeframes: fetched upstream, persisted, always live-aggregated. */
export const BASE_TIMEFRAMES = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"] as const;
export type BaseTimeframe = (typeof BASE_TIMEFRAMES)[number];

const BASE_SET: ReadonlySet<string> = new Set(BASE_TIMEFRAMES);

export function isBaseTimeframe(tf: string): tf is BaseTimeframe {
  return BASE_SET.has(tf);
}

/** Interval ids offered in the UI catalogue (custom ids within caps also work). */
export const CATALOGUE_INTERVALS = [
  "1m", "2m", "3m", "5m", "10m", "15m", "30m", "45m",
  "1h", "2h", "3h", "4h", "6h", "8h", "12h",
  "1d", "2d", "3d",
  "1w", "2w",
  "1M", "3M", "6M", "12M",
] as const;

export type IntervalUnit = "m" | "h" | "d" | "w" | "M";

export interface ParsedInterval {
  /** Canonical id, e.g. "2h", "45m", "1M" (leading zeros stripped). */
  id: string;
  value: number;
  unit: IntervalUnit;
  /** Approximate bucket length in seconds (months use the mean month). */
  approxSeconds: number;
  isBase: boolean;
}

const UNIT_CAPS: Record<IntervalUnit, number> = {
  m: 1440,
  h: 48,
  d: 90,
  w: 52,
  M: 60,
};

const UNIT_SECONDS: Record<IntervalUnit, number> = {
  m: 60,
  h: 3600,
  d: 86400,
  w: 604800,
  // Mean Gregorian month: 365.25 / 12 days.
  M: 2_629_800,
};

const INTERVAL_RE = /^(\d+)(m|h|d|w|M)$/;

/** Parse + validate an interval id against the shared caps. Null when invalid. */
export function parseInterval(raw: unknown): ParsedInterval | null {
  if (typeof raw !== "string") return null;
  const match = INTERVAL_RE.exec(raw);
  if (!match) return null;
  const value = Number(match[1]);
  const unit = match[2] as IntervalUnit;
  if (!Number.isInteger(value) || value < 1 || value > UNIT_CAPS[unit]) return null;
  const id = `${value}${unit}`;
  return {
    id,
    value,
    unit,
    approxSeconds: value * UNIT_SECONDS[unit],
    isBase: BASE_SET.has(id),
  };
}

export function isValidInterval(raw: unknown): boolean {
  return parseInterval(raw) !== null;
}

/** Approximate bucket length in seconds; throws on an invalid interval id. */
export function intervalApproxSeconds(tf: string): number {
  const parsed = parseInterval(tf);
  if (!parsed) throw new RangeError(`Invalid interval: ${tf}`);
  return parsed.approxSeconds;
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

/**
 * Start (epoch seconds) of the bucket containing `tsMs` for interval `tf`
 * under the given session alignment.
 *
 * The original 8 base timeframes produce byte-identical results to the
 * pre-customization implementation (regression-tested): minutes and 1h
 * are epoch-aligned (the NY shift is a whole number of hours, so the
 * generalized shift math lands on the same 1h boundaries), 4h/1d/1w use
 * the exact original shift formulas.
 */
export function bucketTimeSec(
  tsMs: number,
  tf: string,
  alignment: SessionAlignment = "utc",
): number {
  const parsed = parseInterval(tf);
  if (!parsed) throw new RangeError(`Invalid interval: ${tf}`);
  const sec = Math.floor(tsMs / 1000);
  const { value, unit } = parsed;

  if (unit === "m") {
    const step = value * 60;
    return Math.floor(sec / step) * step;
  }

  if (unit === "M") {
    // Calendar months in alignment-shifted time. Under ny_close the
    // shifted clock reads 00:00 at 17:00 NY, so the shifted month start
    // maps back to 17:00 NY on the last day of the previous month.
    const shift = alignment === "ny_close" ? getNyCloseShiftSec(sec) : 0;
    const shifted = new Date((sec + shift) * 1000);
    const totalMonths = shifted.getUTCFullYear() * 12 + shifted.getUTCMonth();
    const groupStart = Math.floor(totalMonths / value) * value;
    const year = Math.floor(groupStart / 12);
    const month = groupStart % 12;
    const shiftedStart = Date.UTC(year, month, 1) / 1000;
    if (alignment !== "ny_close") return shiftedStart;
    // Evaluate the shift at (approximately) the bucket start so a DST
    // change inside the month cannot move the boundary. The estimate is
    // within 1h of the true start (17:00 NY), far from the 02:00 NY DST
    // transition, so the sampled offset is always the right one.
    const startShift = getNyCloseShiftSec(shiftedStart - shift);
    return shiftedStart - startShift;
  }

  if (unit === "w") {
    const step = value * 604800;
    if (alignment === "ny_close") {
      // Forex week opens Sunday 17:00 NY (Monday 00:00 in NY+7h shifted time).
      // 1970-01-05 (Monday) is offset by 4 days from epoch Thursday (1970-01-01).
      const offset = 4 * 86400;
      const shift = getNyCloseShiftSec(sec);
      const shiftedStart = Math.floor((sec + shift - offset) / step) * step + offset;
      const startShift = getNyCloseShiftSec(shiftedStart - shift);
      return shiftedStart - startShift;
    }
    // `crypto_utc` (Binance / TradingView Crypto) opens weekly candles on MONDAY 00:00 UTC
    // (1970-01-05 = offset 4 days from Thursday epoch).
    // Legacy MT5/Exness `utc` publishes PERIOD_W1 bars aligned to SUNDAY 00:00 UTC (offset 3 days).
    const offset = alignment === "crypto_utc" ? 4 * 86400 : 3 * 86400;
    return Math.floor((sec - offset) / step) * step + offset;
  }

  // Hours and days.
  const step = value * (unit === "h" ? 3600 : 86400);
  if (alignment === "ny_close") {
    // Generalized NY-close shift math: bucket boundaries sit on the
    // 17:00 NY-anchored grid (2h/3h/6h/12h/2d all start at NY-close
    // anchored boundaries; divisors of 24h repeat the same anchor daily).
    const shift = getNyCloseShiftSec(sec);
    const shiftedStart = Math.floor((sec + shift) / step) * step;
    const startShift = getNyCloseShiftSec(shiftedStart - shift);
    return shiftedStart - startShift;
  }
  return Math.floor(sec / step) * step;
}

/** Minimal OHLCV bar shape (structurally identical to StoredCandle). */
export interface IntervalBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/**
 * Resample sorted source bars into `targetTf` buckets under the given
 * session alignment. The source timeframe must divide the target (see
 * `sourceCandidatesFor`) so no source bar straddles a target boundary.
 */
export function resampleBars(
  bars: readonly IntervalBar[],
  targetTf: string,
  alignment: SessionAlignment,
): IntervalBar[] {
  if (bars.length === 0) return [];
  const sorted = [...bars].sort((a, b) => a.time - b.time);
  const buckets = new Map<number, IntervalBar>();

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
 * Ordered base-timeframe sources that exactly divide `tf`, most preferred
 * first. Derived candles are resampled from the first source that yields
 * enough bars; later entries are the deeper-history fallback chain.
 *
 * Preference rules:
 * - Sub-hour / non-hour-divisible minutes: 1m first (authoritative
 *   tick/exchange-built bars), then dividing minute bases by depth.
 * - Whole hours: 1h first (deepest exact intraday history), then 1d/4h
 *   when they divide the target, then 30m/1m.
 * - Days/weeks/months: 1d first, then 1w (weeks only — a weekly bar
 *   straddles month boundaries), 4h, 1h.
 * A base timeframe returns itself as its only source.
 */
export function sourceCandidatesFor(tf: string): BaseTimeframe[] {
  const parsed = parseInterval(tf);
  if (!parsed) return [];
  if (parsed.isBase) return [parsed.id as BaseTimeframe];
  const { value, unit } = parsed;

  const minuteDivisors = (minutes: number): BaseTimeframe[] =>
    ([30, 15, 5] as const)
      .filter((d) => minutes % d === 0)
      .map((d) => `${d}m` as BaseTimeframe);

  if (unit === "m") {
    // Whole-hour minute intervals (60m, 240m, 1440m) are epoch-aligned,
    // unlike their session-aligned h/d counterparts, so session-aligned
    // 4h/1d source bars would straddle their boundaries — epoch-aligned
    // sources only.
    if (value % 60 === 0) return hourCandidates(value / 60, true);
    return ["1m", ...minuteDivisors(value)];
  }
  if (unit === "h") return hourCandidates(value, false);
  if (unit === "d") return ["1d", "4h", "1h"];
  if (unit === "w") return ["1d", "1w", "4h", "1h"];
  // Months: 1w is excluded (weekly bars straddle month boundaries).
  return ["1d", "4h", "1h"];
}

function hourCandidates(hours: number, epochOnly: boolean): BaseTimeframe[] {
  const out: BaseTimeframe[] = ["1h"];
  if (!epochOnly && hours % 24 === 0) out.push("1d");
  if (!epochOnly && hours % 4 === 0) out.push("4h");
  out.push("30m", "1m");
  return out;
}

/**
 * The base timeframe to request from an upstream bridge for interval
 * `tf`: itself for base timeframes, the preferred resample source for
 * derived intervals, null for invalid ids. Bridges must never receive
 * a custom interval — derivation happens locally.
 */
export function upstreamTimeframeFor(tf: string): BaseTimeframe | null {
  const candidates = sourceCandidatesFor(tf);
  return candidates[0] ?? null;
}
