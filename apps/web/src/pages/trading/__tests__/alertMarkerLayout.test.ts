import { describe, expect, it } from "vitest";
import {
  alertTagOffsetY,
  clampPopoverTop,
  formatAlertDistance,
  isMarkerDrag,
  plusButtonLaneShift,
  PLUS_LANE_SHIFT_PX,
  stackMarkerYs,
} from "../alertMarkerLayout.ts";

describe("alert marker layout", () => {
  it("stacks chips at near-identical prices so each stays clickable", () => {
    const ys = stackMarkerYs([
      { id: "a", y: 100 },
      { id: "b", y: 104 },
      { id: "c", y: 106 },
      { id: "d", y: 300 },
    ]);
    expect(ys.get("a")).toBe(100);
    expect(ys.get("b")).toBe(120);
    expect(ys.get("c")).toBe(140);
    expect(ys.get("d")).toBe(300);
  });

  it("stacking is order-independent and leaves clear chips at true y", () => {
    const ys = stackMarkerYs([
      { id: "b", y: 200 },
      { id: "a", y: 100 },
    ]);
    expect(ys.get("a")).toBe(100);
    expect(ys.get("b")).toBe(200);
  });

  it("plus button shifts left of the bell lane only near a marker", () => {
    expect(plusButtonLaneShift(100, [100])).toBe(PLUS_LANE_SHIFT_PX);
    expect(plusButtonLaneShift(115, [100])).toBe(PLUS_LANE_SHIFT_PX);
    expect(plusButtonLaneShift(130, [100])).toBe(0);
    expect(plusButtonLaneShift(100, [])).toBe(0);
  });

  it("alert tag offsets away from the last-price badge, alert wins", () => {
    expect(alertTagOffsetY(100, 104)).toBe(-20); // alert above → tag up
    expect(alertTagOffsetY(108, 100)).toBe(20); // alert below → tag down
    expect(alertTagOffsetY(100, 140)).toBe(0);
    expect(alertTagOffsetY(100, null)).toBe(0);
  });

  it("formats signed distance from last price", () => {
    expect(formatAlertDistance(3652.52, 3648.6, 2)).toBe("+3.92 (+0.11%) away");
    expect(formatAlertDistance(3645.0, 3648.6, 2)).toBe("−3.60 (−0.10%) away");
    expect(formatAlertDistance(3652.52, null, 2)).toBeNull();
  });

  it("click vs drag threshold", () => {
    expect(isMarkerDrag(3)).toBe(false);
    expect(isMarkerDrag(-4)).toBe(false);
    expect(isMarkerDrag(5)).toBe(true);
  });

  it("popover top clamps inside the pane", () => {
    expect(clampPopoverTop(100, 150, 600)).toBe(100);
    expect(clampPopoverTop(580, 150, 600)).toBe(442);
    expect(clampPopoverTop(0, 150, 600)).toBe(8);
  });
});
