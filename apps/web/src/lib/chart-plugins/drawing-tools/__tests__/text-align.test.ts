import { describe, expect, it } from "vitest";
import { pickStyle } from "../../../../pages/trading/drawingStyles.ts";
import type { DrawingLine } from "../../../../pages/trading/constants.ts";
import { hitTest } from "../hit-test.ts";
import {
  alignedBlockOrigin,
  alignedLineOffset,
  defaultTextAlign,
  lineLabelOrigin,
  resolveTextAlign,
  segmentTextAnchor,
} from "../text-align.ts";
import type { ResolvedEntry } from "../types.ts";

describe("defaultTextAlign (historical label positions)", () => {
  it("line labels default centered above the line", () => {
    expect(defaultTextAlign("trendline")).toEqual({ h: "center", v: "top" });
    expect(defaultTextAlign("horizontal")).toEqual({ h: "center", v: "top" });
    expect(defaultTextAlign("arrow")).toEqual({ h: "center", v: "top" });
  });

  it("horizontal ray defaults left/top (near-anchor label)", () => {
    expect(defaultTextAlign("horizontal-ray")).toEqual({ h: "left", v: "top" });
  });

  it("text and callout grow right-and-down from the anchor", () => {
    expect(defaultTextAlign("text")).toEqual({ h: "left", v: "top" });
    expect(defaultTextAlign("callout")).toEqual({ h: "left", v: "top" });
  });

  it("shapes and vertical line center their label", () => {
    expect(defaultTextAlign("rectangle")).toEqual({ h: "center", v: "middle" });
    expect(defaultTextAlign("vertical")).toEqual({ h: "center", v: "middle" });
  });
});

describe("resolveTextAlign", () => {
  it("undefined fields fall back to the tool default", () => {
    expect(resolveTextAlign({ type: "horizontal-ray" })).toEqual({ h: "left", v: "top" });
    expect(resolveTextAlign({ type: "trendline", textAlignH: "right" })).toEqual({
      h: "right",
      v: "top",
    });
  });

  it("explicit fields win", () => {
    expect(
      resolveTextAlign({ type: "rectangle", textAlignH: "left", textAlignV: "bottom" }),
    ).toEqual({ h: "left", v: "bottom" });
  });

  it("junk stored values fall back instead of breaking rendering", () => {
    const d = {
      type: "trendline",
      textAlignH: "sideways",
      textAlignV: "under",
    } as unknown as Pick<DrawingLine, "type" | "textAlignH" | "textAlignV">;
    expect(resolveTextAlign(d)).toEqual({ h: "center", v: "top" });
  });
});

describe("segmentTextAnchor", () => {
  const a = { x: 100, y: 50 };
  const b = { x: 300, y: 150 };

  it("left/center/right pick end, midpoint, end", () => {
    expect(segmentTextAnchor(a, b, "left")).toEqual(a);
    expect(segmentTextAnchor(a, b, "center")).toEqual({ x: 200, y: 100 });
    expect(segmentTextAnchor(a, b, "right")).toEqual(b);
  });

  it("is geometric: anchor click order does not matter", () => {
    expect(segmentTextAnchor(b, a, "left")).toEqual(a);
    expect(segmentTextAnchor(b, a, "right")).toEqual(b);
    expect(segmentTextAnchor(b, a, "center")).toEqual({ x: 200, y: 100 });
  });
});

describe("lineLabelOrigin", () => {
  const anchor = { x: 200, y: 100 };
  const block = { width: 60, height: 20 };

  it("top sits above the line, middle on it, bottom below it", () => {
    expect(lineLabelOrigin(anchor, block, "top", 6)).toEqual({ x: 170, y: 74 });
    expect(lineLabelOrigin(anchor, block, "middle", 6)).toEqual({ x: 170, y: 90 });
    expect(lineLabelOrigin(anchor, block, "bottom", 6)).toEqual({ x: 170, y: 106 });
  });

  it("clamps end-aligned labels inside the pane", () => {
    const pane = { width: 400, height: 300 };
    expect(lineLabelOrigin({ x: 0, y: 100 }, block, "top", 6, pane).x).toBe(0);
    expect(lineLabelOrigin({ x: 400, y: 100 }, block, "top", 6, pane).x).toBe(340);
    expect(lineLabelOrigin({ x: 200, y: 2 }, block, "top", 6, pane).y).toBe(0);
  });
});

describe("alignedBlockOrigin / alignedLineOffset", () => {
  const box = { x: 100, y: 50, width: 200, height: 100 };
  const block = { width: 60, height: 20 };

  it("places the block at each corner/center with padding", () => {
    expect(alignedBlockOrigin(box, block, { h: "left", v: "top" }, 6)).toEqual({
      x: 106,
      y: 56,
    });
    expect(alignedBlockOrigin(box, block, { h: "center", v: "middle" })).toEqual({
      x: 170,
      y: 90,
    });
    expect(alignedBlockOrigin(box, block, { h: "right", v: "bottom" }, 6)).toEqual({
      x: 234,
      y: 124,
    });
  });

  it("zero-size box = anchor-relative growth (text tool)", () => {
    const at = { x: 100, y: 50, width: 0, height: 0 };
    expect(alignedBlockOrigin(at, block, { h: "left", v: "top" })).toEqual({ x: 100, y: 50 });
    expect(alignedBlockOrigin(at, block, { h: "right", v: "bottom" })).toEqual({
      x: 40,
      y: 30,
    });
  });

  it("line offsets follow horizontal align", () => {
    expect(alignedLineOffset(60, 40, "left")).toBe(0);
    expect(alignedLineOffset(60, 40, "center")).toBe(10);
    expect(alignedLineOffset(60, 40, "right")).toBe(20);
  });
});

describe("style persistence", () => {
  it("pickStyle carries alignment into defaults/templates", () => {
    const d = {
      id: "r1",
      type: "horizontal-ray",
      price: 100,
      color: "#fff",
      text: "swing",
      textAlignH: "right",
      textAlignV: "bottom",
    } as DrawingLine;
    const style = pickStyle(d);
    expect(style.textAlignH).toBe("right");
    expect(style.textAlignV).toBe("bottom");
    // Round-trips through JSON storage unchanged.
    expect(JSON.parse(JSON.stringify(style))).toMatchObject({
      textAlignH: "right",
      textAlignV: "bottom",
    });
  });
});

describe("text tool hit-test follows alignment", () => {
  function textEntry(partial: Partial<DrawingLine>): ResolvedEntry {
    return {
      state: "normal",
      x1: 200,
      y1: 150,
      x2: null,
      y2: null,
      d: { id: "t1", type: "text", price: 1, color: "#fff", text: "swing", ...partial },
    } as unknown as ResolvedEntry;
  }

  it("default left/top hits right-and-down of the anchor only", () => {
    const e = textEntry({});
    expect(hitTest([e], { x: 210, y: 160 })?.id).toBe("t1");
    expect(hitTest([e], { x: 190, y: 140 })).toBeNull();
  });

  it("right/bottom hits left-and-up of the anchor only", () => {
    const e = textEntry({ textAlignH: "right", textAlignV: "bottom" });
    expect(hitTest([e], { x: 190, y: 140 })?.id).toBe("t1");
    expect(hitTest([e], { x: 210, y: 160 })).toBeNull();
  });
});
