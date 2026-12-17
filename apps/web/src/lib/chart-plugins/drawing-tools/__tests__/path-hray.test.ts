import { describe, expect, it } from "vitest";
import type { DrawingLine } from "../../../../pages/trading/constants.ts";
import { hitTest } from "../hit-test.ts";
import { linePriceAt } from "../line-alerts.ts";
import { entriesInMarquee } from "../manager.ts";
import type { ResolvedEntry } from "../types.ts";

function entry(partial: Record<string, unknown>): ResolvedEntry {
  return {
    state: "normal",
    x1: null,
    y1: null,
    x2: null,
    y2: null,
    ...partial,
  } as unknown as ResolvedEntry;
}

const hray = entry({
  d: { id: "hr", type: "horizontal-ray", price: 100, time: 1000 },
  x1: 200,
  y1: 150,
});

const path = entry({
  d: {
    id: "p",
    type: "path",
    price: 1,
    points: [
      { time: 1, price: 1 },
      { time: 2, price: 2 },
      { time: 3, price: 1 },
    ],
  },
  x1: 100,
  y1: 200,
  x2: 300,
  y2: 200,
  pathPts: [
    { x: 100, y: 200 },
    { x: 200, y: 100 },
    { x: 300, y: 200 },
  ],
});

describe("horizontal-ray hit test (one-sided)", () => {
  it("anchor handle drags start time+price", () => {
    expect(hitTest([hray], { x: 200, y: 150 })?.region).toMatchObject({
      kind: "point",
      timeKey: "time",
      priceKey: "price",
    });
  });
  it("ray body right of anchor hits, left of anchor misses", () => {
    expect(hitTest([hray], { x: 500, y: 152 })?.region.kind).toBe("body");
    expect(hitTest([hray], { x: 100, y: 150 })).toBeNull();
  });
  it("alert price only applies at/after start time", () => {
    const d = {
      id: "hr",
      type: "horizontal-ray",
      price: 100,
      time: 1000,
      color: "#fff",
      alertEnabled: true,
    } as DrawingLine;
    expect(linePriceAt(d, 999)).toBeNull();
    expect(linePriceAt(d, 1000)).toBe(100);
  });
  it("marquee selects only when box reaches the ray", () => {
    expect(entriesInMarquee([hray], { x1: 0, y1: 100, x2: 150, y2: 200 })).toEqual([]);
    expect(entriesInMarquee([hray], { x1: 0, y1: 100, x2: 250, y2: 200 })).toEqual(["hr"]);
  });
});

describe("path hit test", () => {
  it("vertex handles carry their point index", () => {
    expect(hitTest([path], { x: 200, y: 100 })?.region).toMatchObject({
      kind: "point",
      pointIndex: 1,
    });
    expect(hitTest([path], { x: 300, y: 200 })?.region).toMatchObject({
      kind: "point",
      pointIndex: 2,
    });
  });
  it("segments drag the whole path, empty space misses", () => {
    expect(hitTest([path], { x: 150, y: 150 })?.region.kind).toBe("body");
    expect(hitTest([path], { x: 200, y: 250 })).toBeNull();
  });
  it("marquee selects a path whose segment crosses the box", () => {
    expect(entriesInMarquee([path], { x1: 140, y1: 140, x2: 160, y2: 160 })).toEqual(["p"]);
    expect(entriesInMarquee([path], { x1: 400, y1: 400, x2: 500, y2: 500 })).toEqual([]);
  });
});
