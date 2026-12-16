import { useCallback, useEffect, useMemo, useRef } from "react";
import type { IChartApi, ISeriesApi, CandlestickData, Time } from "lightweight-charts";
import { LineStyle } from "lightweight-charts";
import {
  sma,
  ema,
  rsi,
  macd,
  bollingerBands,
  atr,
  stochastic,
  vwap,
  INDICATOR_REGISTRY,
  type CandleData,
  type IndicatorConfig,
  type IndicatorType,
} from "../../lib/indicators.ts";
import { toIndicatorCandles } from "./utils.ts";
import { CHART_COLORS } from "./constants.ts";

export interface IndicatorReadout {
  id: string;
  label: string;
  color: string;
  value: string;
}

export interface UseIndicatorsResult {
  activeBuiltInSubPanes: string[];
  readIndicatorValues: (seriesData?: ReadonlyMap<unknown, unknown>) => IndicatorReadout[];
}

type IndicatorSeriesApi = ISeriesApi<"Line"> | ISeriesApi<"Histogram">;

interface IndicatorMetaEntry {
  id: IndicatorType;
  label: string;
  color: string;
  readValue: (seriesData?: ReadonlyMap<unknown, unknown>) => string;
}

const SUB_PANE_BY_TYPE: Partial<Record<IndicatorType, string>> = {
  RSI: "rsi",
  MACD: "macd",
  ATR: "atr",
  STOCH: "stoch",
};

function lastPointValue(points: ReadonlyArray<{ value: number }>): number | null {
  const last = points[points.length - 1];
  return last && Number.isFinite(last.value) ? last.value : null;
}

function readSeriesPoint(
  seriesData: ReadonlyMap<unknown, unknown> | undefined,
  series: IndicatorSeriesApi,
  fallback: number | null,
): number | null {
  if (seriesData) {
    const point = seriesData.get(series) as { value?: number } | undefined;
    if (point && typeof point.value === "number" && Number.isFinite(point.value)) {
      return point.value;
    }
    if (seriesData.size > 0) return null;
  }
  return fallback;
}

function formatNum(value: number | null, fixedDecimals?: number): string {
  if (value == null || !Number.isFinite(value)) return "";
  if (fixedDecimals != null) return value.toFixed(fixedDecimals);
  const abs = Math.abs(value);
  if (abs === 0) return "0.00";
  if (abs >= 1000) return value.toFixed(2);
  if (abs >= 10) return value.toFixed(3);
  if (abs >= 1) return value.toFixed(4);
  return value.toFixed(5);
}

