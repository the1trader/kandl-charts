/**
 * Price-axis gesture + alert-price helpers (pure, unit-tested).
 *
 * Alert cursor stepping, quantified: at Thomas's 1m XAUUSD zoom the visible
 * range was ~50 over ~640px of pane height, so one pixel of mouse travel is
 * ~0.08 of price — the tag necessarily steps ~8 broker ticks (0.01) per
 * pixel at that zoom, on any platform. The fixable part was ours, and the
 * first pass (whole-pixel tag + dedupe) did not finish it: the tag still
 * jumped because (1) two event sources fed it alternating y values — LWC
 * crosshairMove `point.y` (magnet mode snaps it to the hovered candle's
 * OHLC y, far from the pointer) vs the wrapper mousemove's true pointer y —
 * and (2) updates froze while the pointer was over the "+" button itself,
 * so the tag stuck, then jumped a button-height when the pointer exited.
 * TradingView behaviour: the plus + tag glide continuously with pointer Y
 * (fractional, transform-positioned), the price text is tick-snapped with
 * hysteresis so it never flickers between adjacent ticks, live ticks and
 * axis rescale never move it, and a click commits exactly the displayed
 * price. These helpers are the pure core of that; ChartPanel feeds them
 * from ONE pointer source, rAF-coalesced, price read at event time.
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

/**
 * Tick-snap with hysteresis: keep the previously displayed tick until the
 * raw pointer price has travelled 0.75 tick from it (0.25 tick past the
 * midpoint), so sub-pixel jitter around a tick boundary cannot flicker
 * the displayed price between adjacent ticks. A deliberate move still
 * steps one tick at a time; a fast move rounds straight to the new tick.
 */
export function snapTickWithHysteresis(
  prevSnapped: number | null,
  rawPrice: number,
  tickSize: number,
  fallbackDigits: number,
): number {
  const step =
    Number.isFinite(tickSize) && tickSize > 0 ? tickSize : 10 ** -Math.max(0, fallbackDigits);
  if (prevSnapped == null || !Number.isFinite(prevSnapped)) {
    return roundToTick(rawPrice, tickSize, fallbackDigits);
  }
  // Prev off the current tick grid (symbol/tick changed under the cursor):
  // re-snap fresh instead of hysteresis-holding a foreign price.
  const gridPos = prevSnapped / step;
  if (Math.abs(gridPos - Math.round(gridPos)) > 1e-6) {
    return roundToTick(rawPrice, tickSize, fallbackDigits);
  }
  const diff = rawPrice - prevSnapped;
  if (Math.abs(diff) <= step * 0.75) return prevSnapped;
  // Near the band edge, step exactly one tick toward the raw price:
  // rounding directly can skip a tick when hysteresis lag has built up
  // (raw 1.52 ticks away rounds 2 ticks), which reads as a jump.
  if (Math.abs(diff) <= step * 1.75) {
    return roundToTick(prevSnapped + Math.sign(diff) * step, tickSize, fallbackDigits);
  }
  return roundToTick(rawPrice, tickSize, fallbackDigits);
}

export interface AxisTagState {
  y: number;
  price: number;
  scaleWidth: number;
}

/**
 * Next axis "+" tag state, or the previous object when nothing visibly
 * changed (sub-0.05px y, same tick-snapped price, same scale width) so
 * React skips the re-render. Y stays fractional — the tag is positioned
 * by transform and must glide with the pointer, not step whole pixels.
 * `rawPrice` is the pointer-coordinate price read at event time; the
 * stored price is its tick-snap (with hysteresis against the previous
 * displayed tick), which is exactly what a click commits.
 */
export function nextAxisTag(
  prev: AxisTagState | null,
  y: number,
  rawPrice: number,
  scaleWidth: number,
  tickSize = 0,
  fallbackDigits = 2,
): AxisTagState {
  const price = snapTickWithHysteresis(prev?.price ?? null, rawPrice, tickSize, fallbackDigits);
  if (
    prev &&
    Math.abs(prev.y - y) < 0.05 &&
    prev.scaleWidth === scaleWidth &&
    prev.price === price
  ) {
    return prev;
  }
  return { y, price, scaleWidth };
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
