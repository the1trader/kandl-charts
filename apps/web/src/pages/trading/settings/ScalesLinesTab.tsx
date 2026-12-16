import {
  type ChartPreferences,
  type DateFormatPref,
  type LinePatternStyle,
  type PriceScaleModePref,
  type TimeFormatPref,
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

const PRICE_SCALE_MODES: ReadonlyArray<readonly [PriceScaleModePref, string]> = [
  ["normal", "Regular"],
  ["log", "Logarithmic"],
  ["percentage", "Percentage"],
];

const LINE_STYLE_OPTIONS: ReadonlyArray<{ value: LinePatternStyle; label: string }> = [
  { value: "dashed", label: "Dashed" },
  { value: "dotted", label: "Dotted" },
  { value: "solid", label: "Solid" },
];

const TIMEZONE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "local", label: "Local Browser Time" },
  { value: "UTC", label: "UTC (GMT+0)" },
  { value: "America/New_York", label: "New York (EST/EDT — ICT)" },
  { value: "Europe/London", label: "London (GMT/BST)" },
  { value: "Asia/Bangkok", label: "Bangkok (UTC+7)" },
  { value: "Asia/Yangon", label: "Yangon (UTC+6:30)" },
  { value: "Asia/Tokyo", label: "Tokyo (UTC+9)" },
];

const TIME_FORMAT_OPTIONS: ReadonlyArray<{ value: TimeFormatPref; label: string }> = [
  { value: "24h", label: "24-hour (14:30)" },
  { value: "12h", label: "12-hour (2:30 PM)" },
];

const DATE_FORMAT_OPTIONS: ReadonlyArray<{ value: DateFormatPref; label: string }> = [
  { value: "dd MMM yy", label: "dd MMM yy (15 Jan 25)" },
  { value: "yyyy-MM-dd", label: "yyyy-MM-dd (2025-01-15)" },
  { value: "MM/dd/yyyy", label: "MM/dd/yyyy (01/15/2025)" },
  { value: "dd/MM/yyyy", label: "dd/MM/yyyy (15/01/2025)" },
];

