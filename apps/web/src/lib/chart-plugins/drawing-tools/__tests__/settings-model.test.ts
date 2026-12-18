import { describe, expect, it } from "vitest";
import type { DrawingLine, DrawingType } from "../../../../pages/trading/constants";
import { renderEntry } from "../renderers";
import {
  axisDateLabels,
  axisPriceLabels,
  dateLabelOn,
  priceLabelsOn,
  textColorOf,
  TOOL_CAPS,
  toolCaps,
} from "../settings-model";
import type { ResolvedEntry } from "../types";

function drawing(partial: Partial<DrawingLine> & { type: DrawingType }): DrawingLine {
  return { id: "d1", price: 100, price2: 110, time: 1000, time2: 2000, color: "#2962ff", ...partial };
}

describe("tool capability matrix", () => {
  it("covers every stored drawing type", () => {
    const types: DrawingType[] = [
      "trendline", "horizontal", "horizontal-ray", "path", "brush", "highlighter",
      "callout", "price-label", "date-range", "price-range", "cross-line",
      "info-line", "trend-angle", "flat-channel", "arc", "pitchfork",
      "fibonacci", "rectangle", "vertical", "channel", "text", "fibextension",
      "ellipse", "arrow", "triangle", "position",
    ];
    for (const t of types) expect(TOOL_CAPS[t], t).toBeDefined();
  });

  it("gives horizontals/verticals their TV equivalents, not trendline leftovers", () => {
    expect(toolCaps("horizontal")).toMatchObject({ priceLabels: true, extend: null, stats: false });
    expect(toolCaps("horizontal-ray")).toMatchObject({ priceLabels: true, extend: null });
    expect(toolCaps("vertical")).toMatchObject({ dateLabel: true, priceLabels: false, text: true });
    expect(toolCaps("cross-line")).toMatchObject({ priceLabels: true, dateLabel: true });
  });

  it("extends only where the geometry makes sense", () => {
    expect(toolCaps("trendline").extend).toBe("segment");
    expect(toolCaps("arrow").extend).toBe("segment");
    expect(toolCaps("channel").extend).toBe("channel");
    expect(toolCaps("flat-channel").extend).toBe("channel");
    expect(toolCaps("pitchfork").extend).toBe("pitchfork");
    expect(toolCaps("rectangle").extend).toBe("rect-right");
    expect(toolCaps("horizontal-ray").extend).toBeNull();
    expect(toolCaps("ellipse").extend).toBeNull();
  });

  it("brush/highlighter have no dead Text tab; text tool has no dead Line row", () => {
    expect(toolCaps("brush").text).toBe(false);
    expect(toolCaps("highlighter").text).toBe(false);
    expect(toolCaps("text")).toMatchObject({ text: true, line: false });
    expect(toolCaps("path").text).toBe(true);
    expect(toolCaps("arc").text).toBe(true);
    expect(toolCaps("pitchfork").text).toBe(true);
    expect(toolCaps("fibonacci").text).toBe(true);
  });

  it("fill controls exist for every fillable renderer", () => {
    for (const t of ["rectangle", "ellipse", "triangle", "channel", "flat-channel", "date-range", "price-range"] as const) {
      expect(toolCaps(t).fill, t).toBe(true);
    }
  });
});

describe("axis label defaults (back-compat)", () => {
  it("horizontal labels price by default, toggle hides it", () => {
    expect(priceLabelsOn(drawing({ type: "horizontal" }))).toBe(true);
    expect(axisPriceLabels(drawing({ type: "horizontal" }), false)).toEqual([100]);
    expect(axisPriceLabels(drawing({ type: "horizontal", showPriceLabels: false }), false)).toEqual([]);
    expect(axisPriceLabels(drawing({ type: "horizontal-ray", showPriceLabels: false }), true)).toEqual([]);
  });

  it("trendline labels anchors only when Price labels on or selected", () => {
    expect(axisPriceLabels(drawing({ type: "trendline" }), false)).toEqual([]);
    expect(axisPriceLabels(drawing({ type: "trendline" }), true)).toEqual([100, 110]);
    expect(axisPriceLabels(drawing({ type: "trendline", showPriceLabels: true }), false)).toEqual([100, 110]);
  });

  it("vertical never labels a price; date label defaults on and toggles off", () => {
    const v = drawing({ type: "vertical" });
    expect(axisPriceLabels(v, true)).toEqual([]);
    expect(dateLabelOn(v)).toBe(true);
    expect(axisDateLabels(v)).toEqual([1000]);
    expect(axisDateLabels(drawing({ type: "vertical", showDateLabel: false }))).toEqual([]);
    expect(axisDateLabels(drawing({ type: "cross-line" }))).toEqual([1000]);
    expect(axisDateLabels(drawing({ type: "trendline" }))).toEqual([]);
  });

  it("position price labels cover entry/stop/target", () => {
    const pos = drawing({ type: "position", stopPrice: 95, targetPrice: 120, showPriceLabels: true });
    expect(axisPriceLabels(pos, false)).toEqual([100, 95, 120]);
  });
});

