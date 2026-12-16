/**
 * Pure technical analysis math & fast timezone-aware session helpers for
 * Kandl Script custom indicators.
 *
 * Every TA series function returns an array aligned 1:1 with the input array
 * length (`null` during warmup or on invalid values) so scripts can index any
 * indicator series directly alongside `candles[i]`.
 */

import type { CandleOHLCV, DailyLevel, SessionRange, SessionWindow, TzParts } from "./types.ts";

export type NumericSeries = readonly (number | null | undefined)[];

function validLength(len: number, min = 1): number | null {
  if (!Number.isFinite(len)) return null;
  const floored = Math.floor(len);
  return floored >= min ? floored : null;
}

function isFiniteNum(v: number | null | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

// ── Technical Analysis Math ──────────────────────────────────────────────────

/** Simple Moving Average. */
export function sma(src: NumericSeries, len: number): Array<number | null> {
  const n = src.length;
  const out: Array<number | null> = new Array<number | null>(n).fill(null);
  const p = validLength(len);
  if (p === null || n < p) return out;

  let sum = 0;
  let validCount = 0;
  for (let i = 0; i < n; i++) {
    const add = src[i];
    if (isFiniteNum(add)) {
      sum += add;
      validCount++;
    }
    if (i >= p) {
      const rem = src[i - p];
      if (isFiniteNum(rem)) {
        sum -= rem;
        validCount--;
      }
    }
    if (i >= p - 1 && validCount === p) {
      out[i] = sum / p;
    }
  }
  return out;
}

/** Exponential Moving Average seeded with the first valid `len`-bar SMA. */
export function ema(src: NumericSeries, len: number): Array<number | null> {
  const n = src.length;
  const out: Array<number | null> = new Array<number | null>(n).fill(null);
  const p = validLength(len);
  if (p === null || n < p) return out;

  const alpha = 2 / (p + 1);
  let prev: number | null = null;
  let seedSum = 0;
  let seedCount = 0;

  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (!isFiniteNum(v)) {
      if (prev === null) {
        seedSum = 0;
        seedCount = 0;
      }
      continue;
    }
    if (prev === null) {
      seedSum += v;
      seedCount++;
      if (seedCount === p) {
        prev = seedSum / p;
        out[i] = prev;
      }
    } else {
      prev = v * alpha + prev * (1 - alpha);
      out[i] = prev;
    }
  }
  return out;
}

/** Wilder's Running / Smoothed Moving Average (TradingView `ta.rma`). */
export function rma(src: NumericSeries, len: number): Array<number | null> {
  const n = src.length;
  const out: Array<number | null> = new Array<number | null>(n).fill(null);
  const p = validLength(len);
  if (p === null || n < p) return out;

  const alpha = 1 / p;
  let prev: number | null = null;
  let seedSum = 0;
  let seedCount = 0;

  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (!isFiniteNum(v)) {
      if (prev === null) {
        seedSum = 0;
        seedCount = 0;
      }
      continue;
    }
    if (prev === null) {
      seedSum += v;
      seedCount++;
      if (seedCount === p) {
        prev = seedSum / p;
        out[i] = prev;
      }
    } else {
      prev = v * alpha + prev * (1 - alpha);
      out[i] = prev;
    }
  }
  return out;
}

/** Linearly Weighted Moving Average (most recent bar gets weight `len`). */
export function wma(src: NumericSeries, len: number): Array<number | null> {
  const n = src.length;
  const out: Array<number | null> = new Array<number | null>(n).fill(null);
  const p = validLength(len);
  if (p === null || n < p) return out;

  const denom = (p * (p + 1)) / 2;
  for (let i = p - 1; i < n; i++) {
    let weightedSum = 0;
    let valid = true;
    for (let j = 0; j < p; j++) {
      const v = src[i - j];
      if (!isFiniteNum(v)) {
        valid = false;
        break;
      }
      weightedSum += v * (p - j);
    }
    if (valid) out[i] = weightedSum / denom;
  }
  return out;
}

