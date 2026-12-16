import {
  AlignLeft,
  CandlestickChart,
  GripVertical,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Target,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  type ChartPreferences,
  updateChartPreferences,
} from "../../hooks/useChartPreferences.ts";
import { useDragOffset } from "../../hooks/useDragOffset.ts";
import { isHyperliquidMode } from "../../hyperliquid/ui/mode.ts";
import { cn } from "../../lib/utils.ts";
import { CanvasTab } from "./settings/CanvasTab.tsx";
import { ScalesLinesTab } from "./settings/ScalesLinesTab.tsx";
import { SectionTitle, ToggleRow } from "./settings/SettingsControls.tsx";
import { StatusLineTab } from "./settings/StatusLineTab.tsx";
import { SymbolTab } from "./settings/SymbolTab.tsx";

// ── Chart Settings dialog ─────────────────────────────────────────────────────
// Opened from the chart context menu or toolbar gear. Every control writes
// straight through updateChartPreferences, which broadcasts live to all
// useChartPreferences subscribers — no Save button needed.
// The dialog is draggable by its header so it can be moved off the chart area.

export interface ChartSettingsDialogProps {
  open: boolean;
  onClose: () => void;
  prefs: ChartPreferences;
  isDark: boolean;
  activePlugins: string[];
  onTogglePlugin?: (id: string) => void;
  onOpenNewsConfig: () => void;
  /** Whether the account has challenge metrics (controls the Challenge tab note). */
  hasAccount: boolean;
}

type TabId = "symbol" | "status" | "scales" | "canvas" | "challenge";

const TABS: ReadonlyArray<{ id: TabId; label: string; icon: ReactNode }> = [
  { id: "symbol", label: "Symbol", icon: <CandlestickChart className="h-3.5 w-3.5" /> },
  { id: "status", label: "Status Line", icon: <AlignLeft className="h-3.5 w-3.5" /> },
  { id: "scales", label: "Scales & Lines", icon: <SlidersHorizontal className="h-3.5 w-3.5" /> },
  { id: "canvas", label: "Canvas", icon: <Palette className="h-3.5 w-3.5" /> },
  { id: "challenge", label: "Challenge", icon: <Target className="h-3.5 w-3.5" /> },
];

/** Per-tab "Reset to defaults" payloads. */
const RESET_BY_TAB: Record<TabId, Partial<ChartPreferences>> = {
  symbol: {
    chartStyle: "candles",
    candleUpColor: "",
    candleDownColor: "",
    candleBorderUpColor: "",
    candleBorderDownColor: "",
    candleWickUpColor: "",
    candleWickDownColor: "",
    candleOpacity: 100,
    lineSeriesColor: "",
    colorBarsByPrevClose: false,
    showWicks: true,
    showCandleBorders: true,
    showVolume: true,
    pricePrecision: -1,
  },
  status: {
    showOhlcLegend: true,
    showStatusOhlc: true,
    showStatusChange: true,
    showStatusVolume: true,
    showStatusBidAsk: true,
    showCountdown: true,
    showStatusIndicators: true,
  },
  scales: {
    priceScaleMode: "normal",
    priceScaleInverted: false,
    showCountdownOnScale: true,
    priceScaleMarginTop: 6,
    priceScaleMarginBottom: 18,
    rightOffsetBars: 0,
    showHighLowLines: false,
    showPrevDayCloseLine: false,
    colorPrevDayCloseLine: "",
    showBidLine: true,
    colorBidLine: "",
    showAskLine: true,
    colorAskLine: "",
    overlayPositionsOnChart: true,
    colorPositionLong: "",
    colorPositionShort: "",
    colorOrderLine: "",
    colorTpLine: "",
    colorSlLine: "",
    showAlertLines: true,
    colorAlertLine: "",
    alertLineStyle: "dashed",
    timezone: "local",
    timeFormat: "24h",
    dateFormat: "dd MMM yy",
  },
  canvas: {
    colorBackground: "",
    colorBackgroundBottom: "",
    showGrid: true,
    showVertGrid: true,
    showHorzGrid: true,
    colorGrid: "",
    gridStyle: "dotted",
    colorCrosshair: "",
    crosshairMode: "normal",
    crosshairStyle: "dashed",
    showCrosshairLabels: true,
    colorScaleText: "",
    scaleFontSize: 11,
    showWatermark: true,
    watermarkText: "",
    colorWatermark: "",
    watermarkOpacity: 4,
    watermarkFontSize: 56,
    showDrawingRail: true,
  },
  challenge: {
    challengeOverlay: false,
    challengeDailyLossLine: false,
    challengeMaxDrawdownLine: false,
    challengeProfitTargetLine: false,
  },
};

