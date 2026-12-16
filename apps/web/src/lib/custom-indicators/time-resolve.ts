/**
 * Fractional-safe time ↔ pixel coordinate resolver for Kandl Script primitives.
 *
 * Matches the interpolation/extrapolation strategy in `drawing-tools/resolve.ts`
 * so timestamps on exact bars, inside weekend/session gaps, or in future right
 * whitespace (such as extending an active session box to its scheduled close)
 * map cleanly to pane pixels without snapping to x=0.
 */

import type { IChartApi, ISeriesApi, Logical, SeriesOptionsMap, Time } from "lightweight-charts";

export type AnyChartSeries = ISeriesApi<keyof SeriesOptionsMap>;

export interface TimeResolver {
  timeToX(unixSec: number): number | null;
  priceToY(price: number): number | null;
  paneWidth(): number;
  barSpacing(): number;
}

function lowerBound(data: readonly { time: Time }[], time: number): number {
  let lo = 0;
  let hi = data.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((data[mid]!.time as number) < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function logicalToX(ts: ReturnType<IChartApi["timeScale"]>, logical: number): number | null {
  const lo = Math.floor(logical);
  const xLo = ts.logicalToCoordinate(lo as Logical);
  if (xLo === null) return null;
  const frac = logical - lo;
  if (frac === 0) return xLo;
  const xHi = ts.logicalToCoordinate((lo + 1) as Logical);
  if (xHi === null) return null;
  return xLo + frac * (xHi - xLo);
}

function timeToLogical(
  data: readonly { time: Time }[],
  intervalSec: number,
  time: number,
): number | null {
  if (data.length === 0 || intervalSec <= 0) return null;
  const firstTime = data[0]!.time as number;
  const lastTime = data[data.length - 1]!.time as number;
  if (time <= firstTime) return (time - firstTime) / intervalSec;
  if (time >= lastTime) return data.length - 1 + (time - lastTime) / intervalSec;
  const idx = lowerBound(data, time);
  const t1 = data[idx - 1]!.time as number;
  const t2 = data[idx]!.time as number;
  return idx - 1 + (time - t1) / Math.max(t2 - t1, 1);
}

/**
 * Create a per-render-pass coordinate resolver for `chart` and `series`.
 */
export function makeTimeResolver(
  chart: IChartApi,
  series: AnyChartSeries,
  intervalSec: number,
): TimeResolver {
  const ts = chart.timeScale();
  const data = series.data();
  const safeInterval = Number.isFinite(intervalSec) && intervalSec > 0 ? intervalSec : 60;

  // Estimate current pixel spacing between adjacent bars once per pass.
  let cachedBarSpacing: number | null = null;
  const computeBarSpacing = (): number => {
    if (cachedBarSpacing !== null) return cachedBarSpacing;
    const x0 = ts.logicalToCoordinate(0 as Logical);
    const x1 = ts.logicalToCoordinate(1 as Logical);
    if (x0 !== null && x1 !== null && x1 > x0) {
      cachedBarSpacing = x1 - x0;
    } else {
      cachedBarSpacing = 6;
    }
    return cachedBarSpacing;
  };

  return {
    timeToX(unixSec: number): number | null {
      if (!Number.isFinite(unixSec)) return null;
      const direct = ts.timeToCoordinate(unixSec as Time);
      if (direct !== null) return direct;
      const logical = timeToLogical(data, safeInterval, unixSec);
      if (logical === null) return null;
      return logicalToX(ts, logical);
    },

    priceToY(price: number): number | null {
      if (!Number.isFinite(price)) return null;
      return series.priceToCoordinate(price);
    },

    paneWidth(): number {
      return ts.width();
    },

    barSpacing(): number {
      return computeBarSpacing();
    },
  };
}
