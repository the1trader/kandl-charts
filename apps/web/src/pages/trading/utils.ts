import type { CandlestickData, Time } from "lightweight-charts";
import type { CandleData } from "../../lib/indicators.ts";
import { KNOWN_CURRENCIES } from "./constants.ts";
import type { Timeframe } from "./constants.ts";

/** Derive authoritative decimal precision from MT5 digits, tickSize, or symbol name */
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
  const symbolDecimals = _symbolNameDecimals(symbolName);
  if (symbolInfo?.tickSize) {
    const num = Number(symbolInfo.tickSize);
    if (Number.isFinite(num) && num > 0) {
      const fixed = num.toFixed(10).replace(/0+$/, "");
      const dot = fixed.indexOf(".");
      const tickDecimals = dot < 0 ? 0 : Math.min(8, fixed.length - dot - 1);
      return Math.max(tickDecimals, symbolDecimals, 2);
    }
  }
  return symbolDecimals;
}

function _symbolNameDecimals(symbolName?: string): number {
  if (!symbolName) return 5;
  const n = symbolName.toUpperCase();
  if (n.includes("JPY") || n.includes("XAU") || n.includes("GOLD") || n.includes("XAG") || n.includes("SILVER")) {
    return 3;
  }
  if (n.includes("BTC") || n.includes("ETH")) return 2;
  if (n.includes("US30") || n.includes("SPX") || n.includes("NAS") || n.includes("DAX")) return 2;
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

/** Return the candle-bucket start (unix seconds) for a given timestamp */
export function getCandleBucketTime(timestampMs: number, tf: Timeframe): number {
  const SEC = 1000;
  const intervals: Record<Timeframe, number> = {
    "1m": 60 * SEC,
    "5m": 5 * 60 * SEC,
    "15m": 15 * 60 * SEC,
    "30m": 30 * 60 * SEC,
    "1h": 60 * 60 * SEC,
    "4h": 4 * 60 * 60 * SEC,
    "1d": 24 * 60 * 60 * SEC,
    "1w": 7 * 24 * 60 * 60 * SEC,
  };
  const ms = intervals[tf];
  if (tf === "1w") {
    // MT5/Exness publish PERIOD_W1 bars aligned to SUNDAY 00:00 UTC. The epoch
    // was a Thursday, so Sunday-aligned weeks sit 3 days off a plain 7-day
    // floor; matching this keeps live ticks inside the broker's own weekly bar
    // instead of spawning a duplicate one.
    const week = ms;
    const offset = 3 * 86400 * SEC;
    return Math.floor((Math.floor((timestampMs - offset) / week) * week + offset) / SEC);
  }
  return Math.floor((Math.floor(timestampMs / ms) * ms) / 1000);
}
