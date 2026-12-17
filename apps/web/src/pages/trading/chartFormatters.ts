import { type TickMarkType, type Time } from "lightweight-charts";
import type {
  ChartStyle,
  DateFormatPref,
  TimeFormatPref,
} from "../../hooks/useChartPreferences.ts";
import { toHeikinAshi } from "../../lib/heikinAshi.ts";
import { getNyCloseShiftSec } from "./utils.ts";

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const VOLUME_ROLLING_WINDOW = 20;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return max;
  return Math.min(max, Math.max(min, value));
}

/**
 * Converts a hex color (`#rgb`, `#rrggbb`, `#rrggbbaa`) or `rgb(...)`/`rgba(...)`
 * string into an `rgba(r, g, b, a)` color using `opacityPct` (clamped to `0..100`).
 */
export function hexWithOpacity(hex: string, opacityPct: number): string {
  const trimmed = hex.trim();
  if (!trimmed) return hex;

  const pct = clamp(opacityPct, 0, 100);
  const alpha = Math.round((pct / 100) * 1000) / 1000;

  const rgbMatch = trimmed.match(
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i,
  );
  if (rgbMatch) {
    const r = clamp(Number(rgbMatch[1]), 0, 255);
    const g = clamp(Number(rgbMatch[2]), 0, 255);
    const b = clamp(Number(rgbMatch[3]), 0, 255);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  const raw = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  let r: number;
  let g: number;
  let b: number;

  if (/^[0-9a-f]{3}$/i.test(raw)) {
    r = parseInt(raw[0]! + raw[0]!, 16);
    g = parseInt(raw[1]! + raw[1]!, 16);
    b = parseInt(raw[2]! + raw[2]!, 16);
  } else if (/^[0-9a-f]{6}$/i.test(raw) || /^[0-9a-f]{8}$/i.test(raw)) {
    r = parseInt(raw.slice(0, 2), 16);
    g = parseInt(raw.slice(2, 4), 16);
    b = parseInt(raw.slice(4, 6), 16);
  } else {
    return hex;
  }

  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ── Time & tick-mark formatters ───────────────────────────────────────────────

interface ExtractedDateParts {
  year: string;
  yy: string;
  month: string;
  monthName: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
  dayPeriod: string;
}

function resolveTimeZone(timezone: string): string | undefined {
  if (!timezone || timezone === "local") return undefined;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(0);
    return timezone;
  } catch {
    return undefined;
  }
}

function toDateFromTime(time: Time | number): { date: Date; dateOnly: boolean } | null {
  if (typeof time === "number") {
    if (!Number.isFinite(time)) return null;
    return { date: new Date(time * 1000), dateOnly: false };
  }
  if (typeof time === "string") {
    const parsed = new Date(time);
    if (Number.isNaN(parsed.getTime())) return null;
    return { date: parsed, dateOnly: !time.includes("T") && !time.includes(":") };
  }
  if (typeof time === "object" && time !== null && "year" in time) {
    return {
      date: new Date(Date.UTC(time.year, time.month - 1, time.day)),
      dateOnly: true,
    };
  }
  return null;
}

function extractParts(
  formatter: Intl.DateTimeFormat,
  date: Date,
): ExtractedDateParts {
  const parts = formatter.formatToParts(date);
  let year = "1970";
  let month = "01";
  let day = "01";
  let hour = "00";
  let minute = "00";
  let second = "00";
  let dayPeriod = "";

  for (const part of parts) {
    if (part.type === "year") year = part.value;
    else if (part.type === "month") month = part.value.padStart(2, "0");
    else if (part.type === "day") day = part.value.padStart(2, "0");
    else if (part.type === "hour") hour = part.value.padStart(2, "0");
    else if (part.type === "minute") minute = part.value.padStart(2, "0");
    else if (part.type === "second") second = part.value.padStart(2, "0");
    else if (part.type === "dayPeriod") dayPeriod = part.value.toUpperCase();
  }

  // Some runtimes emit "24" for midnight even with h23; normalize to "00".
  if (hour === "24") hour = "00";

  const monthIdx = clamp(Number(month) - 1, 0, 11);
  return {
    year,
    yy: year.slice(-2),
    month,
    monthName: SHORT_MONTHS[monthIdx] ?? "Jan",
    day,
    hour,
    minute,
    second,
    dayPeriod,
  };
}

function formatDatePart(p: ExtractedDateParts, dateFormat: DateFormatPref): string {
  switch (dateFormat) {
    case "yyyy-MM-dd":
      return `${p.year}-${p.month}-${p.day}`;
    case "MM/dd/yyyy":
      return `${p.month}/${p.day}/${p.year}`;
    case "dd/MM/yyyy":
      return `${p.day}/${p.month}/${p.year}`;
    case "dd MMM yy":
    default:
      return `${p.day} ${p.monthName} ${p.yy}`;
  }
}

function formatDayTickPart(p: ExtractedDateParts, dateFormat: DateFormatPref): string {
  switch (dateFormat) {
    case "yyyy-MM-dd":
      return `${p.month}-${p.day}`;
    case "MM/dd/yyyy":
      return `${p.month}/${p.day}`;
    case "dd/MM/yyyy":
      return `${p.day}/${p.month}`;
    case "dd MMM yy":
    default:
      return `${Number(p.day)} ${p.monthName}`;
  }
}

function formatClockPart(
  p: ExtractedDateParts,
  timeFormat: TimeFormatPref,
  withSeconds: boolean,
): string {
  if (timeFormat === "12h") {
    const h12 = Number(p.hour) || 12;
    const base = withSeconds ? `${h12}:${p.minute}:${p.second}` : `${h12}:${p.minute}`;
    return p.dayPeriod ? `${base} ${p.dayPeriod}` : base;
  }
  return withSeconds ? `${p.hour}:${p.minute}:${p.second}` : `${p.hour}:${p.minute}`;
}

export interface ChartTimeFormatters {
  timeFormatter: (time: Time | number) => string;
  tickMarkFormatter: (time: Time | number, tickMarkType: TickMarkType, locale?: string) => string;
}

export interface ChartTimeFormatterOptions {
  /** Omit HH:mm on crosshair and time-axis labels (used on 1D and 1W charts). */
  hideTime?: boolean;
  /**
   * Shift NY-close daily/weekly timestamps (22:00 UTC winter / 21:00 UTC summer)
   * to their canonical Forex trading session date (Mon–Fri) before formatting.
   */
  nyCloseDateShift?: boolean;
}

/**
 * Builds deterministic crosshair (`timeFormatter`) and time-axis (`tickMarkFormatter`)
 * formatters honoring timezone (including `"local"`), 12h/24h clock, and date format.
 */
export function buildTimeFormatters(
  timezone: string,
  timeFormat: TimeFormatPref,
  dateFormat: DateFormatPref,
  opts?: ChartTimeFormatterOptions,
): ChartTimeFormatters {
  const hideTime = Boolean(opts?.hideTime);
  const nyCloseDateShift = Boolean(opts?.nyCloseDateShift);
  const tz = nyCloseDateShift ? "UTC" : resolveTimeZone(timezone);
  const intl = new Intl.DateTimeFormat("en-US", {
    ...(tz ? { timeZone: tz } : {}),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: timeFormat === "12h" ? "h12" : "h23",
  });

  const resolveDisplayDate = (time: Time | number): { date: Date; dateOnly: boolean } | null => {
    const resolved = toDateFromTime(time);
    if (!resolved) return null;
    if (nyCloseDateShift && !resolved.dateOnly) {
      const sec = Math.floor(resolved.date.getTime() / 1000);
      const shiftedSec = sec + getNyCloseShiftSec(sec);
      return { date: new Date(shiftedSec * 1000), dateOnly: true };
    }
    return resolved;
  };

  const timeFormatter = (time: Time | number): string => {
    const resolved = resolveDisplayDate(time);
    if (!resolved) return "";
    const parts = extractParts(intl, resolved.date);
    const dateStr = formatDatePart(parts, dateFormat);
    if (resolved.dateOnly || hideTime) return dateStr;
    return `${dateStr} ${formatClockPart(parts, timeFormat, false)}`;
  };

  const tickMarkFormatter = (
    time: Time | number,
    tickMarkType: TickMarkType,
    _locale?: string,
  ): string => {
    const resolved = resolveDisplayDate(time);
    if (!resolved) return "";
    const parts = extractParts(intl, resolved.date);

    // TickMarkType numeric enum values: Year=0, Month=1, DayOfMonth=2, Time=3, TimeWithSeconds=4
    switch (tickMarkType) {
      case 0:
        return parts.year;
      case 1:
        return parts.monthName;
      case 2:
        return formatDayTickPart(parts, dateFormat);
      case 4:
        return hideTime ? formatDayTickPart(parts, dateFormat) : formatClockPart(parts, timeFormat, true);
      case 3:
      default:
        return hideTime ? formatDayTickPart(parts, dateFormat) : formatClockPart(parts, timeFormat, false);
    }
  };

  return { timeFormatter, tickMarkFormatter };
}

// ── Candle style transformation ───────────────────────────────────────────────

export interface ChartCandleInput<TTime = Time> {
  time: TTime;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface StyledCandle<TTime = Time> extends ChartCandleInput<TTime> {
  color?: string;
  borderColor?: string;
  wickColor?: string;
}

export interface CandleTransformOptions {
  upColor: string;
  downColor: string;
  borderUpColor: string;
  borderDownColor: string;
  wickUpColor: string;
  wickDownColor: string;
  hollowBg: string;
  colorBarsByPrevClose: boolean;
  candleOpacity: number;
  volumes?: readonly number[];
}

function rollingAverageVolume(volumes: readonly number[], index: number): number {
  const start = Math.max(0, index - VOLUME_ROLLING_WINDOW + 1);
  let sum = 0;
  let count = 0;
  for (let j = start; j <= index; j++) {
    const v = volumes[j];
    if (v != null && Number.isFinite(v) && v >= 0) {
      sum += v;
      count += 1;
    }
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Transforms OHLC candles for specialized chart styles (`heikin-ashi`, `hollow`,
 * `volume-candles`) and visual modifiers (`colorBarsByPrevClose`, `candleOpacity`).
 */
export function transformCandlesForStyle<TTime = Time>(
  candles: readonly ChartCandleInput<TTime>[],
  style: ChartStyle,
  opts: CandleTransformOptions,
): StyledCandle<TTime>[] {
  if (candles.length === 0) return [];

  const baseBars: ChartCandleInput<TTime>[] =
    style === "heikin-ashi"
      ? toHeikinAshi(
          candles.map((c, idx) => ({
            time: idx,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
          })),
        ).map((ha, idx) => ({
          time: candles[idx]!.time,
          open: ha.open,
          high: ha.high,
          low: ha.low,
          close: ha.close,
        }))
      : candles.map((c) => ({
          time: c.time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }));

  const baseOpacity = clamp(opts.candleOpacity, 0, 100);
  const isHollow = style === "hollow";
  const isVolumeCandles = style === "volume-candles";
  const needsPerBarColors =
    isHollow || isVolumeCandles || opts.colorBarsByPrevClose || baseOpacity < 100;

  if (!needsPerBarColors) {
    return baseBars;
  }

  return baseBars.map((bar, i) => {
    const prev = i > 0 ? baseBars[i - 1]! : undefined;
    const isUp = opts.colorBarsByPrevClose && prev
      ? bar.close >= prev.close
      : bar.close >= bar.open;

    const rawBody = isUp ? opts.upColor : opts.downColor;
    const rawBorder = isUp ? opts.borderUpColor : opts.borderDownColor;
    const rawWick = isUp ? opts.wickUpColor : opts.wickDownColor;

    let bodyOpacity = baseOpacity;
    if (isVolumeCandles && opts.volumes && opts.volumes.length > 0) {
      const avgVol = rollingAverageVolume(opts.volumes, i);
      const vol = opts.volumes[i] ?? 0;
      const rel = avgVol > 0 ? vol / avgVol : 1;
      // Scale relative volume smoothly into [0.25, 1.0] (2x average volume saturates at 100%).
      const relFactor = clamp(0.25 + Math.min(rel, 2) * 0.375, 0.25, 1);
      bodyOpacity = Math.round(baseOpacity * relFactor);
    }

    const applyBaseOpacity = (c: string) => (baseOpacity < 100 ? hexWithOpacity(c, baseOpacity) : c);
    const bodyColor =
      isHollow && bar.close >= bar.open
        ? opts.hollowBg
        : bodyOpacity < 100 || isVolumeCandles
          ? hexWithOpacity(rawBody, bodyOpacity)
          : rawBody;

    return {
      ...bar,
      color: bodyColor,
      borderColor: applyBaseOpacity(rawBorder),
      wickColor: applyBaseOpacity(rawWick),
    };
  });
}
