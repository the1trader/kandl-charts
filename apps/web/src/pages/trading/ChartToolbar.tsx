import {
  Activity,
  AlignCenter,
  AreaChart,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart2,
  BarChart3,
  Bell,
  CalendarDays,
  Camera,
  CandlestickChart,
  Check,
  ChevronDown,
  Circle,
  Clock,
  Code2,
  Copy,
  Crosshair,
  Download,
  Equal,
  HelpCircle,
  History,
  Info,
  Layers,
  Layers3,
  LineChart,
  Loader2,
  type LucideIcon,
  Magnet,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  MoveRight,
  MoveUpRight,
  MoveVertical,
  PanelRight,
  Pencil,
  Redo2,
  Repeat,
  Ruler,
  Search,
  Send,
  Settings,
  SlidersHorizontal,
  Spline,
  Square,
  Sun,
  Trash2,
  PenTool,
  TrendingUp,
  Triangle,
  Type,
  Undo2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  kandlSymbolsApi,
  type HubSymbolSearchItem,
} from "../../adapter/kandl-hub.ts";
import { getAdapter, hasAdapter } from "../../adapter/registry.ts";
import { useAuthGate } from "../../auth/index.ts";
import { authClient } from "../../auth/authClient.ts";
import { getSessionToken } from "../../auth/authStore.ts";
import { useTelegramAccount } from "../../hooks/useTelegramAccount.ts";
import {
  type ChartStyle,
  updateChartPreferences,
  useChartPreferences,
} from "../../hooks/useChartPreferences.ts";
import { INDICATOR_REGISTRY, type IndicatorType } from "../../lib/indicators.ts";
import { safeStorage } from "../../lib/safe-storage.ts";
import { matchesPairSearch, rankPairSearch } from "../../lib/symbolSearch.ts";
import { cn } from "../../lib/utils.ts";
import { useTradingStore } from "../../services/store.tsx";
import { toast } from "../../services/toast.ts";
import { loadCustomSymbols } from "./watchlistStore.ts";
import {
  type DrawingLine,
  type DrawingTool,
  type MagnetMode,
  REPLAY_ENABLED,
} from "./constants.ts";
import type { Timeframe } from "./intervals.ts";
import { TimeframeSelector } from "./TimeframePicker.tsx";
import { ChartTemplatesMenu } from "./ChartTemplatesMenu.tsx";
import { LayoutMenu } from "./LayoutMenu.tsx";
import { LayoutPicker } from "./LayoutPicker.tsx";
import type {
  LayoutKind,
  LayoutSyncPrefs,
  MultiChartLayout,
} from "./multiChartLayout.ts";
import { ReplayHUD } from "./ReplayHUD.tsx";
import { getPipDigits } from "./utils.ts";

export interface ChartToolbarProps {
  selectedSymbol: string;
  symbols: Array<{
    id?: string;
    name: string;
    displayName?: string | null;
    assetClass?: string;
    baseCurrency?: string;
    quoteCurrency?: string;
    category?: string;
    isActive?: boolean;
  }>;
  onSymbolChange: (s: string) => void;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  activeIndicators: IndicatorType[];
  onToggleIndicator: (type: IndicatorType) => void;
  showIndicatorMenu: boolean;
  onToggleIndicatorMenu: () => void;
  drawingTool: DrawingTool;
  onDrawingTool: (t: DrawingTool) => void;
  drawings: DrawingLine[];
  onClearDrawings: () => void;
  rightPanel: string;
  onRightPanel: (p: "order" | "dom" | "watchlist" | "alerts" | "news" | "tv-analysis") => void;
  showRightPanel: boolean;
  onToggleRightPanel: () => void;
  tick?: { bid: number; ask: number; timestamp: number };
  symbolInfo?: {
    digits?: number;
    tickSize?: number;
    pipSize?: number;
    lotSize?: number;
    minLot?: number;
    maxLot?: number;
    lotStep?: number;
    contractSize?: number;
    marginPercent?: number;
    commission?: number;
  };
  isReplaying?: boolean;
  /** Bar Replay (client-side, account-free): idle / armed / active. */
  barReplayStatus?: "idle" | "armed" | "active";
  onToggleBarReplay?: () => void;
  /** Account whose sessions can be replayed — mounts the replay HUD when set. */
  replayAccountId?: string | null;
  activePlugins?: string[];
  onTogglePlugin?: (id: string) => void;
  /** Replace the full indicator list (template load). Enables the templates menu. */
  onSetIndicators?: (indicators: IndicatorType[]) => void;
  /** Replace the full plugin list (template load). Enables the templates menu. */
  onSetPlugins?: (ids: string[]) => void;
  magnetMode?: MagnetMode;
  onCycleMagnet?: () => void;
  stayInDrawingMode?: boolean;
  onToggleStayInDrawingMode?: () => void;
  hasTrading?: boolean;
  onUndoDrawing?: () => void;
  onRedoDrawing?: () => void;
  onOpenCreateAlert?: () => void;
  onOpenTelegramAlerts?: () => void;
  onOpenShortcuts?: () => void;
  isDark?: boolean;
  /** Split-screen layout; picker hidden when absent (standalone panels). */
  multiLayout?: MultiChartLayout;
  onLayoutKind?: (kind: LayoutKind) => void;
  onLayoutSyncChange?: (key: keyof LayoutSyncPrefs, value: boolean) => void;
}

