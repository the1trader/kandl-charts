/**
 * Non-overlapping vertical price-scale margin layout for Lightweight Charts v4.
 *
 * Stacks built-in oscillators (`rsi`, `macd`, `atr`, `stoch`) alongside custom
 * script sub-panes (`custom:<id>`) at the bottom of the canvas while keeping
 * `"right"` (candles) and `"volume"` cleanly separated above them.
 */

import type { IChartApi } from "lightweight-charts";

export interface ScaleMargin {
  top: number;
  bottom: number;
}

export interface ComputedPaneLayout {
  right: ScaleMargin;
  volume: ScaleMargin;
  subPanes: Record<string, ScaleMargin>;
}

function roundMargin(v: number): number {
  return Math.round(Math.max(0, Math.min(0.95, v)) * 10000) / 10000;
}

/**
 * Pure margin solver so tests and callers can inspect exact pane geometry.
 */
export function computePaneMargins(
  subPaneIds: readonly string[],
  showVolume: boolean,
): ComputedPaneLayout {
  // Deduplicate while preserving deterministic display order.
  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const id of subPaneIds) {
    if (id && !seen.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
    }
  }

  const n = uniqueIds.length;
  if (n === 0) {
    return {
      right: { top: 0.06, bottom: showVolume ? 0.18 : 0.06 },
      volume: { top: 0.85, bottom: 0 },
      subPanes: {},
    };
  }

  const gap = 0.015;
  const maxTotalSub = 0.5;
  const rawPaneH = Math.min(0.18, (maxTotalSub - gap * (n - 1)) / n);
  const paneH = Math.max(0.08, rawPaneH);
  const totalSub = n * paneH + (n - 1) * gap;

  const subPanes: Record<string, ScaleMargin> = {};
  for (let i = 0; i < n; i++) {
    const id = uniqueIds[i]!;
    const bottom = (n - 1 - i) * (paneH + gap);
    const top = 1 - bottom - paneH;
    subPanes[id] = {
      top: roundMargin(top),
      bottom: roundMargin(bottom),
    };
  }

  if (showVolume) {
    const volH = 0.09;
    const volBottom = totalSub + gap;
    const volTop = 1 - volBottom - volH;
    const mainBottom = volBottom + volH + 0.02;
    return {
      right: { top: 0.05, bottom: roundMargin(mainBottom) },
      volume: { top: roundMargin(volTop), bottom: roundMargin(volBottom) },
      subPanes,
    };
  }

  return {
    right: { top: 0.05, bottom: roundMargin(totalSub + 0.025) },
    volume: { top: 0.85, bottom: 0 },
    subPanes,
  };
}

/**
 * Apply non-overlapping `scaleMargins` to `"right"`, `"volume"`, and every
 * active oscillator / custom sub-pane price scale on `chart`.
 */
export function applyPaneMargins(
  chart: IChartApi,
  subPaneIds: readonly string[],
  showVolume: boolean,
): void {
  const layout = computePaneMargins(subPaneIds, showVolume);

  try {
    chart.priceScale("right").applyOptions({ scaleMargins: layout.right });
  } catch {
    // Main scale may be unavailable during chart teardown.
  }

  if (showVolume) {
    try {
      chart.priceScale("volume").applyOptions({ scaleMargins: layout.volume });
    } catch {
      // Volume scale not yet attached.
    }
  }

  for (const [id, margins] of Object.entries(layout.subPanes)) {
    try {
      chart.priceScale(id).applyOptions({ scaleMargins: margins });
    } catch {
      // Sub-pane scale may not have any series attached yet.
    }
  }
}
