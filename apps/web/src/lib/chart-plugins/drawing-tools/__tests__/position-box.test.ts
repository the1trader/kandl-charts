import { describe, expect, it } from "vitest";
import { hexToRgba, posFillAlpha, POS_FILL_MAX } from "../renderers";

describe("position box translucency", () => {
  it("honours the full 0-100% zone fill range (default 7% is not a cap)", () => {
    // Regression: slider + renderer both capped zone fill at 12%.
    expect(POS_FILL_MAX).toBe(1);
    expect(posFillAlpha(0.45)).toBe(0.45);
    expect(posFillAlpha(1)).toBe(1);
    expect(posFillAlpha(1.5)).toBe(1);
    expect(posFillAlpha(-0.2)).toBe(0);
    // New positions keep the tasteful default; existing values are kept.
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

import type { DrawingLine } from "../../../../pages/trading/constants";
import { calcPosition, positionCalcInput, type PosStatsMode } from "../position-calc";
import { evaluatePosition, normalizedPositionDrawing } from "../position-live";
import {
  compactPositionLines,
  fullCenterLines,
  liveChipText,
  placePositionSurface,
  positionBadgeText,
  positionInfoSurface,
  positionLevelColor,
  positionStatsCardLines,
  positionSurfaceAlpha,
  renderEntry,
} from "../renderers";
import { axisPriceLabelEntries, priceLabelsOn } from "../settings-model";
import type { DrawCtxInfo, EntryState, ResolvedEntry } from "../types";

const posDrawing = (patch: Partial<DrawingLine> = {}): DrawingLine => ({
  id: "p1",
  type: "position",
  price: 100,
  stopPrice: 95,
  targetPrice: 110,
  time: 1000,
  time2: 2000,
  side: "long",
  color: "#2962ff",
  accountSize: 10000,
  riskPct: 1,
  contractSize: 100,
  compactStats: true,
  ...patch,
});

const info: DrawCtxInfo = {
  accountEquity: 0,
  contractSize: 100,
  priceFormat: (p) => p.toFixed(2),
  posMarketMode: "live",
};

const openLive = evaluatePosition(posDrawing(), [
  { time: 1000, open: 100, high: 104, low: 99, close: 102 },
], { livePrice: 105, liveTime: 1030 })!;

describe("position live pill / badge / chip text", () => {
  it("compact mode is the stats card collapsed to exactly one line", () => {
    const d = posDrawing();
    const calc = calcPosition(positionCalcInput(d, info)!);
    const lines = compactPositionLines(d, calc, info, openLive);
    expect(lines).toEqual(["Long · RR 2.00 · Live +1.00R · TP 110.00 · SL 95.00"]);
    expect(compactPositionLines(d, calc, info)).toEqual([
      "Long · RR 2.00 · Plan · TP 110.00 · SL 95.00",
    ]);
  });

  it("expanded card carries direction/RR, live R/%/$, MFE/MAE, entry/TP/SL + distances", () => {
    const d = posDrawing({ compactStats: false });
    const calc = calcPosition(positionCalcInput(d, info)!);
    const lines = fullCenterLines(d, calc, info, openLive);
    expect(lines[0]).toContain("Long · RR 2.00");
    // +1.00R, +5.00%, risk $100 at 1% of $10k -> +$100
    expect(lines[1]).toBe("Live · +1.00R · +5.00% · +$100");
    expect(lines[2]).toBe("MFE +1.00R · MAE −0.20R");
    expect(lines[3]).toBe("Entry 100.00 · now 105.00 (+5.00)");
    expect(lines[4]).toBe("TP · 110.00 · +10.00 · +10.00% · +$200");
    expect(lines[5]).toBe("SL · 95.00 · −5.00 · −5.00% · −$100");
    expect(lines[6]).toContain("Bal TP");
  });

  it("short card % reads directional: TP positive, SL negative", () => {
    const d = posDrawing({ side: "short", stopPrice: 105, targetPrice: 90 });
    const calc = calcPosition(positionCalcInput(d, info)!);
    const lines = fullCenterLines(d, calc, info, null);
    expect(lines[0]).toContain("Short · RR 2.00");
    expect(lines).toContain("TP · 90.00 · −10.00 · +10.00% · +$200");
    expect(lines).toContain("SL · 105.00 · +5.00 · −5.00% · −$100");
  });

  it("card tones use readable primary/secondary + profit/loss segments", () => {
    const d = posDrawing({ compactStats: false });
    const calc = calcPosition(positionCalcInput(d, info)!);
    const lines = positionStatsCardLines(d, calc, info, openLive);
    expect(lines[0]![0]!.tone).toBe("primary");
    expect(lines[2]![0]!.tone).toBe("secondary"); // MFE/MAE
    expect(lines[4]![0]!.tone).toBe("profit"); // TP
    expect(lines[5]![0]!.tone).toBe("loss"); // SL
  });

  it("chip labels live vs last vs replay vs pending honestly", () => {
    expect(liveChipText(openLive, "live")).toBe("Live +1.00R");
    expect(liveChipText(openLive, "closed")).toBe("Last +1.00R");
    expect(liveChipText(openLive, "replay")).toBe("Replay +1.00R");
    const pending = evaluatePosition({ ...posDrawing(), time: 9999 }, [])!;
    expect(liveChipText(pending, "live")).toBe("Pending");
    // Completed resting chip is state + R only (time/gap live in the card).
    const tp = evaluatePosition(posDrawing(), [
      { time: 1000, open: 100, high: 111, low: 99, close: 108 },
    ])!;
    expect(liveChipText(tp, "live")).toBe("TP hit +2.00R");
    const sl = evaluatePosition(posDrawing(), [
      { time: 1000, open: 100, high: 101, low: 94, close: 96 },
    ])!;
    expect(liveChipText(sl, "live")).toBe("SL hit −1.00R");
    const amb = evaluatePosition(posDrawing(), [
      { time: 1000, open: 100, high: 112, low: 93, close: 105 },
    ])!;
    expect(liveChipText(amb, "live")).toBe("TP+SL ambiguous");
  });

  it("badge shows hit kind, realized R and time; ambiguous is flagged", () => {
    const tp = evaluatePosition(posDrawing(), [
      { time: 1000, open: 100, high: 111, low: 99, close: 108 },
    ])!;
    expect(positionBadgeText(tp)).toMatch(/^TP hit \+2\.00R · /);
    const amb = evaluatePosition(posDrawing(), [
      { time: 1000, open: 100, high: 112, low: 93, close: 105 },
    ])!;
    expect(positionBadgeText(amb)).toContain("ambiguous");
    const gap = evaluatePosition(posDrawing(), [
      { time: 1000, open: 92, high: 93, low: 91, close: 92 },
    ])!;
    expect(positionBadgeText(gap)).toMatch(/^SL hit −1\.60R · .*gap/);
  });
});

describe("position axis labels", () => {
  it("entry neutral / SL red / TP green by default, toggle off hides all", () => {
    const d = posDrawing();
    expect(priceLabelsOn(d)).toBe(true);
    expect(axisPriceLabelEntries(d, false)).toEqual([
      { price: 100, color: "#787b86" },
      { price: 95, color: "#f23645" },
      { price: 110, color: "#089981" },
    ]);
    expect(axisPriceLabelEntries(posDrawing({ showPriceLabels: false }), true)).toEqual([]);
  });

  it("custom profit/loss/entry colours carry to the axis tags", () => {
    const d = posDrawing({ profitColor: "#00aa00", lossColor: "#aa0000", posEntryColor: "#123456" });
    expect(axisPriceLabelEntries(d, false).map((l) => l.color)).toEqual([
      "#123456",
      "#aa0000",
      "#00aa00",
    ]);
  });
});

describe("zone colour follows direction + side-of-entry", () => {
  it("long: above entry profit, below loss — regardless of stored identity", () => {
    expect(positionLevelColor("long", 100, 110, "P", "L")).toBe("P");
    expect(positionLevelColor("long", 100, 95, "P", "L")).toBe("L");
  });

  it("short: below entry profit, above loss", () => {
    expect(positionLevelColor("short", 100, 90, "P", "L")).toBe("P");
    expect(positionLevelColor("short", 100, 105, "P", "L")).toBe("L");
  });

  it("axis tags match zones for inverted-anchor legacy drawings", () => {
    // Long saved with target below / stop above (dragged down).
    const invLong = posDrawing({ targetPrice: 95, stopPrice: 110 });
    expect(axisPriceLabelEntries(invLong, false)).toEqual([
      { price: 100, color: "#787b86" },
      { price: 110, color: "#089981" }, // above entry = profit colour
      { price: 95, color: "#f23645" }, // below entry = loss colour
    ]);
    // Short saved with target above / stop below (dragged up).
    const invShort = posDrawing({ side: "short", targetPrice: 105, stopPrice: 90 });
    expect(axisPriceLabelEntries(invShort, false)).toEqual([
      { price: 100, color: "#787b86" },
      { price: 90, color: "#089981" }, // below entry = profit for short
      { price: 105, color: "#f23645" },
    ]);
    // Custom colours follow the same side rule (settings swatch mapping).
    const custom = posDrawing({
      targetPrice: 95,
      stopPrice: 110,
      profitColor: "#00aa00",
      lossColor: "#aa0000",
    });
    expect(axisPriceLabelEntries(custom, false).map((l) => l.color)).toEqual([
      "#787b86",
      "#00aa00",
      "#aa0000",
    ]);
  });

  it("normalized drawing swaps identities only when inverted, prices unchanged", () => {
    const inv = posDrawing({ targetPrice: 95, stopPrice: 110 });
    const nd = normalizedPositionDrawing(inv);
    expect(nd.targetPrice).toBe(110);
    expect(nd.stopPrice).toBe(95);
    expect(inv.targetPrice).toBe(95); // stored drawing untouched
    const normal = posDrawing();
    expect(normalizedPositionDrawing(normal)).toBe(normal);
  });
});

describe("exactly one info surface", () => {
  const states: EntryState[] = ["normal", "hovered", "selected", "preview"];
  it("mode × state matrix: card replaces chip, never both", () => {
    const expected: Record<PosStatsMode, Record<EntryState, string>> = {
      always: { normal: "card", hovered: "card", selected: "card", preview: "card" },
      hover: { normal: "chip", hovered: "card", selected: "card", preview: "card" },
      select: { normal: "chip", hovered: "chip", selected: "card", preview: "card" },
    };
    for (const mode of ["always", "hover", "select"] as PosStatsMode[]) {
      for (const state of states) {
        expect(positionInfoSurface(mode, state, true, true)).toBe(expected[mode][state]);
      }
    }
    // No card data -> chip still shows; neither -> none.
    expect(positionInfoSurface("always", "normal", false, true)).toBe("chip");
    expect(positionInfoSurface("hover", "normal", true, false)).toBe("none");
  });

  it("placement: outside right edge, flips left, then above/below, clamped", () => {
    const base = { xa: 100, xb: 300, yTop: 150, yBottom: 250, yEntry: 200, width: 180, height: 100, paneWidth: 800, paneHeight: 400 };
    expect(placePositionSurface(base)).toEqual({ x: 308, y: 150, side: "right" });
    // Box near right edge -> flip to left of the box.
    expect(placePositionSurface({ ...base, xa: 500, xb: 700 }).side).toBe("left");
    expect(placePositionSurface({ ...base, xa: 500, xb: 700 }).x).toBe(312);
    // Box spans the pane -> above the box.
    const wide = placePositionSurface({ ...base, xa: 20, xb: 780 });
    expect(wide.side).toBe("above");
    expect(wide.y).toBe(42);
    // No room above either -> below, clamped in-pane.
    const below = placePositionSurface({ ...base, xa: 20, xb: 780, yTop: 60, yBottom: 160, yEntry: 110 });
    expect(below.side).toBe("below");
    expect(below.y + 100).toBeLessThanOrEqual(400);
    // Entry near pane bottom -> card clamped, still outside horizontally.
    const clamped = placePositionSurface({ ...base, yEntry: 390 });
    expect(clamped.y + 100).toBeLessThanOrEqual(396);
  });

  it("fade ramp floors legible and completes", () => {
    expect(positionSurfaceAlpha(0)).toBe(0.88);
    expect(positionSurfaceAlpha(70)).toBeCloseTo(0.94);
    expect(positionSurfaceAlpha(140)).toBe(1);
    expect(positionSurfaceAlpha(10_000)).toBe(1);
  });
});

// ── Render integration with a recording fake canvas ─────────────────────────

interface FakeRender {
  texts: Array<{ text: string; x: number; y: number; style: string }>;
  rects: Array<{ x: number; y: number; w: number; h: number; style: string }>;
  surfaces: Array<{ x: number; y: number; w: number; h: number }>;
}

function renderFake(
  d: DrawingLine,
  state: EntryState,
  live: ReturnType<typeof evaluatePosition>,
): FakeRender {
  const texts: FakeRender["texts"] = [];
  const rects: FakeRender["rects"] = [];
  const roundRects: FakeRender["surfaces"] = [];
  const ctx: Record<string, unknown> = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textBaseline: "",
    save() {},
    restore() {},
    beginPath() {},
    clip() {},
    rect() {},
    arc() {},
    fill() {},
    stroke() {},
    moveTo() {},
    lineTo() {},
    setLineDash() {},
    measureText: (t: string) => ({ width: t.length * 6 }),
    roundRect: (x: number, y: number, w: number, h: number) => {
      roundRects.push({ x, y, w, h });
    },
    fillRect: (x: number, y: number, w: number, h: number) => {
      rects.push({ x, y, w, h, style: String(ctx.fillStyle) });
    },
    strokeRect() {},
    fillText: (text: string, x: number, y: number) => {
      texts.push({ text, x, y, style: String(ctx.fillStyle) });
    },
  };
  const scope = {
    context: ctx,
    horizontalPixelRatio: 1,
    verticalPixelRatio: 1,
    bitmapSize: { width: 800, height: 400 },
  };
  // Price -> y: entry 100 at y=200, 4px per point, up = higher price.
  const yOf = (price: number) => 200 - (price - 100) * 4;
  const entry: ResolvedEntry = {
    d,
    x1: 100,
    x2: 300,
    y1: yOf(d.price),
    y2: null,
    yStop: d.stopPrice != null ? yOf(d.stopPrice) : null,
    yTarget: d.targetPrice != null ? yOf(d.targetPrice) : null,
    posLive: live,
    yLive: live?.currentPrice != null ? yOf(live.currentPrice) : null,
    state,
  };
  renderEntry(scope as never, entry, info);
  // Card strip clip reuses the same roundRect; dedupe to count surfaces.
  const surfaces = roundRects.filter(
    (r, i) => roundRects.findIndex((o) => o.x === r.x && o.y === r.y && o.w === r.w && o.h === r.h) === i,
  );
  return { texts, rects, surfaces };
}

const PROFIT_FILL = "rgba(8, 153, 129, 0.07)";
const LOSS_FILL = "rgba(242, 54, 69, 0.07)";
const zoneRects = (r: FakeRender) =>
  r.rects.filter((x) => x.style === PROFIT_FILL || x.style === LOSS_FILL);

describe("rendered position: zones + one surface (fake canvas)", () => {
  it("inverted long, open, resting: profit zone ABOVE entry is green, chip only outside box", () => {
    const d = posDrawing({ targetPrice: 95, stopPrice: 110, posStatsMode: "hover", compactStats: false });
    const live = evaluatePosition(d, [
      { time: 1000, open: 100, high: 104, low: 99, close: 105 },
    ])!;
    expect(live.status).toBe("open");
    expect(live.rMultiple).toBeCloseTo(1); // risk = entry->95 after normalization
    const r = renderFake(d, "normal", live);
    const zones = zoneRects(r);
    const above = zones.find((z) => z.y < 200)!;
    const below = zones.find((z) => z.y >= 200)!;
    expect(above.style).toBe(PROFIT_FILL);
    expect(below.style).toBe(LOSS_FILL);
    // Exactly one surface: the resting chip, outside the box right edge.
    expect(r.surfaces).toHaveLength(1);
    expect(r.surfaces[0]!.x).toBeGreaterThanOrEqual(308);
    expect(r.texts.map((t) => t.text)).toEqual(["Live +1.00R"]);
  });

  it("inverted long, hover: card REPLACES chip, TP is the profit-side level", () => {
    const d = posDrawing({ targetPrice: 95, stopPrice: 110, posStatsMode: "hover", compactStats: false });
    const live = evaluatePosition(d, [
      { time: 1000, open: 100, high: 104, low: 99, close: 105 },
    ])!;
    const r = renderFake(d, "hovered", live);
    expect(r.surfaces).toHaveLength(1);
    expect(r.surfaces[0]!.x).toBeGreaterThanOrEqual(308); // outside box, no interior cover
    const all = r.texts.map((t) => t.text).join("\n");
    expect(all).toContain("Long · RR 2.00");
    expect(all).toContain("TP · 110.00");
    expect(all).toContain("SL · 95.00");
    expect(r.texts.map((t) => t.text)).not.toContain("Live +1.00R"); // no chip duplicate
  });

  it("inverted short, open: profit zone BELOW entry green, loss above red", () => {
    const d = posDrawing({ side: "short", targetPrice: 105, stopPrice: 90, posStatsMode: "hover" });
    const live = evaluatePosition(d, [
      { time: 1000, open: 100, high: 101, low: 96, close: 95 },
    ])!;
    expect(live.inProfit).toBe(true);
    const r = renderFake(d, "normal", live);
    const zones = zoneRects(r);
    expect(zones.find((z) => z.y < 200)!.style).toBe(LOSS_FILL);
    expect(zones.find((z) => z.y >= 200)!.style).toBe(PROFIT_FILL);
    expect(r.texts.map((t) => t.text)).toEqual(["Live +1.00R"]);
  });

  it("normal short + normal long keep their colours (no regression)", () => {
    const short = posDrawing({ side: "short", targetPrice: 90, stopPrice: 105, posStatsMode: "hover" });
    const shortLive = evaluatePosition(short, [
      { time: 1000, open: 100, high: 101, low: 96, close: 95 },
    ])!;
    const rs = renderFake(short, "normal", shortLive);
    expect(zoneRects(rs).find((z) => z.y < 200)!.style).toBe(LOSS_FILL);
    expect(zoneRects(rs).find((z) => z.y >= 200)!.style).toBe(PROFIT_FILL);

    const longLive = evaluatePosition(posDrawing({ posStatsMode: "hover" }), [
      { time: 1000, open: 100, high: 104, low: 99, close: 102 },
    ])!;
    const rl = renderFake(posDrawing({ posStatsMode: "hover" }), "normal", longLive);
    expect(zoneRects(rl).find((z) => z.y < 200)!.style).toBe(PROFIT_FILL);
    expect(zoneRects(rl).find((z) => z.y >= 200)!.style).toBe(LOSS_FILL);
  });

  it("pending (future entry) inverted long: zones correct, Pending chip only", () => {
    const d = posDrawing({ targetPrice: 95, stopPrice: 110, time: 9999, posStatsMode: "hover" });
    const live = evaluatePosition(d, [])!;
    expect(live.status).toBe("pending");
    const r = renderFake(d, "normal", live);
    expect(zoneRects(r).find((z) => z.y < 200)!.style).toBe(PROFIT_FILL);
    expect(zoneRects(r).find((z) => z.y >= 200)!.style).toBe(LOSS_FILL);
    expect(r.surfaces).toHaveLength(1);
    expect(r.texts.map((t) => t.text)).toEqual(["Pending"]);
  });

  it("TP-hit inverted long: resting chip state+R, selected card carries hit info, never both", () => {
    const d = posDrawing({ targetPrice: 95, stopPrice: 110, posStatsMode: "select", compactStats: false });
    const live = evaluatePosition(d, [
      { time: 1000, open: 100, high: 111, low: 99, close: 108 },
    ])!;
    expect(live.status).toBe("tp-hit");
    const resting = renderFake(d, "normal", live);
    expect(resting.surfaces).toHaveLength(1);
    expect(resting.texts.map((t) => t.text)).toEqual(["TP hit +2.00R"]);

    const selected = renderFake(d, "selected", live);
    expect(selected.surfaces).toHaveLength(1);
    const all = selected.texts.map((t) => t.text).join("\n");
    expect(all).toMatch(/TP hit \+2\.00R · /); // hit time in card
    expect(all).toContain("MFE +2.00R");
    expect(selected.texts.map((t) => t.text)).not.toContain("TP hit +2.00R");
  });

  it("SL-hit + always mode: card rests, no chip duplicate", () => {
    const d = posDrawing({ posStatsMode: "always", compactStats: true });
    const live = evaluatePosition(d, [
      { time: 1000, open: 100, high: 101, low: 94, close: 96 },
    ])!;
    expect(live.status).toBe("sl-hit");
    const r = renderFake(d, "normal", live);
    expect(r.surfaces).toHaveLength(1);
    expect(r.texts.map((t) => t.text).join("")).toBe(
      "Long · RR 2.00 · SL hit −1.00R · TP 110.00 · SL 95.00",
    );
  });

  it("progress fill follows direction: in-profit long fills profit colour", () => {
    const d = posDrawing({ targetPrice: 95, stopPrice: 110, posStatsMode: "hover" });
    const live = evaluatePosition(d, [
      { time: 1000, open: 100, high: 104, low: 99, close: 105 },
    ])!;
    const r = renderFake(d, "normal", live);
    // Progress fill is the 0.2-alpha rect from entry to current price.
    const progress = r.rects.find((x) => x.style === "rgba(8, 153, 129, 0.2)");
    expect(progress).toBeDefined();
    expect(progress!.y).toBeLessThan(200); // above entry, profit side
  });
});
