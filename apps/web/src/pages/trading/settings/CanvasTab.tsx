import {
  type BackgroundType,
  type ChartPreferences,
  type CrosshairModePref,
  type LinePatternStyle,
  type VisibilityMode,
  updateChartPreferences,
} from "../../../hooks/useChartPreferences.ts";
import { CHART_COLORS } from "../constants.ts";
import {
  SectionTitle,
  SliderRow,
  TextRow,
  TvCheckbox,
  TvColorBox,
  TvNumberBox,
  TvRow,
  TvSelect,
} from "./SettingsControls.tsx";

const BG_TYPE_OPTIONS: ReadonlyArray<{ value: BackgroundType; label: string }> = [
  { value: "solid", label: "Solid" },
  { value: "gradient", label: "Gradient" },
];

const LINE_STYLE_OPTIONS: ReadonlyArray<{ value: LinePatternStyle; label: string }> = [
  { value: "dotted", label: "Dotted" },
  { value: "dashed", label: "Dashed" },
  { value: "solid", label: "Solid" },
];

const CROSSHAIR_MODE_OPTIONS: ReadonlyArray<{ value: CrosshairModePref; label: string }> = [
  { value: "normal", label: "Normal" },
  { value: "magnet", label: "OHLC Magnet" },
];

const SCALE_FONT_SIZES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "9", label: "9" },
  { value: "10", label: "10" },
  { value: "11", label: "11" },
  { value: "12", label: "12" },
  { value: "13", label: "13" },
  { value: "14", label: "14" },
  { value: "16", label: "16" },
];

const VISIBILITY_OPTIONS: ReadonlyArray<{ value: VisibilityMode; label: string }> = [
  { value: "hover", label: "Visible on mouse over" },
  { value: "always", label: "Always visible" },
  { value: "never", label: "Always invisible" },
];

export interface CanvasTabProps {
  prefs: ChartPreferences;
  isDark: boolean;
}

