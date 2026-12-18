import {
  AlignLeft,
  Bell,
  Calendar,
  CandlestickChart,
  ChevronDown,
  GripVertical,
  Paintbrush,
  RotateCcw,
  SlidersHorizontal,
  TrendingUp,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  type ChartPreferences,
  DEFAULT_CHART_PREFS,
  updateChartPreferences,
} from "../../hooks/useChartPreferences.ts";
import { useDragOffset } from "../../hooks/useDragOffset.ts";
import { cn } from "../../lib/utils.ts";
import { AlertsTab } from "./settings/AlertsTab.tsx";
import { CanvasTab } from "./settings/CanvasTab.tsx";
import { EventsTab } from "./settings/EventsTab.tsx";
import { ScalesLinesTab } from "./settings/ScalesLinesTab.tsx";
import { StatusLineTab } from "./settings/StatusLineTab.tsx";
import { SymbolTab } from "./settings/SymbolTab.tsx";
import { TradingTab } from "./settings/TradingTab.tsx";

// ── TradingView-parity 7-Tab Chart Settings Dialog ───────────────────────────
// Live-previews every change as you edit. "Ok", the X button, and clicking
// the backdrop commit your changes (what you clicked is what you get —
// hiding bid/ask then closing with X must stay hidden). Only the explicit
// "Cancel" button (or Escape) restores the snapshot from when it opened.

export interface ChartSettingsDialogProps {
  open: boolean;
  onClose: () => void;
  prefs: ChartPreferences;
  isDark: boolean;
  activePlugins: string[];
  onTogglePlugin?: (id: string) => void;
  onOpenNewsConfig: () => void;
  /** Whether the account has challenge metrics. */
  hasAccount: boolean;
  initialTab?: SettingsTabId;
}

export type SettingsTabId =
  | "symbol"
  | "status"
  | "scales"
  | "canvas"
  | "trading"
  | "alerts"
  | "events";

const TABS: ReadonlyArray<{ id: SettingsTabId; label: string; icon: ReactNode }> = [
  { id: "symbol", label: "Symbol", icon: <CandlestickChart className="h-4 w-4" /> },
  { id: "status", label: "Status line", icon: <AlignLeft className="h-4 w-4" /> },
  { id: "scales", label: "Scales and lines", icon: <SlidersHorizontal className="h-4 w-4" /> },
  { id: "canvas", label: "Canvas", icon: <Paintbrush className="h-4 w-4" /> },
  { id: "trading", label: "Trading", icon: <TrendingUp className="h-4 w-4" /> },
  { id: "alerts", label: "Alerts", icon: <Bell className="h-4 w-4" /> },
  { id: "events", label: "Events", icon: <Calendar className="h-4 w-4" /> },
];

const RESET_BY_TAB: Record<SettingsTabId, Partial<ChartPreferences>> = {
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
    timezone: "local",
  },
  status: {
    showStatusLogo: true,
    showStatusTitle: true,
    statusTitleMode: "ticker",
    showOpenMarketStatus: true,
    showOhlcLegend: true,
    showStatusOhlc: true,
    showStatusChange: true,
    showStatusVolume: true,
    showLastDayChange: false,
    showStatusBidAsk: true,
    showCountdown: true,
    showBuySellButtons: false,
    showStatusIndicators: true,
    showStatusIndicatorTitles: true,
    showStatusIndicatorArgs: true,
    showStatusIndicatorValues: true,
    showStatusBackground: false,
    statusBackgroundOpacity: 60,
  },
  scales: {
    priceScaleMode: "normal",
    priceScaleInverted: false,
    scaleModesVisibility: "hover",
    scalesPlacement: "right",
    noOverlappingLabels: true,
    lockPriceToBarRatio: false,
    showPlusButton: true,
    showCountdownOnScale: true,
    showSymbolLastPriceLine: true,
    showSymbolLastPriceLabel: true,
    showIndicatorPriceLabels: true,
    showHighLowLines: false,
    showPrevDayCloseLine: false,
    colorPrevDayCloseLine: "",
    showBidLine: false,
    colorBidLine: "",
    showAskLine: false,
    colorAskLine: "",
    timeFormat: "24h",
    dateFormat: "dd MMM yy",
  },
  canvas: {
    backgroundType: "solid",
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
    crosshairWidth: 1,
    crosshairOpacity: 100,
    showCrosshairLabels: true,
    colorScaleText: "",
    colorScaleLines: "",
    scaleFontSize: 11,
    showWatermark: true,
    watermarkText: "",
    colorWatermark: "",
    watermarkOpacity: 4,
    watermarkFontSize: 56,
    navButtonsVisibility: "hover",
    showDrawingRail: true,
    priceScaleMarginTop: 8,
    priceScaleMarginBottom: 10,
    rightOffsetBars: 0,
  },
  trading: {
    showBuySellButtons: false,
    overlayPositionsOnChart: true,
    showPendingOrdersOnChart: true,
    showExecutionsOnChart: true,
    enableSlTpDrag: true,
    positionPnlMode: "money",
    colorPositionLong: "",
    colorPositionShort: "",
    colorOrderLine: "",
    colorTpLine: "",
    colorSlLine: "",
    challengeOverlay: false,
    challengeDailyLossLine: false,
    challengeMaxDrawdownLine: false,
    challengeProfitTargetLine: false,
  },
  alerts: {
    showAlertLines: true,
    colorAlertLine: "",
    alertLineStyle: "dashed",
    alertOnlyActiveLines: true,
    showPlusButton: true,
    alertPlaySound: true,
    alertSoundType: "chime",
    alertShowToast: true,
  },
  events: {
    showMarketClosedBanner: true,
  },
};

