import { describe, expect, it } from "vitest";
import { hexToRgba, posFillAlpha, POS_FILL_MAX } from "../renderers";

describe("position box translucency", () => {
  it("clamps heavy saved fillOpacity to the clean max", () => {
    expect(posFillAlpha(0.45)).toBe(POS_FILL_MAX);
    expect(posFillAlpha(1)).toBe(POS_FILL_MAX);
    expect(posFillAlpha(undefined)).toBe(0.07);
    expect(posFillAlpha(0.05)).toBe(0.05);
    expect(posFillAlpha(0)).toBe(0);
    expect(posFillAlpha(Number.NaN)).toBe(0.07);
  });

  it("rgba() picker colours multiply alpha instead of rendering opaque", () => {
    // Regression: colour picker emits rgba() when opacity < 100; the old
    // hex-only parser returned it unchanged = solid zone blocks.
    expect(hexToRgba("rgba(8, 153, 129, 0.5)", 0.1)).toBe("rgba(8, 153, 129, 0.05)");
    expect(hexToRgba("rgb(242, 54, 69)", 0.07)).toBe("rgba(242, 54, 69, 0.07)");
  });

  it("hex forms apply alpha", () => {
    expect(hexToRgba("#089981", 0.07)).toBe("rgba(8, 153, 129, 0.07)");
    expect(hexToRgba("#08998180", 0.1)).toContain("rgba(8, 153, 129, 0.050");
    expect(hexToRgba("#0f0", 0.1)).toBe("rgba(0, 255, 0, 0.1)");
  });
});
