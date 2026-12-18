import {
  type AreaData,
  type BarData,
  type BaselineData,
  type CandlestickData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LineData,
  LineStyle,
  LineType,
  PriceScaleMode,
  type Time,
} from "lightweight-charts";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ALERTS_CHANGED_EVENT,
  kandlAlertsApi,
  type PriceAlertItem,
} from "../../adapter/kandl-hub.ts";
import type {
  ChartStyle,
  LinePatternStyle,
  PriceScaleModePref,
} from "../../hooks/useChartPreferences.ts";
import { hexWithOpacity } from "./chartFormatters.ts";
import type { ChartColors } from "./constants.ts";
import { getMinMove } from "./utils.ts";

export function toLineStyle(pattern: LinePatternStyle): LineStyle {
  if (pattern === "solid") return LineStyle.Solid;
  if (pattern === "dashed") return LineStyle.Dashed;
  return LineStyle.Dotted;
}

export function toPriceScaleMode(mode: PriceScaleModePref): PriceScaleMode {
  if (mode === "log") return PriceScaleMode.Logarithmic;
  if (mode === "percentage") return PriceScaleMode.Percentage;
  return PriceScaleMode.Normal;
}

export function buildTimeFormatter(timezone: string): ((time: number) => string) | undefined {
  if (!timezone || timezone === "local") return undefined;
  try {
    const fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    return (t: number) => fmt.format(new Date(t * 1000));
  } catch {
    return undefined;
  }
}

export interface AlertOverlayPrefs {
  visible: boolean;
  color: string;
  style: LinePatternStyle;
  /** True: only enabled alerts draw lines. False: paused alerts draw dimmed too. */
  onlyActive?: boolean;
}

/**
 * Draws active Hub price alerts for `selectedSymbol` directly onto the chart
 * as crisp price lines, refreshing automatically on WS/API changes.
 */
export function useChartAlertsOverlay(
  seriesRef: React.RefObject<ISeriesApi<"Candlestick"> | null>,
  selectedSymbol: string,
  pipDigits: number,
  chartEpoch: number,
  alertPrefs?: AlertOverlayPrefs,
): PriceAlertItem[] {
  const [alerts, setAlerts] = useState<PriceAlertItem[]>([]);
  const linesRef = useRef<IPriceLine[]>([]);
  const visible = alertPrefs?.visible ?? true;
  const lineColor = alertPrefs?.color || "#f59e0b";
  const axisColor = alertPrefs?.color || "#d97706";
  const lineStylePref = alertPrefs?.style ?? "dashed";
  const onlyActive = alertPrefs?.onlyActive ?? true;

  useEffect(() => {
    let active = true;
    const load = () => {
      kandlAlertsApi
        .list()
        .then((list) => {
          if (active) setAlerts(list);
        })
        .catch(() => {
          /* non-hub adapter (demo/binance/hl) */
        });
    };
    load();
    window.addEventListener(ALERTS_CHANGED_EVENT, load);
    return () => {
      active = false;
      window.removeEventListener(ALERTS_CHANGED_EVENT, load);
    };
  }, [selectedSymbol]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;

    const clearLines = () => {
      for (const pl of linesRef.current) {
        try {
          series.removePriceLine(pl);
        } catch {
          /* ignore */
        }
      }
      linesRef.current = [];
    };

    clearLines();
    if (!visible) return;

    const resolvedStyle = toLineStyle(lineStylePref);
    const matching = alerts.filter(
      (a) =>
        (a.enabled || !onlyActive) && a.symbol.toUpperCase() === selectedSymbol.toUpperCase(),
    );
    for (const a of matching) {
      const tag = a.condition === "above" ? "▲" : a.condition === "below" ? "▼" : "◆";
      const baseLabel = a.note ? `🔔 ${tag} ${a.note}` : `🔔 ${tag} Alert`;
      const label = a.enabled ? baseLabel : `${baseLabel} (paused)`;
      const pl = series.createPriceLine({
        price: a.targetPrice,
        color: a.enabled ? lineColor : "#64748b",
        lineWidth: 1,
        lineStyle: a.enabled ? resolvedStyle : LineStyle.Dotted,
        axisLabelVisible: true,
        title: label,
        axisLabelColor: a.enabled ? axisColor : "#64748b",
        axisLabelTextColor: "#ffffff",
      });
      linesRef.current.push(pl);
    }

    return () => {
      clearLines();
    };
  }, [
    seriesRef,
    alerts,
    selectedSymbol,
    pipDigits,
    chartEpoch,
    visible,
    lineColor,
    axisColor,
    lineStylePref,
    onlyActive,
  ]);

  // All symbol alerts incl. paused — axis markers show paused bells so
  // Resume is reachable from the chart; price lines above still respect
  // the onlyActive preference.
  return alerts.filter(
    (a) => a.symbol.toUpperCase() === selectedSymbol.toUpperCase(),
  );
}

