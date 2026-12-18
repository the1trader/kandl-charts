/**
 * Price-axis alert marker layout rules (pure, unit-tested).
 *
 * The bell-chip lane, the axis "+" quick-add button, the last-price badge
 * and alert price tags all compete for the same few pixels at the right
 * edge. Rules:
 *  - Chips at near-identical prices stack downward with a minimum gap so
 *    each stays individually clickable (the dashed guide + tag still sit
 *    at the true price y).
 *  - The "+" button shifts left of the bell lane when its y is within a
 *    chip height of a marker, instead of covering the bell.
 *  - The hovered alert's price tag offsets vertically when it would land
 *    on the last-price badge; the alert tag stays readable, badge unmoved.
 */

export const MARKER_CHIP_GAP_PX = 20;
export const MARKER_CHIP_HEIGHT_PX = 22;
/** Extra right-offset for "+" so it clears the 22px bell chip + breathing room. */
export const PLUS_LANE_SHIFT_PX = 28;
export const ALERT_TAG_HEIGHT_PX = 20;

/**
 * Display y per marker id: sorted by true y, each chip pushed down until
 * it clears the previous chip by `gap`. True y is untouched — only the
 * chip's resting spot moves.
 */
export function stackMarkerYs(
  markers: readonly { id: string; y: number }[],
  gap: number = MARKER_CHIP_GAP_PX,
): Map<string, number> {
  const sorted = [...markers].sort((a, b) => a.y - b.y);
  const out = new Map<string, number>();
  let prev = -Infinity;
  for (const m of sorted) {
    const displayY = Math.max(m.y, prev + gap);
    out.set(m.id, displayY);
    prev = displayY;
  }
  return out;
}

/**
 * Right-offset shift for the axis "+" button: 0 normally, shifted left of
 * the bell lane when the cursor y is within a chip height of any marker.
 */
export function plusButtonLaneShift(
  plusY: number,
  markerDisplayYs: readonly number[],
  chipHeight: number = MARKER_CHIP_HEIGHT_PX,
): number {
  const collides = markerDisplayYs.some((y) => Math.abs(y - plusY) < chipHeight);
  return collides ? PLUS_LANE_SHIFT_PX : 0;
}

/**
 * Vertical offset for the hovered alert's axis price tag so it never sits
 * on the last-price badge. 0 when clear; otherwise one tag height away
 * from the badge (alert above last price → tag moves up, and vice versa).
 */
export function alertTagOffsetY(
  alertY: number,
  lastPriceY: number | null,
  tagHeight: number = ALERT_TAG_HEIGHT_PX,
): number {
  if (lastPriceY == null || !Number.isFinite(lastPriceY)) return 0;
  if (Math.abs(alertY - lastPriceY) >= tagHeight) return 0;
  return alertY <= lastPriceY ? -tagHeight : tagHeight;
}

/** `+4.20 (+0.12%) away` — signed distance from last price to the alert. */
export function formatAlertDistance(
  alertPrice: number,
  lastPrice: number | null,
  digits: number,
): string | null {
  if (lastPrice == null || !Number.isFinite(lastPrice) || lastPrice <= 0) return null;
  const diff = alertPrice - lastPrice;
  const pct = (diff / lastPrice) * 100;
  const sign = diff >= 0 ? "+" : "−";
  const pctSign = pct >= 0 ? "+" : "−";
  return `${sign}${Math.abs(diff).toFixed(digits)} (${pctSign}${Math.abs(pct).toFixed(2)}%) away`;
}

/** Pointer travel beyond this is a drag-to-move, not a click. */
export const MARKER_DRAG_THRESHOLD_PX = 4;

export function isMarkerDrag(dy: number, threshold: number = MARKER_DRAG_THRESHOLD_PX): boolean {
  return Math.abs(dy) > threshold;
}

/** Clamp a popover top so the whole card stays inside the pane. */
export function clampPopoverTop(anchorY: number, popoverHeight: number, paneHeight: number): number {
  if (!(paneHeight > 0)) return Math.max(8, anchorY);
  const maxTop = Math.max(8, paneHeight - popoverHeight - 8);
  return Math.min(Math.max(8, anchorY), maxTop);
}