function attachIndicatorSeries(
  chart: IChartApi,
  type: IndicatorType,
  config: IndicatorConfig,
  indCandles: CandleData[],
  upColor: string,
  downColor: string,
  seriesMap: Map<string, IndicatorSeriesApi>,
): IndicatorMetaEntry | null {
  switch (type) {
    case "SMA": {
      const period = config.defaultParams.period!;
      const data = sma(indCandles, period);
      const s = chart.addLineSeries({ color: config.color, lineWidth: 1, priceScaleId: "right" });
      s.setData(data.map((p) => ({ time: p.time as Time, value: p.value })));
      seriesMap.set("SMA", s);
      const latest = lastPointValue(data);
      return {
        id: "SMA",
        label: `SMA(${period})`,
        color: config.color,
        readValue: (sd) => formatNum(readSeriesPoint(sd, s, latest)),
      };
    }
    case "EMA": {
      const period = config.defaultParams.period!;
      const data = ema(indCandles, period);
      const s = chart.addLineSeries({ color: config.color, lineWidth: 1, priceScaleId: "right" });
      s.setData(data.map((p) => ({ time: p.time as Time, value: p.value })));
      seriesMap.set("EMA", s);
      const latest = lastPointValue(data);
      return {
        id: "EMA",
        label: `EMA(${period})`,
        color: config.color,
        readValue: (sd) => formatNum(readSeriesPoint(sd, s, latest)),
      };
    }
    case "RSI": {
      const period = config.defaultParams.period ?? 14;
      const data = rsi(indCandles, period);
      const s = chart.addLineSeries({ color: config.color, lineWidth: 1, priceScaleId: "rsi" });
      s.setData(data.map((p) => ({ time: p.time as Time, value: p.value })));
      seriesMap.set("RSI", s);
      const refHigh = chart.addLineSeries({
        color: "#555",
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        priceScaleId: "rsi",
      });
      refHigh.setData(data.map((p) => ({ time: p.time as Time, value: 70 })));
      seriesMap.set("RSI-70", refHigh);
      const refLow = chart.addLineSeries({
        color: "#555",
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        priceScaleId: "rsi",
      });
      refLow.setData(data.map((p) => ({ time: p.time as Time, value: 30 })));
      seriesMap.set("RSI-30", refLow);
      const latest = lastPointValue(data);
      return {
        id: "RSI",
        label: `RSI(${period})`,
        color: config.color,
        readValue: (sd) => formatNum(readSeriesPoint(sd, s, latest), 2),
      };
    }
    case "MACD": {
      const fast = config.defaultParams.fast ?? 12;
      const slow = config.defaultParams.slow ?? 26;
      const signal = config.defaultParams.signal ?? 9;
      const data = macd(indCandles, fast, slow, signal);
      const mLine = chart.addLineSeries({ color: "#2196f3", lineWidth: 1, priceScaleId: "macd" });
      mLine.setData(data.macd.map((p) => ({ time: p.time as Time, value: p.value })));
      seriesMap.set("MACD-line", mLine);
      const sLine = chart.addLineSeries({ color: "#ff9800", lineWidth: 1, priceScaleId: "macd" });
      sLine.setData(data.signal.map((p) => ({ time: p.time as Time, value: p.value })));
      seriesMap.set("MACD-signal", sLine);
      const histo = chart.addHistogramSeries({ priceScaleId: "macd" });
      histo.setData(
        data.histogram.map((p) => ({
          time: p.time as Time,
          value: p.value,
          color: p.value >= 0 ? upColor + "99" : downColor + "99",
        })),
      );
      seriesMap.set("MACD-hist", histo);
      const latestM = lastPointValue(data.macd);
      const latestS = lastPointValue(data.signal);
      return {
        id: "MACD",
        label: `MACD(${fast},${slow},${signal})`,
        color: config.color,
        readValue: (sd) => {
          const mv = formatNum(readSeriesPoint(sd, mLine, latestM));
          const sv = formatNum(readSeriesPoint(sd, sLine, latestS));
          if (!mv) return "";
          return sv ? `${mv} / ${sv}` : mv;
        },
      };
    }
    case "BOLL": {
      const period = config.defaultParams.period ?? 20;
      const stdDev = config.defaultParams.stdDev ?? 2;
      const data = bollingerBands(indCandles, period, stdDev);
      const upper = chart.addLineSeries({
        color: config.color + "80",
        lineWidth: 1,
        priceScaleId: "right",
      });
      upper.setData(data.upper.map((p) => ({ time: p.time as Time, value: p.value })));
      seriesMap.set("BOLL-upper", upper);
      const mid = chart.addLineSeries({
        color: config.color,
        lineWidth: 1,
        priceScaleId: "right",
      });
      mid.setData(data.middle.map((p) => ({ time: p.time as Time, value: p.value })));
      seriesMap.set("BOLL-mid", mid);
      const lower = chart.addLineSeries({
        color: config.color + "80",
        lineWidth: 1,
        priceScaleId: "right",
      });
      lower.setData(data.lower.map((p) => ({ time: p.time as Time, value: p.value })));
      seriesMap.set("BOLL-lower", lower);
      const latestU = lastPointValue(data.upper);
      const latestM = lastPointValue(data.middle);
      const latestL = lastPointValue(data.lower);
      return {
        id: "BOLL",
        label: `BB(${period},${stdDev})`,
        color: config.color,
        readValue: (sd) => {
          const mv = formatNum(readSeriesPoint(sd, mid, latestM));
          if (!mv) return "";
          const uv = formatNum(readSeriesPoint(sd, upper, latestU));
          const lv = formatNum(readSeriesPoint(sd, lower, latestL));
          return uv && lv ? `${uv} / ${mv} / ${lv}` : mv;
        },
      };
    }
    case "ATR": {
      const period = config.defaultParams.period ?? 14;
      const data = atr(indCandles, period);
      const s = chart.addLineSeries({ color: config.color, lineWidth: 1, priceScaleId: "atr" });
      s.setData(data.map((p) => ({ time: p.time as Time, value: p.value })));
      seriesMap.set("ATR", s);
      const latest = lastPointValue(data);
      return {
        id: "ATR",
        label: `ATR(${period})`,
        color: config.color,
        readValue: (sd) => formatNum(readSeriesPoint(sd, s, latest)),
      };
    }
    case "STOCH": {
      const kPeriod = config.defaultParams.kPeriod ?? 14;
      const dPeriod = config.defaultParams.dPeriod ?? 3;
      const data = stochastic(indCandles, kPeriod, dPeriod);
      const kLine = chart.addLineSeries({ color: "#ab47bc", lineWidth: 1, priceScaleId: "stoch" });
      kLine.setData(data.k.map((p) => ({ time: p.time as Time, value: p.value })));
      seriesMap.set("STOCH-K", kLine);
      const dLine = chart.addLineSeries({ color: "#ff7043", lineWidth: 1, priceScaleId: "stoch" });
      dLine.setData(data.d.map((p) => ({ time: p.time as Time, value: p.value })));
      seriesMap.set("STOCH-D", dLine);
      const latestK = lastPointValue(data.k);
      const latestD = lastPointValue(data.d);
      return {
        id: "STOCH",
        label: `STOCH(${kPeriod},${dPeriod})`,
        color: config.color,
        readValue: (sd) => {
          const kv = formatNum(readSeriesPoint(sd, kLine, latestK), 1);
          const dv = formatNum(readSeriesPoint(sd, dLine, latestD), 1);
          if (!kv) return "";
          return dv ? `${kv} / ${dv}` : kv;
        },
      };
    }
    case "VWAP": {
      const data = vwap(indCandles);
      const s = chart.addLineSeries({
        color: config.color,
        lineWidth: 2,
        lineStyle: LineStyle.Dashed,
        priceScaleId: "right",
      });
      s.setData(data.map((p) => ({ time: p.time as Time, value: p.value })));
      seriesMap.set("VWAP", s);
      const latest = lastPointValue(data);
      return {
        id: "VWAP",
        label: "VWAP",
        color: config.color,
        readValue: (sd) => formatNum(readSeriesPoint(sd, s, latest)),
      };
    }
  }
}

