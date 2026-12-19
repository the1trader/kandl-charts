import type { DrawingLine } from "../../../pages/trading/constants";

/**
 * TradingView-style position placement geometry.
 *
 * Placement gesture: click the entry, drag toward the profit side — the drag
 * sets the take-profit ONLY. The stop-loss is fixed at a default distance
 * from the entry for the whole drag and never follows the target (the old
 * behaviour mirrored the stop 1:1, so sizing the target silently resized
 * the risk). The stop can be edited afterwards via its handle, or during
 * placement by Shift-dragging (cursor then sets the stop distance).
 *
 * Default stop distance, in priority order:
 *  1. Last-used risk distance: the most recent position drawing on this
 *     symbol (the manager only ever holds the current symbol's drawings).
 *     Style defaults/templates deliberately store no stop/target prices, so
 *     the last placed setup is the stored "last used" risk. Sanity-clamped
 *     to [0.01%, 25%] of entry against corrupt/stale values.
 *  2. Volatility: 1× ATR(14) of the loaded candles (mean true range of the
 *     last 14 bars). E.g. XAUUSD H1 ATR ≈ $6 on $2,650 ≈ 0.23%; EURUSD H1
 *     ATR ≈ 0.0015 on 1.08 ≈ 0.14%; XAUUSD D1 ATR ≈ $35 ≈ 1.3%. Clamped to
 *     [0.02%, 3%] of entry so a dead M1 tape still gets a visible stop
 *     (EURUSD floor ≈ 2 pips, XAUUSD floor ≈ $0.53) and a weekly-chart ATR
 *     cannot park the stop absurdly far away.
 *  3. No candles loaded: 0.25% of entry.
 *
 * Cross-entry behaviour: CLAMP, never flip. Long/short are separate tools,
 * so dragging the target across the entry pins it a minimum distance on the
 * profit side instead of silently turning a long into a short. Geometry is
 * therefore never inverted: target stays profit-side, stop loss-side.
 */

export type PositionSide = "long" | "short";

export interface PlacementCandle {
  open: number;
  high: number;
  low: number;
  close: number;
}

export const ATR_PERIOD = 14;
/** ATR-derived stop distance clamp, as a fraction of entry price. */
export const ATR_MIN_FRAC = 0.0002; // 0.02%
export const ATR_MAX_FRAC = 0.03; // 3%
/** Last-used stop distance sanity clamp, as a fraction of entry price. */
export const LAST_USED_MIN_FRAC = 0.0001; // 0.01%
export const LAST_USED_MAX_FRAC = 0.25; // 25%
/** Fallback stop distance when no candles are loaded. */
export const FALLBACK_FRAC = 0.0025; // 0.25%
/** Minimum target/stop distance, as a fraction of the stop distance. */
export const MIN_LEVEL_FRAC = 0.01;

export function sideDir(side: PositionSide): 1 | -1 {
  return side === "short" ? -1 : 1;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Mean true range of the last `period` bars, or null with no usable bars. */
export function atr(candles: readonly PlacementCandle[], period = ATR_PERIOD): number | null {
  const usable = candles.filter(
    (c) =>
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      c.high >= c.low,
  );
  if (usable.length === 0) return null;
  const window = usable.slice(-period);
  const start = usable.length - window.length;
  let sum = 0;
  for (let i = 0; i < window.length; i++) {
    const c = window[i]!;
    const prevClose = start + i > 0 ? usable[start + i - 1]!.close : c.open;
    sum += Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
  }
  const value = sum / window.length;
  return value > 0 ? value : null;
}

/**
 * Risk distance of the most recently placed position in `drawings`
 * (array order = creation order), or null when none exists.
 */
export function lastUsedRiskDistance(drawings: readonly DrawingLine[]): number | null {
  for (let i = drawings.length - 1; i >= 0; i--) {
    const d = drawings[i]!;
    if (d.type !== "position" || d.stopPrice == null) continue;
    const dist = Math.abs(d.price - d.stopPrice);
    if (Number.isFinite(dist) && dist > 0) return dist;
  }
  return null;
}

/** Default stop distance for a new placement at `entry` (see header). */
export function defaultStopDistance(
  entry: number,
  candles: readonly PlacementCandle[],
  lastUsedDist: number | null,
): number {
  const ref = Math.abs(entry) > 0 ? Math.abs(entry) : 1;
  if (lastUsedDist != null && Number.isFinite(lastUsedDist) && lastUsedDist > 0) {
    return clamp(lastUsedDist, ref * LAST_USED_MIN_FRAC, ref * LAST_USED_MAX_FRAC);
  }
  const vol = atr(candles);
  if (vol != null) return clamp(vol, ref * ATR_MIN_FRAC, ref * ATR_MAX_FRAC);
  return ref * FALLBACK_FRAC;
}

/** Minimum profit/loss-side distance for a level (keeps geometry valid). */
export function minLevelDistance(entry: number, stopDist: number): number {
  return Math.max(Math.abs(entry) * 1e-5, Math.abs(stopDist) * MIN_LEVEL_FRAC);
}

/**
 * Target price for a placement drag: the cursor price, clamped to stay on
 * the profit side of entry (dragging across entry pins it, never flips).
 */
export function clampTargetPrice(
  side: PositionSide,
  entry: number,
  cursorPrice: number,
  stopDist: number,
): number {
  const dir = sideDir(side);
  const reward = Math.max(dir * (cursorPrice - entry), minLevelDistance(entry, stopDist));
  return entry + dir * reward;
}

/** Stop price at a fixed distance on the loss side of entry. */
export function stopPriceFor(side: PositionSide, entry: number, stopDist: number): number {
  return entry - sideDir(side) * Math.abs(stopDist);
}

/**
 * Stop distance implied by a Shift-drag cursor during placement: distance
 * from entry toward the loss side, clamped so the stop never crosses entry
 * or runs away (same sanity bounds as last-used).
 */
export function stopDistanceFromCursor(
  side: PositionSide,
  entry: number,
  cursorPrice: number,
): number {
  const ref = Math.abs(entry) > 0 ? Math.abs(entry) : 1;
  const raw = -sideDir(side) * (cursorPrice - entry);
  return clamp(raw, ref * LAST_USED_MIN_FRAC, ref * LAST_USED_MAX_FRAC);
}

/**
 * Clamp a post-placement TP/SL handle drag so the level stays on its own
 * side of entry (handles stay independent; geometry never inverts).
 */
export function clampHandlePrice(
  side: PositionSide,
  entry: number,
  level: "target" | "stop",
  cursorPrice: number,
  otherDist: number,
): number {
  const dir = sideDir(side) * (level === "target" ? 1 : -1);
  const dist = Math.max(dir * (cursorPrice - entry), minLevelDistance(entry, otherDist));
  return entry + dir * dist;
}
