import { getNyCloseShiftSec } from "./utils.ts";

/**
 * Single source of truth for "is this symbol's market open right now",
 * shared by the MarketClosedBanner and the bar-close countdown so the
 * two can never disagree (a ticking countdown under a "Market closed"
 * banner was the bug this module exists to prevent).
 *
 * Decision order (same as the banner has always used):
 * 1. Crypto trades 24/7 — always open.
 * 2. A fresh tick (< 3 min old) proves the market is open, whatever the
 *    schedule says (covers early Sunday reopen, schedule drift, symbols
 *    whose configured hours are stale). 3 minutes covers the ~5-minute
 *    XAUUSD/forex daily rollover gap only partially — during rollover
 *    the schedule below still says open, so no false "closed".
 * 3. Otherwise the schedule: the symbol's configured tradingHours
 *    windows when present, else the default forex week.
 *
 * Known limit (inherited from the banner): holidays are not in the
 * schedule, so a holiday closure with no ticks still reads "open"
 * until the weekend. The fresh-tick check cannot distinguish a holiday
 * from an illiquid-but-open symbol, so we do not guess.
 */
export const LIVE_TICK_GRACE_MS = 3 * 60_000;

export interface TradingHours {
  dayOfWeek: number;
  openTime: string;
  closeTime: string;
}

/** Minimal symbol shape the schedule logic reads (extra fields ignored). */
export interface MarketHoursSymbol {
  category?: string | null;
  tradingHours?: TradingHours[] | null;
  sessionTimezone?: string | null;
}

const DAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function getTimeInZone(date: Date, timezone: string): { day: number; time: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const day = DAY_MAP[parts.find((p) => p.type === "weekday")?.value ?? ""] ?? date.getUTCDay();
  const h = parts.find((p) => p.type === "hour")?.value?.padStart(2, "0") ?? "00";
  const m = parts.find((p) => p.type === "minute")?.value?.padStart(2, "0") ?? "00";
  return { day, time: `${h}:${m}` };
}

export function isInTradingWindow(
  windows: TradingHours[],
  tz: string,
  date: Date,
): boolean {
  const { day: currentDay, time: currentTime } = getTimeInZone(date, tz);
  for (const w of windows) {
    const crossesMidnight = w.closeTime <= w.openTime;
    if (crossesMidnight) {
      if (w.dayOfWeek === currentDay && currentTime >= w.openTime) return true;
      const prev = (currentDay + 6) % 7;
      if (w.dayOfWeek === prev && currentTime < w.closeTime) return true;
    } else {
      if (
        w.dayOfWeek === currentDay &&
        currentTime >= w.openTime &&
        (w.closeTime === "24:00" || currentTime < w.closeTime)
      )
        return true;
    }
  }
  return false;
}

/**
 * Default forex week, anchored to the NY close the hub buckets bars by:
 * opens Sunday 17:00 America/New_York, closes Friday 17:00 New York
 * (DST-correct via getNyCloseShiftSec — 22:00 UTC in winter, 21:00 UTC
 * in summer). In NY-close-shifted time (17:00 NY reads 00:00) that is
 * simply Monday 00:00 through Saturday 00:00, i.e. shifted Mon–Fri.
 *
 * This replaces the banner's old fixed Sun/Fri 22:00 UTC approximation,
 * which read "open" for the phantom hour after Friday's summer NY close
 * (21:00–22:00 UTC) and "closed" for the first live hour Sunday.
 */
export function isForexDefaultOpen(date: Date): boolean {
  const sec = Math.floor(date.getTime() / 1000);
  const shiftedDay = new Date((sec + getNyCloseShiftSec(sec)) * 1000).getUTCDay();
  return shiftedDay >= 1 && shiftedDay <= 5;
}

function symbolSchedule(symbol: MarketHoursSymbol | undefined): {
  windows: TradingHours[];
  tz: string;
} {
  const raw = (symbol ?? {}) as Record<string, unknown>;
  return {
    windows: (raw.tradingHours ?? []) as TradingHours[],
    tz: (raw.sessionTimezone as string | undefined) ?? "UTC",
  };
}

/** Schedule-only open check (no tick evidence). Crypto is always open. */
export function isMarketOpenBySchedule(
  symbol: MarketHoursSymbol | undefined,
  date: Date,
): boolean {
  if ((symbol?.category ?? "").toUpperCase() === "CRYPTO") return true;
  const { windows, tz } = symbolSchedule(symbol);
  return windows.length > 0 ? isInTradingWindow(windows, tz, date) : isForexDefaultOpen(date);
}

/**
 * Full open check: crypto, then fresh-tick evidence, then schedule.
 * `lastTickMs` is the symbol's latest tick time (ms epoch), if any.
 */
export function isMarketOpenNow(
  symbol: MarketHoursSymbol | undefined,
  nowMs: number,
  lastTickMs?: number | null,
): boolean {
  if ((symbol?.category ?? "").toUpperCase() === "CRYPTO") return true;
  if (lastTickMs != null && nowMs - lastTickMs < LIVE_TICK_GRACE_MS) return true;
  return isMarketOpenBySchedule(symbol, new Date(nowMs));
}

/** Milliseconds until the schedule next opens, or null (crypto / >7d). */
export function msUntilNextOpen(
  symbol: MarketHoursSymbol | undefined,
  now: Date,
): number | null {
  if ((symbol?.category ?? "").toUpperCase() === "CRYPTO") return null;
  const { windows, tz } = symbolSchedule(symbol);
  // Scan minute-by-minute up to 7 days ahead
  for (let m = 1; m <= 10080; m++) {
    const candidate = new Date(now.getTime() + m * 60_000);
    const open =
      windows.length > 0 ? isInTradingWindow(windows, tz, candidate) : isForexDefaultOpen(candidate);
    if (open) return m * 60_000;
  }
  return null;
}