export function ScalesLinesTab({ prefs, isDark }: { prefs: ChartPreferences; isDark: boolean }) {
  const set = updateChartPreferences;
  const theme = isDark ? CHART_COLORS.dark : CHART_COLORS.light;

  return (
    <div>
      <SectionTitle>Price Scale</SectionTitle>
      <div className="grid grid-cols-3 gap-1.5 py-1.5">
        {PRICE_SCALE_MODES.map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            onClick={() => set({ priceScaleMode: mode })}
            className={cn(
              "rounded border px-2 py-1.5 text-[11px] font-medium transition-colors",
              prefs.priceScaleMode === mode
                ? "border-primary bg-primary/15 text-primary"
                : "border-border bg-secondary/40 text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <ToggleRow
        label="Invert price scale"
        hint="Flip vertical price axis upside-down"
        checked={prefs.priceScaleInverted}
        onChange={(v) => set({ priceScaleInverted: v })}
      />
      <ToggleRow
        label="Countdown on price axis"
        hint="Display bar close timer badge on the right price scale"
        checked={prefs.showCountdownOnScale}
        onChange={(v) => set({ showCountdownOnScale: v })}
      />
      <SliderRow
        label="Top scale margin"
        value={prefs.priceScaleMarginTop}
        min={0}
        max={35}
        formatValue={(v) => `${v}%`}
        onChange={(v) => set({ priceScaleMarginTop: v })}
      />
      <SliderRow
        label="Bottom scale margin"
        value={prefs.priceScaleMarginBottom}
        min={0}
        max={40}
        formatValue={(v) => `${v}%`}
        onChange={(v) => set({ priceScaleMarginBottom: v })}
      />
      <SliderRow
        label="Right offset bars"
        hint="Blank space to the right of the latest candle"
        value={prefs.rightOffsetBars}
        min={0}
        max={50}
        formatValue={(v) => (v === 0 ? "Auto" : `${v} bars`)}
        onChange={(v) => set({ rightOffsetBars: v })}
      />

      <SectionTitle>Reference Lines</SectionTitle>
      <ToggleRow
        label="Visible High / Low lines"
        hint="Mark highest high and lowest low in the visible range"
        checked={prefs.showHighLowLines}
        onChange={(v) => set({ showHighLowLines: v })}
      />
      <ToggleRow
        label="Previous day close line"
        checked={prefs.showPrevDayCloseLine}
        onChange={(v) => set({ showPrevDayCloseLine: v })}
      />
      <ColorRow
        label="Previous day close color"
        value={prefs.colorPrevDayCloseLine}
        fallback="#94a3b8"
        disabled={!prefs.showPrevDayCloseLine}
        onChange={(v) => set({ colorPrevDayCloseLine: v })}
      />

      <SectionTitle>Price &amp; Trading Lines</SectionTitle>
      <ToggleRow
        label="Bid line"
        checked={prefs.showBidLine}
        onChange={(v) => set({ showBidLine: v })}
      />
      <ColorRow
        label="Bid line color"
        value={prefs.colorBidLine}
        fallback={theme.bidLine}
        disabled={!prefs.showBidLine}
        onChange={(v) => set({ colorBidLine: v })}
      />
      <ToggleRow
        label="Ask line"
        checked={prefs.showAskLine}
        onChange={(v) => set({ showAskLine: v })}
      />
      <ColorRow
        label="Ask line color"
        value={prefs.colorAskLine}
        fallback={theme.askLine}
        disabled={!prefs.showAskLine}
        onChange={(v) => set({ colorAskLine: v })}
      />
      <ToggleRow
        label="Positions &amp; orders on chart"
        hint="Entry, TP and SL lines with drag-to-edit"
        checked={prefs.overlayPositionsOnChart}
        onChange={(v) => set({ overlayPositionsOnChart: v })}
      />
      <ColorPairRow
        label="Open positions (Long / Short)"
        a={{
          value: prefs.colorPositionLong,
          fallback: theme.positionLong,
          onChange: (v) => set({ colorPositionLong: v }),
        }}
        b={{
          value: prefs.colorPositionShort,
          fallback: theme.positionShort,
          onChange: (v) => set({ colorPositionShort: v }),
        }}
      />
      <ColorRow
        label="Pending orders"
        value={prefs.colorOrderLine}
        fallback={theme.orderLine}
        onChange={(v) => set({ colorOrderLine: v })}
      />
      <ColorRow
        label="Take profit"
        value={prefs.colorTpLine}
        fallback={theme.tpLine}
        onChange={(v) => set({ colorTpLine: v })}
      />
      <ColorRow
        label="Stop loss"
        value={prefs.colorSlLine}
        fallback={theme.slLine}
        onChange={(v) => set({ colorSlLine: v })}
      />

      <SectionTitle>Alert Lines</SectionTitle>
      <ToggleRow
        label="Show alert lines"
        hint="Draw active price alerts directly on the chart"
        checked={prefs.showAlertLines}
        onChange={(v) => set({ showAlertLines: v })}
      />
      <ColorRow
        label="Alert line color"
        value={prefs.colorAlertLine}
        fallback="#f59e0b"
        disabled={!prefs.showAlertLines}
        onChange={(v) => set({ colorAlertLine: v })}
      />
      <SelectRow
        label="Alert line style"
        value={prefs.alertLineStyle}
        options={LINE_STYLE_OPTIONS}
        disabled={!prefs.showAlertLines}
        onChange={(v) => set({ alertLineStyle: v })}
      />

      <SectionTitle>Time &amp; Date</SectionTitle>
      <SelectRow
        label="Timezone"
        hint="Formats time axis and crosshair timestamps"
        value={prefs.timezone || "local"}
        options={TIMEZONE_OPTIONS}
        onChange={(v) => set({ timezone: v })}
      />
      <SelectRow
        label="Time format"
        value={prefs.timeFormat}
        options={TIME_FORMAT_OPTIONS}
        onChange={(v) => set({ timeFormat: v })}
      />
      <SelectRow
        label="Date format"
        value={prefs.dateFormat}
        options={DATE_FORMAT_OPTIONS}
        onChange={(v) => set({ dateFormat: v })}
      />
    </div>
  );
}
