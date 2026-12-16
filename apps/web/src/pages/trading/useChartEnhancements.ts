import {
  type AreaData,
  type BarData,
  type CandlestickData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LineData,
  LineStyle,
  PriceScaleMode,
  type Time,
} from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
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
import type { ChartColors } from "./constants.ts";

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

/**
 * Draws active Hub price alerts for `selectedSymbol` directly onto the chart
 * as crisp amber dashed price lines, refreshing automatically on WS/API changes.
 */
export function useChartAlertsOverlay(
  seriesRef: React.RefObject<ISeriesApi<"Candlestick"> | null>,
  selectedSymbol: string,
  pipDigits: number,
  chartEpoch: number,
): void {
  const [alerts, setAlerts] = useState<PriceAlertItem[]>([]);
  const linesRef = useRef<IPriceLine[]>([]);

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

    for (const pl of linesRef.current) {
      try {
        series.removePriceLine(pl);
      } catch {
        /* ignore */
      }
    }
    linesRef.current = [];

    const matching = alerts.filter(
      (a) => a.enabled && a.symbol.toUpperCase() === selectedSymbol.toUpperCase(),
    );
    for (const a of matching) {
      const tag = a.condition === "above" ? "▲" : a.condition === "below" ? "▼" : "◆";
      const label = a.note ? `🔔 ${tag} ${a.note}` : `🔔 ${tag} Alert`;
      const pl = series.createPriceLine({
        price: a.targetPrice,
        color: "#f59e0b",
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: label,
        axisLabelColor: "#d97706",
        axisLabelTextColor: "#ffffff",
      });
      linesRef.current.push(pl);
    }

    return () => {
      for (const pl of linesRef.current) {
        try {
          series.removePriceLine(pl);
        } catch {
          /* ignore */
        }
      }
      linesRef.current = [];
    };
  }, [seriesRef, alerts, selectedSymbol, pipDigits, chartEpoch]);
}

/**
 * Renders alternate chart styles ("bars" | "line" | "area") as a synced series
 * while keeping the primary candlestick series attached for drawings & plugins.
 */
export function useAlternateChartSeries(
  chartRef: React.RefObject<IChartApi | null>,
  candleSeriesRef: React.RefObject<ISeriesApi<"Candlestick"> | null>,
  chartStyle: ChartStyle,
  data: CandlestickData<Time>[],
  colors: ChartColors,
  pipDigits: number,
  chartEpoch: number,
): void {
  const altRef = useRef<ISeriesApi<"Bar"> | ISeriesApi<"Line"> | ISeriesApi<"Area"> | null>(null);

  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries) return;

    if (altRef.current) {
      try {
        chart.removeSeries(altRef.current);
      } catch {
        /* ignore */
      }
      altRef.current = null;
    }

    const usesAlt = chartStyle === "bars" || chartStyle === "line" || chartStyle === "area";
    candleSeries.applyOptions({ visible: !usesAlt });
    if (!usesAlt) return;

    const minMove = Number((10 ** -pipDigits).toFixed(pipDigits));
    const priceFormat = { type: "price" as const, precision: pipDigits, minMove };

    if (chartStyle === "bars") {
      const s = chart.addBarSeries({
        upColor: colors.up,
        downColor: colors.down,
        priceFormat,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      s.setData(data as BarData<Time>[]);
      altRef.current = s;
    } else if (chartStyle === "line") {
      const s = chart.addLineSeries({
        color: "#2962ff",
        lineWidth: 2,
        priceFormat,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      s.setData(data.map((d) => ({ time: d.time, value: d.close })) as LineData<Time>[]);
      altRef.current = s;
    } else if (chartStyle === "area") {
      const s = chart.addAreaSeries({
        lineColor: "#2962ff",
        topColor: "rgba(41, 98, 255, 0.32)",
        bottomColor: "rgba(41, 98, 255, 0.02)",
        lineWidth: 2,
        priceFormat,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      s.setData(data.map((d) => ({ time: d.time, value: d.close })) as AreaData<Time>[]);
      altRef.current = s;
    }

    return () => {
      if (altRef.current) {
        try {
          chart.removeSeries(altRef.current);
        } catch {
          /* ignore */
        }
        altRef.current = null;
      }
      candleSeries.applyOptions({ visible: true });
    };
  }, [chartRef, candleSeriesRef, chartStyle, data, colors.up, colors.down, pipDigits, chartEpoch]);
}
