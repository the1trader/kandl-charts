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
import { calcPosition, positionCalcInput } from "../position-calc";
import { evaluatePosition } from "../position-live";
import {
  compactPositionLines,
  fullCenterLines,
  liveChipText,
  positionBadgeText,
} from "../renderers";
import { axisPriceLabelEntries, priceLabelsOn } from "../settings-model";
import type { DrawCtxInfo } from "../types";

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
  it("compact pill gains a live R line between head and TP/SL", () => {
    const d = posDrawing();
    const calc = calcPosition(positionCalcInput(d, info)!);
    const lines = compactPositionLines(d, calc, info, openLive);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("Long · RR 2.00");
    // +1.00R, +5.00%, risk $100 at 1% of $10k -> +$100
    expect(lines[1]).toBe("Live · +1.00R · +5.00% · +$100");
    expect(lines[2]).toContain("TP");
    // Without live state the pill is exactly the old two lines.
    expect(compactPositionLines(d, calc, info)).toHaveLength(2);
  });

  it("full center lines add live R with MFE/MAE", () => {
    const d = posDrawing({ compactStats: false });
    const calc = calcPosition(positionCalcInput(d, info)!);
    const lines = fullCenterLines(d, calc, openLive, "closed");
    expect(lines[1]).toContain("Last · +1.00R");
    expect(lines[1]).toContain("MFE +1.00R · MAE −0.20R");
  });

  it("chip labels live vs last vs replay vs pending honestly", () => {
    expect(liveChipText(openLive, "live")).toBe("Live +1.00R");
    expect(liveChipText(openLive, "closed")).toBe("Last +1.00R");
    expect(liveChipText(openLive, "replay")).toBe("Replay +1.00R");
    const pending = evaluatePosition({ ...posDrawing(), time: 9999 }, [])!;
    expect(liveChipText(pending, "live")).toBe("Pending");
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