describe("text colour separation", () => {
  it("legacy drawings follow line colour; explicit textColor wins", () => {
    expect(textColorOf(drawing({ type: "trendline" }))).toBe("#2962ff");
    expect(textColorOf(drawing({ type: "trendline", textColor: "#ffffff" }))).toBe("#ffffff");
  });
});

// ── Renderer consumers: controls must reach the canvas ──────────────────────

interface CtxCall { fn: string; args: unknown[]; fillStyle?: unknown; strokeStyle?: unknown }

function fakeScope() {
  const calls: CtxCall[] = [];
  const ctx: Record<string, unknown> = {
    fillStyle: "", strokeStyle: "", lineWidth: 1, font: "", textAlign: "", textBaseline: "", lineCap: "",
    measureText: (t: string) => ({ width: t.length * 6 }),
  };
  for (const fn of ["save", "restore", "beginPath", "moveTo", "lineTo", "stroke", "fill",
    "fillRect", "strokeRect", "arc", "ellipse", "roundRect", "fillText", "setLineDash",
    "quadraticCurveTo", "closePath", "rect"]) {
    ctx[fn] = (...args: unknown[]) => {
      calls.push({ fn, args, fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle });
    };
  }
  const scope = {
    context: ctx,
    bitmapSize: { width: 800, height: 600 },
    horizontalPixelRatio: 1,
    verticalPixelRatio: 1,
  };
  return { scope: scope as never, calls };
}

function entry(d: DrawingLine, extra: Partial<ResolvedEntry> = {}): ResolvedEntry {
  return { d, x1: 100, y1: 200, x2: 300, y2: 100, state: "normal", ...extra };
}

const info = { accountEquity: 0, contractSize: 0, priceFormat: (p: number) => p.toFixed(2) };

describe("renderer consumers", () => {
  it("trendline label uses textColor, not line colour", () => {
    const { scope, calls } = fakeScope();
    renderEntry(scope, entry(drawing({ type: "trendline", text: "SMT", textColor: "#ffffff" })), info);
    const text = calls.find((c) => c.fn === "fillText" && c.args[0] === "SMT");
    expect(text?.fillStyle).toBe("#ffffff");
  });

  it("path, arc and pitchfork labels actually render", () => {
    const cases: Array<[DrawingType, Partial<ResolvedEntry>]> = [
      ["path", { pathPts: [{ x: 100, y: 200 }, { x: 300, y: 100 }] }],
      ["arc", { x3: 200, y3: 50 }],
      ["pitchfork", { x3: 100, y3: 300 }],
    ];
    for (const [type, extra] of cases) {
      const { scope, calls } = fakeScope();
      renderEntry(scope, entry(drawing({ type, text: "LBL" }), extra), info);
      expect(calls.some((c) => c.fn === "fillText" && c.args[0] === "LBL"), type).toBe(true);
    }
  });

  it("vertical line opacity reaches the stroke", () => {
    const { scope, calls } = fakeScope();
    renderEntry(scope, entry(drawing({ type: "vertical", opacity: 50 })), info);
    const stroke = calls.find((c) => c.fn === "stroke");
    expect(String(stroke?.strokeStyle)).toContain("rgba(41, 98, 255, 0.5)");
  });

  it("always-show stats renders while deselected", () => {
    const { scope, calls } = fakeScope();
    renderEntry(
      scope,
      entry(drawing({ type: "trendline", showStats: true, alwaysShowStats: true }), {
        stats: ["+10.00 (10.00%)", "5 bars"],
      }),
      info,
    );
    expect(calls.some((c) => c.fn === "fillText" && String(c.args[0]).includes("bars"))).toBe(true);
  });

  it("hidden stats stays hidden while deselected", () => {
    const { scope, calls } = fakeScope();
    renderEntry(
      scope,
      entry(drawing({ type: "trendline", showStats: true }), { stats: ["+10", "5 bars"] }),
      info,
    );
    expect(calls.some((c) => c.fn === "fillText" && String(c.args[0]).includes("bars"))).toBe(false);
  });
});
