import type { PositionPnlMode } from "../../hooks/useChartPreferences.ts";

/**
 * Format the PnL shown on a position's SL/TP chart line, honoring
 * Trading settings > Position PnL display (money / pips / percent).
 * Pure so it can be unit-tested without mounting the chart.
 */
export function formatPositionPnlLabel(input: {
  mode: PositionPnlMode;
  side: string;
  entryPrice: number;
  targetPrice: number;
  quantity: number;
  contractSize: number;
  pipDigits: number;
}): string {
  const { mode, side, entryPrice, targetPrice, quantity, contractSize, pipDigits } = input;
  const direction = side === "LONG" ? 1 : -1;
  const move = (targetPrice - entryPrice) * direction;

  if (mode === "percent") {
    const pct = entryPrice ? (move / entryPrice) * 100 : 0;
    return `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`;
  }
  if (mode === "pips") {
    // Same pip convention as formatSpreadPips: 5/3-digit quotes carry an
    // extra fractional digit, so one pip is 10x the last digit.
    const pipSize =
      pipDigits === 5 || pipDigits === 3 ? 10 ** -(pipDigits - 1) : 10 ** -pipDigits;
    const pips = pipSize > 0 ? move / pipSize : 0;
    return `${pips >= 0 ? "+" : ""}${pips.toFixed(1)} pips`;
  }
  const pnl = move * quantity * contractSize;
  return `${pnl >= 0 ? "+" : "-"}$${Math.abs(pnl).toFixed(2)}`;
}
