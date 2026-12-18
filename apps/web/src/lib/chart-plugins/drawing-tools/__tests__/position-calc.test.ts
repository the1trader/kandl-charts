import { describe, expect, it } from "vitest";
import {
  calcPosition,
  formatLots,
  formatMoney,
  positionCalcInput,
  resolvePosStatsMode,
  shouldShowPosStats,
  type PositionCalcInput,
} from "../position-calc.ts";

const base: PositionCalcInput = {
  side: "long",
  entry: 3600,
  stop: 3595,
  target: 3610,
  accountSize: 10000,
  riskMode: "pct",
  riskPct: 1,
  riskAmount: 0,
  contractSize: 100,
  leverage: 0,
  qtyPrecision: 2,
};

describe("position calculator", () => {
  it("XAUUSD: $10k account, 1% risk, $5 stop, contract 100 → 0.20 lot", () => {
    const c = calcPosition(base);
    expect(c.plannedRisk).toBe(100);
    expect(c.lots).toBeCloseTo(0.2);
    expect(formatLots(c, 2)).toBe("0.20");
    expect(c.qtyUnit).toBe("lot");
    expect(c.rr).toBeCloseTo(2);
    expect(c.tpPnl).toBeCloseTo(200);
    expect(c.slPnl).toBeCloseTo(-100);
    expect(c.balanceTp).toBeCloseTo(10200);
    expect(c.balanceSl).toBeCloseTo(9900);
    expect(c.leverageCapped).toBe(false);
  });

  it("EURUSD: 50-pip stop, contract 100000 → 0.20 lot", () => {
    const c = calcPosition({
      ...base,
      entry: 1.1,
      stop: 1.095,
      target: 1.11,
      contractSize: 100000,
    });
    expect(c.lots).toBeCloseTo(0.2);
    expect(c.tpPnl).toBeCloseTo(200);
    expect(c.slPnl).toBeCloseTo(-100);
  });

  it("short mirrors money signs", () => {
    const c = calcPosition({ ...base, side: "short", stop: 3605, target: 3590 });
    expect(c.lots).toBeCloseTo(0.2);
    expect(c.tpPnl).toBeCloseTo(200);
    expect(c.slPnl).toBeCloseTo(-100);
    expect(c.targetPct).toBeLessThan(0);
    expect(c.stopPct).toBeGreaterThan(0);
  });

  it("absolute risk mode ignores account percentage", () => {
    const c = calcPosition({ ...base, riskMode: "amount", riskAmount: 250, riskPct: 9 });
    expect(c.plannedRisk).toBe(250);
    expect(c.lots).toBeCloseTo(0.5);
    expect(c.slPnl).toBeCloseTo(-250);
  });

  it("leverage cap binds below risk-based size (TV min rule)", () => {
    // Risk size would be 0.20 lot; 1x leverage on $10k at 3600×100 caps at
    // 10000 / 360000 ≈ 0.0278 lot → rounds to 0.03, risk shrinks with it.
    const c = calcPosition({ ...base, leverage: 1 });
    expect(c.leverageCapped).toBe(true);
    expect(c.lotsRaw).toBeCloseTo(10000 / 360000);
    expect(c.lots).toBeCloseTo(0.03);
    expect(Math.abs(c.slPnl)).toBeLessThan(100);
  });

  it("generous leverage does not cap", () => {
    const c = calcPosition({ ...base, leverage: 500 });
    expect(c.leverageCapped).toBe(false);
    expect(c.lots).toBeCloseTo(0.2);
  });

  it("zero stop distance and unknown account are guarded", () => {
    const zero = calcPosition({ ...base, stop: 3600 });
    expect(zero.lots).toBe(0);
    expect(zero.rr).toBe(0);
    expect(zero.hasMoney).toBe(false);
    const noAcct = calcPosition({ ...base, accountSize: 0 });
    expect(noAcct.hasMoney).toBe(false);
    expect(noAcct.lots).toBe(0);
    expect(noAcct.rr).toBeCloseTo(2);
  });

  it("crypto contract 1 reads as qty, not lot", () => {
    const c = calcPosition({
      ...base,
      entry: 100000,
      stop: 99000,
      target: 102000,
      contractSize: 1,
      qtyPrecision: 4,
    });
    expect(c.qtyUnit).toBe("qty");
    expect(c.lots).toBeCloseTo(0.1);
  });

  it("input resolution: account falls back to equity, contract to symbol", () => {
    const input = positionCalcInput(
      { id: "p", type: "position", color: "#089981", price: 3600, stopPrice: 3595, targetPrice: 3610 },
      { accountEquity: 5000, contractSize: 100 },
    );
    expect(input?.accountSize).toBe(5000);
    expect(input?.contractSize).toBe(100);
    expect(input?.riskPct).toBe(1);
    const overridden = positionCalcInput(
      {
        id: "p",
        type: "position",
        color: "#089981",
        price: 3600,
        stopPrice: 3595,
        targetPrice: 3610,
        accountSize: 20000,
        contractSize: 10,
      },
      { accountEquity: 5000, contractSize: 100 },
    );
    expect(overridden?.accountSize).toBe(20000);
    expect(overridden?.contractSize).toBe(10);
  });

  it("money formatting", () => {
    expect(formatMoney(200)).toBe("+$200");
    expect(formatMoney(-100)).toBe("−$100");
    expect(formatMoney(12345)).toBe("+$12,345");
  });
});

describe("position stats visibility mode", () => {
  it("existing positions keep stats always visible; legacy off = select", () => {
    expect(resolvePosStatsMode({})).toBe("always");
    expect(resolvePosStatsMode({ alwaysShowStats: false })).toBe("select");
    expect(resolvePosStatsMode({ posStatsMode: "hover" })).toBe("hover");
  });
  it("hover reveals on hover or selection, hidden at rest", () => {
    expect(shouldShowPosStats("hover", "normal")).toBe(false);
    expect(shouldShowPosStats("hover", "hovered")).toBe(true);
    expect(shouldShowPosStats("hover", "selected")).toBe(true);
    expect(shouldShowPosStats("hover", "preview")).toBe(true);
  });
  it("select is selection-only; always is always", () => {
    expect(shouldShowPosStats("select", "hovered")).toBe(false);
    expect(shouldShowPosStats("select", "selected")).toBe(true);
    expect(shouldShowPosStats("always", "normal")).toBe(true);
  });
});
