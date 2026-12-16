import {
  type ChartPreferences,
  type ChartStyle,
  updateChartPreferences,
} from "../../../hooks/useChartPreferences.ts";
import { cn } from "../../../lib/utils.ts";
import { CHART_COLORS } from "../constants.ts";
import {
  ColorPairRow,
  ColorRow,
  SectionTitle,
  SelectRow,
  SliderRow,
  ToggleRow,
} from "./SettingsControls.tsx";

const CHART_STYLE_OPTIONS: ReadonlyArray<readonly [ChartStyle, string]> = [
  ["candles", "Candles"],
  ["hollow", "Hollow"],
  ["heikin-ashi", "Heikin-Ashi"],
  ["bars", "OHLC Bars"],
  ["line", "Line"],
  ["area", "Area"],
  ["baseline", "Baseline"],
  ["step-line", "Step Line"],
  ["high-low", "High-Low"],
  ["volume-candles", "Vol Candles"],
];

const CANDLE_PRESETS: ReadonlyArray<{
  name: string;
  up: string;
  down: string;
  borderUp: string;
  borderDown: string;
  wickUp: string;
  wickDown: string;
}> = [
  {
    name: "TradingView",
    up: "#089981",
    down: "#f23645",
    borderUp: "#089981",
    borderDown: "#f23645",
    wickUp: "#089981",
    wickDown: "#f23645",
  },
  {
    name: "Kandl Emerald",
    up: "#10b981",
    down: "#ef4444",
    borderUp: "#059669",
    borderDown: "#dc2626",
    wickUp: "#34d399",
    wickDown: "#f87171",
  },
  {
    name: "ICT Mono",
    up: "#e2e8f0",
    down: "#1e293b",
    borderUp: "#94a3b8",
    borderDown: "#64748b",
    wickUp: "#94a3b8",
    wickDown: "#64748b",
  },
  {
    name: "Blue / Amber",
    up: "#2962ff",
    down: "#ff9800",
    borderUp: "#2962ff",
    borderDown: "#ff9800",
    wickUp: "#5b8aff",
    wickDown: "#ffb74d",
  },
];

const PRECISION_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "-1", label: "Auto (symbol)" },
  { value: "0", label: "0 decimals" },
  { value: "1", label: "1 decimal" },
  { value: "2", label: "2 decimals" },
  { value: "3", label: "3 decimals" },
  { value: "4", label: "4 decimals" },
  { value: "5", label: "5 decimals" },
  { value: "6", label: "6 decimals" },
  { value: "7", label: "7 decimals" },
  { value: "8", label: "8 decimals" },
];

export function SymbolTab({ prefs, isDark }: { prefs: ChartPreferences; isDark: boolean }) {
  const set = updateChartPreferences;
  const theme = isDark ? CHART_COLORS.dark : CHART_COLORS.light;

  return (
    <div>
      <SectionTitle>Chart Style</SectionTitle>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 py-1.5">
        {CHART_STYLE_OPTIONS.map(([style, label]) => (
          <button
            key={style}
            type="button"
            onClick={() => set({ chartStyle: style })}
            className={cn(
              "rounded border px-2 py-1.5 text-[11px] font-medium transition-colors",
              prefs.chartStyle === style
                ? "border-primary bg-primary/15 text-primary"
                : "border-border bg-secondary/40 text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <SectionTitle>Candle Presets</SectionTitle>
      <div className="flex flex-wrap gap-1.5 py-1">
        {CANDLE_PRESETS.map((p) => (
          <button
            key={p.name}
            type="button"
            onClick={() =>
              set({
                candleUpColor: p.up,
                candleDownColor: p.down,
                candleBorderUpColor: p.borderUp,
                candleBorderDownColor: p.borderDown,
                candleWickUpColor: p.wickUp,
                candleWickDownColor: p.wickDown,
              })
            }
            className="inline-flex items-center gap-1.5 rounded border border-border bg-secondary/40 px-2 py-1 text-[11px] hover:bg-secondary"
          >
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: p.up }} />
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: p.down }} />
            <span>{p.name}</span>
          </button>
        ))}
      </div>

      <SectionTitle>Candle Colors (Up / Down)</SectionTitle>
      <ColorPairRow
        label="Body"
        a={{
          value: prefs.candleUpColor,
          fallback: theme.up,
          onChange: (v) => set({ candleUpColor: v }),
        }}
        b={{
          value: prefs.candleDownColor,
          fallback: theme.down,
          onChange: (v) => set({ candleDownColor: v }),
        }}
      />
      <ColorPairRow
        label="Borders"
        a={{
          value: prefs.candleBorderUpColor || prefs.candleUpColor,
          fallback: theme.up,
          onChange: (v) => set({ candleBorderUpColor: v }),
        }}
        b={{
          value: prefs.candleBorderDownColor || prefs.candleDownColor,
          fallback: theme.down,
          onChange: (v) => set({ candleBorderDownColor: v }),
        }}
      />
      <ColorPairRow
        label="Wicks"
        a={{
          value: prefs.candleWickUpColor || prefs.candleUpColor,
          fallback: theme.up,
          onChange: (v) => set({ candleWickUpColor: v }),
        }}
        b={{
          value: prefs.candleWickDownColor || prefs.candleDownColor,
          fallback: theme.down,
          onChange: (v) => set({ candleWickDownColor: v }),
        }}
      />
      <SliderRow
        label="Candle opacity"
        value={prefs.candleOpacity}
        min={20}
        max={100}
        formatValue={(v) => `${v}%`}
        onChange={(v) => set({ candleOpacity: v })}
      />
      <ColorRow
        label="Line / Area color"
        hint="Used by Line, Area, and Step Line styles"
        value={prefs.lineSeriesColor}
        fallback="#2962ff"
        onChange={(v) => set({ lineSeriesColor: v })}
      />

      <SectionTitle>Candle Behavior &amp; Data</SectionTitle>
      <ToggleRow
        label="Color bars based on previous close"
        hint="Green when close >= previous bar close"
        checked={prefs.colorBarsByPrevClose}
        onChange={(v) => set({ colorBarsByPrevClose: v })}
      />
      <ToggleRow
        label="Show wicks"
        checked={prefs.showWicks}
        onChange={(v) => set({ showWicks: v })}
      />
      <ToggleRow
        label="Show candle borders"
        checked={prefs.showCandleBorders}
        onChange={(v) => set({ showCandleBorders: v })}
      />
      <ToggleRow
        label="Volume"
        hint="Histogram at the bottom of the chart"
        checked={prefs.showVolume}
        onChange={(v) => set({ showVolume: v })}
      />
      <SelectRow
        label="Precision"
        hint="Override decimal digits for price display"
        value={String(prefs.pricePrecision)}
        options={PRECISION_OPTIONS}
        onChange={(v) => set({ pricePrecision: Number(v) })}
      />
    </div>
  );
}