export function ChartSettingsDialog(props: ChartSettingsDialogProps) {
  if (!props.open) return null;
  return <ChartSettingsDialogInner key={props.initialTab ?? "default"} {...props} />;
}

function ChartSettingsDialogInner(props: ChartSettingsDialogProps) {
  const { onClose, prefs, isDark, initialTab } = props;
  const [tab, setTab] = useState<SettingsTabId>(initialTab ?? "symbol");
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  // Capture initial preference snapshot once on open so Cancel reverts cleanly.
  const [initialSnapshot] = useState<ChartPreferences>(() => ({ ...prefs }));
  const templateRef = useRef<HTMLDivElement>(null);
  const drag = useDragOffset("kandl_pos_chart_settings", "[data-drag-panel='chart-settings']");

  // Close template menu on outside click.
  useEffect(() => {
    if (!templateMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (templateRef.current && !templateRef.current.contains(e.target as Node)) {
        setTemplateMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [templateMenuOpen]);

  // Escape acts like Cancel (reverts changes).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        updateChartPreferences(initialSnapshot);
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [initialSnapshot, onClose]);

  const handleOk = () => {
    onClose();
  };

  const handleCancel = () => {
    updateChartPreferences(initialSnapshot);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[1px]"
      onClick={handleOk}
    >
      <div
        role="dialog"
        aria-label="Chart settings"
        className="flex h-[620px] max-h-[92vh] w-[760px] max-w-[96vw] flex-col overflow-hidden rounded-xl border border-border/90 bg-card shadow-2xl"
        data-drag-panel="chart-settings"
        style={drag.style}
        onClick={(e) => e.stopPropagation()}
      >
        {/* TradingView-style draggable header */}
        <div
          onPointerDown={drag.onPointerDown}
          className="flex cursor-grab select-none items-center justify-between border-b border-border/80 px-5 py-3.5 active:cursor-grabbing"
        >
          <div className="flex items-center gap-2">
            <GripVertical className="h-3.5 w-3.5 text-muted-foreground/50" />
            <h2 className="text-[15px] font-semibold tracking-tight text-foreground">Settings</h2>
          </div>
          <button
            type="button"
            onClick={handleOk}
            aria-label="Close chart settings"
            className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 2-Column TradingView Body */}
        <div className="flex min-h-0 flex-1">
          <nav
            aria-label="Settings categories"
            className="w-[196px] shrink-0 border-r border-border/70 p-2.5 space-y-0.5 select-none"
          >
            {TABS.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-[12.5px] transition-colors",
                    active
                      ? "bg-secondary text-foreground font-medium"
                      : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground",
                  )}
                >
                  <span className={cn(active ? "text-foreground" : "text-muted-foreground/80")}>
                    {t.icon}
                  </span>
                  <span className="truncate">{t.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-6 py-4 [scrollbar-width:thin]">
            {tab === "symbol" && <SymbolTab prefs={prefs} isDark={isDark} />}
            {tab === "status" && <StatusLineTab prefs={prefs} />}
            {tab === "scales" && <ScalesLinesTab prefs={prefs} isDark={isDark} />}
            {tab === "canvas" && <CanvasTab prefs={prefs} isDark={isDark} />}
            {tab === "trading" && (
              <TradingTab prefs={prefs} isDark={isDark} hasAccount={props.hasAccount} />
            )}
            {tab === "alerts" && <AlertsTab prefs={prefs} />}
            {tab === "events" && (
              <EventsTab
                prefs={prefs}
                activePlugins={props.activePlugins}
                onTogglePlugin={props.onTogglePlugin}
                onOpenNewsConfig={props.onOpenNewsConfig}
                onClose={handleOk}
              />
            )}
          </div>
        </div>

        {/* TradingView-style Footer: Template ▾ (left) | Cancel + Ok (right) */}
        <div className="flex items-center justify-between border-t border-border/80 px-5 py-3 gap-2 select-none">
          <div ref={templateRef} className="relative">
            <button
              type="button"
              onClick={() => setTemplateMenuOpen((v) => !v)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-secondary transition-colors"
            >
              <span>Template</span>
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
            {templateMenuOpen && (
              <div className="absolute left-0 bottom-full mb-1.5 z-40 w-52 rounded-lg border border-border bg-card py-1 shadow-2xl text-xs">
                <button
                  type="button"
                  onClick={() => {
                    updateChartPreferences(RESET_BY_TAB[tab]);
                    setTemplateMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-secondary"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Reset current tab</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateChartPreferences(DEFAULT_CHART_PREFS);
                    setTemplateMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-secondary"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Apply defaults (all tabs)</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCancel}
              className="h-8 rounded-md border border-border px-4 text-xs font-medium text-foreground hover:bg-secondary transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleOk}
              className="h-8 rounded-md bg-foreground px-5 text-xs font-semibold text-background hover:opacity-90 transition-opacity"
            >
              Ok
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