function rsiFromAvg(avgGain: number, avgLoss: number): number {
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

/** Wilder's Relative Strength Index (0..100). */
export function rsi(src: NumericSeries, len = 14): Array<number | null> {
  const n = src.length;
  const out: Array<number | null> = new Array<number | null>(n).fill(null);
  const p = validLength(len);
  if (p === null || n < p + 1) return out;

  const gains: Array<number | null> = new Array<number | null>(n).fill(null);
  const losses: Array<number | null> = new Array<number | null>(n).fill(null);
  for (let i = 1; i < n; i++) {
    const curr = src[i];
    const prev = src[i - 1];
    if (isFiniteNum(curr) && isFiniteNum(prev)) {
      const diff = curr - prev;
      gains[i] = diff > 0 ? diff : 0;
      losses[i] = diff < 0 ? -diff : 0;
    }
  }

  const avgGains = rma(gains, p);
  const avgLosses = rma(losses, p);
  for (let i = 0; i < n; i++) {
    const g = avgGains[i];
    const l = avgLosses[i];
    if (g != null && l != null) {
      out[i] = rsiFromAvg(g, l);
    }
  }
  return out;
}

/** Average True Range using Wilder's RMA smoothing. */
export function atr(candles: readonly CandleOHLCV[], len = 14): Array<number | null> {
  const n = candles.length;
  const out: Array<number | null> = new Array<number | null>(n).fill(null);
  const p = validLength(len);
  if (p === null || n < p) return out;

  const tr: number[] = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const c = candles[i]!;
    if (i === 0) {
      tr[i] = c.high - c.low;
    } else {
      const prevClose = candles[i - 1]!.close;
      tr[i] = Math.max(
        c.high - c.low,
        Math.abs(c.high - prevClose),
        Math.abs(c.low - prevClose),
      );
    }
  }
  return rma(tr, p);
}

/** Rolling population standard deviation over `len` bars (matches TradingView `ta.stdev`). */
export function stdev(src: NumericSeries, len: number): Array<number | null> {
  const n = src.length;
  const out: Array<number | null> = new Array<number | null>(n).fill(null);
  const p = validLength(len);
  if (p === null || n < p) return out;

  const means = sma(src, p);
  for (let i = p - 1; i < n; i++) {
    const mean = means[i];
    if (mean == null) continue;
    let sumSq = 0;
    let valid = true;
    for (let j = i - p + 1; j <= i; j++) {
      const v = src[j];
      if (!isFiniteNum(v)) {
        valid = false;
        break;
      }
      const d = v - mean;
      sumSq += d * d;
    }
    if (valid) out[i] = Math.sqrt(sumSq / p);
  }
  return out;
}

/** Rolling highest value over the last `len` bars (inclusive). */
export function highest(src: NumericSeries, len: number): Array<number | null> {
  const n = src.length;
  const out: Array<number | null> = new Array<number | null>(n).fill(null);
  const p = validLength(len);
  if (p === null || n < p) return out;

  for (let i = p - 1; i < n; i++) {
    let best = -Infinity;
    let valid = true;
    for (let j = i - p + 1; j <= i; j++) {
      const v = src[j];
      if (!isFiniteNum(v)) {
        valid = false;
        break;
      }
      if (v > best) best = v;
    }
    if (valid && Number.isFinite(best)) out[i] = best;
  }
  return out;
}

/** Rolling lowest value over the last `len` bars (inclusive). */
export function lowest(src: NumericSeries, len: number): Array<number | null> {
  const n = src.length;
  const out: Array<number | null> = new Array<number | null>(n).fill(null);
  const p = validLength(len);
  if (p === null || n < p) return out;

  for (let i = p - 1; i < n; i++) {
    let best = Infinity;
    let valid = true;
    for (let j = i - p + 1; j <= i; j++) {
      const v = src[j];
      if (!isFiniteNum(v)) {
        valid = false;
        break;
      }
      if (v < best) best = v;
    }
    if (valid && Number.isFinite(best)) out[i] = best;
  }
  return out;
}

/**
 * Session-anchored VWAP resetting at midnight in `tz` (defaults to `"UTC"`).
 * Falls back to equal bar weighting when a feed supplies 0 volume.
 */
export function vwap(candles: readonly CandleOHLCV[], tz = "UTC"): Array<number | null> {
  const n = candles.length;
  const out: Array<number | null> = new Array<number | null>(n).fill(null);
  if (n === 0) return out;

  let currentDate = "";
  let cumPV = 0;
  let cumVol = 0;
  let cumTP = 0;
  let barCount = 0;

  for (let i = 0; i < n; i++) {
    const c = candles[i]!;
    const dateKey = toTzParts(c.time, tz).dateKey;
    if (dateKey !== currentDate) {
      currentDate = dateKey;
      cumPV = 0;
      cumVol = 0;
      cumTP = 0;
      barCount = 0;
    }
    const typical = (c.high + c.low + c.close) / 3;
    const vol = Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0;
    cumPV += typical * vol;
    cumVol += vol;
    cumTP += typical;
    barCount++;

    out[i] = cumVol > 0 ? cumPV / cumVol : cumTP / barCount;
  }
  return out;
}