export function ChartToolbar({
  selectedSymbol,
  symbols,
  onSymbolChange,
  timeframe,
  onTimeframeChange,
  activeIndicators,
  onToggleIndicator,
  showIndicatorMenu,
  onToggleIndicatorMenu,
  drawingTool,
  onDrawingTool,
  drawings,
  onClearDrawings,
  rightPanel,
  onRightPanel,
  showRightPanel,
  onToggleRightPanel,
  tick,
  symbolInfo,
  isReplaying = false,
  barReplayStatus = "idle",
  onToggleBarReplay,
  replayAccountId,
  activePlugins = [],
  onTogglePlugin,
  onSetIndicators,
  onSetPlugins,
  magnetMode = "none",
  onCycleMagnet,
  stayInDrawingMode = false,
  onToggleStayInDrawingMode,
  hasTrading = true,
  onUndoDrawing,
  onRedoDrawing,
  onOpenCreateAlert,
  onOpenTelegramAlerts,
  onOpenShortcuts,
  isDark = true,
  multiLayout,
  onLayoutKind,
  onLayoutSyncChange,
}: ChartToolbarProps) {
  const [showSymbolSearch, setShowSymbolSearch] = useState(false);
  const [symbolFilter, setSymbolFilter] = useState("");
  const [searchCat, setSearchCat] = useState<"ALL" | "FOREX" | "METALS" | "INDICES" | "CRYPTO">("ALL");
  const [catalogResults, setCatalogResults] = useState<HubSymbolSearchItem[]>([]);
  const [isSearchingCatalog, setIsSearchingCatalog] = useState(false);
  const [subscribingSymbol, setSubscribingSymbol] = useState<string | null>(null);
  const [activeSearchIdx, setActiveSearchIdx] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const symbolMenuRef = useRef<HTMLDivElement>(null);
  const symbolInputRef = useRef<HTMLInputElement>(null);
  const symbolHadInputKeyRef = useRef(true);
  const indicatorMenuRef = useRef<HTMLDivElement>(null);
  const chartPrefs = useChartPreferences();
  const isHubAdapter = hasAdapter() && getAdapter().name === "kandl-hub";
  const tgAccount = useTelegramAccount();

  useEffect(() => {
    const onOpenSearch = (ev: Event) => {
      const detail = (ev as CustomEvent<{ initialQuery?: string }>).detail;
      const initial = typeof detail?.initialQuery === "string" ? detail.initialQuery : "";
      // When opened via typing a letter on the chart, ignore any stray char/input event
      // from that opening keystroke until a fresh keydown fires inside the search input.
      symbolHadInputKeyRef.current = initial.length === 0;
      setSymbolFilter(initial);
      setActiveSearchIdx(0);
      setShowSymbolSearch(true);
    };
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener("kandl:open-symbol-search", onOpenSearch);
    document.addEventListener("fullscreenchange", onFsChange);
    return () => {
      window.removeEventListener("kandl:open-symbol-search", onOpenSearch);
      document.removeEventListener("fullscreenchange", onFsChange);
    };
  }, []);

  useEffect(() => {
    if (!showSymbolSearch) return;
    const input = symbolInputRef.current;
    if (input) {
      input.focus();
      const len = input.value.length;
      input.setSelectionRange(len, len);
    }
    const onDown = (e: MouseEvent) => {
      if (symbolMenuRef.current && !symbolMenuRef.current.contains(e.target as Node)) {
        setShowSymbolSearch(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowSymbolSearch(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [showSymbolSearch]);

  useEffect(() => {
    if (!showSymbolSearch || !isHubAdapter) return;
    let cancelled = false;
    const delayMs = symbolFilter.trim() ? 120 : 0;
    const timer = setTimeout(() => {
      setIsSearchingCatalog(true);
      kandlSymbolsApi
        .search(symbolFilter, 60)
        .then((items) => {
          if (!cancelled) setCatalogResults(items);
        })
        .catch(() => {
          /* keep local symbols visible even if catalog query fails */
        })
        .finally(() => {
          if (!cancelled) setIsSearchingCatalog(false);
        });
    }, delayMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showSymbolSearch, symbolFilter, isHubAdapter]);

  useEffect(() => {
    if (!showIndicatorMenu) return;
    const onDown = (e: MouseEvent) => {
      if (indicatorMenuRef.current && !indicatorMenuRef.current.contains(e.target as Node)) {
        onToggleIndicatorMenu();
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [showIndicatorMenu, onToggleIndicatorMenu]);

  const toggleTheme = () => {
    const nextDark = !isDark;
    document.documentElement.classList.toggle("light", !nextDark);
    safeStorage.setItem("theme", nextDark ? "dark" : "light");
    window.dispatchEvent(new CustomEvent("kandl:theme-changed", { detail: { isDark: nextDark } }));
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void document.documentElement.requestFullscreen?.().catch(() => {});
    }
  };

  const activeSymbolSet = new Set(symbols.map((s) => s.name.toUpperCase()));

  const allSearchSymbols = (() => {
    const merged = new Map<
      string,
      {
        id: string;
        name: string;
        displayName?: string;
        category?: string;
        assetClass?: string;
        description?: string;
        subscribed: boolean;
      }
    >();
    for (const s of symbols) {
      merged.set(s.name.toUpperCase(), {
        id: s.id || s.name,
        name: s.name,
        displayName: s.displayName ?? undefined,
        category: s.category || s.assetClass,
        assetClass: s.assetClass,
        subscribed: true,
      });
    }
    for (const c of catalogResults) {
      const key = c.name.toUpperCase();
      if (merged.has(key)) continue;
      merged.set(key, {
        id: c.id || key,
        name: key,
        displayName: c.displayName,
        category: c.category,
        description: c.description,
        subscribed: c.subscribed,
      });
    }
    for (const name of loadCustomSymbols()) {
      const key = name.toUpperCase();
      if (merged.has(key)) continue;
      merged.set(key, {
        id: key,
        name: key,
        displayName: key,
        category: "Custom",
        assetClass: "Custom",
        subscribed: activeSymbolSet.has(key),
      });
    }
    return Array.from(merged.values());
  })();

  const filteredSymbols = allSearchSymbols
    .filter((s) => {
      if (searchCat !== "ALL" && (s.category || "").toUpperCase() !== searchCat) return false;
      return matchesPairSearch(s, symbolFilter);
    })
    .sort((a, b) => {
      const ra = rankPairSearch(a, symbolFilter);
      const rb = rankPairSearch(b, symbolFilter);
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name);
    });
  const clampedSearchIdx =
    filteredSymbols.length > 0 ? Math.min(activeSearchIdx, filteredSymbols.length - 1) : 0;

  const handleSelectSearchSymbol = async (item: { name: string; subscribed?: boolean }) => {
    const upper = item.name.toUpperCase();
    if (!isHubAdapter || activeSymbolSet.has(upper) || item.subscribed) {
      onSymbolChange(item.name);
      setShowSymbolSearch(false);
      setSymbolFilter("");
      return;
    }
    if (subscribingSymbol) return;
    setSubscribingSymbol(upper);
    try {
      const spec = await kandlSymbolsApi.subscribe(upper, timeframe);
      useTradingStore.getState().upsertSymbol(spec);
      onSymbolChange(spec.name);
      setShowSymbolSearch(false);
      setSymbolFilter("");
    } catch (err) {
      toast.error(
        "Symbol unavailable",
        err instanceof Error ? err.message : `Could not load ${upper}`,
      );
    } finally {
      setSubscribingSymbol(null);
    }
  };

  const pipDigits = getPipDigits(symbolInfo, selectedSymbol);

  return (
    <div className="flex h-[calc(2.75rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] sm:h-10 sm:pt-0 items-center gap-0.5 px-1.5 sm:px-2 border-b border-border/50 bg-background text-[13px] shrink-0 overflow-x-auto md:overflow-visible flex-nowrap no-scrollbar">
      {/* Three-zone toolbar (Thomas 2026-12-19): LEFT zone anchors the
          layout name at far left (clicked less often, fills the blank
          the centred cluster left behind), CENTER zone is the
          most-clicked group (symbol, timeframes, replay, templates,
          indicators) centred over the chart for mouse travel, RIGHT
          zone is utilities/profile. Left and right zones are equal
          flex-1, so the centre group stays truly centred at desktop
          widths; both shrink/truncate before anything overlaps. */}
      <div
        data-testid="toolbar-zone-left"
        className="flex min-w-0 flex-1 items-center justify-start"
      >
        {/* Saved layouts (layout IDs): name + switch menu; renders
            nothing until layouts are ready (fallback/anon unchanged) */}
        <LayoutMenu />
      </div>

      {/* Symbol Selector — TradingView style */}
      <div ref={symbolMenuRef} className="relative shrink-0">
        <button
          type="button"
          onClick={() => setShowSymbolSearch((v) => !v)}
          title="Symbol Search (⌘K)"
          className="flex min-h-9 items-center gap-1.5 px-1.5 sm:px-2 py-1 rounded-md hover:bg-secondary font-medium text-[13px] tracking-tight"
        >
          <Search className="hidden h-3.5 w-3.5 text-muted-foreground sm:block" />
          {selectedSymbol}
          <ChevronDown className="hidden h-3 w-3 opacity-60 sm:block" />
        </button>

        {showSymbolSearch && (
          <>
            {/* Mobile: full-screen modal (avoids parent overflow clipping) */}
            <div
              className="md:hidden fixed inset-0 z-[100] bg-black/60"
              onClick={() => setShowSymbolSearch(false)}
            >
              <div
                className="fixed inset-x-0 top-0 bg-card border-b border-border shadow-2xl flex flex-col max-h-[85dvh] pt-[env(safe-area-inset-top)]"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center gap-2 p-3 border-b border-border">
                  <Search className="h-4 w-4 text-muted-foreground shrink-0" />
                  <input
                    autoFocus
                    placeholder="Search pairs (XAUUSD, Gold, EUR/JPY, US500)..."
                    value={symbolFilter}
                    onChange={(e) => setSymbolFilter(e.target.value)}
                    className="flex-1 bg-transparent text-base outline-none"
                  />
                  {isSearchingCatalog && (
                    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground shrink-0" />
                  )}
                  <button
                    onClick={() => {
                      setShowSymbolSearch(false);
                      setSymbolFilter("");
                    }}
                    className="p-1.5 rounded-md hover:bg-secondary"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex items-center gap-1 px-3 py-1.5 border-b border-border overflow-x-auto no-scrollbar">
                  {(["ALL", "FOREX", "METALS", "INDICES", "CRYPTO"] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setSearchCat(cat);
                        setActiveSearchIdx(0);
                      }}
                      className={cn(
                        "px-2 py-0.5 rounded text-[11px] font-medium transition-colors shrink-0",
                        searchCat === cat
                          ? "bg-primary/20 text-primary"
                          : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                      )}
                    >
                      {cat === "ALL" ? "All" : cat === "FOREX" ? "FX" : cat[0] + cat.slice(1).toLowerCase()}
                    </button>
                  ))}
                </div>
                <div className="flex-1 overflow-y-auto overscroll-contain">
                  {filteredSymbols.length === 0 ? (
                    <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                      {isSearchingCatalog
                        ? "Searching live catalog…"
                        : <>No symbols match &ldquo;{symbolFilter}&rdquo;</>}
                    </div>
                  ) : (
                    filteredSymbols.map((s) => {
                      const isLoadingThis = subscribingSymbol === s.name.toUpperCase();
                      return (
                        <button
                          key={s.id || s.name}
                          disabled={Boolean(subscribingSymbol)}
                          onClick={() => void handleSelectSearchSymbol(s)}
                          className={cn(
                            "w-full flex items-center justify-between px-4 py-3 text-base hover:bg-secondary border-b border-border/40 active:bg-secondary",
                            s.name === selectedSymbol && "bg-secondary",
                          )}
                        >
                          <div className="flex flex-col items-start min-w-0 pr-2">
                            <span className="font-semibold">{s.name}</span>
                            {s.displayName && s.displayName !== s.name && (
                              <span className="text-xs text-muted-foreground truncate max-w-[220px]">
                                {s.displayName}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {isLoadingThis ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                            ) : !s.subscribed ? (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary/15 text-primary font-medium">
                                + Load
                              </span>
                            ) : null}
                            <span className="text-muted-foreground text-xs uppercase tracking-wide">
                              {s.category || s.assetClass}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Desktop: TradingView-style keyboard-navigable symbol search */}
            <div
              role="dialog"
              aria-label="Symbol search"
              className="hidden md:block absolute top-full left-0 z-50 mt-1 w-96 bg-card border border-border rounded-lg shadow-2xl overflow-hidden"
            >
              <div className="flex items-center gap-2 px-3 py-2 border-b border-border">
                <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                <input
                  ref={symbolInputRef}
                  placeholder="Search pair or name… (e.g. XAUUSD, Gold, EUR/JPY)"
                  value={symbolFilter}
                  onPaste={() => {
                    symbolHadInputKeyRef.current = true;
                  }}
                  onChange={(e) => {
                    if (!symbolHadInputKeyRef.current) {
                      symbolHadInputKeyRef.current = true;
                      return;
                    }
                    setSymbolFilter(e.target.value);
                    setActiveSearchIdx(0);
                  }}
                  onKeyDown={(e) => {
                    symbolHadInputKeyRef.current = true;
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      if (filteredSymbols.length > 0) {
                        setActiveSearchIdx((i) => (i + 1) % filteredSymbols.length);
                      }
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      if (filteredSymbols.length > 0) {
                        setActiveSearchIdx(
                          (i) => (i - 1 + filteredSymbols.length) % filteredSymbols.length,
                        );
                      }
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      const chosen = filteredSymbols[clampedSearchIdx];
                      if (chosen) {
                        void handleSelectSearchSymbol(chosen);
                      }
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setShowSymbolSearch(false);
                    }
                  }}
                  className="flex-1 text-sm bg-transparent outline-none uppercase placeholder:normal-case"
                />
                {isSearchingCatalog && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground shrink-0" />
                )}
              </div>
              <div className="flex items-center gap-1 px-2.5 py-1.5 border-b border-border bg-background/40">
                {(["ALL", "FOREX", "METALS", "INDICES", "CRYPTO"] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setSearchCat(cat);
                      setActiveSearchIdx(0);
                    }}
                    className={cn(
                      "px-2 py-0.5 rounded text-[10px] font-medium transition-colors",
                      searchCat === cat
                        ? "bg-primary/20 text-primary"
                        : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                    )}
                  >
                    {cat === "ALL" ? "All" : cat === "FOREX" ? "FX" : cat[0] + cat.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>
              <div className="max-h-72 overflow-y-auto">
                {filteredSymbols.length === 0 ? (
                  <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                    {isSearchingCatalog
                      ? "Searching live catalog…"
                      : <>No symbols match &ldquo;{symbolFilter}&rdquo;</>}
                  </div>
                ) : (
                  filteredSymbols.map((s, idx) => {
                    const isLoadingThis = subscribingSymbol === s.name.toUpperCase();
                    return (
                      <button
                        key={s.id || s.name}
                        type="button"
                        disabled={Boolean(subscribingSymbol)}
                        onMouseEnter={() => setActiveSearchIdx(idx)}
                        onClick={() => void handleSelectSearchSymbol(s)}
                        className={cn(
                          "w-full flex items-center justify-between gap-2 px-3 py-1.5 text-sm transition-colors",
                          idx === clampedSearchIdx
                            ? "bg-primary/20 text-foreground"
                            : s.name === selectedSymbol
                              ? "bg-secondary/70"
                              : "hover:bg-secondary",
                        )}
                      >
                        <span className="font-medium shrink-0">{s.name}</span>
                        {s.displayName && s.displayName !== s.name && (
                          <span className="text-xs text-muted-foreground mr-auto truncate">
                            {s.displayName}
                          </span>
                        )}
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isLoadingThis ? (
                            <Loader2 className="h-3 w-3 animate-spin text-primary" />
                          ) : !s.subscribed ? (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary/15 text-primary font-medium">
                              + Load
                            </span>
                          ) : null}
                          <span className="text-muted-foreground text-[11px] uppercase">
                            {s.category}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Unmistakable offline-demo warning pill so bundled replay data is never mistaken for live market data */}
      {hasAdapter() && getAdapter().name === "demo" && (
        <span
          title="Showing offline bundled demo replay data — connect to Kandl Hub for live market prices"
          className="inline-flex items-center px-1 text-amber-400 text-[11px] font-medium tracking-wide uppercase shrink-0"
        >
          DEMO
        </span>
      )}

      {/* Interval selector: favorites + full picker (locked in replay) */}
      <TimeframeSelector
        timeframe={timeframe}
        onTimeframeChange={onTimeframeChange}
        disabled={isReplaying}
      />

      <div className="h-4 border-l border-border mx-0.5 hidden sm:block" />

      {/* Chart Style Selector (Candles / Hollow / Heikin-Ashi / Bars / Line / Area) */}
      <div className="hidden min-[480px]:block">
        <ChartStyleDropdown
          style={chartPrefs.chartStyle}
          onChange={(chartStyle) => updateChartPreferences({ chartStyle })}
        />
      </div>

      {/* Bar Replay — TradingView-style, works for everyone (no account) */}
      {onToggleBarReplay && (
        <button
          type="button"
          onClick={onToggleBarReplay}
          title={
            barReplayStatus === "idle"
              ? "Bar Replay — click a bar and replay forward"
              : "Exit Bar Replay"
          }
          aria-pressed={barReplayStatus !== "idle"}
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium transition-colors",
            barReplayStatus !== "idle"
              ? "bg-orange-500/15 text-orange-500"
              : "text-muted-foreground hover:bg-secondary/80 hover:text-foreground",
          )}
        >
          <History className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Bar Replay</span>
        </button>
      )}

      {/* Session replay controls — trading mode only */}
      {REPLAY_ENABLED && hasTrading && replayAccountId != null && (
        <ReplayHUD accountId={replayAccountId} />
      )}

      {/* Chart layout templates (save/load/autosave) */}
      {onSetIndicators && onSetPlugins && (
        <div className="hidden md:block">
        <ChartTemplatesMenu
          activeIndicators={activeIndicators}
          onSetIndicators={onSetIndicators}
          activePlugins={activePlugins}
          onSetPlugins={onSetPlugins}
        />
        </div>
      )}

      <div className="h-4 border-l border-border mx-1 hidden md:block" />

      {/* Indicators — visible at every width (toolbar scrolls horizontally) */}
      {
        <div ref={indicatorMenuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={onToggleIndicatorMenu}
            title="Indicators (/)"
            className={cn(
              "flex items-center gap-1 px-2 py-1 rounded text-xs",
              activeIndicators.length > 0
                ? "bg-primary/20 text-primary"
                : "hover:bg-secondary text-muted-foreground hover:text-foreground",
            )}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline">Indicators</span>
            <span className="2xl:hidden font-serif italic font-semibold">fx</span>
            {activeIndicators.length > 0 && (
              <span className="bg-secondary text-muted-foreground rounded-full px-1 text-[9px]">
                {activeIndicators.length}
              </span>
            )}
          </button>

          {showIndicatorMenu && (
            <div className="absolute top-full left-0 z-50 mt-1 w-72 bg-card border border-border rounded-lg shadow-xl p-2 space-y-0.5 max-sm:fixed max-sm:inset-x-2 max-sm:top-[calc(2.75rem+env(safe-area-inset-top))] max-sm:mt-1 max-sm:w-auto max-sm:max-h-[70dvh] max-sm:overflow-y-auto">
              {INDICATOR_REGISTRY.map((ind) => (
                <button
                  key={ind.type}
                  type="button"
                  onClick={() => onToggleIndicator(ind.type)}
                  className={cn(
                    "w-full flex items-center gap-2 px-2 py-1.5 rounded text-sm hover:bg-secondary text-left",
                    activeIndicators.includes(ind.type) && "bg-secondary",
                  )}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: ind.color }}
                  />
                  <span className="flex-1">{ind.label}</span>
                  <span className="text-[10px] text-muted-foreground">{ind.pane}</span>
                </button>
              ))}
              <div className="my-1.5 border-t border-border" />
              <button
                type="button"
                onClick={() => {
                  onToggleIndicatorMenu();
                  window.dispatchEvent(new CustomEvent("kandl:open-script-editor"));
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs font-medium text-primary hover:bg-primary/10 text-left transition-colors"
              >
                <Code2 className="h-3.5 w-3.5 shrink-0" />
                <span className="flex-1">Kandl Script Studio (Custom Indicators)</span>
              </button>
            </div>
          )}
        </div>
      }

      {/* Drawing Tools — always available (the toolbar scrolls on narrow
          viewports, so hiding these below md made the entire drawing toolset
          unreachable on laptops in split-screen). */}
      <div className="flex items-center gap-0.5 shrink-0">
        <DrawingToolsDropdown
          drawingTool={drawingTool}
          onDrawingTool={onDrawingTool}
          drawings={drawings}
          onClearDrawings={onClearDrawings}
          magnetMode={magnetMode}
          onCycleMagnet={onCycleMagnet}
          stayInDrawingMode={stayInDrawingMode}
          onToggleStayInDrawingMode={onToggleStayInDrawingMode}
        />
        {onTogglePlugin && (
          <div className="hidden md:block">
            <PluginsDropdown activePlugins={activePlugins} onTogglePlugin={onTogglePlugin} />
          </div>
        )}
        {(onUndoDrawing || onRedoDrawing) && (
          <div className="hidden lg:flex items-center gap-0.5 ml-0.5 pl-1 border-l border-border">
            {onUndoDrawing && (
              <button
                type="button"
                onClick={onUndoDrawing}
                title="Undo drawing (⌘Z)"
                className="p-1 rounded hover:bg-secondary text-muted-foreground hover:text-foreground"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
            )}
            {onRedoDrawing && (
              <button
                type="button"
                onClick={onRedoDrawing}
                title="Redo drawing (⌘Y)"
                className="p-1 rounded hover:bg-secondary text-muted-foreground hover:text-foreground"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Right Utility Cluster — TradingView / FreeChart action bar */}
      <div
        data-testid="toolbar-zone-right"
        className="flex min-w-0 flex-1 items-center justify-end gap-0.5"
      >
        {onOpenCreateAlert && (
          <button
            type="button"
            onClick={onOpenCreateAlert}
            title="Create price alert (Alt+A)"
            className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
          >
            <Bell className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline text-xs font-medium">Alert</span>
          </button>
        )}

        {isHubAdapter && (
          <button
            type="button"
            onClick={() => (onOpenTelegramAlerts ? onOpenTelegramAlerts() : onRightPanel("alerts"))}
            title={
              tgAccount.status?.verified
                ? tgAccount.status.alertsEnabled
                  ? `Telegram connected (${tgAccount.status.tgUsername ? `@${tgAccount.status.tgUsername}` : `ID ${tgAccount.status.tgChatId}`}) — click to configure`
                  : "Telegram alerts paused — click to configure"
                : tgAccount.challenge
                  ? "Waiting for Telegram confirmation — click to open link"
                  : "Connect @kandlchartsbot for private 24/7 alerts"
            }
            className={cn(
              "relative inline-flex items-center gap-1.5 px-2 py-1 rounded-md transition-colors",
              showRightPanel && rightPanel === "alerts"
                ? "bg-secondary text-foreground"
                : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
            )}
          >
            <Send className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden xl:inline text-[11px] font-medium whitespace-nowrap">
              {tgAccount.status?.verified
                ? tgAccount.status.alertsEnabled
                  ? "Telegram"
                  : "TG Paused"
                : tgAccount.challenge
                  ? "Confirm TG…"
                  : "Connect TG"}
            </span>
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full shrink-0",
                tgAccount.status?.verified && tgAccount.status.alertsEnabled
                  ? "bg-emerald-400"
                  : tgAccount.challenge
                    ? "bg-sky-400 animate-pulse"
                    : "bg-amber-400",
              )}
            />
          </button>
        )}

        {multiLayout && onLayoutKind && onLayoutSyncChange && (
          <LayoutPicker
            layout={multiLayout}
            onSelectKind={onLayoutKind}
            onSyncChange={onLayoutSyncChange}
          />
        )}

        <div className="hidden sm:block">
          <SnapshotDropdown tick={tick} pipDigits={pipDigits} />
        </div>

        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent("kandl:open-settings"))}
          title="Chart Settings (⌘,)"
          className="p-1.5 rounded hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          title={isDark ? "Switch to Light Theme" : "Switch to Dark Theme"}
          className="hidden p-1.5 rounded hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors sm:block"
        >
          {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        </button>

        {onOpenShortcuts && (
          <button
            type="button"
            onClick={onOpenShortcuts}
            title="Keyboard Shortcuts (?)"
            className="hidden sm:inline-flex p-1.5 rounded hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={toggleFullscreen}
          title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
          className="hidden sm:inline-flex p-1.5 rounded hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
        >
          {isFullscreen ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
        </button>

        <div className="hidden md:block h-4 border-l border-border mx-0.5" />

        <AccountCluster onOpenTelegramAlerts={onOpenTelegramAlerts} />

        <button
          type="button"
          onClick={onToggleRightPanel}
          title={
            showRightPanel
              ? `Collapse ${rightPanel} panel`
              : `Expand ${rightPanel} panel`
          }
          className={cn(
            "hidden md:inline-flex p-1.5 rounded transition-colors",
            showRightPanel
              ? "bg-primary/15 text-primary"
              : "hover:bg-secondary text-muted-foreground hover:text-foreground",
          )}
        >
          <PanelRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

/**
 * Anonymous: Log in / Sign up. Signed in: profile name stays in the
 * toolbar; everything account-related (profile settings, club invites
 * for admins, Telegram, log out) lives under that name in a quiet
 * dropdown — no standalone Log out in the toolbar (Thomas 2026-12-19).
 */
function AccountCluster({
  onOpenTelegramAlerts,
}: {
  onOpenTelegramAlerts?: () => void;
}) {
  const { status, user, openAuth, logout } = useAuthGate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Club invites / admin stats exist only for admins (ProfileDialog
  // section); learn that lazily on first open, same check the dialog does.
  useEffect(() => {
    if (!menuOpen || status !== "authenticated") return;
    let cancelled = false;
    authClient
      .me(getSessionToken() || undefined)
      .then((me) => {
        if (!cancelled) setIsAdmin(Boolean(me.isAdmin));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [menuOpen, status]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  if (status === "owner" || status === "unknown") return null;
  if (status === "authenticated" && user) {
    const displayName = user.name || (user.username ? `@${user.username}` : user.email);
    const itemClass =
      "flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-foreground transition-colors hover:bg-secondary";
    return (
      <div ref={menuRef} className="relative shrink-0">
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title={`${user.email} — account menu`}
          className="inline-flex max-w-[104px] items-center gap-0.5 truncate rounded-md px-1.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-secondary sm:max-w-[140px]"
        >
          <span className="truncate">{displayName}</span>
          <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
        </button>
        {menuOpen && (
          <div
            role="menu"
            aria-label="Account"
            className="absolute right-0 top-full z-50 mt-1 w-60 max-w-[calc(100vw-16px)] rounded-lg border border-border bg-card/95 py-1 shadow-2xl backdrop-blur-xl"
          >
            <div className="border-b border-border px-3 pb-2 pt-1.5">
              <div className="truncate text-[13px] font-medium text-foreground">
                {displayName}
              </div>
              <div className="truncate text-xs text-muted-foreground">{user.email}</div>
            </div>
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => {
                setMenuOpen(false);
                window.dispatchEvent(new CustomEvent("kandl:open-profile"));
              }}
            >
              Profile settings
            </button>
            {isAdmin && (
              <button
                type="button"
                role="menuitem"
                className={itemClass}
                onClick={() => {
                  setMenuOpen(false);
                  window.dispatchEvent(new CustomEvent("kandl:open-profile"));
                }}
              >
                Club invites &amp; stats
              </button>
            )}
            {onOpenTelegramAlerts && (
              <button
                type="button"
                role="menuitem"
                className={itemClass}
                onClick={() => {
                  setMenuOpen(false);
                  onOpenTelegramAlerts();
                }}
              >
                Telegram alerts
              </button>
            )}
            <div className="my-1 border-t border-border" />
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => {
                setMenuOpen(false);
                void logout();
              }}
            >
              Log out
            </button>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={() => openAuth("login")}
        className="hidden rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground sm:block"
      >
        Log in
      </button>
      <button
        type="button"
        onClick={() => openAuth("signup")}
        className="min-h-9 rounded-md bg-foreground px-2 sm:px-2.5 py-1 text-[13px] font-medium text-background transition-opacity hover:opacity-85"
      >
        Sign up
      </button>
    </div>
  );
}

const CHART_STYLE_OPTIONS: Array<{
  id: ChartStyle;
  label: string;
  icon: LucideIcon;
}> = [
  { id: "candles", label: "Candles", icon: CandlestickChart },
  { id: "hollow", label: "Hollow Candles", icon: CandlestickChart },
  { id: "heikin-ashi", label: "Heikin-Ashi", icon: CandlestickChart },
  { id: "bars", label: "OHLC Bars", icon: BarChart2 },
  { id: "line", label: "Line", icon: LineChart },
  { id: "area", label: "Area", icon: AreaChart },
  { id: "baseline", label: "Baseline", icon: Activity },
  { id: "step-line", label: "Step Line", icon: TrendingUp },
  { id: "high-low", label: "High-Low", icon: MoveVertical },
  { id: "volume-candles", label: "Volume Candles", icon: BarChart3 },
];

function ChartStyleDropdown({
  style,
  onChange,
}: {
  style: ChartStyle;
  onChange: (next: ChartStyle) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const current = CHART_STYLE_OPTIONS.find((o) => o.id === style) ?? CHART_STYLE_OPTIONS[0]!;
  const CurrentIcon = current.icon;

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={`Chart style: ${current.label}`}
        className="flex items-center gap-1 px-1.5 py-1 rounded hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
      >
        <CurrentIcon className="h-3.5 w-3.5" />
        <ChevronDown className="h-2.5 w-2.5 opacity-60" />
      </button>
      {open && (
        <div className="absolute top-full left-0 z-50 mt-1 w-44 rounded-lg border border-border bg-card shadow-2xl py-1">
          {CHART_STYLE_OPTIONS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                onChange(id);
                setOpen(false);
              }}
              className={cn(
                "w-full flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-secondary text-left",
                id === style && "bg-primary/15 text-primary font-medium",
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="flex-1">{label}</span>
              {id === style && <Check className="h-3 w-3 shrink-0" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SnapshotDropdown({
  tick,
  pipDigits,
}: {
  tick?: { bid: number; ask: number };
  pipDigits: number;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Chart Snapshot (Alt+S to copy image)"
        className="p-1.5 rounded hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
      >
        <Camera className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div className="absolute top-full right-0 z-50 mt-1 w-52 rounded-lg border border-border bg-card shadow-2xl py-1">
          <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Chart Snapshot
          </div>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              window.dispatchEvent(new CustomEvent("kandl:snapshot-copy"));
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-secondary text-left"
          >
            <Copy className="h-3.5 w-3.5 text-primary shrink-0" />
            <span className="flex-1">Copy chart image</span>
            <span className="text-[10px] text-muted-foreground font-mono">Alt+S</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              window.dispatchEvent(new CustomEvent("kandl:snapshot-download"));
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-secondary text-left"
          >
            <Download className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <span className="flex-1">Download PNG</span>
          </button>
          {tick && (
            <>
              <div className="my-1 border-t border-border" />
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  const val = tick.bid.toFixed(pipDigits);
                  void navigator.clipboard
                    ?.writeText(val)
                    .then(() => toast.success("Price Copied", val))
                    .catch(() => {});
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-secondary text-left"
              >
                <Copy className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                <span className="flex-1">Copy price</span>
                <span className="text-[10px] font-mono text-muted-foreground">
                  {tick.bid.toFixed(pipDigits)}
                </span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function ToolButton({
  icon: Icon,
  tooltip,
  active,
  onClick,
}: {
  icon: LucideIcon;
  tooltip: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      title={tooltip}
      className={cn(
        "px-1.5 py-1 rounded",
        active ? "bg-primary/20 text-primary" : "hover:bg-secondary text-muted-foreground",
      )}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
}

const CHART_PLUGIN_ITEMS = [
  { id: "crosshair", icon: Crosshair, label: "Crosshair Highlight" },
  { id: "session", icon: Clock, label: "Session Highlighting" },
  { id: "session-breaks", icon: CalendarDays, label: "Session Breaks" },
  { id: "bands", icon: AlignCenter, label: "Bands Indicator" },
  { id: "tooltip", icon: Info, label: "OHLCV Tooltip" },
  { id: "delta-tooltip", icon: Activity, label: "Delta Tooltip" },
] satisfies Array<{ id: string; icon: LucideIcon; label: string }>;

function PluginsDropdown({
  activePlugins,
  onTogglePlugin,
}: {
  activePlugins: string[];
  onTogglePlugin: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const isActive = activePlugins.length > 0;

  return (
    <div ref={containerRef} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        title="Chart Plugins"
        className={cn(
          "flex items-center gap-1 px-1.5 py-1 rounded",
          isActive ? "bg-primary/20 text-primary" : "hover:bg-secondary text-muted-foreground",
        )}
      >
        <SlidersHorizontal className="h-3.5 w-3.5" />
        {isActive && (
          <span className="bg-primary text-primary-foreground rounded-full px-1 text-[9px]">
            {activePlugins.length}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute top-full left-0 z-50 mt-1 bg-card border border-border rounded-lg shadow-xl py-1 min-w-[190px]">
          {CHART_PLUGIN_ITEMS.map(({ id, icon: Icon, label }) => {
            const isOn = activePlugins.includes(id);
            return (
              <button
                key={id}
                onClick={() => onTogglePlugin(id)}
                className={cn(
                  "w-full flex items-center gap-2.5 px-3 py-1.5 text-sm hover:bg-secondary text-left",
                  isOn && "bg-secondary text-primary",
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="flex-1">{label}</span>
                {isOn && <span className="text-[10px] text-primary font-medium">ON</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const DRAWING_TOOLS = [
  { tool: "horizontal" as const, icon: Minus, label: "Horizontal Line", shortcut: "Alt+H" },
  { tool: "horizontal-ray" as const, icon: MoveRight, label: "Horizontal Ray", shortcut: "Alt+J" },
  { tool: "path" as const, icon: Spline, label: "Path", shortcut: "" },
  { tool: "trendline" as const, icon: TrendingUp, label: "Trendline", shortcut: "Alt+T" },
  { tool: "fibonacci" as const, icon: Layers, label: "Fibonacci", shortcut: "Alt+F" },
  { tool: "rectangle" as const, icon: Square, label: "Rectangle", shortcut: "Alt+Shift+R" },
  { tool: "ray" as const, icon: MoveUpRight, label: "Ray", shortcut: "" },
  { tool: "extended" as const, icon: Spline, label: "Extended Line", shortcut: "" },
  { tool: "vertical" as const, icon: MoveVertical, label: "Vertical Line", shortcut: "" },
  { tool: "channel" as const, icon: Equal, label: "Parallel Channel", shortcut: "" },
  { tool: "fibextension" as const, icon: Layers3, label: "Fib Extension", shortcut: "" },
  { tool: "ellipse" as const, icon: Circle, label: "Ellipse", shortcut: "" },
  { tool: "arrow" as const, icon: ArrowRight, label: "Arrow", shortcut: "" },
  { tool: "triangle" as const, icon: Triangle, label: "Triangle", shortcut: "" },
  { tool: "text" as const, icon: Type, label: "Text", shortcut: "" },
  { tool: "callout" as const, icon: Type, label: "Callout", shortcut: "" },
  { tool: "price-label" as const, icon: Type, label: "Price Label", shortcut: "" },
  { tool: "brush" as const, icon: PenTool, label: "Brush", shortcut: "Alt+B" },
  { tool: "highlighter" as const, icon: PenTool, label: "Highlighter", shortcut: "" },
  { tool: "long-position" as const, icon: ArrowUpRight, label: "Long Position", shortcut: "Alt+L" },
  { tool: "short-position" as const, icon: ArrowDownRight, label: "Short Position", shortcut: "Alt+S" },
  { tool: "measure" as const, icon: Ruler, label: "Measure", shortcut: "Alt+M" },
] satisfies Array<{ tool: DrawingTool; icon: LucideIcon; label: string; shortcut: string }>;

function DrawingOptionToggle({
  icon: Icon,
  label,
  enabled,
  onToggle,
}: {
  icon: LucideIcon;
  label: string;
  enabled: boolean;
  onToggle?: () => void;
}) {
  if (!onToggle) return null;
  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(
        "w-full flex items-center gap-2.5 px-3 py-1.5 text-sm hover:bg-secondary text-left",
        enabled && "text-primary",
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="flex-1">{label}</span>
      {enabled && <span className="text-[10px] text-primary font-medium">ON</span>}
    </button>
  );
}

function DrawingToolsDropdown({
  drawingTool,
  onDrawingTool,
  drawings,
  onClearDrawings,
  magnetMode,
  onCycleMagnet,
  stayInDrawingMode,
  onToggleStayInDrawingMode,
}: {
  drawingTool: DrawingTool;
  onDrawingTool: (t: DrawingTool) => void;
  drawings: DrawingLine[];
  onClearDrawings: () => void;
  magnetMode: MagnetMode;
  onCycleMagnet?: () => void;
  stayInDrawingMode: boolean;
  onToggleStayInDrawingMode?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const isActive = drawingTool !== "none";

  const handleSelect = (t: DrawingTool) => {
    onDrawingTool(drawingTool === t ? "none" : t);
    setOpen(false);
  };

  const handleClear = () => {
    onClearDrawings();
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        title="Drawing Tools"
        className={cn(
          "px-1.5 py-1 rounded",
          isActive ? "bg-primary/20 text-primary" : "hover:bg-secondary text-muted-foreground",
        )}
      >
        <Pencil className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div className="absolute top-full left-0 z-50 mt-1 bg-card border border-border rounded-lg shadow-xl py-1 min-w-[190px]">
          {DRAWING_TOOLS.map(({ tool, icon: Icon, label, shortcut }) => (
            <button
              key={tool}
              onClick={() => handleSelect(tool)}
              className={cn(
                "w-full flex items-center gap-2.5 px-3 py-1.5 text-sm hover:bg-secondary text-left",
                drawingTool === tool && "bg-secondary text-primary",
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="flex-1">{label}</span>
              <span className="text-[10px] text-muted-foreground/60">{shortcut}</span>
            </button>
          ))}

          <div className="my-1 border-t border-border" />
          <DrawingOptionToggle
            icon={Magnet}
            label={
              magnetMode === "strong"
                ? "Magnet: strong"
                : magnetMode === "weak"
                  ? "Magnet: weak"
                  : "Magnet: off"
            }
            enabled={magnetMode !== "none"}
            onToggle={onCycleMagnet}
          />
          <DrawingOptionToggle
            icon={Repeat}
            label="Stay in drawing mode"
            enabled={stayInDrawingMode}
            onToggle={onToggleStayInDrawingMode}
          />

          {drawings.length > 0 && (
            <>
              <div className="my-1 border-t border-border" />
              <button
                onClick={handleClear}
                className="w-full flex items-center gap-2.5 px-3 py-1.5 text-sm hover:bg-secondary text-muted-foreground text-left"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                Clear All
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
