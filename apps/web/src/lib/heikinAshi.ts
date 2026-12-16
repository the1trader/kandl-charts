export interface OhlcBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

/**
 * Pure Heikin-Ashi transformation. Preserves `time` and `volume` while
 * smoothing OHLC according to standard TradingView Heikin-Ashi formulas.
 */
export function toHeikinAshi<T extends OhlcBar>(bars: readonly T[]): T[] {
  if (bars.length === 0) return [];
  const out: T[] = [];
  let prevOpen = 0;
  let prevClose = 0;

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!;
    const haClose = (b.open + b.high + b.low + b.close) / 4;
    const haOpen = i === 0 ? (b.open + b.close) / 2 : (prevOpen + prevClose) / 2;
    const haHigh = Math.max(b.high, haOpen, haClose);
    const haLow = Math.min(b.low, haOpen, haClose);

    out.push({
      ...b,
      open: haOpen,
      high: haHigh,
      low: haLow,
      close: haClose,
    });
    prevOpen = haOpen;
    prevClose = haClose;
  }
  return out;
}
