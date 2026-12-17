import {
  LineStyle,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type LineWidth,
  type Time,
} from "lightweight-charts";
import { useEffect, useMemo } from "react";
import {
  CustomIndicatorPrimitive,
  applyPaneMargins,
  executeCustomScript,
  hydrateCustomScriptsFromAdapter,
  useCustomScripts,
  type CandleOHLCV,
  type ExecutionResult,
  type OutputScene,
  type SceneHistogramPoint,
  type SceneLineStyle,
  type ScenePlotPoint,
  type ScriptDefinition,
} from "../../lib/custom-indicators/index.ts";
import { TF_INTERVAL_MS, type Timeframe } from "./constants.ts";

export interface UseCustomIndicatorsOptions {
  chartRef: React.RefObject<IChartApi | null>;
  candleSeriesRef: React.RefObject<ISeriesApi<"Candlestick"> | null>;
  chartData: CandlestickData<Time>[];
  volumeData: Array<{ time: Time; value: number }>;
  timeframe: Timeframe;
  selectedSymbol: string;
  timezone: string;
  chartEpoch: number;
  activeBuiltInSubPanes: string[];
  showVolume: boolean;
  hiddenIndicators?: ReadonlySet<string>;
  hideAllIndicators?: boolean;
  /** Scales and lines > Indicators and financials: axis value labels on/off. */
  showPriceLabels?: boolean;
}

interface EnabledPlotItem {
  scriptId: string;
  scene: OutputScene;
}

function toChartLineStyle(style?: SceneLineStyle): LineStyle {
  if (style === "dashed") return LineStyle.Dashed;
  if (style === "dotted") return LineStyle.Dotted;
  return LineStyle.Solid;
}

function toChartLineWidth(width?: number): LineWidth {
  if (typeof width !== "number" || !Number.isFinite(width)) return 1;
  const clamped = Math.min(4, Math.max(1, Math.round(width)));
  return clamped as LineWidth;
}

function resolveTimezone(tz: string): string {
  if (!tz || tz === "local") {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }
  return tz;
}

function toSortedLineData(points: readonly ScenePlotPoint[]): LineData<Time>[] {
  if (points.length === 0) return [];
  const byTime = new Map<number, number>();
  for (const pt of points) {
    if (Number.isFinite(pt.time) && Number.isFinite(pt.value)) {
      byTime.set(pt.time, pt.value);
    }
  }
  return [...byTime.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([time, value]) => ({ time: time as Time, value }));
}

function toSortedHistogramData(points: readonly SceneHistogramPoint[]): HistogramData<Time>[] {
  if (points.length === 0) return [];
  const byTime = new Map<number, { value: number; color: string }>();
  for (const pt of points) {
    if (Number.isFinite(pt.time) && Number.isFinite(pt.value)) {
      byTime.set(pt.time, { value: pt.value, color: pt.color });
    }
  }
  return [...byTime.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([time, item]) => ({ time: time as Time, value: item.value, color: item.color }));
}

