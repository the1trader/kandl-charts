import {
  AlignLeft,
  Bell,
  Calendar,
  CandlestickChart,
  ChevronDown,
  GripVertical,
  Paintbrush,
  RotateCcw,
  Search,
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
import { SETTINGS_SEARCH_INDEX } from "./settings/settingsSearchIndex.ts";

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
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const searchResults = searchQuery.trim()
    ? SETTINGS_SEARCH_INDEX.filter((e) =>
        e.label.toLowerCase().includes(searchQuery.trim().toLowerCase()),
      ).slice(0, 8)
    : [];
  const jumpToSetting = (entry: (typeof SETTINGS_SEARCH_INDEX)[number]) => {
    setTab(entry.tab);
    setSearchOpen(false);
    setSearchQuery("");
    // Wait for the tab to render, then scroll the row into view + flash it.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const row = bodyRef.current?.querySelector(
          `[data-setting="${CSS.escape(entry.label)}"]`,
        );
        if (row instanceof HTMLElement) {
          row.scrollIntoView({ block: "center", behavior: "smooth" });
          row.style.transition = "background-color 0.3s";
          row.style.backgroundColor = "hsl(var(--primary) / 0.18)";
          row.style.borderRadius = "6px";
          window.setTimeout(() => {
            row.style.backgroundColor = "";
          }, 1400);
        }
      });
    });
  };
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
        if ((e.target as HTMLElement | null)?.dataset?.settingsSearch) return;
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={handleOk}
    >
      <div
        role="dialog"
        aria-label="Chart settings"
        className="flex h-[640px] max-h-[92vh] w-[800px] max-w-[96vw] flex-col overflow-hidden rounded-xl border border-border-strong bg-card shadow-2xl"
        data-drag-panel="chart-settings"
        style={drag.style}
        onClick={(e) => e.stopPropagation()}
      >
        {/* TradingView-style draggable header */}
        <div
          onPointerDown={drag.onPointerDown}
          className="flex cursor-grab select-none items-center justify-between border-b border-border px-5 py-3.5 active:cursor-grabbing"
        >
          <div className="flex items-center gap-2">
            <GripVertical className="h-3.5 w-3.5 text-muted-foreground" />
            <h2 className="text-base font-semibold tracking-tight text-foreground">Settings</h2>
          </div>
          <div className="relative mx-4 hidden flex-1 max-w-[280px] sm:block">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              data-settings-search="1"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchOpen(true);
              }}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => window.setTimeout(() => setSearchOpen(false), 150)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && searchResults[0]) jumpToSetting(searchResults[0]);
                if (e.key === "Escape") {
                  setSearchQuery("");
                  setSearchOpen(false);
                  e.currentTarget.blur();
                }
              }}
              placeholder="Search settings…"
              aria-label="Search settings"
              className="h-9 w-full rounded-md border border-border-strong bg-input pl-8 pr-3 text-[13px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
            {searchOpen && searchResults.length > 0 && (
              <div className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-lg border border-border-strong bg-card py-1 shadow-2xl">
                {searchResults.map((entry) => (
                  <button
                    key={`${entry.tab}-${entry.label}`}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => jumpToSetting(entry)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13px] text-foreground hover:bg-secondary"
                  >
                    <span className="truncate">{entry.label}</span>
                    <span className="shrink-0 text-[11px] uppercase tracking-wide text-muted-foreground">
                      {TABS.find((t) => t.id === entry.tab)?.label}
                    </span>
                  </button>
                ))}
              </div>
            )}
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
        <div className="flex min-h-0 flex-1 flex-col min-[640px]:flex-row">
          <nav
            aria-label="Settings categories"
            className="flex shrink-0 gap-0.5 overflow-x-auto border-b border-border p-2 select-none min-[640px]:block min-[640px]:w-[208px] min-[640px]:space-y-0.5 min-[640px]:overflow-x-visible min-[640px]:border-b-0 min-[640px]:border-r min-[640px]:p-2.5"
          >
            {TABS.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={cn(
                    "flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-2.5 text-left text-[13.5px] transition-colors min-[640px]:w-full",
                    active
                      ? "bg-secondary text-foreground font-semibold"
                      : "text-foreground-secondary hover:bg-secondary hover:text-foreground",
                  )}
                >
                  <span className={cn(active ? "text-primary" : "text-muted-foreground")}>
                    {t.icon}
                  </span>
                  <span className="truncate">{t.label}</span>
                </button>
              );
            })}
          </nav>

          <div ref={bodyRef} className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-4 [scrollbar-width:thin] min-[640px]:px-6">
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
        <div className="flex items-center justify-between border-t border-border px-5 py-3 gap-2 select-none">
          <div ref={templateRef} className="relative">
            <button
              type="button"
              onClick={() => setTemplateMenuOpen((v) => !v)}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border-strong px-3.5 text-[13px] font-medium text-foreground hover:bg-secondary transition-colors"
            >
              <span>Template</span>
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
            {templateMenuOpen && (
              <div className="absolute left-0 bottom-full mb-1.5 z-40 w-56 rounded-lg border border-border-strong bg-card py-1 shadow-2xl text-[13px]">
                <button
                  type="button"
                  onClick={() => {
                    updateChartPreferences(RESET_BY_TAB[tab]);
                    setTemplateMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-secondary"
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
                  className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-secondary"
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
              className="h-9 rounded-md border border-border-strong px-4 text-[13px] font-medium text-foreground hover:bg-secondary transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleOk}
              className="h-9 rounded-md bg-foreground px-5 text-[13px] font-semibold text-background hover:opacity-90 transition-opacity"
            >
              Ok
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
