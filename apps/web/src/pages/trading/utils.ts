import type { CandlestickData, Time } from "lightweight-charts";
import type { CandleData } from "../../lib/indicators.ts";
import { KNOWN_CURRENCIES } from "./constants.ts";
import { intervalMs, parseInterval, type Timeframe } from "./intervals.ts";

/** Derive authoritative decimal precision from broker/exchange digits, tickSize, or symbol name */
export function getPipDigits(
  symbolInfo?: { digits?: number; tickSize?: number | string },
  symbolName?: string,
): number {
  if (
    typeof symbolInfo?.digits === "number" &&
    Number.isFinite(symbolInfo.digits) &&
    symbolInfo.digits >= 0 &&
    symbolInfo.digits <= 8
  ) {
    return Math.round(symbolInfo.digits);
  }
  if (symbolInfo?.tickSize != null) {
    const num = Number(symbolInfo.tickSize);
    if (Number.isFinite(num) && num > 0) {
      const fixed = num.toFixed(10).replace(/0+$/, "");
      const dot = fixed.indexOf(".");
      const tickDecimals = dot < 0 ? 0 : Math.min(8, fixed.length - dot - 1);
      return tickDecimals;
    }
  }
  return _symbolNameDecimals(symbolName);
}

function _symbolNameDecimals(symbolName?: string): number {
  if (!symbolName) return 5;
  const n = symbolName.toUpperCase();
  if (n.includes("JPY") || n.includes("XAU") || n.includes("GOLD") || n.includes("XAG") || n.includes("SILVER")) {
    return n.includes("XAU") || n.includes("GOLD") ? 2 : 3;
  }
  if (
    /^(BTC|ETH|SOL|BNB|LTC|AVAX|LINK|BCH|AAVE|TAO|MKR)/.test(n) ||
    /^(US30|US500|US100|USTEC|USTECH100|US2000|SPX|NAS|DAX|GER|DE40|UK100|FRA40|FRANCE40|EU50|XTI|XBR|USOIL|UKOIL|WTI)/.test(n)
  ) {
    return 2;
  }
  if (/^(JP225|JAPAN225|HK50|HONGKONG50|AUS200|AUSTRALIA200)/.test(n)) {
    return 1;
  }
  if (/^(XNG|XCU)/.test(n)) {
    return 3;
  }
  if (/^(DOGE|TRX)/.test(n)) {
    return 5;
  }
  if (/^(XRP|ADA|SUI|TON|DOT|UNI|ATOM|ARB|OP|NEAR|APT|SEI|INJ|HBAR|FIL|XLM)/.test(n)) {
    return 4;
  }
  return 5;
}

/** Instruments quoted in pips (forex + metals). Crypto/indices spread is
 *  shown in price points — "638.2 pips" for a 6.38 BTC spread is nonsense. */
export function usesPipSpread(symbolName?: string): boolean {
  if (!symbolName) return true;
  const n = symbolName.toUpperCase();
  return !/(BTC|ETH|SOL|XRP|DOGE|US30|US500|US2000|SPX|NAS|DAX|GER|UK100|JP225|AUS200|FRA40|EU50|XTI|XBR|XNG|XCU)/.test(n);
}

/** Format spread in standard trader pips (e.g. 0.020 on 3-digit XAUUSD = "2.0", 0.00012 on 5-digit EURUSD = "1.2").
 *  Crypto/index symbols return the raw price difference instead. */
export function formatSpreadPips(
  bid: number,
  ask: number,
  symbolInfo?: { digits?: number; pipSize?: number; tickSize?: number | string },
  symbolName?: string,
): string {
  const diff = Math.max(0, ask - bid);
  const digits = getPipDigits(symbolInfo, symbolName);
  if (!symbolInfo?.pipSize && !usesPipSpread(symbolName)) {
    return diff.toFixed(Math.min(digits, 2));
  }
  const pipSize =
    symbolInfo?.pipSize && symbolInfo.pipSize > 0
      ? symbolInfo.pipSize
      : digits === 5 || digits === 3
        ? 10 ** -(digits - 1)
        : 10 ** -digits;
  return (diff / pipSize).toFixed(1);
}

/** Get the minMove for lightweight-charts priceFormat from pip digits */
export function getMinMove(pipDigits: number): number {
  return Number((1 / Math.pow(10, pipDigits)).toFixed(pipDigits + 1));
}

/** Parse timestamp to unix seconds */
export function toUnixSeconds(ts: number | string | Date): number {
  if (typeof ts === "number") return ts > 1e12 ? Math.floor(ts / 1000) : ts;
  return Math.floor(new Date(ts).getTime() / 1000);
}

/** Normalise a numeric timestamp to unix milliseconds (accepts seconds or ms) */
export function toUnixMs(ts: number): number {
  return ts > 1e12 ? ts : ts * 1000;
}

