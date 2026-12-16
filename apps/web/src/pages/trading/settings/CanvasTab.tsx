import {
  type ChartPreferences,
  type CrosshairModePref,
  type LinePatternStyle,
  updateChartPreferences,
} from "../../../hooks/useChartPreferences.ts";
import { CHART_COLORS } from "../constants.ts";
import {
  ColorRow,
  SectionTitle,
  SelectRow,
  SliderRow,
  TextRow,
  ToggleRow,
} from "./SettingsControls.tsx";

const GRID_STYLE_OPTIONS: ReadonlyArray<{ value: LinePatternStyle; label: string }> = [
  { value: "dotted", label: "Dotted" },
  { value: "dashed", label: "Dashed" },
  { value: "solid", label: "Solid" },
];

const CROSSHAIR_MODE_OPTIONS: ReadonlyArray<{ value: CrosshairModePref; label: string }> = [
  { value: "normal", label: "Free" },
  { value: "magnet", label: "OHLC Magnet" },
];

const CROSSHAIR_STYLE_OPTIONS: ReadonlyArray<{ value: LinePatternStyle; label: string }> = [
  { value: "dashed", label: "Dashed" },
  { value: "dotted", label: "Dotted" },
  { value: "solid", label: "Solid" },
];

export interface CanvasTabProps {
  prefs: ChartPreferences;
  isDark: boolean;
  activePlugins: string[];
  onTogglePlugin?: (id: string) => void;
  onOpenNewsConfig: () => void;
  onClose: () => void;
}

export function CanvasTab({
  prefs,
  isDark,
  activePlugins,
  onTogglePlugin,
  onOpenNewsConfig,
  onClose,
}: CanvasTabProps) {
  const set = updateChartPreferences;
  const theme = isDark ? CHART_COLORS.dark : CHART_COLORS.light;

  return (
    <div>
      <SectionTitle>Background</SectionTitle>
      <ColorRow
        label="Background (top / solid)"
        value={prefs.colorBackground}
        fallback={theme.background}
        onChange={(v) => set({ colorBackground: v })}
      />
      <ColorRow
        label="Background gradient bottom"
        value={prefs.colorBackgroundBottom}
        fallback={prefs.colorBackground || theme.background}
        onChange={(v) => set({ colorBackgroundBottom: v })}
      />

      <SectionTitle>Grid Lines</SectionTitle>
      <ToggleRow
        label="Vertical grid lines"
        checked={prefs.showVertGrid}
        onChange={(v) => set({ showVertGrid: v })}
      />
      <ToggleRow
        label="Horizontal grid lines"
        checked={prefs.showHorzGrid}
        onChange={(v) => set({ showHorzGrid: v })}
      />
      <ColorRow
        label="Grid color"
        value={prefs.colorGrid}
        fallback={theme.grid}
        disabled={!prefs.showVertGrid && !prefs.showHorzGrid}
        onChange={(v) => set({ colorGrid: v })}
      />
      <SelectRow
        label="Grid line style"
        value={prefs.gridStyle}
        options={GRID_STYLE_OPTIONS}
        disabled={!prefs.showVertGrid && !prefs.showHorzGrid}
        onChange={(v) => set({ gridStyle: v })}
      />

      <SectionTitle>Crosshair</SectionTitle>
      <ColorRow
        label="Crosshair color"
        value={prefs.colorCrosshair}
        fallback={theme.crosshair}
        onChange={(v) => set({ colorCrosshair: v })}
      />
      <SelectRow
        label="Crosshair mode"
        value={prefs.crosshairMode}
        options={CROSSHAIR_MODE_OPTIONS}
        onChange={(v) => set({ crosshairMode: v })}
      />
      <SelectRow
        label="Crosshair line style"
        value={prefs.crosshairStyle}
        options={CROSSHAIR_STYLE_OPTIONS}
        onChange={(v) => set({ crosshairStyle: v })}
      />
      <ToggleRow
        label="Crosshair axis labels"
        hint="Show price and time tags on the scales"
        checked={prefs.showCrosshairLabels}
        onChange={(v) => set({ showCrosshairLabels: v })}
      />

      <SectionTitle>Scales Typography</SectionTitle>
      <ColorRow
        label="Scale text color"
        value={prefs.colorScaleText}
        fallback={theme.text}
        onChange={(v) => set({ colorScaleText: v })}
      />
      <SliderRow
        label="Scale font size"
        value={prefs.scaleFontSize}
        min={9}
        max={16}
        formatValue={(v) => `${v}px`}
        onChange={(v) => set({ scaleFontSize: v })}
      />

      <SectionTitle>Watermark</SectionTitle>
      <ToggleRow
        label="Symbol watermark"
        checked={prefs.showWatermark}
        onChange={(v) => set({ showWatermark: v })}
      />
      <TextRow
        label="Custom watermark text"
        hint="Leave blank for symbol & timeframe"
        value={prefs.watermarkText}
        placeholder="e.g. XAUUSD · 15m"
        disabled={!prefs.showWatermark}
        onChange={(v) => set({ watermarkText: v })}
      />
      <ColorRow
        label="Watermark color"
        value={prefs.colorWatermark}
        fallback={isDark ? "#ffffff" : "#000000"}
        disabled={!prefs.showWatermark}
        onChange={(v) => set({ colorWatermark: v })}
      />
      <SliderRow
        label="Watermark opacity"
        value={prefs.watermarkOpacity}
        min={1}
        max={25}
        formatValue={(v) => `${v}%`}
        disabled={!prefs.showWatermark}
        onChange={(v) => set({ watermarkOpacity: v })}
      />
      <SliderRow
        label="Watermark font size"
        value={prefs.watermarkFontSize}
        min={20}
        max={120}
        formatValue={(v) => `${v}px`}
        disabled={!prefs.showWatermark}
        onChange={(v) => set({ watermarkFontSize: v })}
      />

      <SectionTitle>Workspace &amp; Sessions</SectionTitle>
      <ToggleRow
        label="Show left drawing tool rail"
        hint="Toggle the vertical drawing toolbar beside the chart"
        checked={prefs.showDrawingRail}
        onChange={(v) => set({ showDrawingRail: v })}
      />
      <ToggleRow
        label="Session breaks"
        hint="Vertical line at each trading-day boundary (intraday only)"
        checked={activePlugins.includes("session-breaks")}
        disabled={!onTogglePlugin}
        onChange={() => onTogglePlugin?.("session-breaks")}
      />
      <ToggleRow
        label="Session highlighting"
        hint="Shade Asia / London / New York forex sessions"
        checked={activePlugins.includes("session")}
        disabled={!onTogglePlugin}
        onChange={() => onTogglePlugin?.("session")}
      />
      <div className="pt-2">
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenNewsConfig();
          }}
          className="rounded border border-border px-3 py-1.5 text-xs text-foreground hover:bg-secondary"
        >
          Configure news overlay…
        </button>
      </div>
    </div>
  );
}
