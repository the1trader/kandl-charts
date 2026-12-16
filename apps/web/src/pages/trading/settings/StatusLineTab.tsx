import {
  type ChartPreferences,
  updateChartPreferences,
} from "../../../hooks/useChartPreferences.ts";
import { SectionTitle, ToggleRow } from "./SettingsControls.tsx";

export function StatusLineTab({ prefs }: { prefs: ChartPreferences }) {
  const set = updateChartPreferences;
  const master = prefs.showOhlcLegend;

  return (
    <div>
      <SectionTitle>Legend &amp; Bar Values</SectionTitle>
      <ToggleRow
        label="OHLC legend"
        hint="Master switch for bar values in the top-left status line"
        checked={master}
        onChange={(v) => set({ showOhlcLegend: v })}
      />
      <ToggleRow
        label="OHLC values"
        hint="Open, High, Low, Close prices for the active or hovered bar"
        checked={prefs.showStatusOhlc}
        disabled={!master}
        onChange={(v) => set({ showStatusOhlc: v })}
      />
      <ToggleRow
        label="Bar change %"
        hint="Percentage move from open to close"
        checked={prefs.showStatusChange}
        disabled={!master}
        onChange={(v) => set({ showStatusChange: v })}
      />
      <ToggleRow
        label="Volume"
        hint="Bar volume figure in the status line"
        checked={prefs.showStatusVolume}
        disabled={!master}
        onChange={(v) => set({ showStatusVolume: v })}
      />

      <SectionTitle>Quote, Timer &amp; Indicators</SectionTitle>
      <ToggleRow
        label="Bid / Ask / Spread row"
        hint="Live quote and spread readout under the symbol title"
        checked={prefs.showStatusBidAsk}
        onChange={(v) => set({ showStatusBidAsk: v })}
      />
      <ToggleRow
        label="Countdown in legend"
        hint="Time remaining until the current bar closes"
        checked={prefs.showCountdown}
        onChange={(v) => set({ showCountdown: v })}
      />
      <ToggleRow
        label="Indicator values"
        hint="Compact live readouts for active indicators"
        checked={prefs.showStatusIndicators}
        onChange={(v) => set({ showStatusIndicators: v })}
      />
    </div>
  );
}