// ── Alternate chart series (bars, line, area, baseline, step-line, high-low) ──

type AltSeriesEntry =
  | { kind: "ohlc"; series: ISeriesApi<"Bar"> }
  | { kind: "value"; series: ISeriesApi<"Line"> | ISeriesApi<"Area"> | ISeriesApi<"Baseline"> };

const ALT_CHART_STYLES: ReadonlySet<ChartStyle> = new Set<ChartStyle>([
  "bars",
  "line",
  "area",
  "baseline",
  "step-line",
  "high-low",
]);

function computeBaselineAnchor(data: readonly CandlestickData<Time>[]): number {
  if (data.length === 0) return 0;
  if (data.length === 1) return data[0]!.close;
  const closes = data
    .map((d) => d.close)
    .filter((v) => Number.isFinite(v))
    .sort((a, b) => a - b);
  if (closes.length === 0) return data[0]!.close;
  const mid = Math.floor(closes.length / 2);
  return closes.length % 2 === 1 ? closes[mid]! : (closes[mid - 1]! + closes[mid]!) / 2;
}

function createAlternateSeries(
  chart: IChartApi,
  chartStyle: ChartStyle,
  data: CandlestickData<Time>[],
  colors: { up: string; down: string },
  lineColor: string,
  priceFormat: { type: "price"; precision: number; minMove: number },
): AltSeriesEntry | null {
  switch (chartStyle) {
    case "bars": {
      const s = chart.addBarSeries({
        upColor: colors.up,
        downColor: colors.down,
        priceFormat,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      s.setData(data as BarData<Time>[]);
      return { kind: "ohlc", series: s };
    }
    case "high-low": {
      const s = chart.addBarSeries({
        upColor: colors.up,
        downColor: colors.down,
        openVisible: false,
        thinBars: false,
        priceFormat,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      s.setData(data as BarData<Time>[]);
      return { kind: "ohlc", series: s };
    }
    case "line": {
      const s = chart.addLineSeries({
        color: lineColor,
        lineWidth: 2,
        priceFormat,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      s.setData(data.map((d) => ({ time: d.time, value: d.close })) as LineData<Time>[]);
      return { kind: "value", series: s };
    }
    case "step-line": {
      const s = chart.addLineSeries({
        color: lineColor,
        lineWidth: 2,
        lineType: LineType.WithSteps,
        priceFormat,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      s.setData(data.map((d) => ({ time: d.time, value: d.close })) as LineData<Time>[]);
      return { kind: "value", series: s };
    }
    case "area": {
      const s = chart.addAreaSeries({
        lineColor,
        topColor: hexWithOpacity(lineColor, 32),
        bottomColor: hexWithOpacity(lineColor, 2),
        lineWidth: 2,
        priceFormat,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      s.setData(data.map((d) => ({ time: d.time, value: d.close })) as AreaData<Time>[]);
      return { kind: "value", series: s };
    }
    case "baseline": {
      const basePrice = computeBaselineAnchor(data);
      const s = chart.addBaselineSeries({
        baseValue: { type: "price", price: basePrice },
        topLineColor: colors.up,
        topFillColor1: hexWithOpacity(colors.up, 28),
        topFillColor2: hexWithOpacity(colors.up, 4),
        bottomLineColor: colors.down,
        bottomFillColor1: hexWithOpacity(colors.down, 4),
        bottomFillColor2: hexWithOpacity(colors.down, 28),
        lineWidth: 2,
        priceFormat,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      s.setData(data.map((d) => ({ time: d.time, value: d.close })) as BaselineData<Time>[]);
      return { kind: "value", series: s };
    }
    default:
      return null;
  }
}

/**
 * Renders alternate chart styles (`bars`, `line`, `area`, `baseline`, `step-line`,
 * `high-low`) as a synced series while keeping the primary candlestick series
 * attached for drawings & plugins. Returns `syncAltLiveBar` to stream live ticks.
 */
export function useAlternateChartSeries(
  chartRef: React.RefObject<IChartApi | null>,
  candleSeriesRef: React.RefObject<ISeriesApi<"Candlestick"> | null>,
  chartStyle: ChartStyle,
  data: CandlestickData<Time>[],
  colors: ChartColors,
  pipDigits: number,
  chartEpoch: number,
  lineSeriesColor = "",
): (bar: CandlestickData<Time>) => void {
  const altRef = useRef<AltSeriesEntry | null>(null);

  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries) return;

    const removeAlt = () => {
      if (altRef.current) {
        try {
          chart.removeSeries(altRef.current.series);
        } catch {
          /* ignore */
        }
        altRef.current = null;
      }
    };

    removeAlt();

    const usesAlt = ALT_CHART_STYLES.has(chartStyle);
    candleSeries.applyOptions({ visible: !usesAlt });
    if (!usesAlt) return;

    const minMove = getMinMove(pipDigits);
    const priceFormat = { type: "price" as const, precision: pipDigits, minMove };
    const resolvedLineColor = lineSeriesColor || "#2962ff";

    altRef.current = createAlternateSeries(
      chart,
      chartStyle,
      data,
      { up: colors.up, down: colors.down },
      resolvedLineColor,
      priceFormat,
    );

    return () => {
      removeAlt();
      try {
        candleSeries.applyOptions({ visible: true });
      } catch {
        /* ignore during chart teardown */
      }
    };
  }, [
    chartRef,
    candleSeriesRef,
    chartStyle,
    data,
    colors.up,
    colors.down,
    lineSeriesColor,
    pipDigits,
    chartEpoch,
  ]);

  return useCallback((bar: CandlestickData<Time>) => {
    const entry = altRef.current;
    if (!entry) return;
    try {
      if (entry.kind === "ohlc") {
        entry.series.update(bar as BarData<Time>);
      } else {
        entry.series.update({ time: bar.time, value: bar.close });
      }
    } catch {
      /* timestamp older than series or torn down */
    }
  }, []);
}

// ── Price reference lines (visible High/Low + Previous Day Close) ─────────────

export interface PriceReferenceLinesOptions {
  showHighLow: boolean;
  showPrevDayClose: boolean;
  prevDayCloseColor: string;
  pipDigits: number;
  chartEpoch: number;
}

function findVisibleHighLow(
  chart: IChartApi,
  data: readonly CandlestickData<Time>[],
): { high: number; low: number } | null {
  if (data.length === 0) return null;
  const range = chart.timeScale().getVisibleLogicalRange();
  let start = 0;
  let end = data.length - 1;
  if (range) {
    start = Math.max(0, Math.floor(range.from));
    end = Math.min(data.length - 1, Math.ceil(range.to));
  }
  if (start > end) {
    start = 0;
    end = data.length - 1;
  }

  let high = -Infinity;
  let low = Infinity;
  for (let i = start; i <= end; i++) {
    const bar = data[i]!;
    if (bar.high > high) high = bar.high;
    if (bar.low < low) low = bar.low;
  }
  if (!Number.isFinite(high) || !Number.isFinite(low)) return null;
  return { high, low };
}

export function findPrevDayClose(
  data: readonly { time: number | Time; close: number }[],
): number | null {
  if (data.length === 0) return null;
  const todayUtcStartSec = Math.floor(Date.now() / 86_400_000) * 86_400;
  const lastSec = data[data.length - 1]!.time as number;
  // On historical replay slices (>3 days old), anchor to the latest bar's UTC day boundary.
  const boundarySec =
    todayUtcStartSec - lastSec > 3 * 86_400
      ? Math.floor(lastSec / 86_400) * 86_400
      : todayUtcStartSec;

  for (let i = data.length - 1; i >= 0; i--) {
    const bar = data[i]!;
    if ((bar.time as number) < boundarySec && Number.isFinite(bar.close)) {
      return bar.close;
    }
  }
  return null;
}

/**
 * Draws optional visible-range High/Low dashed price lines and a Previous Day
 * Close (`PDC`) dashed reference line onto the primary candlestick series.
 */
export function usePriceReferenceLines(
  chartRef: React.RefObject<IChartApi | null>,
  seriesRef: React.RefObject<ISeriesApi<"Candlestick"> | null>,
  data: CandlestickData<Time>[],
  opts: PriceReferenceLinesOptions,
): void {
  const { showHighLow, showPrevDayClose, prevDayCloseColor, pipDigits, chartEpoch } = opts;

  // Visible-range High / Low lines
  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series || !showHighLow || data.length === 0) return;

    let highLine: IPriceLine | null = null;
    let lowLine: IPriceLine | null = null;
    let prevHigh: number | null = null;
    let prevLow: number | null = null;
    let rafId = 0;

    const removeLines = () => {
      if (highLine) {
        try {
          series.removePriceLine(highLine);
        } catch {
          /* ignore */
        }
        highLine = null;
      }
      if (lowLine) {
        try {
          series.removePriceLine(lowLine);
        } catch {
          /* ignore */
        }
        lowLine = null;
      }
    };

    const syncHighLow = () => {
      const hl = findVisibleHighLow(chart, data);
      if (!hl) {
        removeLines();
        prevHigh = null;
        prevLow = null;
        return;
      }
      if (hl.high !== prevHigh) {
        prevHigh = hl.high;
        const highOpts = {
          price: hl.high,
          color: "#089981",
          lineWidth: 1 as const,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: "High",
          axisLabelColor: "#089981",
          axisLabelTextColor: "#ffffff",
        };
        if (highLine) {
          try {
            highLine.applyOptions(highOpts);
          } catch {
            highLine = series.createPriceLine(highOpts);
          }
        } else {
          highLine = series.createPriceLine(highOpts);
        }
      }
      if (hl.low !== prevLow) {
        prevLow = hl.low;
        const lowOpts = {
          price: hl.low,
          color: "#f23645",
          lineWidth: 1 as const,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: "Low",
          axisLabelColor: "#f23645",
          axisLabelTextColor: "#ffffff",
        };
        if (lowLine) {
          try {
            lowLine.applyOptions(lowOpts);
          } catch {
            lowLine = series.createPriceLine(lowOpts);
          }
        } else {
          lowLine = series.createPriceLine(lowOpts);
        }
      }
    };

    const onRangeChange = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        syncHighLow();
      });
    };

    syncHighLow();
    const timeScale = chart.timeScale();
    timeScale.subscribeVisibleLogicalRangeChange(onRangeChange);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      try {
        timeScale.unsubscribeVisibleLogicalRangeChange(onRangeChange);
      } catch {
        /* ignore during chart teardown */
      }
      removeLines();
    };
  }, [chartRef, seriesRef, data, showHighLow, pipDigits, chartEpoch]);

  // Previous Day Close (PDC) line
  useEffect(() => {
    const series = seriesRef.current;
    if (!series || !showPrevDayClose || data.length === 0) return;

    const pdc = findPrevDayClose(data);
    if (pdc == null) return;

    const color = prevDayCloseColor || "#94a3b8";
    const line = series.createPriceLine({
      price: pdc,
      color,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: "PDC",
      axisLabelColor: color,
      axisLabelTextColor: "#ffffff",
    });

    return () => {
      try {
        series.removePriceLine(line);
      } catch {
        /* ignore during chart teardown */
      }
    };
  }, [seriesRef, data, showPrevDayClose, prevDayCloseColor, pipDigits, chartEpoch]);
}