/** Convert candles for indicator lib, preserving real volume when provided */
export function toIndicatorCandles(
  candles: CandlestickData<Time>[],
  volumes?: Array<{ time: Time; value: number }>,
): CandleData[] {
  const volMap =
    volumes && volumes.length > 0
      ? new Map<number, number>(volumes.map((v) => [v.time as number, v.value]))
      : null;
  return candles.map((c) => {
    const t = c.time as number;
    return {
      time: t,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: volMap?.get(t) ?? 0,
    };
  });
}

/**
 * Format seconds remaining as M:SS, H:MM:SS, or — for weekly/monthly
 * bars — "Xd H:MM" (seconds are noise at that scale and the price-axis
 * badge is only as wide as the price scale).
 */
export function formatCountdown(totalSec: number): string {
  if (totalSec <= 0) return "0:00";
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = Math.floor(totalSec % 60);
  if (d > 0) return `${d}d ${h}:${String(m).padStart(2, "0")}`;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Extract currency codes from a symbol name */
export function extractCurrencies(symbol: string): string[] {
  const upper = symbol.toUpperCase().replace(/[^A-Z]/g, "");
  const found: string[] = [];
  for (const c of KNOWN_CURRENCIES) {
    if (upper.includes(c)) found.push(c);
  }
  if (found.length === 0 && upper.length >= 6) {
    found.push(upper.slice(0, 3), upper.slice(3, 6));
  }
  return [...new Set(found)];
}

export type SessionAlignment = "ny_close" | "utc" | "crypto_utc";

const nyOffsetFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  timeZoneName: "shortOffset",
});
const nyShiftHourCache = new Map<number, number>();

/**
 * Returns the shift in seconds that maps 17:00 America/New_York to 00:00
 * (+7200 / GMT+2 during US EST winter; +10800 / GMT+3 during US EDT summer).
 * Mirrors the Hub's BarAggregator so live ticks, countdowns, and 1D/1W dates
 * stay 100% aligned with NY-close (OANDA/TradingView) candles.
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
  const shiftSec = 7 * 3600 + nyUtcOffsetSec;

  if (nyShiftHourCache.size > 4096) {
    nyShiftHourCache.clear();
  }
  nyShiftHourCache.set(hourBucket, shiftSec);
  return shiftSec;
}

/**
 * Bucket math, generalized to any valid interval and consistent with
 * the hub aggregator:
 * - minutes: epoch-aligned (UTC) floor;
 * - hours/days/weeks under `ny_close`: anchored to 17:00 New York
 *   (the +7h-shifted clock where the NY close reads 00:00), so 2H/4H
 *   bars open on NY-close session boundaries, 1D is the forex day and
 *   1W opens Sunday 17:00 NY;
 * - weeks under `utc` open Sunday 00:00 UTC (legacy MT5/Exness),
 *   under `crypto_utc` Monday 00:00 UTC (Binance / TV Crypto);
 * - months are calendar months in alignment-shifted time (under
 *   ny_close a month starts 17:00 NY on the last day of the previous
 *   month; under utc/crypto_utc at 00:00 UTC on the 1st), n-month
 *   buckets anchored to January (3M = quarters, 12M = years).
 *   Mirrors the hub's bucketTimeSec exactly.
 */

function monthBucketStartSec(
  sec: number,
  count: number,
  alignment: SessionAlignment,
): number {
  const shift = alignment === "ny_close" ? getNyCloseShiftSec(sec) : 0;
  const shifted = new Date((sec + shift) * 1000);
  const totalMonths = shifted.getUTCFullYear() * 12 + shifted.getUTCMonth();
  const startMonths = Math.floor(totalMonths / count) * count;
  const year = Math.floor(startMonths / 12);
  const month = startMonths - year * 12;
  const shiftedStart = Date.UTC(year, month, 1) / 1000;
  if (alignment !== "ny_close") return shiftedStart;
  const startShift = getNyCloseShiftSec(shiftedStart - shift);
  return shiftedStart - startShift;
}

function addMonthsSec(
  bucketStartSec: number,
  count: number,
  alignment: SessionAlignment,
): number {
  const shift = alignment === "ny_close" ? getNyCloseShiftSec(bucketStartSec) : 0;
  const shifted = new Date((bucketStartSec + shift) * 1000);
  const nextShifted =
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + count, 1) / 1000;
  if (alignment !== "ny_close") return nextShifted;
  const nextShift = getNyCloseShiftSec(nextShifted - shift);
  return nextShifted - nextShift;
}