export function CanvasTab({ prefs, isDark }: CanvasTabProps) {
  const set = updateChartPreferences;
  const theme = isDark ? CHART_COLORS.dark : CHART_COLORS.light;

  return (
    <div>
      <SectionTitle>Chart Basic Styles</SectionTitle>
      <TvRow label="Background">
        <TvSelect
          value={prefs.backgroundType}
          options={BG_TYPE_OPTIONS}
          onChange={(v) =>
            set({
              backgroundType: v,
              ...(v === "solid" ? { colorBackgroundBottom: "" } : {}),
            })
          }
          className="w-32"
        />
        <TvColorBox
          title="Background color"
          value={prefs.colorBackground}
          fallback={theme.background}
          onChange={(v) => set({ colorBackground: v })}
        />
        {prefs.backgroundType === "gradient" && (
          <TvColorBox
            title="Gradient bottom color"
            value={prefs.colorBackgroundBottom}
            fallback={prefs.colorBackground || theme.background}
            onChange={(v) => set({ colorBackgroundBottom: v })}
          />
        )}
      </TvRow>

      <TvRow label="Background presets">
        <div className="flex flex-wrap gap-1.5">
          {[
            { name: "Pure Black", bg: "#000000", grid: "#111111" },
            { name: "TradingView", bg: "#131722", grid: "#1e222d" },
            { name: "Midnight", bg: "#0b0e14", grid: "#151923" },
            { name: "Obsidian", bg: "#0f1117", grid: "#1a1d26" },
          ].map((preset) => (
            <button
              key={preset.name}
              type="button"
              onClick={() =>
                set({
                  backgroundType: "solid",
                  colorBackground: preset.bg,
                  colorBackgroundBottom: "",
                  colorGrid: preset.grid,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-border/80 bg-secondary/40 px-2 py-1 text-[11px] text-foreground hover:bg-secondary transition-colors"
            >
              <span
                className="h-2.5 w-2.5 rounded-[2px] border border-white/25"
                style={{ backgroundColor: preset.bg }}
              />
              <span>{preset.name}</span>
            </button>
          ))}
        </div>
      </TvRow>

      <TvCheckbox
        label="Vertical grid lines"
        checked={prefs.showVertGrid}
        onChange={(v) => set({ showVertGrid: v })}
        right={
          <TvColorBox
            title="Grid color"
            value={prefs.colorGrid}
            fallback={theme.grid}
            disabled={!prefs.showVertGrid}
            onChange={(v) => set({ colorGrid: v })}
          />
        }
      />

      <TvCheckbox
        label="Horizontal grid lines"
        checked={prefs.showHorzGrid}
        onChange={(v) => set({ showHorzGrid: v })}
        right={
          <TvSelect
            value={prefs.gridStyle}
            options={LINE_STYLE_OPTIONS}
            disabled={!prefs.showVertGrid && !prefs.showHorzGrid}
            onChange={(v) => set({ gridStyle: v })}
            className="w-28"
          />
        }
      />

      <TvRow label="Cursor lines">
        <TvColorBox
          title="Crosshair color"
          value={prefs.colorCrosshair}
          fallback={theme.crosshair}
          onChange={(v) => set({ colorCrosshair: v })}
        />
        <TvSelect
          value={prefs.crosshairStyle}
          options={LINE_STYLE_OPTIONS}
          onChange={(v) => set({ crosshairStyle: v })}
          className="w-28"
        />
        <TvSelect
          value={prefs.crosshairMode}
          options={CROSSHAIR_MODE_OPTIONS}
          onChange={(v) => set({ crosshairMode: v })}
          className="w-36"
        />
        <TvSelect
          value={String(prefs.crosshairWidth)}
          options={[1, 2, 3, 4].map((w) => ({ value: String(w), label: `${w}px` }))}
          onChange={(v) => set({ crosshairWidth: Number(v) })}
          className="w-20"
        />
      </TvRow>

      <SliderRow
        label="Cursor opacity"
        value={prefs.crosshairOpacity}
        min={0}
        max={100}
        formatValue={(v) => `${v}%`}
        onChange={(v) => set({ crosshairOpacity: v })}
      />

      <TvCheckbox
        label="Crosshair axis labels"
        checked={prefs.showCrosshairLabels}
        onChange={(v) => set({ showCrosshairLabels: v })}
      />

      <TvRow label="Watermark">
        <TvSelect
          value={prefs.showWatermark ? "visible" : "hidden"}
          options={[
            { value: "hidden", label: "Hidden" },
            { value: "visible", label: "Symbol" },
          ]}
          onChange={(v) => set({ showWatermark: v === "visible" })}
          className="w-36"
        />
        <TvColorBox
          title="Watermark color"
          value={prefs.colorWatermark}
          fallback={isDark ? "#ffffff" : "#000000"}
          disabled={!prefs.showWatermark}
          onChange={(v) => set({ colorWatermark: v })}
        />
      </TvRow>
      {prefs.showWatermark && (
        <>
          <TextRow
            label="Watermark text"
            value={prefs.watermarkText}
            placeholder="Default (symbol)"
            onChange={(v) => set({ watermarkText: v })}
          />
          <SliderRow
            label="Watermark opacity"
            value={prefs.watermarkOpacity}
            min={1}
            max={25}
            formatValue={(v) => `${v}%`}
            onChange={(v) => set({ watermarkOpacity: v })}
          />
          <SliderRow
            label="Watermark size"
            value={prefs.watermarkFontSize}
            min={20}
            max={120}
            formatValue={(v) => `${v}px`}
            onChange={(v) => set({ watermarkFontSize: v })}
          />
        </>
      )}

      <SectionTitle>Scales</SectionTitle>
      <TvRow label="Text">
        <TvColorBox
          title="Scale text color"
          value={prefs.colorScaleText}
          fallback={theme.text}
          onChange={(v) => set({ colorScaleText: v })}
        />
        <TvSelect
          value={String(prefs.scaleFontSize)}
          options={SCALE_FONT_SIZES}
          onChange={(v) => set({ scaleFontSize: Number(v) })}
          className="w-20"
        />
      </TvRow>
      <TvRow label="Lines">
        <TvColorBox
          title="Scale border line color"
          value={prefs.colorScaleLines}
          fallback={theme.grid}
          onChange={(v) => set({ colorScaleLines: v })}
        />
      </TvRow>

      <SectionTitle>Buttons</SectionTitle>
      <TvRow label="Navigation">
        <TvSelect
          value={prefs.navButtonsVisibility}
          options={VISIBILITY_OPTIONS}
          onChange={(v) => set({ navButtonsVisibility: v })}
          className="w-48"
        />
      </TvRow>
      <TvCheckbox
        label="Drawing toolbar"
        checked={prefs.showDrawingRail}
        onChange={(v) => set({ showDrawingRail: v })}
      />

      <SectionTitle>Margins</SectionTitle>
      <TvRow label="Top">
        <TvNumberBox
          value={prefs.priceScaleMarginTop}
          min={0}
          max={35}
          suffix="%"
          onChange={(v) => set({ priceScaleMarginTop: v })}
        />
      </TvRow>
      <TvRow label="Bottom">
        <TvNumberBox
          value={prefs.priceScaleMarginBottom}
          min={0}
          max={40}
          suffix="%"
          onChange={(v) => set({ priceScaleMarginBottom: v })}
        />
      </TvRow>
      <TvRow label="Right">
        <TvNumberBox
          value={prefs.rightOffsetBars}
          min={0}
          max={50}
          suffix="bars"
          onChange={(v) => set({ rightOffsetBars: v })}
        />
      </TvRow>
    </div>
  );
}
