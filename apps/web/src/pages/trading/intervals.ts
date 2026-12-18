/**
 * TradingView-style chart intervals (timeframes).
 *
 * Shared contract with the hub: an interval id is `^(\d+)(m|h|d|w|M)$`
 * where `m` = minutes and `M` = calendar months (case matters — `1m` is
 * one minute, `1M` is one month). Caps: m 1..1440, h 1..48, d 1..90,
 * w 1..52, M 1..60. Legacy ids (`1m 5m 15m 30m 1h 4h 1d 1w`) are
 * unchanged, so every persisted layout / preference / per-symbol value
 * keeps working; new ids (`2h`, `1M`, custom `45m`, …) persist through
 * the same paths once validators use {@link isTimeframe}.
 *
 * Display labels are TradingView-style (`1m 5m 45m 1h 2h 4h D W M`)
 * while ids keep their lowercase `h/d/w` spelling.
 */

export type IntervalUnit = "m" | "h" | "d" | "w" | "M";

/**
 * A validated interval id. Plain string at the type level — always
 * narrow untrusted/persisted values with {@link isTimeframe} (or
 * {@link parseInterval}) before trusting them.
 */
export type Timeframe = string;

export interface ParsedInterval {
  /** Canonical id, e.g. "15m", "2h", "1M". */
  id: Timeframe;
  count: number;
  unit: IntervalUnit;
}

export const INTERVAL_CAPS: Record<IntervalUnit, number> = {
  m: 1440,
  h: 48,
  d: 90,
  w: 52,
  M: 60,
};

const INTERVAL_RE = /^(\d+)(m|h|d|w|M)$/;

/** Parse + validate an interval id. Returns null for anything invalid. */
export function parseInterval(value: unknown): ParsedInterval | null {
  if (typeof value !== "string") return null;
  const match = INTERVAL_RE.exec(value);
  if (!match) return null;
  const count = Number(match[1]);
  const unit = match[2] as IntervalUnit;
  if (!Number.isInteger(count) || count < 1 || count > INTERVAL_CAPS[unit]) return null;
  // Canonical id strips leading zeros ("05m" -> "5m"), matching the hub.
  return { id: `${count}${unit}`, count, unit };
}

/** Type guard: is this value a valid interval id within the caps? */
export function isTimeframe(value: unknown): value is Timeframe {
  return parseInterval(value) != null;
}

/**
 * Build a validated interval id from a custom count + unit (picker
 * custom row). Returns null when out of range / non-integer.
 */
export function customInterval(count: number, unit: IntervalUnit): Timeframe | null {
  if (!Number.isInteger(count) || count < 1 || count > INTERVAL_CAPS[unit]) return null;
  return `${count}${unit}`;
}

/** Human-readable validation error for the custom row, or null if valid. */
export function customIntervalError(count: number, unit: IntervalUnit): string | null {
  if (!Number.isFinite(count) || !Number.isInteger(count)) return "Enter a whole number.";
  if (count < 1) return "Interval must be at least 1.";
  if (count > INTERVAL_CAPS[unit]) {
    const unitName = { m: "minutes", h: "hours", d: "days", w: "weeks", M: "months" }[unit];
    return `Maximum is ${INTERVAL_CAPS[unit]} ${unitName}.`;
  }
  return null;
}

const UNIT_MS: Record<IntervalUnit, number> = {
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 7 * 86_400_000,
  // Approximate month (365.25/12 days) — only for ordering, window
  // sizing and countdown gating. Real month buckets are calendar-based
  // (see getCandleBucketTime in utils.ts).
  M: (365.25 / 12) * 86_400_000,
};

/**
 * Approximate interval length in ms (months approximate). Invalid ids
 * fall back to 15m so a corrupt persisted value can never produce
 * NaN window math downstream.
 */
export function intervalMs(tf: string): number {
  const parsed = parseInterval(tf);
  if (!parsed) return 15 * 60_000;
  return parsed.count * UNIT_MS[parsed.unit];
}

/**
 * TradingView toolbar label: 1m, 45m, 1h, 4h, D, W, M (bare letter for
 * 1 day/week/month), 2D, 2W, 3M.
 */
