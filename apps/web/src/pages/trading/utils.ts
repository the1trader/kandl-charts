import type { CandlestickData, Time } from "lightweight-charts";
import type { CandleData } from "../../lib/indicators.ts";
import { KNOWN_CURRENCIES } from "./constants.ts";
import type { Timeframe } from "./constants.ts";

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
    /^(US30|US500|US100|USTEC|USTECH100|SPX|NAS|DAX|GER|DE40|UK100|FRA40|FRANCE40|EU50|XTI|XBR|USOIL|UKOIL|WTI)/.test(n)
  ) {
    return 2;
  }
  if (/^(JP225|JAPAN225|HK50|HONGKONG50|AUS200|AUSTRALIA200)/.test(n)) {
    return 1;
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
  return !/(BTC|ETH|SOL|XRP|DOGE|US30|US500|SPX|NAS|DAX|GER|UK100|JP225)/.test(n);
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

/** Format seconds remaining as M:SS or H:MM:SS */
export function formatCountdown(totalSec: number): string {
  if (totalSec <= 0) return "0:00";
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = Math.floor(totalSec % 60);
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

/** Return the candle-bucket start (unix seconds) for a given timestamp */
export function getCandleBucketTime(
  timestampMs: number,
  tf: Timeframe,
  alignment: SessionAlignment = "utc",
): number {
  const sec = Math.floor(timestampMs / 1000);
  if (alignment === "ny_close" && (tf === "4h" || tf === "1d" || tf === "1w")) {
    const shift = getNyCloseShiftSec(sec);
    if (tf === "1w") {
      // Forex week opens Sunday 17:00 NY (Monday 00:00 in NY+7h shifted time).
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
    // `crypto_utc` (Binance / TradingView Crypto) opens weekly bars on MONDAY 00:00 UTC (offset 4 days).
    // Legacy MT5/Exness `utc` publishes PERIOD_W1 bars aligned to SUNDAY 00:00 UTC (offset 3 days).
    const offset = alignment === "crypto_utc" ? 4 * 86400 : 3 * 86400;
    return Math.floor((sec - offset) / 604800) * 604800 + offset;
  }
  const step = TF_SECONDS[tf];
  return Math.floor(sec / step) * step;
}

/** Return the close timestamp (unix ms) for a candle starting at `bucketStartSec`. */
export function getCandleCloseTimeMs(
  bucketStartSec: number,
  tf: Timeframe,
  alignment: SessionAlignment = "utc",
): number {
  const step = TF_SECONDS[tf];
  if (alignment === "ny_close" && (tf === "4h" || tf === "1d" || tf === "1w")) {
    const startShift = getNyCloseShiftSec(bucketStartSec);
    const nextShifted = bucketStartSec + startShift + step;
    const nextShift = getNyCloseShiftSec(nextShifted - startShift);
    return (nextShifted - nextShift) * 1000;
  }
  return (bucketStartSec + step) * 1000;
}

/**
 * Infer whether a loaded candle series uses NY-close (5pm NY) or UTC alignment
 * for higher timeframes (4h / 1d / 1w) so live ticks and countdowns always match
 * the actual bars on screen regardless of data source (Hub, Demo, Hyperliquid).
 */
export function detectSeriesAlignment(
  bars: ReadonlyArray<{ time: unknown }>,
  tf: Timeframe,
  fallback: SessionAlignment = "utc",
): SessionAlignment {
  if (tf !== "4h" && tf !== "1d" && tf !== "1w") return fallback;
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
  if (tf === "1w" && cryptoMatches > utcMatches && cryptoMatches > nyMatches && cryptoMatches >= threshold) {
    return "crypto_utc";
  }
  if (nyMatches > utcMatches && nyMatches >= threshold) return "ny_close";
  if (utcMatches > nyMatches && utcMatches >= threshold) return "utc";
  return fallback;
}
