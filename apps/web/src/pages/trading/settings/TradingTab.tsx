import {
  type ChartPreferences,
  type PositionPnlMode,
  updateChartPreferences,
} from "../../../hooks/useChartPreferences.ts";
import { isHyperliquidMode } from "../../../hyperliquid/ui/mode.ts";
import { CHART_COLORS } from "../constants.ts";
import { SectionTitle, TvCheckbox, TvColorBox, TvRow, TvSelect } from "./SettingsControls.tsx";

const PNL_MODE_OPTIONS: ReadonlyArray<{ value: PositionPnlMode; label: string }> = [
  { value: "money", label: "Money ($)" },
  { value: "pips", label: "Ticks / Pips" },
  { value: "percent", label: "Percentage (%)" },
];

export function TradingTab({
  prefs,
  isDark,
  hasAccount,
}: {
  prefs: ChartPreferences;
  isDark: boolean;
  hasAccount: boolean;
}) {
  const set = updateChartPreferences;
  const theme = isDark ? CHART_COLORS.dark : CHART_COLORS.light;

  return (
    <div>
      <SectionTitle>General</SectionTitle>
      <TvCheckbox
        label="Buy/sell buttons"
        hint="Display instant Bid/Ask order buttons directly on the chart"
        checked={prefs.showBuySellButtons}
        onChange={(v) => set({ showBuySellButtons: v })}
      />
      <TvCheckbox
        label="Positions"
        checked={prefs.overlayPositionsOnChart}
        onChange={(v) => set({ overlayPositionsOnChart: v })}
        right={
          <>
            <TvColorBox
              title="Long position color"
              value={prefs.colorPositionLong}
              fallback={theme.positionLong}
              disabled={!prefs.overlayPositionsOnChart}
              onChange={(v) => set({ colorPositionLong: v })}
            />
            <TvColorBox
              title="Short position color"
              value={prefs.colorPositionShort}
              fallback={theme.positionShort}
              disabled={!prefs.overlayPositionsOnChart}
              onChange={(v) => set({ colorPositionShort: v })}
            />
          </>
        }
      />
      <TvCheckbox
        label="Orders"
        checked={prefs.showPendingOrdersOnChart}
        onChange={(v) => set({ showPendingOrdersOnChart: v })}
        right={
          <TvColorBox
            title="Pending order line color"
            value={prefs.colorOrderLine}
            fallback={theme.orderLine}
            disabled={!prefs.showPendingOrdersOnChart}
            onChange={(v) => set({ colorOrderLine: v })}
          />
        }
      />
      <TvRow label="Take profit / Stop loss">
        <TvColorBox
          title="Take profit color"
          value={prefs.colorTpLine}
          fallback={theme.tpLine}
          onChange={(v) => set({ colorTpLine: v })}
        />
        <TvColorBox
          title="Stop loss color"
          value={prefs.colorSlLine}
          fallback={theme.slLine}
          onChange={(v) => set({ colorSlLine: v })}
        />
      </TvRow>
      <TvCheckbox
        label="Executions"
        hint="Show order fill markers on historical candles"
        checked={prefs.showExecutionsOnChart}
        onChange={(v) => set({ showExecutionsOnChart: v })}
      />
      <TvCheckbox
        label="Drag TP / SL lines on chart"
        hint="Grab Take Profit or Stop Loss lines to modify live orders"
        checked={prefs.enableSlTpDrag}
        onChange={(v) => set({ enableSlTpDrag: v })}
      />
      <TvRow label="Positions P&L display">
        <TvSelect
          value={prefs.positionPnlMode}
          options={PNL_MODE_OPTIONS}
          onChange={(v) => set({ positionPnlMode: v })}
          className="w-40"
        />
      </TvRow>

      {!isHyperliquidMode() && hasAccount && (
        <>
          <SectionTitle>Prop / Risk Levels</SectionTitle>
          <TvCheckbox
            label="Challenge rule levels on chart"
            hint="Project daily loss, max drawdown, and profit target lines"
            checked={prefs.challengeOverlay}
            onChange={(v) => set({ challengeOverlay: v })}
          />
          <TvCheckbox
            label="Daily loss limit"
            indent
            checked={prefs.challengeDailyLossLine}
            disabled={!prefs.challengeOverlay}
            onChange={(v) => set({ challengeDailyLossLine: v })}
          />
          <TvCheckbox
            label="Max drawdown"
            indent
            checked={prefs.challengeMaxDrawdownLine}
            disabled={!prefs.challengeOverlay}
            onChange={(v) => set({ challengeMaxDrawdownLine: v })}
          />
          <TvCheckbox
            label="Profit target"
            indent
            checked={prefs.challengeProfitTargetLine}
            disabled={!prefs.challengeOverlay}
            onChange={(v) => set({ challengeProfitTargetLine: v })}
          />
        </>
      )}
    </div>
  );
}
