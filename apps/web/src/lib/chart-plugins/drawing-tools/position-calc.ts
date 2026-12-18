import type { DrawingLine } from "../../../pages/trading/constants";

/**
 * Position (trade setup) calculator — TradingView long/short position math.
 *
 * Quantity is in LOTS: lots = risk$ / (|entry − stop| × contractSize), where
 * contractSize is units per 1.0 lot from symbol metadata (XAUUSD 100,
 * EURUSD 100000, crypto 1). With leverage set, quantity is additionally
 * capped TV-style: lots ≤ account × leverage / (entry × contractSize), and
 * the smaller of the two wins. PnL at a level = distance × lots ×
 * contractSize, so a leverage-capped trade risks less than the planned risk$.
 */

export interface PositionCalcInput {
  side: "long" | "short";
  entry: number;
  stop: number;
  target: number;
  /** Account size in money; 0 = unknown (no quantity/money readout). */
  accountSize: number;
  riskMode: "pct" | "amount";
  riskPct: number;
  riskAmount: number;
  /** Units per 1.0 lot; <= 0 is treated as 1. */
  contractSize: number;
  /** 0 = leverage cap off. */
  leverage: number;
  qtyPrecision: number;
}

export interface PositionCalc {
  riskDist: number;
  rewardDist: number;
  rr: number;
  /** Signed price-move % to target / stop: (level − entry) / entry × 100. */
  targetPct: number;
  stopPct: number;
  /** Planned risk money before any leverage cap (0 when account unknown). */
  plannedRisk: number;
  /** Quantity in lots, rounded to qtyPrecision (0 when not computable). */
  lots: number;
  /** Unrounded quantity — kept so tiny sizes don't read as exactly zero. */
  lotsRaw: number;
  leverageCapped: boolean;
  /** Money at target (positive when target is on the profit side). */
  tpPnl: number;
  /** Money at stop (negative when stop is on the loss side). */
  slPnl: number;
  balanceTp: number;
  balanceSl: number;
  /** "lot" for contract instruments, "qty" when contractSize is 1. */
  qtyUnit: "lot" | "qty";
  hasMoney: boolean;
}

export function calcPosition(input: PositionCalcInput): PositionCalc {
  const { entry, stop, target } = input;
  const contractSize = input.contractSize > 0 ? input.contractSize : 1;
  const accountSize = Math.max(0, input.accountSize || 0);
  const riskDist = Math.abs(entry - stop);
  const rewardDist = Math.abs(target - entry);
  const rr = riskDist > 0 ? rewardDist / riskDist : 0;
  const pct = (level: number) => (entry !== 0 ? ((level - entry) / entry) * 100 : 0);
  const plannedRisk =
    accountSize > 0
      ? input.riskMode === "amount"
        ? Math.max(0, input.riskAmount || 0)
        : (accountSize * Math.max(0, input.riskPct || 0)) / 100
      : 0;

  let lotsRaw = 0;
  let leverageCapped = false;
  if (plannedRisk > 0 && riskDist > 0) {
    lotsRaw = plannedRisk / (riskDist * contractSize);
    if (input.leverage > 0 && entry > 0) {
      const cap = (accountSize * input.leverage) / (entry * contractSize);
      if (cap < lotsRaw) {
        lotsRaw = cap;
        leverageCapped = true;
      }
    }
  }
  const precision = Math.min(8, Math.max(0, Math.round(input.qtyPrecision ?? 2)));
  const factor = 10 ** precision;
  const lots = Math.round(lotsRaw * factor) / factor;
  // PnL follows the rounded quantity the trader would actually place; if
  // rounding erased it entirely, fall back to the raw size so the money
  // readout still reflects the planned risk instead of showing $0.
  const effectiveLots = lots > 0 ? lots : lotsRaw;
  const dir = input.side === "short" ? -1 : 1;
  const tpPnl = dir * (target - entry) * effectiveLots * contractSize;
  const slPnl = dir * (stop - entry) * effectiveLots * contractSize;

  return {
    riskDist,
    rewardDist,
    rr,
    targetPct: pct(target),
    stopPct: pct(stop),
    plannedRisk,
    lots,
    lotsRaw,
    leverageCapped,
    tpPnl,
    slPnl,
    balanceTp: accountSize + tpPnl,
    balanceSl: accountSize + slPnl,
    qtyUnit: contractSize > 1 ? "lot" : "qty",
    hasMoney: accountSize > 0 && riskDist > 0,
  };
}

/**
 * Calculator input for a stored position drawing. Account size falls back
 * to live equity; contract size falls back to symbol metadata.
 */
export function positionCalcInput(
  d: DrawingLine,
  ctx: { accountEquity: number; contractSize: number },
): PositionCalcInput | null {
  if (d.stopPrice == null || d.targetPrice == null) return null;
  return {
    side: d.side === "short" ? "short" : "long",
    entry: d.price,
    stop: d.stopPrice,
    target: d.targetPrice,
    accountSize: d.accountSize ?? (ctx.accountEquity > 0 ? ctx.accountEquity : 0),
    riskMode: d.riskMode === "amount" ? "amount" : "pct",
    riskPct: d.riskPct ?? 1,
    riskAmount: d.riskAmount ?? 0,
    contractSize: d.contractSize ?? (ctx.contractSize > 0 ? ctx.contractSize : 1),
    leverage: d.leverage ?? 0,
    qtyPrecision: d.qtyPrecision ?? 2,
  };
}

export function formatMoney(v: number): string {
  const sign = v < 0 ? "−$" : "+$";
  const abs = Math.abs(v);
  const body =
    abs >= 1000
      ? abs.toLocaleString("en-US", { maximumFractionDigits: 0 })
      : abs.toFixed(abs >= 100 || Number.isInteger(abs) ? 0 : 2);
  return `${sign}${body}`;
}

export function formatBalance(v: number): string {
  return `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

export function formatLots(calc: PositionCalc, precision: number): string {
  const p = Math.min(8, Math.max(0, Math.round(precision ?? 2)));
  if (calc.lots > 0) return calc.lots.toFixed(p);
  if (calc.lotsRaw > 0) return calc.lotsRaw.toPrecision(2);
  return (0).toFixed(p);
}

export function formatPct(v: number): string {
  return `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}%`;
}

/** When position stats render: always, on hover/selection, or selection only. */
export type PosStatsMode = "always" | "hover" | "select";

/**
 * Stored mode with back-compat: positions saved before modes existed keep
 * stats always visible (or selection-only if Always-show was turned off),
 * so nothing vanishes for existing users.
 */
export function resolvePosStatsMode(
  d: Pick<DrawingLine, "posStatsMode" | "alwaysShowStats">,
): PosStatsMode {
  if (d.posStatsMode === "always" || d.posStatsMode === "hover" || d.posStatsMode === "select") {
    return d.posStatsMode;
  }
  return d.alwaysShowStats === false ? "select" : "always";
}

export function shouldShowPosStats(
  mode: PosStatsMode,
  state: "normal" | "hovered" | "selected" | "preview",
): boolean {
  if (mode === "always") return true;
  if (mode === "hover") return state !== "normal";
  return state === "selected" || state === "preview";
}