/**
 * True on bars where series `a` crosses strictly above series (or constant) `b`.
 * Aligned 1:1 with `a.length`.
 */
export function crossover(a: NumericSeries, b: NumericSeries | number): boolean[] {
  const n = a.length;
  const out = new Array<boolean>(n).fill(false);
  const bIsNum = typeof b === "number";
  for (let i = 1; i < n; i++) {
    const aPrev = a[i - 1];
    const aCurr = a[i];
    const bPrev = bIsNum ? b : b[i - 1];
    const bCurr = bIsNum ? b : b[i];
    if (isFiniteNum(aPrev) && isFiniteNum(aCurr) && isFiniteNum(bPrev) && isFiniteNum(bCurr)) {
      if (aPrev <= bPrev && aCurr > bCurr) out[i] = true;
    }
  }
  return out;
}

/**
 * True on bars where series `a` crosses strictly below series (or constant) `b`.
 * Aligned 1:1 with `a.length`.
 */
export function crossunder(a: NumericSeries, b: NumericSeries | number): boolean[] {
  const n = a.length;
  const out = new Array<boolean>(n).fill(false);
  const bIsNum = typeof b === "number";
  for (let i = 1; i < n; i++) {
    const aPrev = a[i - 1];
    const aCurr = a[i];
    const bPrev = bIsNum ? b : b[i - 1];
    const bCurr = bIsNum ? b : b[i];
    if (isFiniteNum(aPrev) && isFiniteNum(aCurr) && isFiniteNum(bPrev) && isFiniteNum(bCurr)) {
      if (aPrev >= bPrev && aCurr < bCurr) out[i] = true;
    }
  }
  return out;
}

// ── Timezone & Session Helpers ───────────────────────────────────────────────

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getTzFormatter(tz: string): Intl.DateTimeFormat {
  const key = tz.trim() || "UTC";
  const cached = formatterCache.get(key);
  if (cached) return cached;

  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: key,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    const utcCached = formatterCache.get("UTC");
    if (utcCached) return utcCached;
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatterCache.set("UTC", fmt);
    return fmt;
  }

  formatterCache.set(key, fmt);
  return fmt;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/**
 * Convert a Unix timestamp (seconds) into wall-clock parts in `tz`.
 * Uses a per-timezone cached `Intl.DateTimeFormat` for fast execution on
 * multi-thousand-bar series.
 */
export function toTzParts(unixSec: number, tz = "UTC"): TzParts {
  const fmt = getTzFormatter(tz);
  const parts = fmt.formatToParts(new Date(unixSec * 1000));

  let year = 1970;
  let month = 1;
  let day = 1;
  let weekday = 0;
  let hour = 0;
  let minute = 0;

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    switch (p.type) {
      case "year":
        year = Number(p.value);
        break;
      case "month":
        month = Number(p.value);
        break;
      case "day":
        day = Number(p.value);
        break;
      case "weekday":
        weekday = WEEKDAY_MAP[p.value] ?? 0;
        break;
      case "hour": {
        const h = Number(p.value);
        // Some runtimes emit "24" for midnight even with hourCycle: "h23".
        hour = h === 24 ? 0 : h;
        break;
      }
      case "minute":
        minute = Number(p.value);
        break;
    }
  }

  return {
    year,
    month,
    day,
    weekday,
    hour,
    minute,
    hhmm: `${pad2(hour)}:${pad2(minute)}`,
    dateKey: `${year}-${pad2(month)}-${pad2(day)}`,
  };
}

function parseClockToken(token: string, allow2400: boolean): number | null {
  const clean = token.trim();
  const match = /^(\d{1,2}):?(\d{2})$/.exec(clean);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || m < 0 || m > 59) return null;
  if (h === 24 && m === 0 && allow2400) return 1440;
  if (h < 0 || h > 23) return null;
  return h * 60 + m;
}

