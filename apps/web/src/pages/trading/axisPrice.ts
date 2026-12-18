/**
 * Price-axis gesture + alert-price helpers (pure, unit-tested).
 *
 * Alert cursor stepping, quantified: at Thomas's 1m XAUUSD zoom the visible
 * range was ~50 over ~640px of pane height, so one pixel of mouse travel is
 * ~0.08 of price — the tag necessarily steps ~8 broker ticks (0.01) per
 * pixel at that zoom, on any platform. The fixable part was ours: the axis
 * "+" tag re-rendered on every crosshair event from two alternating y
 * sources (fractional crosshair y vs client y), jittering around the cursor,
 * and alert prices rounded to the *display* precision instead of the
 * instrument tick. These helpers keep the tag on whole pixels, dedupe
 * no-op updates, and round commits to tickSize.
 */

/** Round a price to the instrument tick (falls back to display digits). */
export function roundToTick(price: number, tickSize: number, fallbackDigits: number): number {
  if (Number.isFinite(tickSize) && tickSize > 0) {
    const rounded = Math.round(price / tickSize) * tickSize;
    // Kill float dust (3649.1900000000005) at tick precision.
    const digits = Math.min(10, Math.max(0, Math.ceil(-Math.log10(tickSize))));
    return Number(rounded.toFixed(digits));
  }
  return Number(price.toFixed(fallbackDigits));
}

/** Price change per vertical pixel at the current zoom. */
export function priceStepPerPixel(range: number, paneHeightPx: number): number {
  if (!(range > 0) || !(paneHeightPx > 0)) return 0;
  return range / paneHeightPx;
}

export interface AxisTagState {
  y: number;
  price: number;
  scaleWidth: number;
}

/**
 * Next axis "+" tag state, or the previous object when nothing visibly
 * changed (whole-pixel y, same scale width, same price) so React skips
 * the re-render. Price must stay truthful even at the same y: when the
 * price scale shifts under a stationary cursor (live autoscale), the
 * tooltip/tag price updates instead of going stale — that mismatch
 * ("Quick actions at 3648.16" beside a 3648.60 last-price tag) is what
 * Thomas screenshotted.
 */
export function nextAxisTag(
  prev: AxisTagState | null,
  y: number,
  price: number,
  scaleWidth: number,
): AxisTagState {
  const roundedY = Math.round(y);
  if (
    prev &&
    prev.y === roundedY &&
    prev.scaleWidth === scaleWidth &&
    Math.abs(prev.price - price) < 1e-9
  ) {
    return prev;
  }
  return { y: roundedY, price, scaleWidth };
}

/** True when x (px from container left) is inside the price-scale column. */
export function isPriceAxisX(
  x: number,
  containerWidth: number,
  scaleWidth: number,
  side: "right" | "left",
): boolean {
  if (!(containerWidth > 0) || !(scaleWidth > 0)) return false;
  return side === "right" ? x >= containerWidth - scaleWidth : x <= scaleWidth;
}

/** True when y (px from container top) is inside the time-axis strip. */
export function isTimeAxisY(y: number, containerHeight: number, axisHeight: number): boolean {
  if (!(containerHeight > 0) || !(axisHeight > 0)) return false;
  return y >= containerHeight - axisHeight;
}
