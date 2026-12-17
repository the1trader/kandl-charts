import {
  type ChartPreferences,
  type ChartStyle,
  updateChartPreferences,
} from "../../../hooks/useChartPreferences.ts";
import { CHART_COLORS } from "../constants.ts";
import { TRADINGVIEW_TIMEZONES } from "../timezones.ts";
import {
  SectionTitle,
  SliderRow,
  TvCheckbox,
  TvColorBox,
  TvRow,
  TvSelect,
} from "./SettingsControls.tsx";

const CHART_STYLE_OPTIONS: ReadonlyArray<{ value: ChartStyle; label: string }> = [
  { value: "candles", label: "Candles" },
  { value: "hollow", label: "Hollow candles" },
  { value: "heikin-ashi", label: "Heikin Ashi" },
  { value: "bars", label: "Bars (OHLC)" },
  { value: "line", label: "Line" },
  { value: "area", label: "Area" },
  { value: "baseline", label: "Baseline" },
  { value: "step-line", label: "Step line" },
  { value: "high-low", label: "High-low" },
  { value: "volume-candles", label: "Volume candles" },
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
    name: "White / Green",
    up: "#ffffff",
    down: "#4caf50",
    borderUp: "#ffffff",
    borderDown: "#4caf50",
    wickUp: "#ffffff",
    wickDown: "#ffffff",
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
  { value: "-1", label: "Default" },
  { value: "0", label: "1 (0 decimals)" },
  { value: "1", label: "1/10 (1 decimal)" },
  { value: "2", label: "1/100 (2 decimals)" },
  { value: "3", label: "1/1000 (3 decimals)" },
  { value: "4", label: "1/10000 (4 decimals)" },
  { value: "5", label: "1/100000 (5 decimals)" },
  { value: "6", label: "6 decimals" },
  { value: "7", label: "7 decimals" },
  { value: "8", label: "8 decimals" },
];

const TIMEZONE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = TRADINGVIEW_TIMEZONES;

export function SymbolTab({ prefs, isDark }: { prefs: ChartPreferences; isDark: boolean }) {
  const set = updateChartPreferences;
  const theme = isDark ? CHART_COLORS.dark : CHART_COLORS.light;

  return (
    <div>
      <SectionTitle>Candles</SectionTitle>
      <TvCheckbox
        label="Color bars based on previous close"
        checked={prefs.colorBarsByPrevClose}
        onChange={(v) => set({ colorBarsByPrevClose: v })}
      />

      <TvCheckbox
        label="Body"
        checked={true}
        onChange={() => undefined}
        right={
          <>
            <TvColorBox
              title="Up candle body"
              value={prefs.candleUpColor}
              fallback={theme.up}
              onChange={(v) => set({ candleUpColor: v })}
            />
            <TvColorBox
              title="Down candle body"
              value={prefs.candleDownColor}
              fallback={theme.down}
              onChange={(v) => set({ candleDownColor: v })}
            />
          </>
        }
      />

      <TvCheckbox
        label="Borders"
        checked={prefs.showCandleBorders}
        onChange={(v) => set({ showCandleBorders: v })}
        right={
          <>
            <TvColorBox
              title="Up candle border"
              value={prefs.candleBorderUpColor || prefs.candleUpColor}
              fallback={theme.up}
              disabled={!prefs.showCandleBorders}
              onChange={(v) => set({ candleBorderUpColor: v })}
            />
            <TvColorBox
              title="Down candle border"
              value={prefs.candleBorderDownColor || prefs.candleDownColor}
              fallback={theme.down}
              disabled={!prefs.showCandleBorders}
              onChange={(v) => set({ candleBorderDownColor: v })}
            />
          </>
        }
      />

      <TvCheckbox
        label="Wick"
        checked={prefs.showWicks}
        onChange={(v) => set({ showWicks: v })}
        right={
          <>
            <TvColorBox
              title="Up candle wick"
              value={prefs.candleWickUpColor || prefs.candleUpColor}
              fallback={theme.up}
              disabled={!prefs.showWicks}
              onChange={(v) => set({ candleWickUpColor: v })}
            />
            <TvColorBox
              title="Down candle wick"
              value={prefs.candleWickDownColor || prefs.candleDownColor}
              fallback={theme.down}
              disabled={!prefs.showWicks}
              onChange={(v) => set({ candleWickDownColor: v })}
            />
          </>
        }
      />

      <TvRow label="Style">
        <TvSelect
          value={prefs.chartStyle}
          options={CHART_STYLE_OPTIONS}
          onChange={(v) => set({ chartStyle: v })}
          className="w-44"
        />
        <TvColorBox
          title="Line / Area color"
          value={prefs.lineSeriesColor}
          fallback="#2962ff"
          onChange={(v) => set({ lineSeriesColor: v })}
        />
      </TvRow>

      <SliderRow
        label="Body opacity"
        value={prefs.candleOpacity}
        min={20}
        max={100}
        formatValue={(v) => `${v}%`}
        onChange={(v) => set({ candleOpacity: v })}
      />

      <TvRow label="Quick presets">
        <div className="flex flex-wrap gap-1.5">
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
              className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-secondary/40 px-2 py-1 text-[11px] text-foreground hover:bg-secondary transition-colors"
            >
              <span className="h-2.5 w-2.5 rounded-[2px] border border-white/15" style={{ backgroundColor: p.up }} />
              <span className="h-2.5 w-2.5 rounded-[2px] border border-white/15" style={{ backgroundColor: p.down }} />
              <span>{p.name}</span>
            </button>
          ))}
        </div>
      </TvRow>

      <TvCheckbox
        label="Volume histogram"
        checked={prefs.showVolume}
        onChange={(v) => set({ showVolume: v })}
      />

      <SectionTitle>Data Modification</SectionTitle>
      <TvRow label="Precision">
        <TvSelect
          value={String(prefs.pricePrecision)}
          options={PRECISION_OPTIONS}
          onChange={(v) => set({ pricePrecision: Number(v) })}
          className="w-48"
        />
      </TvRow>
      <TvRow label="Timezone">
        <TvSelect
          value={prefs.timezone || "local"}
          options={TIMEZONE_OPTIONS}
          onChange={(v) => set({ timezone: v })}
          className="w-48"
        />
      </TvRow>
    </div>
  );
}
