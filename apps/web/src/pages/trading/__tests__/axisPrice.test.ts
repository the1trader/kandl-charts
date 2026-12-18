import { describe, expect, it } from "vitest";
import {
  isPriceAxisX,
  isTimeAxisY,
  nextAxisTag,
  priceStepPerPixel,
  roundToTick,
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

  it("axis tag dedupes whole-pixel no-op updates (no jitter re-renders)", () => {
    const a = nextAxisTag(null, 100.4, 3649.19, 68);
    expect(a.y).toBe(100);
    // Fractional y from the other event source, same whole pixel + price → same object.
    expect(nextAxisTag(a, 100.49, 3649.19, 68)).toBe(a);
    // Same pixel but the scale shifted: price must not go stale (tooltip
    // mismatch Thomas screenshotted: 3648.16 tooltip vs 3648.60 tag).
    const shifted = nextAxisTag(a, 100.49, 3648.6, 68);
    expect(shifted).not.toBe(a);
    expect(shifted.price).toBe(3648.6);
    expect(shifted.y).toBe(100);
    const b = nextAxisTag(a, 101.2, 3649.11, 68);
    expect(b).not.toBe(a);
    expect(b.y).toBe(101);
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