export function useIndicators(
  chartRef: React.RefObject<IChartApi | null>,
  candleSeriesRef: React.RefObject<ISeriesApi<"Candlestick"> | null>,
  chartData: CandlestickData<Time>[],
  activeIndicators: IndicatorType[],
  isDark: boolean,
  volumeData?: Array<{ time: Time; value: number }>,
  chartEpoch = 0,
): UseIndicatorsResult {
  const indicatorSeriesRef = useRef<Map<string, IndicatorSeriesApi>>(new Map());
  const indicatorMetaRef = useRef<IndicatorMetaEntry[]>([]);
  const colors = isDark ? CHART_COLORS.dark : CHART_COLORS.light;

  const activeBuiltInSubPanes = useMemo(() => {
    const panes: string[] = [];
    for (const type of activeIndicators) {
      const id = SUB_PANE_BY_TYPE[type];
      if (id && !panes.includes(id)) panes.push(id);
    }
    return panes;
  }, [activeIndicators]);

  const readIndicatorValues = useCallback(
    (seriesData?: ReadonlyMap<unknown, unknown>): IndicatorReadout[] =>
      indicatorMetaRef.current.map((entry) => ({
        id: entry.id,
        label: entry.label,
        color: entry.color,
        value: entry.readValue(seriesData),
      })),
    [],
  );

  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const seriesMap = indicatorSeriesRef.current;

    const clearAll = () => {
      if (chart) {
        for (const [, series] of seriesMap) {
          try {
            chart.removeSeries(series);
          } catch {
            /* already removed */
          }
        }
      }
      seriesMap.clear();
      indicatorMetaRef.current = [];
    };

    clearAll();
    if (!chart || !candleSeries || chartData.length === 0 || activeIndicators.length === 0) {
      return;
    }

    const indCandles = toIndicatorCandles(chartData, volumeData);
    const meta: IndicatorMetaEntry[] = [];

    for (const type of activeIndicators) {
      const config = INDICATOR_REGISTRY.find((r) => r.type === type);
      if (!config) continue;
      const entry = attachIndicatorSeries(
        chart,
        type,
        config,
        indCandles,
        colors.up,
        colors.down,
        seriesMap,
      );
      if (entry) meta.push(entry);
    }
    indicatorMetaRef.current = meta;

    return () => {
      clearAll();
    };
  }, [
    chartRef,
    candleSeriesRef,
    activeIndicators,
    chartData,
    volumeData,
    colors.up,
    colors.down,
    chartEpoch,
  ]);

  return useMemo(
    () => ({ activeBuiltInSubPanes, readIndicatorValues }),
    [activeBuiltInSubPanes, readIndicatorValues],
  );
}