function ChallengeTab({ prefs, hasAccount }: { prefs: ChartPreferences; hasAccount: boolean }) {
  const set = updateChartPreferences;
  const master = prefs.challengeOverlay;
  return (
    <div>
      <SectionTitle>Challenge levels on chart</SectionTitle>
      <ToggleRow
        label="Show challenge levels"
        hint="Projects your account's rule thresholds onto the chart as price lines"
        checked={master}
        onChange={(v) => set({ challengeOverlay: v })}
      />
      <ToggleRow
        label="Daily loss limit"
        checked={prefs.challengeDailyLossLine}
        disabled={!master}
        onChange={(v) => set({ challengeDailyLossLine: v })}
      />
      <ToggleRow
        label="Max drawdown"
        checked={prefs.challengeMaxDrawdownLine}
        disabled={!master}
        onChange={(v) => set({ challengeMaxDrawdownLine: v })}
      />
      <ToggleRow
        label="Profit target"
        checked={prefs.challengeProfitTargetLine}
        disabled={!master}
        onChange={(v) => set({ challengeProfitTargetLine: v })}
      />
      <p className="mt-3 text-[10px] leading-relaxed text-muted-foreground">
        Lines appear while you have an open position in the charted symbol — the price at which your
        equity would hit each limit is computed from your net exposure and moves with every tick.
        {!hasAccount && " Select an account to enable."}
      </p>
    </div>
  );
}

function TabBody({
  tab,
  props,
}: {
  tab: TabId;
  props: Pick<
    ChartSettingsDialogProps,
    "prefs" | "isDark" | "activePlugins" | "onTogglePlugin" | "onOpenNewsConfig" | "hasAccount"
  > & { onClose: () => void };
}) {
  if (tab === "symbol") return <SymbolTab prefs={props.prefs} isDark={props.isDark} />;
  if (tab === "status") return <StatusLineTab prefs={props.prefs} />;
  if (tab === "scales") return <ScalesLinesTab prefs={props.prefs} isDark={props.isDark} />;
  if (tab === "canvas") {
    return (
      <CanvasTab
        prefs={props.prefs}
        isDark={props.isDark}
        activePlugins={props.activePlugins}
        onTogglePlugin={props.onTogglePlugin}
        onOpenNewsConfig={props.onOpenNewsConfig}
        onClose={props.onClose}
      />
    );
  }
  return <ChallengeTab prefs={props.prefs} hasAccount={props.hasAccount} />;
}

export function ChartSettingsDialog(props: ChartSettingsDialogProps) {
  const { open, onClose } = props;
  const [tab, setTab] = useState<TabId>("symbol");
  const drag = useDragOffset();
  if (!open) return null;

  const close = () => {
    drag.reset();
    onClose();
  };

  // Challenge-rule levels belong to prop-firm accounts; a brokerage account has none.
  const tabs =
    isHyperliquidMode() || !props.hasAccount
      ? TABS.filter((t) => t.id !== "challenge")
      : TABS;
  const activeTab: TabId = tabs.some((t) => t.id === tab) ? tab : "symbol";
  const resetPayload = RESET_BY_TAB[activeTab];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
      onClick={close}
    >
      <div
        className="flex h-[500px] max-h-[88vh] w-[580px] max-w-[94vw] flex-col overflow-hidden rounded-lg border border-border bg-card shadow-2xl"
        style={drag.style}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag handle header */}
        <div
          onPointerDown={drag.onPointerDown}
          className="flex cursor-grab select-none items-center justify-between border-b border-border px-3 py-2.5 active:cursor-grabbing"
        >
          <div className="flex items-center gap-1.5">
            <GripVertical className="h-3.5 w-3.5 text-muted-foreground/60" />
            <h2 className="text-sm font-semibold text-foreground">Chart Settings</h2>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Close chart settings"
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          <div className="w-36 shrink-0 border-r border-border p-2 space-y-0.5">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  "flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors",
                  activeTab === t.id
                    ? "bg-primary/15 text-primary font-medium"
                    : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                )}
              >
                {t.icon}
                <span className="truncate">{t.label}</span>
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            <TabBody tab={activeTab} props={{ ...props, onClose: close }} />
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-border px-3 py-2 gap-2">
          <button
            type="button"
            onClick={() => updateChartPreferences(resetPayload)}
            className="flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="h-3 w-3" />
            Reset to defaults
          </button>
          <a
            href="https://www.tradingview.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[10px] text-muted-foreground/60 hover:text-muted-foreground truncate"
          >
            Engine: Lightweight Charts™
          </a>
          <button
            type="button"
            onClick={close}
            className="rounded bg-secondary px-3 py-1 text-xs text-foreground hover:bg-secondary/70"
          >
            Ok
          </button>
        </div>
      </div>
    </div>
  );
}