/** Return the candle-bucket start (unix seconds) for a given timestamp */
export function getCandleBucketTime(
  timestampMs: number,
  tf: Timeframe,
  alignment: SessionAlignment = "utc",
): number {
  const sec = Math.floor(timestampMs / 1000);
  const parsed = parseInterval(tf) ?? { id: "15m", count: 15, unit: "m" as const };
  if (parsed.unit === "M") return monthBucketStartSec(sec, parsed.count, alignment);
  const step = intervalMs(tf) / 1000;

  if (alignment === "ny_close" && parsed.unit !== "m") {
    const shift = getNyCloseShiftSec(sec);
    // Forex week opens Sunday 17:00 NY (Monday 00:00 in shifted time).
    const offset = parsed.unit === "w" ? 4 * 86400 : 0;
    const shiftedStart = Math.floor((sec + shift - offset) / step) * step + offset;
    const startShift = getNyCloseShiftSec(shiftedStart - shift);
    return shiftedStart - startShift;
  }

  if (parsed.unit === "w") {
    const offset = alignment === "crypto_utc" ? 4 * 86400 : 3 * 86400;
    return Math.floor((sec - offset) / step) * step + offset;
  }
  return Math.floor(sec / step) * step;
}

/** Return the close timestamp (unix ms) for a candle starting at `bucketStartSec`. */
export function getCandleCloseTimeMs(
  bucketStartSec: number,
  tf: Timeframe,
  alignment: SessionAlignment = "utc",
): number {
  const parsed = parseInterval(tf) ?? { id: "15m", count: 15, unit: "m" as const };
  if (parsed.unit === "M") return addMonthsSec(bucketStartSec, parsed.count, alignment) * 1000;
  const step = intervalMs(tf) / 1000;
  if (alignment === "ny_close" && parsed.unit !== "m") {
    const startShift = getNyCloseShiftSec(bucketStartSec);
    const nextShifted = bucketStartSec + startShift + step;
    const nextShift = getNyCloseShiftSec(nextShifted - startShift);
    return (nextShifted - nextShift) * 1000;
  }
  return (bucketStartSec + step) * 1000;
}

/**
 * Bar-close countdown text for the price-axis badge, status line, and
 * snapshot price tag — one helper so the three can never drift.
 *
 * Boundaries are the hub's bucket boundaries for the series alignment
 * (NY 17:00 close under `ny_close`, DST-correct; calendar period close
 * for W/M), so intraday counts to the forming bar's close, D to the
 * next NY 17:00, W/M to the period close, and it rolls to the next bar
 * the instant one closes.
 *
 * Returns null when the market is closed: bucket math alone happily
 * invents a phantom Saturday daily bar (Fri 17:00 NY → Sat 17:00 NY)
 * and counts down to it while the banner says "Market closed". There
 * is no forming bar to count to, so callers hide the countdown (the
 * banner already carries the opens-in time). Callers get `marketOpen`
 * from marketHours.isMarketOpenNow — the banner's own source.
 */
export function barCloseCountdownText(
  nowMs: number,
  tf: Timeframe,
  alignment: SessionAlignment,
  marketOpen: boolean,
): string | null {
  if (!marketOpen || !parseInterval(tf)) return null;
  const bucketStartSec = getCandleBucketTime(nowMs, tf, alignment);
  const closeMs = getCandleCloseTimeMs(bucketStartSec, tf, alignment);
  return formatCountdown(Math.max(0, (closeMs - nowMs) / 1000));
}

/**
 * Infer whether a loaded candle series uses NY-close (5pm NY) or UTC
 * alignment for hour/day/week intervals so live ticks and countdowns
 * always match the actual bars on screen regardless of data source
 * (Hub, Demo, Hyperliquid). Minutes have a single alignment, so the
 * fallback is returned untouched.
 */
export function detectSeriesAlignment(
  bars: ReadonlyArray<{ time: unknown }>,
  tf: Timeframe,
  fallback: SessionAlignment = "utc",
): SessionAlignment {
  const parsed = parseInterval(tf);
  if (!parsed || parsed.unit === "m") return fallback;
  if (bars.length === 0) return fallback;

  const sample = bars.slice(-Math.min(bars.length, 20));
  let nyMatches = 0;
  let utcMatches = 0;
  let cryptoMatches = 0;
  let numericCount = 0;
  for (const bar of sample) {
    if (typeof bar.time !== "number" || !Number.isFinite(bar.time)) continue;
    numericCount++;
    if (getCandleBucketTime(bar.time * 1000, tf, "ny_close") === bar.time) nyMatches++;
    if (getCandleBucketTime(bar.time * 1000, tf, "utc") === bar.time) utcMatches++;
    if (getCandleBucketTime(bar.time * 1000, tf, "crypto_utc") === bar.time) cryptoMatches++;
  }
  if (numericCount === 0) return fallback;
  const threshold = Math.ceil(numericCount * 0.6);
  if (parsed.unit === "w" && cryptoMatches > utcMatches && cryptoMatches > nyMatches && cryptoMatches >= threshold) {
    return "crypto_utc";
  }
  if (nyMatches > utcMatches && nyMatches >= threshold) return "ny_close";
  if (utcMatches > nyMatches && utcMatches >= threshold) return "utc";
  return fallback;
}
