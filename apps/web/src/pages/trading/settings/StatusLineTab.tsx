import {
  type ChartPreferences,
  type StatusTitleMode,
  updateChartPreferences,
} from "../../../hooks/useChartPreferences.ts";
import { SectionTitle, TvCheckbox, TvSelect } from "./SettingsControls.tsx";

const TITLE_MODE_OPTIONS: ReadonlyArray<{ value: StatusTitleMode; label: string }> = [
  { value: "ticker", label: "Ticker" },
  { value: "description", label: "Description" },
  { value: "both", label: "Ticker and description" },
];

export function StatusLineTab({ prefs }: { prefs: ChartPreferences }) {
  const set = updateChartPreferences;

  return (
    <div>
      <SectionTitle>Instrument</SectionTitle>
      <TvCheckbox
        label="Logo"
        checked={prefs.showStatusLogo}
        onChange={(v) => set({ showStatusLogo: v })}
      />
      <TvCheckbox
        label="Title"
        checked={prefs.showStatusTitle}
        onChange={(v) => set({ showStatusTitle: v })}
        right={
          <TvSelect
            value={prefs.statusTitleMode}
            options={TITLE_MODE_OPTIONS}
            disabled={!prefs.showStatusTitle}
            onChange={(v) => set({ statusTitleMode: v })}
            className="w-40"
          />
        }
      />
      <TvCheckbox
        label="Open market status"
        checked={prefs.showOpenMarketStatus}
        onChange={(v) => set({ showOpenMarketStatus: v })}
      />
      <TvCheckbox
        label="Chart values"
        checked={prefs.showOhlcLegend && prefs.showStatusOhlc}
        onChange={(v) =>
          set({
            showOhlcLegend: v || prefs.showStatusChange || prefs.showStatusVolume,
            showStatusOhlc: v,
          })
        }
      />
      <TvCheckbox
        label="Bar change values"
        checked={prefs.showOhlcLegend && prefs.showStatusChange}
        onChange={(v) =>
          set({
            showOhlcLegend: v || prefs.showStatusOhlc || prefs.showStatusVolume,
            showStatusChange: v,
          })
        }
      />
      <TvCheckbox
        label="Volume"
        checked={prefs.showOhlcLegend && prefs.showStatusVolume}
        onChange={(v) =>
          set({
            showOhlcLegend: v || prefs.showStatusOhlc || prefs.showStatusChange,
            showStatusVolume: v,
          })
        }
      />
      <TvCheckbox
        label="Last day change values"
        checked={prefs.showLastDayChange}
        onChange={(v) => set({ showLastDayChange: v })}
      />
      <TvCheckbox
        label="Bid / Ask / Spread"
        checked={prefs.showStatusBidAsk}
        onChange={(v) => set({ showStatusBidAsk: v })}
      />
      <TvCheckbox
        label="Toolbar bid/ask prices"
        hint="Show live bid / ask badges beside the symbol selector in the top toolbar"
        checked={prefs.showToolbarQuote}
        onChange={(v) => set({ showToolbarQuote: v })}
      />
      <TvCheckbox
        label="Countdown in status line"
        checked={prefs.showCountdown}
        onChange={(v) => set({ showCountdown: v })}
      />
      <TvCheckbox
        label="Buy/sell buttons"
        hint="Displays buy and sell buttons directly on the chart"
        checked={prefs.showBuySellButtons}
        onChange={(v) => set({ showBuySellButtons: v })}
      />

      <SectionTitle>Indicators</SectionTitle>
      <TvCheckbox
        label="Titles"
        checked={prefs.showStatusIndicators && prefs.showStatusIndicatorTitles}
        onChange={(v) =>
          set({
            showStatusIndicators: v || prefs.showStatusIndicatorValues,
            showStatusIndicatorTitles: v,
          })
        }
      />
      <TvCheckbox
        label="Inputs"
        indent
        checked={prefs.showStatusIndicatorArgs}
        disabled={!prefs.showStatusIndicators || !prefs.showStatusIndicatorTitles}
        onChange={(v) => set({ showStatusIndicatorArgs: v })}
      />
      <TvCheckbox
        label="Values"
        checked={prefs.showStatusIndicators && prefs.showStatusIndicatorValues}
        onChange={(v) =>
          set({
            showStatusIndicators: v || prefs.showStatusIndicatorTitles,
            showStatusIndicatorValues: v,
          })
        }
      />
      <TvCheckbox
        label="Background"
        checked={prefs.showStatusBackground}
        onChange={(v) => set({ showStatusBackground: v })}
        right={
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={0}
              max={100}
              disabled={!prefs.showStatusBackground}
              value={prefs.statusBackgroundOpacity}
              onChange={(e) => set({ statusBackgroundOpacity: Number(e.target.value) })}
              className="h-1.5 w-28 cursor-pointer accent-[#2962ff] disabled:opacity-40"
            />
            <span className="w-8 text-right font-mono text-[11px] text-muted-foreground">
              {prefs.statusBackgroundOpacity}%
            </span>
          </div>
        }
      />
    </div>
  );
}