/**
 * Parse a session specification like `"07:30-11:00"`, `"20:00-00:00"`, or
 * `"2000-0000"` into minute-of-day bounds. Returns `null` if malformed.
 */
export function parseSessionWindow(spec: string): SessionWindow | null {
  if (typeof spec !== "string") return null;
  const parts = spec.split("-");
  if (parts.length !== 2) return null;

  const startMin = parseClockToken(parts[0]!, false);
  const endMin = parseClockToken(parts[1]!, true);
  if (startMin === null || endMin === null) return null;
  if (startMin === endMin) return null;

  const wrapsMidnight = endMin < startMin;
  return { startMin, endMin, wrapsMidnight };
}

function isMinuteInWindow(minOfDay: number, win: SessionWindow): boolean {
  if (win.wrapsMidnight) {
    return minOfDay >= win.startMin || minOfDay < win.endMin;
  }
  return minOfDay >= win.startMin && minOfDay < win.endMin;
}

/**
 * Test whether `unixSec` falls inside `[start, end)` of `sessionSpec` in `tz`.
 * Handles midnight-wrapping sessions such as Asia `"20:00-00:00"` or `"19:00-02:00"`.
 */
export function inSession(unixSec: number, sessionSpec: string, tz = "UTC"): boolean {
  const win = parseSessionWindow(sessionSpec);
  if (!win) return false;
  const p = toTzParts(unixSec, tz);
  return isMinuteInWindow(p.hour * 60 + p.minute, win);
}

function previousDateKey(year: number, month: number, day: number): string {
  const d = new Date(Date.UTC(year, month - 1, day - 1));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/**
 * Group candles belonging to each occurrence of `sessionSpec` in `tz`.
 *
 * Midnight-wrapping sessions (e.g. `"19:00-02:00"`) attribute post-midnight
 * bars to the calendar date on which the session started, so evening and early
 * morning bars merge cleanly into one box while separate days (even across
 * weekend gaps) never bleed together.
 */
export function sessionRanges(
  candles: readonly CandleOHLCV[],
  sessionSpec: string,
  tz = "UTC",
): SessionRange[] {
  const win = parseSessionWindow(sessionSpec);
  if (!win || candles.length === 0) return [];

  const ranges: SessionRange[] = [];
  let active: SessionRange | null = null;
  let activeKey: string | null = null;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    const p = toTzParts(c.time, tz);
    const min = p.hour * 60 + p.minute;

    if (!isMinuteInWindow(min, win)) {
      if (active) {
        ranges.push(active);
        active = null;
        activeKey = null;
      }
      continue;
    }

    const occKey =
      win.wrapsMidnight && min < win.endMin
        ? previousDateKey(p.year, p.month, p.day)
        : p.dateKey;

    if (active && activeKey === occKey) {
      active.endTime = c.time;
      if (c.high > active.high) active.high = c.high;
      if (c.low < active.low) active.low = c.low;
      active.close = c.close;
      active.mid = (active.high + active.low) / 2;
      active.endIndex = i;
    } else {
      if (active) ranges.push(active);
      activeKey = occKey;
      active = {
        startTime: c.time,
        endTime: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        mid: (c.high + c.low) / 2,
        startIndex: i,
        endIndex: i,
        dateKey: occKey,
        isActive: false,
      };
    }
  }

  if (active) {
    active.isActive = active.endIndex === candles.length - 1;
    ranges.push(active);
  }

  return ranges;
}

/**
 * Aggregate candles by trading day in `tz` with previous-day H/L/C carried
 * forward on every subsequent day (ideal for Midnight Open + PDH/PDL scripts).
 */
export function dailyLevels(candles: readonly CandleOHLCV[], tz = "UTC"): DailyLevel[] {
  if (candles.length === 0) return [];

  const days: DailyLevel[] = [];
  let current: DailyLevel | null = null;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    const dateKey = toTzParts(c.time, tz).dateKey;

    if (current && current.dateKey === dateKey) {
      current.endTime = c.time;
      if (c.high > current.high) current.high = c.high;
      if (c.low < current.low) current.low = c.low;
      current.close = c.close;
    } else {
      const prev = days.length > 0 ? days[days.length - 1]! : null;
      current = {
        dateKey,
        startTime: c.time,
        endTime: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        prevHigh: prev ? prev.high : null,
        prevLow: prev ? prev.low : null,
        prevClose: prev ? prev.close : null,
      };
      days.push(current);
    }
  }

  return days;
}