export function intervalLabel(tf: string): string {
  const parsed = parseInterval(tf);
  if (!parsed) return tf;
  if (parsed.unit === "m") return `${parsed.count}m`;
  if (parsed.unit === "h") return `${parsed.count}h`;
  const suffix = parsed.unit === "d" ? "D" : parsed.unit === "w" ? "W" : "M";
  return parsed.count === 1 ? suffix : `${parsed.count}${suffix}`;
}

/** Long label for titles/menus: "15 minutes", "2 hours", "1 month". */
export function intervalLongLabel(tf: string): string {
  const parsed = parseInterval(tf);
  if (!parsed) return tf;
  const name = { m: "minute", h: "hour", d: "day", w: "week", M: "month" }[parsed.unit];
  return `${parsed.count} ${name}${parsed.count === 1 ? "" : "s"}`;
}

/** Order by approximate size, then id for a stable tie-break. */
export function compareIntervals(a: string, b: string): number {
  const diff = intervalMs(a) - intervalMs(b);
  if (diff !== 0) return diff;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Sorted copy (smallest first), de-duplicated, invalid ids dropped. */
export function sortIntervals(list: readonly string[]): Timeframe[] {
  const canonical = list
    .map((tf) => parseInterval(tf)?.id)
    .filter((tf): tf is Timeframe => tf != null);
  return [...new Set(canonical)].sort(compareIntervals);
}

/** True for daily-and-above intervals (date-only axis / legend). */
export function isDailyOrHigher(tf: string): boolean {
  const parsed = parseInterval(tf);
  return parsed != null && (parsed.unit === "d" || parsed.unit === "w" || parsed.unit === "M");
}

export interface IntervalGroup {
  id: string;
  label: string;
  intervals: Timeframe[];
}

/** Picker catalogue, grouped TradingView-style. */
export const INTERVAL_CATALOGUE: IntervalGroup[] = [
  { id: "minutes", label: "Minutes", intervals: ["1m", "2m", "3m", "5m", "10m", "15m", "30m", "45m"] },
  { id: "hours", label: "Hours", intervals: ["1h", "2h", "3h", "4h", "6h", "8h", "12h"] },
  { id: "days", label: "Days", intervals: ["1d", "2d", "3d"] },
  { id: "weeks", label: "Weeks", intervals: ["1w", "2w"] },
  { id: "months", label: "Months", intervals: ["1M", "3M", "6M", "12M"] },
];

/** Every catalogue interval, smallest first. */
export const CATALOGUE_INTERVALS: Timeframe[] = INTERVAL_CATALOGUE.flatMap((g) => g.intervals);

/**
 * Legacy fixed set. Kept for compatibility (old persisted values,
 * adapters that only serve these); new code should use the catalogue
 * / favorites instead of treating this as the universe of intervals.
 */
export const TIMEFRAMES = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"] as const;

/** Thomas's default toolbar favorites: 1m-5m-15m-1h-4h-D-W (TV bar). */
export const DEFAULT_FAVORITE_INTERVALS: Timeframe[] = ["1m", "5m", "15m", "1h", "4h", "1d", "1w"];

/**
 * Normalize a persisted favorites list: valid ids only, de-duplicated,
 * ordered by interval size. An empty/invalid list falls back to the
 * defaults so the toolbar never renders with no intervals at all —
 * except an explicitly stored empty array stays empty only when the
 * caller passes `allowEmpty` (the picker prevents removing the last
 * favorite, so stored empties mean corruption, not intent).
 */
/**
 * Practical cap on toolbar favorites (TradingView-like): the bar keeps its
 * purpose — quick switching — instead of growing into a second picker.
 * Overflow favorites beyond the cap stay reachable in the chevron picker.
 */
export const MAX_FAVORITE_INTERVALS = 12;

export function normalizeFavorites(value: unknown): Timeframe[] {
  if (!Array.isArray(value)) return [...DEFAULT_FAVORITE_INTERVALS];
  const sorted = sortIntervals(value.filter((v): v is string => typeof v === "string"));
  const capped = sorted.slice(0, MAX_FAVORITE_INTERVALS);
  return capped.length > 0 ? capped : [...DEFAULT_FAVORITE_INTERVALS];
}

/**
 * Toggle one favorite. Adding keeps size order; removing the last
 * remaining favorite is refused (toolbar must keep ≥1 interval).
 */
export function toggleFavorite(favorites: readonly string[], rawTf: string): Timeframe[] {
  const tf = parseInterval(rawTf)?.id;
  if (!tf) return normalizeFavorites([...favorites]);
  const current = normalizeFavorites([...favorites]);
  if (current.includes(tf)) {
    if (current.length <= 1) return current;
    return current.filter((f) => f !== tf);
  }
  if (current.length >= MAX_FAVORITE_INTERVALS) return current;
  return sortIntervals([...current, tf]);
}

/**
 * Intervals shown in the toolbar: the favorites, plus the active
 * interval as a temporary highlighted slot when it is not a favorite
 * (TradingView behaviour), inserted in size order.
 */
export function toolbarIntervals(
  favorites: readonly string[],
  active: string,
): Array<{ tf: Timeframe; isFavorite: boolean; isActive: boolean }> {
  const favs = normalizeFavorites([...favorites]);
  const canonicalActive = parseInterval(active)?.id ?? active;
  const all =
    isTimeframe(canonicalActive) && !favs.includes(canonicalActive)
      ? sortIntervals([...favs, canonicalActive])
      : favs;
  return all.map((tf) => ({
    tf,
    isFavorite: favs.includes(tf),
    isActive: tf === canonicalActive,
  }));
}

/**
 * Width-aware toolbar overflow: at most `maxVisible` slots render inline,
 * the rest collapse into the chevron picker. The active interval always
 * stays visible (it swaps in for the last non-active slot), and removing
 * the active favorite keeps it as the temporary slot via toolbarIntervals.
 */
export function visibleToolbarSlots<T extends { tf: Timeframe; isActive: boolean }>(
  slots: readonly T[],
  maxVisible: number,
): T[] {
  const cap = Math.max(1, Math.floor(maxVisible));
  if (slots.length <= cap) return [...slots];
  const visible = slots.slice(0, cap);
  const active = slots.find((s) => s.isActive);
  if (active && !visible.includes(active)) {
    visible[cap - 1] = active;
    visible.sort((a, b) => compareIntervals(a.tf, b.tf));
  }
  return visible;
}

/** Inline favorite slots that fit a viewport width (phone → desktop). */
export function maxVisibleFavorites(viewportWidth: number): number {
  if (viewportWidth < 480) return 4;
  if (viewportWidth < 768) return 6;
  if (viewportWidth < 1100) return 8;
  return MAX_FAVORITE_INTERVALS + 1; // favorites + temporary active slot
}

/**
 * Resolve typed quick-interval input (TradingView: type digits, Enter).
 * Accepts bare minutes ("15" → 15m, "60" → 1h, "240" → 4h, "1440" → 1d),
 * suffixed ids in either case ("2h", "2H", "1d", "1D", "1w", "1W",
 * "1M" month vs "1m" minute — case is significant for m/M only), and
 * bare "d"/"w"/"M" for 1d/1w/1M. Returns null when invalid/out of cap.
 */
export function resolveQuickInterval(raw: string): Timeframe | null {
  const input = raw.trim();
  if (!input) return null;
  if (input === "d" || input === "D") return "1d";
  if (input === "w" || input === "W") return "1w";
  if (input === "M") return "1M";
  if (/^\d+$/.test(input)) {
    const minutes = Number(input);
    if (minutes < 1 || minutes > INTERVAL_CAPS.m) return null;
    // TV convention: whole hours/days typed as minutes collapse up.
    if (minutes % 1440 === 0) return customInterval(minutes / 1440, "d");
    if (minutes % 60 === 0) return customInterval(minutes / 60, "h");
    return customInterval(minutes, "m");
  }
  const match = /^(\d+)([mMhHdDwW])$/.exec(input);
  if (!match) return null;
  const count = Number(match[1]);
  const rawUnit = match[2]!;
  const unit: IntervalUnit =
    rawUnit === "m" || rawUnit === "M"
      ? rawUnit
      : (rawUnit.toLowerCase() as IntervalUnit);
  return customInterval(count, unit);
}
