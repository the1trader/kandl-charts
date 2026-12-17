import {
  type ChartPreferences,
  type DateFormatPref,
  type PriceScaleModePref,
  type ScalesPlacement,
  type TimeFormatPref,
  type VisibilityMode,
  updateChartPreferences,
} from "../../../hooks/useChartPreferences.ts";
import { CHART_COLORS } from "../constants.ts";
import {
  SectionTitle,
  TvCheckbox,
  TvColorBox,
  TvRow,
  TvSelect,
} from "./SettingsControls.tsx";

const PRICE_SCALE_MODE_OPTIONS: ReadonlyArray<{ value: PriceScaleModePref; label: string }> = [
  { value: "normal", label: "Regular" },
  { value: "log", label: "Logarithmic" },
  { value: "percentage", label: "Percentage" },
];

const VISIBILITY_OPTIONS: ReadonlyArray<{ value: VisibilityMode; label: string }> = [
  { value: "hover", label: "Visible on mouse over" },
  { value: "always", label: "Always visible" },
  { value: "never", label: "Always invisible" },
];

const PLACEMENT_OPTIONS: ReadonlyArray<{ value: ScalesPlacement; label: string }> = [
  { value: "auto", label: "Auto" },
  { value: "right", label: "Right" },
  { value: "left", label: "Left" },
];

const LABEL_LINE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "both", label: "Value, line" },
  { value: "value", label: "Value" },
  { value: "line", label: "Line" },
  { value: "hidden", label: "Hidden" },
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

  const symbolDisplayValue =
    prefs.showSymbolLastPriceLabel && prefs.showSymbolLastPriceLine
      ? "both"
      : prefs.showSymbolLastPriceLabel
        ? "value"
        : prefs.showSymbolLastPriceLine
          ? "line"
          : "hidden";

  const bidAskDisplayValue =
    prefs.showBidLine || prefs.showAskLine ? "both" : "hidden";

  return (
    <div>
      <SectionTitle>Price Scale</SectionTitle>
      <TvRow label="Scale modes (A and L)">
        <TvSelect
          value={prefs.scaleModesVisibility}
          options={VISIBILITY_OPTIONS}
          onChange={(v) => set({ scaleModesVisibility: v })}
          className="w-48"
        />
      </TvRow>
      <TvRow label="Price scale mode">
        <TvSelect
          value={prefs.priceScaleMode}
          options={PRICE_SCALE_MODE_OPTIONS}
          onChange={(v) => set({ priceScaleMode: v })}
          className="w-48"
        />
      </TvRow>
      <TvRow label="Scales placement">
        <TvSelect
          value={prefs.scalesPlacement}
          options={PLACEMENT_OPTIONS}
          onChange={(v) => set({ scalesPlacement: v })}
          className="w-48"
        />
      </TvRow>
      <TvCheckbox
        label="Invert price scale"
        checked={prefs.priceScaleInverted}
        onChange={(v) => set({ priceScaleInverted: v })}
      />
      <TvCheckbox
        label="Lock price to bar ratio"
        checked={prefs.lockPriceToBarRatio}
        onChange={(v) => set({ lockPriceToBarRatio: v })}
      />

      <SectionTitle>Price Labels &amp; Lines</SectionTitle>
      <TvCheckbox
        label="No overlapping labels"
        checked={prefs.noOverlappingLabels}
        onChange={(v) => set({ noOverlappingLabels: v })}
      />
      <TvCheckbox
        label="Plus button"
        checked={prefs.showPlusButton}
        onChange={(v) => set({ showPlusButton: v })}
      />
      <TvCheckbox
        label="Countdown to bar close"
        checked={prefs.showCountdownOnScale}
        onChange={(v) => set({ showCountdownOnScale: v })}
      />

      <TvRow label="Symbol">
        <TvSelect
          value={symbolDisplayValue}
          options={LABEL_LINE_OPTIONS}
          onChange={(v) =>
            set({
              showSymbolLastPriceLabel: v === "both" || v === "value",
              showSymbolLastPriceLine: v === "both" || v === "line",
            })
          }
          className="w-40"
        />
      </TvRow>

      <TvRow label="Previous day close">
        <TvSelect
          value={prefs.showPrevDayCloseLine ? "both" : "hidden"}
          options={[
            { value: "hidden", label: "Hidden" },
            { value: "both", label: "Value, line" },
          ]}
          onChange={(v) => set({ showPrevDayCloseLine: v !== "hidden" })}
          className="w-40"
        />
        <TvColorBox
          title="Previous day close color"
          value={prefs.colorPrevDayCloseLine}
          fallback="#94a3b8"
          disabled={!prefs.showPrevDayCloseLine}
          onChange={(v) => set({ colorPrevDayCloseLine: v })}
        />
      </TvRow>

      <TvRow label="Indicators and financials">
        <TvSelect
          value={prefs.showIndicatorPriceLabels ? "value" : "hidden"}
          options={[
            { value: "hidden", label: "Hidden" },
            { value: "value", label: "Value" },
          ]}
          onChange={(v) => set({ showIndicatorPriceLabels: v === "value" })}
          className="w-40"
        />
      </TvRow>

      <TvRow label="High and low">
        <TvSelect
          value={prefs.showHighLowLines ? "both" : "hidden"}
          options={[
            { value: "hidden", label: "Hidden" },
            { value: "both", label: "Value, line" },
          ]}
          onChange={(v) => set({ showHighLowLines: v !== "hidden" })}
          className="w-40"
        />
      </TvRow>

      <TvRow label="Bid and ask">
        <TvSelect
          value={bidAskDisplayValue}
          options={[
            { value: "hidden", label: "Hidden" },
            { value: "both", label: "Value, line" },
          ]}
          onChange={(v) => {
            const on = v !== "hidden";
            set({ showBidLine: on, showAskLine: on });
          }}
          className="w-36"
        />
        <TvColorBox
          title="Bid line color"
          value={prefs.colorBidLine}
          fallback={theme.bidLine}
          disabled={!prefs.showBidLine}
          onChange={(v) => set({ colorBidLine: v })}
        />
        <TvColorBox
          title="Ask line color"
          value={prefs.colorAskLine}
          fallback={theme.askLine}
          disabled={!prefs.showAskLine}
          onChange={(v) => set({ colorAskLine: v })}
        />
      </TvRow>

      <SectionTitle>Time Scale</SectionTitle>
      <TvRow label="Time format">
        <TvSelect
          value={prefs.timeFormat}
          options={TIME_FORMAT_OPTIONS}
          onChange={(v) => set({ timeFormat: v })}
          className="w-56"
        />
      </TvRow>
      <TvRow label="Date format">
        <TvSelect
          value={prefs.dateFormat}
          options={DATE_FORMAT_OPTIONS}
          onChange={(v) => set({ dateFormat: v })}
          className="w-56"
        />
      </TvRow>
    </div>
  );
}