export function useCustomIndicators(opts: UseCustomIndicatorsOptions): {
  activeCustomSubPanes: string[];
  resultsByScriptId: Record<string, ExecutionResult>;
  enabledScripts: ScriptDefinition[];
} {
  const {
    chartRef,
    candleSeriesRef,
    chartData,
    volumeData,
    timeframe,
    selectedSymbol,
    timezone,
    chartEpoch,
    activeBuiltInSubPanes,
    showVolume,
    hiddenIndicators,
    hideAllIndicators = false,
    showPriceLabels = true,
  } = opts;

  useEffect(() => {
    void hydrateCustomScriptsFromAdapter();
  }, []);

  const scripts = useCustomScripts();
  const resolvedTz = useMemo(() => resolveTimezone(timezone), [timezone]);

  const ohlcv = useMemo<CandleOHLCV[]>(() => {
    if (chartData.length === 0) return [];
    const volMap = new Map<number, number>();
    for (const v of volumeData) {
      if (typeof v.time === "number" && Number.isFinite(v.value)) {
        volMap.set(v.time, v.value);
      }
    }
    const bars: CandleOHLCV[] = [];
    for (const c of chartData) {
      if (typeof c.time !== "number") continue;
      bars.push({
        time: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: volMap.get(c.time) ?? 0,
      });
    }
    return bars;
  }, [chartData, volumeData]);

  const intervalSec = Math.max(60, Math.round((TF_INTERVAL_MS[timeframe] ?? 900_000) / 1000));

  const { resultsByScriptId, activeCustomSubPanes, enabledScenes, enabledPlotItems } =
    useMemo(() => {
      const results: Record<string, ExecutionResult> = {};
      const customSubPanes: string[] = [];
      const scenes: OutputScene[] = [];
      const plotItems: EnabledPlotItem[] = [];

      for (const script of scripts) {
        if (!script.enabled) continue;
        const result = executeCustomScript(script.code, ohlcv, script.inputs, {
          symbol: selectedSymbol,
          timeframe,
          timezone: resolvedTz,
        });
        results[script.id] = result;
        if (!result.ok) continue;

        const isHidden = hideAllIndicators || Boolean(hiddenIndicators?.has(`custom:${script.id}`));
        if (isHidden) continue;

        scenes.push(result.scene);

        const hasOscPlot =
          result.scene.plots.some((p) => p.pane === "osc") ||
          result.scene.histograms.some((h) => h.pane === "osc");
        if (hasOscPlot) {
          customSubPanes.push(`custom:${script.id}`);
        }

        if (result.scene.plots.length > 0 || result.scene.histograms.length > 0) {
          plotItems.push({ scriptId: script.id, scene: result.scene });
        }
      }

      return {
        resultsByScriptId: results,
        activeCustomSubPanes: customSubPanes,
        enabledScenes: scenes,
        enabledPlotItems: plotItems,
      };
    }, [scripts, ohlcv, selectedSymbol, timeframe, resolvedTz, hiddenIndicators, hideAllIndicators]);

  const enabledScripts = useMemo(() => scripts.filter((s) => s.enabled), [scripts]);

  // Attach a single CustomIndicatorPrimitive for boxes, bgZones, lines, main hlines, markers, labels.
  useEffect(() => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    if (!chart || !series || enabledScenes.length === 0) return;

    const primitive = new CustomIndicatorPrimitive();
    try {
      series.attachPrimitive(primitive);
    } catch {
      return;
    }

    primitive.setIntervalSec(intervalSec);
    primitive.setScenes(enabledScenes);

    return () => {
      try {
        series.detachPrimitive(primitive);
      } catch {
        /* chart/series may already be disposed */
      }
    };
  }, [chartRef, candleSeriesRef, chartEpoch, enabledScenes, intervalSec]);

  // Render custom line plots, histograms, oscillator reference lines, and non-overlapping pane margins.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const createdSeries: Array<ISeriesApi<"Line"> | ISeriesApi<"Histogram">> = [];

    for (const item of enabledPlotItems) {
      const { scriptId, scene } = item;
      const oscScaleId = `custom:${scriptId}`;
      const oscRange = scene.oscScaleRange;
      const autoscaleInfoProvider = oscRange
        ? () => ({
            priceRange: {
              minValue: oscRange[0],
              maxValue: oscRange[1],
            },
          })
        : undefined;

      let firstOscSeries: ISeriesApi<"Line"> | ISeriesApi<"Histogram"> | null = null;

      for (const plot of scene.plots) {
        const isOsc = plot.pane === "osc";
        const priceScaleId = isOsc ? oscScaleId : "right";
        try {
          const lineSeries = chart.addLineSeries({
            color: plot.color,
            lineWidth: toChartLineWidth(plot.lineWidth),
            lineStyle: toChartLineStyle(plot.lineStyle),
            priceScaleId,
            title: plot.title,
            priceLineVisible: false,
            lastValueVisible: showPriceLabels,
            ...(isOsc && autoscaleInfoProvider ? { autoscaleInfoProvider } : {}),
          });
          lineSeries.setData(toSortedLineData(plot.data));
          createdSeries.push(lineSeries);
          if (isOsc && !firstOscSeries) {
            firstOscSeries = lineSeries;
          }
        } catch {
          /* ignore series creation errors during chart teardown */
        }
      }

      for (const hist of scene.histograms) {
        const isOsc = hist.pane === "osc";
        const priceScaleId = isOsc ? oscScaleId : "right";
        try {
          const histSeries = chart.addHistogramSeries({
            priceScaleId,
            title: hist.title,
            priceLineVisible: false,
            lastValueVisible: showPriceLabels,
            ...(isOsc && autoscaleInfoProvider ? { autoscaleInfoProvider } : {}),
          });
          histSeries.setData(toSortedHistogramData(hist.data));
          createdSeries.push(histSeries);
          if (isOsc && !firstOscSeries) {
            firstOscSeries = histSeries;
          }
        } catch {
          /* ignore series creation errors during chart teardown */
        }
      }

      if (firstOscSeries) {
        for (const hl of scene.hlines) {
          if (hl.pane !== "osc") continue;
          try {
            firstOscSeries.createPriceLine({
              price: hl.price,
              color: hl.color,
              lineWidth: toChartLineWidth(hl.lineWidth),
              lineStyle: toChartLineStyle(hl.lineStyle),
              axisLabelVisible: hl.axisLabel ?? false,
              title: hl.title ?? "",
            });
          } catch {
            /* ignore if series disposed */
          }
        }
      }
    }

    applyPaneMargins(chart, [...activeBuiltInSubPanes, ...activeCustomSubPanes], showVolume);

    return () => {
      for (const series of createdSeries) {
        try {
          chart.removeSeries(series);
        } catch {
          /* chart may already be disposed */
        }
      }
    };
  }, [chartRef, chartEpoch, enabledPlotItems, activeBuiltInSubPanes, activeCustomSubPanes, showVolume, showPriceLabels]);

  return {
    activeCustomSubPanes,
    resultsByScriptId,
    enabledScripts,
  };
}
