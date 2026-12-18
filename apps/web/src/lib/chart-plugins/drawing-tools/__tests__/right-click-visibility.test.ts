import { describe, expect, it } from "vitest";
import {
  datetimeLocalToEpoch,
  epochToDatetimeLocal,
  isDrawingVisibleOnTf,
  tfClassOf,
  visibilityClassesOf,
} from "../drawing-visibility.ts";
import { rightClickAction, type RightClickState } from "../right-click.ts";

const base: RightClickState = {
  tool: "none",
  placing: false,
  pathPoints: 0,
  keepDrawing: false,
  onAxis: false,
  hitDrawing: false,
};

describe("right-click put-down (TradingView)", () => {
  it("path with 0/1/2+ vertices: deselect / abandon / finish", () => {
    expect(rightClickAction({ ...base, tool: "path" })).toBe("put-down-deselect");
    expect(rightClickAction({ ...base, tool: "path", placing: true, pathPoints: 1 })).toBe(
      "put-down-abandon",
    );
    expect(rightClickAction({ ...base, tool: "path", placing: true, pathPoints: 2 })).toBe(
      "put-down-finish-path",
    );
    expect(rightClickAction({ ...base, tool: "path", placing: true, pathPoints: 5 })).toBe(
      "put-down-finish-path",
    );
  });

  it("position armed only deselects — nothing drops", () => {
    expect(rightClickAction({ ...base, tool: "long-position" })).toBe("put-down-deselect");
    expect(rightClickAction({ ...base, tool: "short-position" })).toBe("put-down-deselect");
  });

  it("position first anchor placed is abandoned, no default position", () => {
    expect(rightClickAction({ ...base, tool: "long-position", placing: true })).toBe(
      "put-down-abandon",
    );
  });

  it("half-placed trendline/measure/brush abandons", () => {
    for (const tool of ["trendline", "measure", "brush", "rectangle"] as const) {
      expect(rightClickAction({ ...base, tool, placing: true })).toBe("put-down-abandon");
      expect(rightClickAction({ ...base, tool })).toBe("put-down-deselect");
    }
  });

  it("keep-drawing mode still puts the tool down", () => {
    expect(rightClickAction({ ...base, tool: "trendline", keepDrawing: true })).toBe(
      "put-down-deselect",
    );
    expect(
      rightClickAction({ ...base, tool: "path", placing: true, pathPoints: 3, keepDrawing: true }),
    ).toBe("put-down-finish-path");
  });

  it("axes open their menu and leave the tool armed", () => {
    expect(rightClickAction({ ...base, tool: "trendline", placing: true, onAxis: true })).toBe(
      "axis-menu",
    );
  });

  it("no tool armed: drawing menu on a drawing, chart menu elsewhere", () => {
    expect(rightClickAction({ ...base, hitDrawing: true })).toBe("drawing-menu");
    expect(rightClickAction(base)).toBe("chart-menu");
  });
});

describe("timeframe-class visibility", () => {
  it("classifies timeframe ids", () => {
    expect(tfClassOf("1m")).toBe("minutes");
    expect(tfClassOf("45m")).toBe("minutes");
    expect(tfClassOf("4h")).toBe("hours");
    expect(tfClassOf("1d")).toBe("days");
    expect(tfClassOf("1w")).toBe("weeks");
    expect(tfClassOf("1M")).toBe("months");
    expect(tfClassOf("junk")).toBeNull();
  });

  it("class list wins over legacy scope; empty hides everywhere", () => {
    const d = { visibility: "all" as const, visibilityClasses: ["hours" as const] };
    expect(isDrawingVisibleOnTf(d, "4h")).toBe(true);
    expect(isDrawingVisibleOnTf(d, "15m")).toBe(false);
    expect(isDrawingVisibleOnTf({ visibilityClasses: [] }, "4h")).toBe(false);
  });

  it("legacy all/tf drawings load unchanged", () => {
    expect(isDrawingVisibleOnTf({}, "15m")).toBe(true);
    expect(isDrawingVisibleOnTf({ visibility: "tf", createdTf: "4h" }, "4h")).toBe(true);
    expect(isDrawingVisibleOnTf({ visibility: "tf", createdTf: "4h" }, "1h")).toBe(false);
  });

  it("checkbox state derives from legacy scope", () => {
    expect(visibilityClassesOf({}, "15m")).toHaveLength(5);
    expect(visibilityClassesOf({ visibility: "tf", createdTf: "4h" }, "15m")).toEqual(["hours"]);
    expect(visibilityClassesOf({ visibilityClasses: ["days"] }, "15m")).toEqual(["days"]);
  });

  it("datetime-local round-trips to the minute", () => {
    const epoch = Math.floor(new Date(2026, 11, 18, 23, 45).getTime() / 1000);
    expect(datetimeLocalToEpoch(epochToDatetimeLocal(epoch))).toBe(epoch);
    expect(datetimeLocalToEpoch("")).toBeNull();
    expect(datetimeLocalToEpoch("not-a-date")).toBeNull();
  });
});
