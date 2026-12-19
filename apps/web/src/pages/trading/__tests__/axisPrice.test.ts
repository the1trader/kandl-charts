import { describe, expect, it } from "vitest";
import {
  isPriceAxisX,
  isTimeAxisY,
  nextAxisTag,
  priceStepPerPixel,
  roundToTick,
  snapTickWithHysteresis,
  type AxisTagState,
} from "../axisPrice.ts";

describe("axis price helpers", () => {
  it("rounds alert commits to tickSize, not display precision", () => {
    // XAUUSD live metadata: digits 2, tick 0.01.
    expect(roundToTick(3649.194, 0.01, 2)).toBe(3649.19);
    expect(roundToTick(3649.196, 0.01, 2)).toBe(3649.2);
    // EURUSD tick survives a 2-decimal display preference.
    expect(roundToTick(1.085432, 0.00001, 2)).toBe(1.08543);
    // No tick metadata → display digits fallback.
    expect(roundToTick(3649.196, 0, 2)).toBe(3649.2);
  });

  it("quantifies pixel stepping at Thomas's 1m XAUUSD zoom", () => {
    // ~50 price range over ~640px pane → ~0.078/px, ~8 ticks per pixel.
    expect(priceStepPerPixel(50, 640)).toBeCloseTo(0.078, 3);
    expect(priceStepPerPixel(0, 640)).toBe(0);
  });

  it("axis tag keeps fractional y (transform glide) and dedupes no-ops", () => {
    const a = nextAxisTag(null, 100.4, 3649.19, 68, 0.01, 2);
    expect(a.y).toBe(100.4);
    expect(a.price).toBe(3649.19);
    // Sub-0.05px move, same snapped price → same object, no re-render.
    expect(nextAxisTag(a, 100.43, 3649.191, 68, 0.01, 2)).toBe(a);
    const b = nextAxisTag(a, 101.2, 3649.11, 68, 0.01, 2);
    expect(b).not.toBe(a);
    expect(b.y).toBe(101.2);
    expect(b.price).toBe(3649.11);
  });

  it("tick-snap hysteresis: no flicker between adjacent ticks", () => {
    // Raw price jittering ±0.2 tick around the 3649.195 midpoint.
    let snapped: number | null = 3649.19;
    for (const raw of [3649.197, 3649.193, 3649.197, 3649.193]) {
      snapped = snapTickWithHysteresis(snapped, raw, 0.01, 2);
      expect(snapped).toBe(3649.19);
    }
    // Deliberate travel past 0.75 tick steps exactly one tick.
    expect(snapTickWithHysteresis(3649.19, 3649.198, 0.01, 2)).toBe(3649.2);
    // Fast move rounds straight to the new tick.
    expect(snapTickWithHysteresis(3649.19, 3650.434, 0.01, 2)).toBe(3650.43);
    // No tick metadata → display-digit step with same hysteresis.
    expect(snapTickWithHysteresis(3649.19, 3649.197, 0, 2)).toBe(3649.19);
    // Prev off-grid (symbol changed) re-snaps fresh.
    expect(snapTickWithHysteresis(1.08543, 3649.196, 0.01, 2)).toBe(3649.2);
  });

  it("simulated pointer glide: monotonic, ≤1 tick per small move, click == displayed", () => {
    // Loose zoom: 0.002 price/px = 0.2 tick/px. Pointer glides down 1px/step.
    let tag: AxisTagState | null = null;
    let prevY = -Infinity;
    let prevPrice = Infinity;
    for (let step = 0; step <= 100; step++) {
      const y = 200 + step;
      const raw = 3650 - step * 0.002;
      tag = nextAxisTag(tag, y, raw, 68, 0.01, 2);
      expect(tag.y).toBe(y); // tag Y tracks pointer exactly, no stick/jump
      if (step > 0) {
        expect(tag.y - prevY).toBeLessThanOrEqual(1);
        expect(tag.price).toBeLessThanOrEqual(prevPrice); // monotonic
        expect(prevPrice - tag.price).toBeLessThanOrEqual(0.01 + 1e-9); // ≤1 tick
      }
      // Click commits exactly the displayed (snapped) price.
      expect(roundToTick(tag.price, 0.01, 2)).toBe(tag.price);
      prevY = tag.y;
      prevPrice = tag.price;
    }
    // Tight zoom (0.078/px ≈ 8 ticks/px): sub-pixel 0.1px steps still
    // move the displayed price by at most one tick, monotonically.
    tag = null;
    prevPrice = Infinity;
    for (let step = 0; step <= 100; step++) {
      const y = 200 + step * 0.1;
      const raw = 3650 - step * 0.1 * 0.078;
      tag = nextAxisTag(tag, y, raw, 68, 0.01, 2);
      expect(tag.y).toBeCloseTo(y, 9);
      if (step > 0) {
        expect(tag.price).toBeLessThanOrEqual(prevPrice);
        expect(prevPrice - tag.price).toBeLessThanOrEqual(0.01 + 1e-9);
      }
      prevPrice = tag.price;
    }
  });

  it("live tick / axis rescale under a stationary cursor does not yank the tag", () => {
    const a = nextAxisTag(null, 300, 3649.19, 68, 0.01, 2);
    // Rescale shifts the raw coordinate price by half a tick at same y:
    // hysteresis holds the displayed tick, y untouched.
    const b = nextAxisTag(a, 300, 3649.195, 68, 0.01, 2);
    expect(b).toBe(a);
    // A large rescale (many ticks) does update the price — never stale by
    // more than the hysteresis band once the pointer next reports.
    const c = nextAxisTag(a, 300, 3648.6, 68, 0.01, 2);
    expect(c.price).toBe(3648.6);
    expect(c.y).toBe(300);
  });

  it("price/time axis hit zones use actual scale sizes", () => {
    expect(isPriceAxisX(950, 1000, 68, "right")).toBe(true);
    expect(isPriceAxisX(900, 1000, 68, "right")).toBe(false);
    expect(isPriceAxisX(30, 1000, 68, "left")).toBe(true);
    expect(isPriceAxisX(100, 1000, 68, "left")).toBe(false);
    expect(isTimeAxisY(695, 720, 28)).toBe(true);
    expect(isTimeAxisY(600, 720, 28)).toBe(false);
  });
});
