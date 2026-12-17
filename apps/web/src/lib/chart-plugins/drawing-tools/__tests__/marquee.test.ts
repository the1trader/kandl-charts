import { describe, expect, it } from "vitest";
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

describe("entriesInMarquee (Cmd/Ctrl + drag box select)", () => {
  const box = { x1: 100, y1: 100, x2: 300, y2: 300 };

  it("selects trendlines that cross the box even when both endpoints are outside", () => {
    const crossing = entry({
      d: { id: "cross", type: "trendline" },
      x1: 50,
      y1: 200,
      x2: 350,
      y2: 200,
    });
    const outside = entry({
      d: { id: "out", type: "trendline" },
      x1: 400,
      y1: 400,
      x2: 500,
      y2: 450,
    });
    expect(entriesInMarquee([crossing, outside], box)).toEqual(["cross"]);
  });

  it("selects horizontal lines by price row and vertical lines by time column", () => {
    const h = entry({ d: { id: "h", type: "horizontal" }, y1: 150 });
    const hOut = entry({ d: { id: "hOut", type: "horizontal" }, y1: 20 });
    const v = entry({ d: { id: "v", type: "vertical" }, x1: 250 });
    expect(entriesInMarquee([h, hOut, v], box)).toEqual(["h", "v"]);
  });

  it("selects shapes whose bounds overlap and works with a reversed drag direction", () => {
    const rect = entry({ d: { id: "r", type: "rectangle" }, x1: 280, y1: 280, x2: 400, y2: 400 });
    const far = entry({ d: { id: "far", type: "rectangle" }, x1: 500, y1: 500, x2: 600, y2: 600 });
    const reversed = { x1: 300, y1: 300, x2: 100, y2: 100 };
    expect(entriesInMarquee([rect, far], reversed)).toEqual(["r"]);
  });
});
