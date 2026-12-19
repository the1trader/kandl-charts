import {
  AlertTriangle,
  ArrowUpDown,
  Bell,
  Code2,
  HelpCircle,
  Layers,
  Layers2,
  List,
  type LucideIcon,
  Newspaper,
  RefreshCw,
  Settings,
  Star,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getCapacityQueue,
  getSessionTerminated,
  subscribeCapacityQueue,
  subscribeSessionTerminated,
  type CapacityQueueInfo,
  type SessionTerminatedInfo,
} from "../adapter/kandl-hub.ts";
import { MobileAccountBar, MobileTradingPanel } from "../components/MobileTradingPanel.tsx";
import { NewsFeed as MarketNewsFeed } from "../components/TradingPowerFeatures.tsx";
import { TradingViewTechnicalAnalysis } from "../components/TradingViewWidgets.tsx";
import { isHyperliquidMode } from "../hyperliquid/ui/mode.ts";
import { isOneClubScript, useCustomScripts } from "../lib/custom-indicators/index.ts";
import type { IndicatorType } from "../lib/indicators.ts";
import { checkIndicatorQuota, usePlanState } from "../lib/planLimits.ts";
import { safeStorage } from "../lib/safe-storage.ts";
import { cn } from "../lib/utils.ts";
import type { PlaceOrderInput } from "../services/schemas.ts";
import { type ChartStyle, updateChartPreferences } from "../hooks/useChartPreferences.ts";
import { useTradingStore } from "../services/store.tsx";
import { toast } from "../services/toast.ts";
import { useTerminal } from "../terminal/use-terminal.ts";
import { useAuthGate } from "../auth/index.ts";
import {
  BAR_REPLAY_IDLE,
  candleTimeSec,
  replayIntervalMs,
  seekBarReplay,
  sliceReplayCandles,
  startBarReplay,
  stepBarReplay,
  type BarReplayState,
} from "./trading/barReplay.ts";
import { useLayouts } from "../layouts/index.ts";
import { BarReplayBar } from "./trading/BarReplayBar.tsx";
import { formatTabTitle } from "./trading/tabTitle.ts";
import { findPrevDayClose } from "./trading/useChartEnhancements.ts";
import { BottomPanel } from "./trading/BottomPanel.tsx";
import { ChartPane } from "./trading/ChartPane.tsx";
import type { PaneSyncHandle } from "./trading/ChartPanel.tsx";
import {
  activePane as getActivePane,
  cycleActivePane,
  LAYOUT_GRID_CLASS,
  LAYOUT_UPDATED_EVENT,
  paneCellClass,
  persistLayout,
  readStoredLayout,
  shouldPropagateCrosshair,
  shouldPropagateRange,
  withActivePane,
  withLayoutKind,
  withPaneSymbol,
  withPaneTimeframe,
  withSyncPref,
  type LayoutKind,
  type LayoutSyncPrefs,
  type MultiChartLayout,
} from "./trading/multiChartLayout.ts";
import { ChartToolbar } from "./trading/ChartToolbar.tsx";
import { REPLAY_ENABLED } from "./trading/constants.ts";
import {
  intervalLongLabel,
  resolveQuickInterval,
  type Timeframe,
} from "./trading/intervals.ts";
import { CreateAlertModal } from "./trading/CreateAlertModal.tsx";
import { DOMPanel } from "./trading/DOMPanel.tsx";
import { MarketClosedBanner } from "./trading/MarketClosedBanner.tsx";
import { OrderPanel } from "./trading/OrderPanel.tsx";
import { ReplayScrubber } from "./trading/ReplayScrubber.tsx";
import { ShortcutsDialog } from "./trading/ShortcutsDialog.tsx";
import { TelegramAlertsPanel } from "./trading/TelegramAlertsPanel.tsx";
import { TelegramSetupDialog } from "./trading/TelegramSetupDialog.tsx";
import type { PriceAlertItem } from "../adapter/kandl-hub.ts";
import { WatchlistPanel } from "./trading/WatchlistPanel.tsx";
import {
  loadActiveWatchlist,
  loadCustomSymbols,
  loadRemovedSymbols,
  loadWatchlistItems,
  reconcileWatchlistItems,
} from "./trading/watchlistStore.ts";

type RightPanelId = "order" | "dom" | "watchlist" | "alerts" | "news" | "tv-analysis";

const ALT_CHART_STYLE_MAP: Record<string, ChartStyle> = {
  Digit1: "bars",
  Digit2: "candles",
  Digit3: "hollow",
  Digit4: "line",
  Digit5: "area",
  Digit6: "baseline",
  Digit7: "heikin-ashi",
  Digit8: "step-line",
};

function getVisibleWatchlistSymbols(feedSymbolNames: readonly string[]): string[] {
  // Legacy keys mirror the active named list; only the seeded main list
  // auto-appends feed symbols, user lists navigate their explicit symbols.
  const seeded = loadActiveWatchlist().seeded;
  const reconciled = reconcileWatchlistItems(
    loadWatchlistItems(),
    seeded ? feedSymbolNames : [],
    seeded ? loadCustomSymbols() : [],
    new Set(loadRemovedSymbols()),
  );
  const visible: string[] = [];
  let collapsed = false;
  for (const item of reconciled) {
    if (item.type === "section") {
      collapsed = Boolean(item.collapsed);
    } else if (!collapsed) {
      visible.push(item.symbol);
    }
  }
  return visible.length > 0 ? visible : [...feedSymbolNames];
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function DockIconButton({
  icon: Icon,
  label,
  active,
  accentClass,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  accentClass?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={cn(
        "relative flex items-center justify-center w-8 h-8 rounded-md transition-colors",
        active
          ? "bg-primary/15 text-primary"
          : "text-muted-foreground hover:text-foreground hover:bg-secondary",
      )}
    >
      {active && (
        <span className="absolute right-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-primary" />
      )}
      <Icon className={cn("h-4 w-4", accentClass)} />
    </button>
  );
}

/**
 * The default terminal layout.
 *
 * All shared state comes from `<TerminalProvider>` (see src/terminal/context)
 * — this component only arranges the panels and owns the layout: panel sizes,
 * which tab is open, what is visible. Applications that want a different
 * arrangement compose the panels from `src/terminal/panels.tsx` instead of
 * modifying this file.
 */

export function TradingPage() {
  // Shared terminal state lives in <TerminalProvider>; this component is the
  // default layout on top of it. Panel sizes, tab selection and visibility are
  // layout concerns, so they stay here.
  const {
    selectedSymbol,
    setSelectedSymbol,
    symbols,
    symbolInfo,
    pipDigits,
    tick,
    isDark,
    timeframe,
    setTimeframe: terminalSetTimeframe,
    setTimeframeForSymbol,
    candles,
    liveCandle,
    replayCandles,
    replayTradeEvents,
    isReplaying,
    chartPrefs,
    activeIndicators,
    toggleIndicator,
    clearIndicators: handleClearIndicators,
    activePlugins,
    togglePlugin: handleTogglePlugin,
    setPlugins: handleSetPlugins,
    cycleMagnetMode,
    drawingTool,
    setDrawingTool,
    drawings,
    addDrawing,
    updateDrawing,
    removeDrawing,
    clearDrawings,
    undoDrawing,
    redoDrawing,
    hasTrading,
    activeAccountId,
    account,
    positions,
    orders,
    positionPnl,
    chartPositions,
    chartOrders,
    isFeedConnected,
    oneClick,
    toggleOneClick,
    soundMuted,
    toggleSoundMute,
    onOrderSuccess,
    requestOrderConfirmation: setConfirmOrder,
    submitOrderDirect,
    quickOrder: handleQuickOrder,
    modifyPositionLevels: handleChartModifyPosition,
    editPosition: setModifyingPosition,
    editOrder: setModifyingOrder,
    journalEntries,
    journalLoading,
    createJournal,
    updateJournal,
    deleteJournal,
  } = useTerminal();

  // Sign-up gating: watching is free; drawing/favorites/customization need
  // an account (hub mode only — demo fallback runs ungated, see Root.tsx).
  const { requireAuth, openAuth, isAuthed } = useAuthGate();
  const gatedSetDrawingTool = useCallback(
    (tool: typeof drawingTool) => {
      if (tool === "none") setDrawingTool(tool);
      else requireAuth("Sign up to draw on the chart", () => setDrawingTool(tool));
    },
    [requireAuth, setDrawingTool],
  );
  const gatedAddDrawing = useCallback(
    (drawing: Parameters<typeof addDrawing>[0]) => {
      requireAuth("Sign up to draw on the chart", () => addDrawing(drawing));
    },
    [requireAuth, addDrawing],
  );
  const gatedUpdateDrawing = useCallback(
    (drawing: Parameters<typeof updateDrawing>[0]) => {
      requireAuth("Sign up to edit drawings", () => updateDrawing(drawing));
    },
    [requireAuth, updateDrawing],
  );
  const gatedRemoveDrawing = useCallback(
    (id: string) => {
      requireAuth("Sign up to manage drawings", () => removeDrawing(id));
    },
    [requireAuth, removeDrawing],
  );

  // ── Split-screen multi-chart layout ──
  // Pane state lives here; the terminal's selectedSymbol/timeframe mirror
  // the ACTIVE pane so toolbar, watchlist, tab title, replay and alerts
  // keep acting on it exactly as the single chart did. Layout switching
  // is viewing — free, never auth-gated.
  const [multiLayout, setMultiLayout] = useState<MultiChartLayout>(() =>
    readStoredLayout({ symbol: selectedSymbol, timeframe }),
  );
  const [maximizedPaneId, setMaximizedPaneId] = useState<string | null>(null);
  const [hoveredPaneId, setHoveredPaneId] = useState<string | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(
    () => typeof window !== "undefined" && window.innerWidth < 768,
  );
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const onChange = () => setIsMobileViewport(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const layoutRef = useRef(multiLayout);
  useEffect(() => {
    layoutRef.current = multiLayout;
  }, [multiLayout]);
  const syncHandlesRef = useRef(new Map<string, PaneSyncHandle>());

  // Persist every layout change (scoped cache + account copy debounced).
  useEffect(() => {
    persistLayout(multiLayout);
  }, [multiLayout]);

  // Account copy applied from another device: re-read and align terminal.
  useEffect(() => {
    const onLayoutUpdated = () => {
      const next = readStoredLayout({
        symbol: layoutRef.current.panes[0]?.symbol ?? "XAUUSD",
        timeframe: layoutRef.current.panes[0]?.timeframe ?? "15m",
      });
      setMultiLayout(next);
      setMaximizedPaneId(null);
      const pane = getActivePane(next);
      setSelectedSymbol(pane.symbol);
      setTimeframeForSymbol(pane.symbol, pane.timeframe);
    };
    window.addEventListener(LAYOUT_UPDATED_EVENT, onLayoutUpdated);
    return () => window.removeEventListener(LAYOUT_UPDATED_EVENT, onLayoutUpdated);
  }, [setSelectedSymbol, setTimeframeForSymbol]);

  const alignTerminalToPane = useCallback(
    (pane: { symbol: string; timeframe: Timeframe }) => {
      setSelectedSymbol(pane.symbol);
      setTimeframeForSymbol(pane.symbol, pane.timeframe);
    },
    [setSelectedSymbol, setTimeframeForSymbol],
  );

  // First mount: terminal follows the restored layout's active pane.
  const layoutBootRef = useRef(false);
  useEffect(() => {
    if (layoutBootRef.current) return;
    layoutBootRef.current = true;
    alignTerminalToPane(getActivePane(layoutRef.current));
  }, [alignTerminalToPane]);

  const activatePane = useCallback(
    (paneId: string) => {
      const layout = layoutRef.current;
      if (layout.activePaneId === paneId) return;
      const next = withActivePane(layout, paneId);
      setMultiLayout(next);
      alignTerminalToPane(getActivePane(next));
    },
    [alignTerminalToPane],
  );

  /** Symbol change aimed at the active pane (toolbar/watchlist/keys). */
  const handleSymbolChange = useCallback(
    (symbol: string) => {
      const layout = layoutRef.current;
      const next = withPaneSymbol(layout, layout.activePaneId, symbol);
      setMultiLayout(next);
      // Pane keeps its timeframe across symbol changes (TradingView).
      alignTerminalToPane(getActivePane(next));
    },
    [alignTerminalToPane],
  );

  /** Timeframe change aimed at the active pane. */
  const handleTimeframeChange = useCallback(
    (tf: Timeframe) => {
      const layout = layoutRef.current;
      setMultiLayout(withPaneTimeframe(layout, layout.activePaneId, tf));
      terminalSetTimeframe(tf);
    },
    [terminalSetTimeframe],
  );

  const handleLayoutKind = useCallback(
    (kind: LayoutKind) => {
      const next = withLayoutKind(layoutRef.current, kind);
      setMultiLayout(next);
      setMaximizedPaneId(null);
      alignTerminalToPane(getActivePane(next));
    },
    [alignTerminalToPane],
  );

  const handleLayoutSyncChange = useCallback(
    (key: keyof LayoutSyncPrefs, value: boolean) => {
      const next = withSyncPref(layoutRef.current, key, value);
      // Update the ref synchronously so pan/zoom + crosshair fan-out
      // honor the new toggle on the very next mouse move, not after
      // the layout effect runs.
      layoutRef.current = next;
      setMultiLayout(next);
    },
    [],
  );

  // External symbol change (workspace sync from another device): fold it
  // into the active pane with normal sync propagation. Our own handlers
  // update layout + terminal together, so they never trip this.
  const externalSymbolSeenRef = useRef(false);
  useEffect(() => {
    // Skip the mount run: boot alignment above owns the first sync.
    if (!externalSymbolSeenRef.current) {
      externalSymbolSeenRef.current = true;
      return;
    }
    const layout = layoutRef.current;
    if (getActivePane(layout).symbol !== selectedSymbol) {
      setMultiLayout(withPaneSymbol(layout, layout.activePaneId, selectedSymbol));
    }
  }, [selectedSymbol]);

  // Crosshair/time sync fan-out through imperative pane handles — no
  // React state per mouse move.
  const handlePaneCrosshair = useCallback((sourceId: string, timeSec: number | null) => {
    for (const [id, handle] of syncHandlesRef.current) {
      if (shouldPropagateCrosshair(layoutRef.current.sync, sourceId, id)) {
        handle.setCrosshair(timeSec);
      }
    }
  }, []);
  const handlePaneTimeRange = useCallback(
    (sourceId: string, range: { from: number; to: number }) => {
      // Scroll & zoom sync ("time" pref): OFF = each pane's canvas is
      // independent; pan/zoom never moves another pane.
      for (const [id, handle] of syncHandlesRef.current) {
        if (shouldPropagateRange(layoutRef.current.sync, sourceId, id)) {
          handle.setVisibleTimeRange(range.from, range.to);
        }
      }
    },
    [],
  );
  const registerPaneSyncHandle = useCallback(
    (paneId: string, handle: PaneSyncHandle | null) => {
      if (handle) syncHandlesRef.current.set(paneId, handle);
      else syncHandlesRef.current.delete(paneId);
    },
    [],
  );

  // Alt+Enter maximize/restore active pane; Tab cycles panes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target) || document.querySelector('[role="dialog"]')) return;
      const layout = layoutRef.current;
      if (layout.panes.length < 2) return;
      if (e.altKey && !e.metaKey && !e.ctrlKey && e.key === "Enter") {
        e.preventDefault();
        setMaximizedPaneId((prev) => (prev ? null : layout.activePaneId));
      } else if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const next = cycleActivePane(layout, e.shiftKey ? -1 : 1);
        setMultiLayout(next);
        if (maximizedPaneId) setMaximizedPaneId(next.activePaneId);
        alignTerminalToPane(getActivePane(next));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [alignTerminalToPane, maximizedPaneId]);

  // Browser tab title, TradingView-style: "XAUUSD 3,671.31 ▲ +0.36% ·
  // My layout" (brand suffix instead of a layout name in fallback /
  // anonymous mode), live with price (throttled ~1s), pair-driven.
  // Landing keeps its static title (Root). Restore static chart title
  // on unmount.
  const { status: layoutsStatus, currentName: currentLayoutName } = useLayouts();
  const tabLayoutName = layoutsStatus === "ready" ? currentLayoutName : null;
  const tabTitleRef = useRef<{ text: string; at: number; layoutName: string | null }>({
    text: "",
    at: 0,
    layoutName: null,
  });
  useEffect(() => {
    const price = tick?.bid ?? candles?.[candles.length - 1]?.close;
    const prevDayClose = candles && candles.length > 0 ? findPrevDayClose(candles) : null;
    const text = formatTabTitle({
      symbol: selectedSymbol,
      price,
      prevDayClose,
      pipDigits,
      layoutName: tabLayoutName,
    });
    const now = Date.now();
    // Price updates throttle to ~1s; a layout switch/rename shows at once
    // (and must not wait for the next tick on a closed market).
    const layoutChanged = tabLayoutName !== tabTitleRef.current.layoutName;
    if (text !== tabTitleRef.current.text && (layoutChanged || now - tabTitleRef.current.at >= 1000)) {
      tabTitleRef.current = { text, at: now, layoutName: tabLayoutName };
      document.title = text;
    }
  }, [selectedSymbol, tick?.bid, candles, pipDigits, tabLayoutName]);
  useEffect(
    () => () => {
      document.title = "Kandl Charts — Live Chart";
    },
    [],
  );

  // ── Layout state (persisted across reloads) ──
  const effectiveAccountId = activeAccountId ?? (hasTrading ? null : "kandl-owner");
  const planState = usePlanState();
  const customScripts = useCustomScripts();
  const [sessionTerminated, setSessionTerminated] = useState<SessionTerminatedInfo | null>(() =>
    getSessionTerminated(),
  );
  useEffect(() => subscribeSessionTerminated(setSessionTerminated), []);
  const [capacityQueue, setCapacityQueue] = useState<CapacityQueueInfo | null>(() =>
    getCapacityQueue(),
  );
  useEffect(() => subscribeCapacityQueue(setCapacityQueue), []);

  const [showIndicatorMenu, setShowIndicatorMenu] = useState(false);
  const [bottomTab, setBottomTabState] = useState<
    "positions" | "orders" | "history" | "journal" | "scripts" | "calendar" | "news"
  >(() => {
    const saved = safeStorage.getItem("bottomPanelTab");
    const allowed = new Set([
      "positions",
      "orders",
      "history",
      "journal",
      "scripts",
      "calendar",
      "news",
    ]);
    if (saved && allowed.has(saved)) {
      return saved as
        | "positions"
        | "orders"
        | "history"
        | "journal"
        | "scripts"
        | "calendar"
        | "news";
    }
    return hasTrading ? "positions" : "journal";
  });
  const setBottomTab = useCallback(
    (
      next:
        | "positions"
        | "orders"
        | "history"
        | "journal"
        | "scripts"
        | "calendar"
        | "news",
    ) => {
      setBottomTabState(next);
      safeStorage.setItem("bottomPanelTab", next);
    },
    [],
  );
  const [bottomCollapsed, setBottomCollapsed] = useState<boolean>(() => {
    const saved = safeStorage.getItem("bottomPanelCollapsed");
    if (saved === "true") return true;
    if (saved === "false") return false;
    // In pure charting + alerts mode, maximize chart height by collapsing the bottom drawer by default.
    return !hasTrading;
  });
  const [rightPanel, setRightPanelState] = useState<RightPanelId>(() => {
    const saved = safeStorage.getItem("rightPanelTab");
    const allowed = new Set<RightPanelId>([
      "order",
      "dom",
      "watchlist",
      "alerts",
      "news",
      "tv-analysis",
    ]);
    return saved && allowed.has(saved as RightPanelId) ? (saved as RightPanelId) : "watchlist";
  });
  const [showRightPanel, setShowRightPanelState] = useState<boolean>(() => {
    const saved = safeStorage.getItem("rightPanelOpen");
    if (saved === "false") return false;
    if (saved === "true") return true;
    return true;
  });
  const setRightPanel = useCallback((next: RightPanelId) => {
    setRightPanelState(next);
    safeStorage.setItem("rightPanelTab", next);
  }, []);
  const setShowRightPanel = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setShowRightPanelState((prev) => {
      const resolved = typeof next === "function" ? next(prev) : next;
      safeStorage.setItem("rightPanelOpen", String(resolved));
      return resolved;
    });
  }, []);
  const [rightPanelWidth, setRightPanelWidth] = useState<number>(() => {
    const saved = safeStorage.getItem("rightPanelWidth");
    const parsed = saved ? parseInt(saved, 10) : 300;
    return Number.isFinite(parsed) && parsed >= 220 && parsed <= 480 ? parsed : 300;
  });
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [mobileAlertsOpen, setMobileAlertsOpen] = useState(false);
  const [showAlertModal, setShowAlertModal] = useState(false);
  const [editingAlert, setEditingAlert] = useState<PriceAlertItem | null>(null);
  const [showTelegramSetup, setShowTelegramSetup] = useState(false);
  const [alertModalPrice, setAlertModalPrice] = useState<number | undefined>(undefined);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [quickTfInput, setQuickTfInput] = useState("");
  const quickTfInputRef = useRef<HTMLInputElement>(null);
  const quickTfHadInputKeyRef = useRef(false);
  const quickTfOpen = quickTfInput.length > 0;
  const quickTfMatched = resolveQuickInterval(quickTfInput);
  const commitQuickTf = useCallback(() => {
    if (quickTfMatched && !isReplaying) handleTimeframeChange(quickTfMatched);
    setQuickTfInput("");
  }, [quickTfMatched, isReplaying, handleTimeframeChange]);

  // ── Bar Replay (TradingView-style, client-side, account-free) ──
  // Armed: next chart click picks the start bar. Active: candles slice to
  // the cursor and live tick/candle are suppressed until exit.
  const [barReplay, setBarReplay] = useState<BarReplayState>(BAR_REPLAY_IDLE);
  const sourceCandles = useMemo(() => replayCandles ?? candles ?? [], [replayCandles, candles]);
  const displayedCandles = useMemo(
    () => sliceReplayCandles(sourceCandles, barReplay),
    [sourceCandles, barReplay],
  );
  const barReplayActive = barReplay.status === "active";

  const exitBarReplay = useCallback(() => setBarReplay(BAR_REPLAY_IDLE), []);
  const toggleBarReplay = useCallback(() => {
    if (barReplay.status === "idle") {
      requireAuth("Sign up to use bar replay", () =>
        setBarReplay((s) => ({ ...s, status: "armed", playing: false })),
      );
    } else {
      setBarReplay(BAR_REPLAY_IDLE);
    }
  }, [barReplay.status, requireAuth]);
  const pickBarReplayStart = useCallback(
    (timeSec: number) => {
      setBarReplay((s) => startBarReplay(s, sourceCandles, timeSec));
    },
    [sourceCandles],
  );

  // Playback timer: advance one bar per interval at the chosen speed.
  useEffect(() => {
    if (!barReplayActive || !barReplay.playing) return;
    const id = window.setInterval(() => {
      setBarReplay((s) => stepBarReplay(s, sourceCandles.length, 1));
    }, replayIntervalMs(barReplay.speed));
    return () => window.clearInterval(id);
  }, [barReplayActive, barReplay.playing, barReplay.speed, sourceCandles.length]);

  // Symbol/timeframe change exits replay (cursor belongs to the old series).
  const replayViewRef = useRef(`${selectedSymbol}:${timeframe}`);
  useEffect(() => {
    const view = `${selectedSymbol}:${timeframe}`;
    if (replayViewRef.current !== view) {
      replayViewRef.current = view;
      setBarReplay((s) => (s.status === "idle" ? s : BAR_REPLAY_IDLE));
    }
  }, [selectedSymbol, timeframe]);

  // Replay keyboard: Esc exits/cancels, Space play/pause, arrows step.
  useEffect(() => {
    if (barReplay.status === "idle") return;
    const onKey = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target) || document.querySelector('[role="dialog"]')) return;
      if (e.key === "Escape") {
        e.preventDefault();
        exitBarReplay();
      } else if (barReplayActive && e.key === " ") {
        e.preventDefault();
        setBarReplay((s) => ({ ...s, playing: !s.playing }));
      } else if (barReplayActive && e.key === "ArrowRight") {
        e.preventDefault();
        setBarReplay((s) => stepBarReplay(s, sourceCandles.length, 1));
      } else if (barReplayActive && e.key === "ArrowLeft") {
        e.preventDefault();
        setBarReplay((s) => stepBarReplay(s, sourceCandles.length, -1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [barReplay.status, barReplayActive, exitBarReplay, sourceCandles.length]);

  const barReplayLabel = useMemo(() => {
    const bar = sourceCandles[barReplay.index];
    if (!bar) return "";
    const sec = candleTimeSec(bar.time);
    if (!Number.isFinite(sec)) return "";
    return new Date(sec * 1000).toLocaleString([], {
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }, [sourceCandles, barReplay.index]);

  useEffect(() => {
    if (!quickTfOpen) return;
    const el = quickTfInputRef.current;
    if (el) {
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
    }
  }, [quickTfOpen]);

  const toggleBottomCollapsed = useCallback(() => {
    setBottomCollapsed((prev) => {
      const next = !prev;
      safeStorage.setItem("bottomPanelCollapsed", String(next));
      return next;
    });
  }, []);

  useEffect(() => {
    const onOpenScriptEditor = () => {
      setBottomTab("scripts");
      setBottomCollapsed(false);
      safeStorage.setItem("bottomPanelCollapsed", "false");
    };
    window.addEventListener("kandl:open-script-editor", onOpenScriptEditor);
    return () => {
      window.removeEventListener("kandl:open-script-editor", onOpenScriptEditor);
    };
  }, [setBottomTab]);

  const handleSelectRightPanel = useCallback(
    (panel: RightPanelId) => {
      if (showRightPanel && rightPanel === panel) {
        setShowRightPanel(false);
      } else {
        setRightPanel(panel);
        setShowRightPanel(true);
      }
    },
    [showRightPanel, rightPanel, setRightPanel, setShowRightPanel],
  );

  const openTelegramAlerts = useCallback(() => {
    setShowTelegramSetup(true);
  }, []);

  const openCreateAlert = useCallback(
    (price?: number) => {
      requireAuth("Sign up to create alerts", () => {
        setEditingAlert(null);
        setAlertModalPrice(price ?? tick?.bid);
        setShowAlertModal(true);
      });
    },
    [tick?.bid, requireAuth],
  );

  // ── Horizontal resize: right panel width ──
  const handleRightResizeStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = rightPanelWidth;
      const onMove = (ev: MouseEvent) => {
        const delta = startX - ev.clientX;
        const next = Math.max(220, Math.min(480, startW + delta));
        setRightPanelWidth(next);
      };
      const onUp = () => {
        setRightPanelWidth((w) => {
          safeStorage.setItem("rightPanelWidth", String(w));
          return w;
        });
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [rightPanelWidth],
  );

  // ── TradingView-style global keyboard shortcuts, Watchlist arrows & instant TF/Symbol typing ──
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isEditableTarget(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;

      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("kandl:open-symbol-search"));
        return;
      }
      if (mod && e.key === ",") {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("kandl:open-settings"));
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("kandl:snapshot-copy"));
        return;
      }
      if (e.altKey && !mod) {
        const code = e.code;
        const chartStyleShortcut = ALT_CHART_STYLE_MAP[code];
        if (chartStyleShortcut) {
          e.preventDefault();
          updateChartPreferences({ chartStyle: chartStyleShortcut });
          return;
        }
        if (code === "KeyA") {
          e.preventDefault();
          openCreateAlert();
          return;
        }
        if (code === "KeyR") {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent("kandl:reset-view"));
          return;
        }
        if (code === "KeyP") {
          e.preventDefault();
          updateChartPreferences({
            priceScaleMode:
              chartPrefs.priceScaleMode === "percentage" ? "normal" : "percentage",
          });
          return;
        }
        if (code === "KeyI") {
          e.preventDefault();
          updateChartPreferences({ priceScaleInverted: !chartPrefs.priceScaleInverted });
          return;
        }
        if (code === "KeyD") {
          e.preventDefault();
          updateChartPreferences({ showDrawingRail: !chartPrefs.showDrawingRail });
          return;
        }
      }

      if (mod || e.altKey) return;

      // If Change Interval just opened (before the deferred focus tick), handle rapid follow-up keys.
      if (quickTfInput) {
        if (e.key === "Escape") {
          e.preventDefault();
          setQuickTfInput("");
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault();
          const matched = resolveQuickInterval(quickTfInput);
          if (matched && !isReplaying) handleTimeframeChange(matched);
          setQuickTfInput("");
          return;
        }
        if (e.key === "Backspace") {
          e.preventDefault();
          setQuickTfInput((prev) => prev.slice(0, -1));
          return;
        }
        if (/^[0-9mhdwMHDW]$/.test(e.key)) {
          e.preventDefault();
          setQuickTfInput((prev) => (prev + e.key).slice(0, 5));
          return;
        }
        return;
      }

      // Never intercept navigation or typing shortcuts while a modal dialog is open.
      if (showAlertModal || showShortcuts || document.querySelector('[role="dialog"]')) {
        return;
      }

      if (e.key === "/") {
        e.preventDefault();
        setShowIndicatorMenu((v) => !v);
        return;
      }
      if (e.key === "?") {
        e.preventDefault();
        setShowShortcuts((v) => !v);
        return;
      }

      // TradingView Watchlist Up / Down arrow symbol switching
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const ordered = getVisibleWatchlistSymbols(symbols.map((s) => s.name));
        if (ordered.length > 1) {
          e.preventDefault();
          const curIdx = ordered.indexOf(selectedSymbol);
          const step = e.key === "ArrowDown" ? 1 : -1;
          const nextIdx =
            curIdx < 0
              ? step > 0
                ? 0
                : ordered.length - 1
              : (curIdx + step + ordered.length) % ordered.length;
          const nextSym = ordered[nextIdx];
          if (nextSym) handleSymbolChange(nextSym);
        }
        return;
      }

      // TradingView instant typing: digits open Change Interval; letters open Symbol Search
      if (/^[0-9]$/.test(e.key) && !isReplaying) {
        e.preventDefault();
        quickTfHadInputKeyRef.current = false;
        setQuickTfInput(e.key);
        return;
      }
      if (/^[a-zA-Z]$/.test(e.key)) {
        e.preventDefault();
        window.dispatchEvent(
          new CustomEvent("kandl:open-symbol-search", {
            detail: { initialQuery: e.key.toUpperCase() },
          }),
        );
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    chartPrefs.priceScaleMode,
    chartPrefs.priceScaleInverted,
    chartPrefs.showDrawingRail,
    handleTimeframeChange,
    isReplaying,
    openCreateAlert,
    quickTfInput,
    selectedSymbol,
    handleSymbolChange,
    showAlertModal,
    showShortcuts,
    symbols,
  ]);

  // ── Vertical resize: chart vs bottom panel ──
  const [bottomPanelHeight, setBottomPanelHeight] = useState(() => {
    const saved = safeStorage.getItem("bottomPanelHeight");
    return saved ? parseInt(saved, 10) : 220;
  });
  const resizingRef = useRef(false);
  const resizeStartY = useRef(0);
  const resizeStartH = useRef(0);

  const handleResizeStart = useCallback(
    (e: React.MouseEvent | React.TouchEvent) => {
      e.preventDefault();
      resizingRef.current = true;
      const clientY = "touches" in e ? e.touches[0]!.clientY : e.clientY;
      resizeStartY.current = clientY;
      resizeStartH.current = bottomPanelHeight;

      const onMove = (ev: MouseEvent | TouchEvent) => {
        if (!resizingRef.current) return;
        const y = "touches" in ev ? ev.touches[0]!.clientY : (ev as MouseEvent).clientY;
        const delta = resizeStartY.current - y;
        const newH = Math.max(100, Math.min(600, resizeStartH.current + delta));
        setBottomPanelHeight(newH);
      };
      const onUp = () => {
        resizingRef.current = false;
        setBottomPanelHeight((h) => {
          safeStorage.setItem("bottomPanelHeight", String(h));
          return h;
        });
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        window.removeEventListener("touchmove", onMove);
        window.removeEventListener("touchend", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      window.addEventListener("touchmove", onMove, { passive: false });
      window.addEventListener("touchend", onUp);
    },
    [bottomPanelHeight],
  );

  const enabledCustomCount = customScripts.filter((s) => s.enabled && !isOneClubScript(s)).length;

  const handleToggleIndicator = useCallback(
    (type: IndicatorType) => {
      const isAdding = !activeIndicators.includes(type);
      if (isAdding) {
        const check = checkIndicatorQuota(
          "builtin",
          activeIndicators.length,
          enabledCustomCount,
          planState.limits,
        );
        if (!check.allowed) {
          toast.warning("Indicator limit reached", check.reason);
          return;
        }
        requireAuth("Sign up to add indicators", () => toggleIndicator(type));
        return;
      }
      toggleIndicator(type);
    },
    [activeIndicators, enabledCustomCount, planState.limits, toggleIndicator, requireAuth],
  );

  // Loading a chart template swaps the whole indicator list; the toolbar's
  // own menu toggles one at a time.
  const setIndicators = useCallback(
    (next: IndicatorType[]) => {
      const maxBuiltIn = planState.limits.maxBuiltInIndicators;
      const capped = maxBuiltIn != null ? next.slice(0, maxBuiltIn) : next;
      for (const type of activeIndicators) if (!capped.includes(type)) toggleIndicator(type);
      for (const type of capped) if (!activeIndicators.includes(type)) toggleIndicator(type);
    },
    [activeIndicators, planState.limits.maxBuiltInIndicators, toggleIndicator],
  );
  const ticks = useTradingStore((s) => s.ticks);

  return (

    <div className="flex flex-col h-full overflow-hidden">
      {/* ── Mobile Account Bar (small screens only, trading adapters) ────── */}
      {hasTrading && (
        <div className="md:hidden">
          <MobileAccountBar
            balance={account?.balance ?? 0}
            equity={account?.equity ?? account?.balance ?? 0}
            margin={account?.margin ?? 0}
            pnl={positionPnl}
          />
        </div>
      )}

      {/* ── Top Toolbar ──────────────────────────────────── */}
      <ChartToolbar
        selectedSymbol={selectedSymbol}
        symbols={symbols}
        onSymbolChange={handleSymbolChange}
        multiLayout={multiLayout}
        onLayoutKind={handleLayoutKind}
        onLayoutSyncChange={handleLayoutSyncChange}
        timeframe={timeframe}
        onTimeframeChange={handleTimeframeChange}
        activeIndicators={activeIndicators}
        onToggleIndicator={handleToggleIndicator}
        showIndicatorMenu={showIndicatorMenu}
        onToggleIndicatorMenu={() => setShowIndicatorMenu((v) => !v)}
        drawingTool={drawingTool}
        onDrawingTool={gatedSetDrawingTool}
        drawings={drawings}
        onClearDrawings={clearDrawings}
        rightPanel={rightPanel}
        onRightPanel={handleSelectRightPanel}
        showRightPanel={showRightPanel}
        onToggleRightPanel={() => setShowRightPanel((v) => !v)}
        tick={barReplayActive ? undefined : tick}
        symbolInfo={symbolInfo}
        isReplaying={isReplaying}
        barReplayStatus={barReplay.status}
        onToggleBarReplay={toggleBarReplay}
        replayAccountId={effectiveAccountId}
        hasTrading={hasTrading}
        activePlugins={activePlugins}
        onTogglePlugin={handleTogglePlugin}
        onSetIndicators={setIndicators}
        onSetPlugins={handleSetPlugins}
        magnetMode={chartPrefs.magnetMode}
        onCycleMagnet={cycleMagnetMode}
        stayInDrawingMode={chartPrefs.stayInDrawingMode}
        onToggleStayInDrawingMode={() =>
          updateChartPreferences({ stayInDrawingMode: !chartPrefs.stayInDrawingMode })
        }
        onUndoDrawing={undoDrawing}
        onRedoDrawing={redoDrawing}
        onOpenCreateAlert={() => openCreateAlert()}
        onOpenTelegramAlerts={openTelegramAlerts}
        onOpenShortcuts={() => setShowShortcuts(true)}
        isDark={isDark}
      />

      {chartPrefs.showMarketClosedBanner && <MarketClosedBanner symbolInfo={symbolInfo} />}

      {/* ── Main Layout ──────────────────────────────────── */}
      <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
        {/* Chart + Bottom Panel */}
        <div className="flex flex-col flex-1 min-w-0">
          {/* Mobile pane switcher: one chart at a time, never a crammed grid */}
          {isMobileViewport && multiLayout.panes.length > 1 && (
            <div className="flex items-center gap-1 overflow-x-auto px-2 py-1 no-scrollbar">
              {multiLayout.panes.map((pane) => (
                <button
                  key={pane.id}
                  type="button"
                  onClick={() => activatePane(pane.id)}
                  aria-pressed={pane.id === multiLayout.activePaneId}
                  className={cn(
                    "shrink-0 rounded-md px-2 py-1 text-xs font-medium transition-colors",
                    pane.id === multiLayout.activePaneId
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:bg-secondary/60",
                  )}
                >
                  {pane.symbol} · {pane.timeframe}
                </button>
              ))}
            </div>
          )}

          {/* Chart Area — split-screen pane grid */}
          <div className="flex-1 min-h-[200px] relative">
            {(() => {
              const visibleIds = maximizedPaneId
                ? [maximizedPaneId]
                : isMobileViewport
                  ? [multiLayout.activePaneId]
                  : multiLayout.panes.map((pane) => pane.id);
              const firstPaneBySymbol = new Set<string>();
              const alertPaneIds = new Set<string>();
              for (const pane of multiLayout.panes) {
                if (!firstPaneBySymbol.has(pane.symbol)) {
                  firstPaneBySymbol.add(pane.symbol);
                  alertPaneIds.add(pane.id);
                }
              }
              return (
                <div
                  className={cn(
                    "grid h-full w-full gap-px bg-border/40",
                    visibleIds.length > 1
                      ? LAYOUT_GRID_CLASS[multiLayout.kind]
                      : "grid-cols-1 grid-rows-1",
                  )}
                >
                  {multiLayout.panes.map((pane, index) => {
                    const isActive = pane.id === multiLayout.activePaneId;
                    const isVisible = visibleIds.includes(pane.id);
                    return (
                      <div
                        key={pane.id}
                        data-pane-id={pane.id}
                        onPointerDownCapture={() => activatePane(pane.id)}
                        onPointerEnter={() => setHoveredPaneId(pane.id)}
                        onPointerLeave={() =>
                          setHoveredPaneId((prev) => (prev === pane.id ? null : prev))
                        }
                        className={cn(
                          paneCellClass(multiLayout.kind, index, isActive && visibleIds.length > 1),
                          "bg-background",
                          !isVisible && "hidden",
                        )}
                      >
                        <ChartPane
                          pane={pane}
                          isActive={isActive}
                          showBranding={visibleIds[0] === pane.id}
                          enableLineAlerts={alertPaneIds.has(pane.id)}
                          isSyncSource={hoveredPaneId === pane.id}
                          symbols={symbols}
                          isDark={isDark}
                          activeIndicators={activeIndicators}
                          drawingTool={drawingTool}
                          magnetMode={chartPrefs.magnetMode}
                          stayInDrawingMode={chartPrefs.stayInDrawingMode}
                          positions={chartPositions}
                          orders={chartOrders}
                          activePlugins={activePlugins}
                          onTogglePlugin={handleTogglePlugin}
                          accountEquity={account?.equity ?? account?.balance ?? 0}
                          accountId={activeAccountId}
                          hasTrading={hasTrading}
                          requireAuth={requireAuth}
                          onDrawingComplete={() => setDrawingTool("none")}
                          onDrawingToolSelect={gatedSetDrawingTool}
                          onModifyPosition={handleChartModifyPosition}
                          onQuickOrder={handleQuickOrder}
                          onClearDrawings={clearDrawings}
                          onClearIndicators={handleClearIndicators}
                          onToggleIndicator={handleToggleIndicator}
                          onOpenCreateAlert={openCreateAlert}
                          activeBundle={{
                            candles: displayedCandles,
                            timeframeOverride: replayCandles ? "1m" : undefined,
                            tick: replayCandles || barReplayActive ? undefined : tick,
                            liveCandle:
                              replayCandles || barReplayActive ? undefined : liveCandle,
                            drawings,
                            onAddDrawing: gatedAddDrawing,
                            onUpdateDrawing: gatedUpdateDrawing,
                            onRemoveDrawing: gatedRemoveDrawing,
                            onUndoDrawing: undoDrawing,
                            onRedoDrawing: redoDrawing,
                            isReplaying: isReplaying || barReplayActive,
                            barReplayArmed: barReplay.status === "armed",
                            onBarReplayPick: pickBarReplayStart,
                            replayTradeEvents,
                          }}
                          onCrosshairTime={handlePaneCrosshair}
                          onVisibleTimeRange={handlePaneTimeRange}
                          registerSyncHandle={registerPaneSyncHandle}
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {maximizedPaneId && (
              <button
                type="button"
                onClick={() => setMaximizedPaneId(null)}
                className="absolute right-2 top-2 z-30 rounded-md border border-border bg-card/90 px-2 py-1 text-[11px] font-medium text-muted-foreground backdrop-blur-sm transition-colors hover:text-foreground"
              >
                Restore layout
              </button>
            )}

            <BarReplayBar
              state={barReplay}
              totalBars={sourceCandles.length}
              currentBarLabel={barReplayLabel}
              onTogglePlay={() =>
                setBarReplay((s) => ({ ...s, playing: !s.playing }))
              }
              onStep={(delta) =>
                setBarReplay((s) => stepBarReplay(s, sourceCandles.length, delta))
              }
              onSeek={(index) =>
                setBarReplay((s) => seekBarReplay(s, sourceCandles.length, index))
              }
              onSpeed={(speed) => setBarReplay((s) => ({ ...s, speed }))}
              onExit={exitBarReplay}
              onPickIndex={(index) =>
                setBarReplay((s) => ({
                  ...s,
                  status: "active",
                  index: Math.max(0, Math.min(index, sourceCandles.length - 1)),
                  playing: false,
                }))
              }
            />

            {/* TradingView-style Change Interval quick-typing modal */}
            {quickTfInput && (
                <div
                  className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-[1px]"
                  onMouseDown={() => setQuickTfInput("")}
                >
                  <div
                    role="dialog"
                    aria-label="Change interval"
                    onMouseDown={(e) => e.stopPropagation()}
                    className="w-72 rounded-xl border border-border bg-card p-4 shadow-2xl text-center space-y-2.5"
                  >
                    <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      Change interval
                    </div>
                    <input
                      ref={quickTfInputRef}
                      type="text"
                      value={quickTfInput}
                      onPaste={() => {
                        quickTfHadInputKeyRef.current = true;
                      }}
                      onChange={(e) => {
                        // Swallow a stray char/input event left over from the opening global keydown.
                        if (!quickTfHadInputKeyRef.current) {
                          quickTfHadInputKeyRef.current = true;
                          return;
                        }
                        const clean = e.target.value.replace(/[^0-9mhdwMHDW]/g, "").slice(0, 5);
                        setQuickTfInput(clean);
                      }}
                      onKeyDown={(e) => {
                        quickTfHadInputKeyRef.current = true;
                        if (e.key === "Escape") {
                          e.preventDefault();
                          setQuickTfInput("");
                        } else if (e.key === "Enter") {
                          e.preventDefault();
                          commitQuickTf();
                        } else if (e.key === "Backspace" && quickTfInput.length <= 1) {
                          e.preventDefault();
                          setQuickTfInput("");
                        }
                      }}
                      className="w-full rounded-lg border border-primary/60 bg-background/80 px-3 py-2 text-center font-mono text-2xl font-bold tracking-wide text-foreground outline-none focus:border-primary"
                    />
                    <div className="min-h-[18px] text-xs">
                      {quickTfMatched ? (
                        <span className="font-medium text-primary">
                          {intervalLongLabel(quickTfMatched)} · Press Enter
                        </span>
                      ) : (
                        <span className="text-muted-foreground">
                          Try 1, 5, 15, 60, 2h, 4h, 1d, 1w, 1M
                        </span>
                      )}
                    </div>
                  </div>
                </div>
            )}
          </div>

          {/* Replay timeline scrubber */}
          {REPLAY_ENABLED && isReplaying && effectiveAccountId != null && (
            <ReplayScrubber accountId={effectiveAccountId} />
          )}

          {/* ── Resize Handle (only when bottom panel is expanded) ── */}
          {!bottomCollapsed && (
            <div
              onMouseDown={handleResizeStart}
              onTouchStart={handleResizeStart}
              className="hidden md:flex h-1.5 cursor-row-resize items-center justify-center hover:bg-primary/20 active:bg-primary/30 transition-colors group border-t border-border bg-secondary/40 touch-none"
            >
              <div className="w-8 h-0.5 rounded-full bg-border group-hover:bg-primary/50 transition-colors" />
            </div>
          )}

          {/* Bottom Panel */}
          <BottomPanel
            tab={bottomTab}
            onTabChange={setBottomTab}
            positions={positions}
            orders={orders}
            accountId={effectiveAccountId}
            onModifyPosition={setModifyingPosition}
            onModifyOrder={setModifyingOrder}
            onSelectPositionSymbol={handleSymbolChange}
            onSelectOrderSymbol={handleSymbolChange}
            height={bottomPanelHeight}
            isFeedConnected={isFeedConnected}
            hasTrading={hasTrading}
            collapsed={bottomCollapsed}
            onToggleCollapse={toggleBottomCollapsed}
            journalEntries={journalEntries}
            journalLoading={journalLoading}
            onCreateJournal={createJournal}
            onUpdateJournal={updateJournal}
            onDeleteJournal={deleteJournal}
            candles={displayedCandles}
            selectedSymbol={selectedSymbol}
            timeframe={replayCandles ? "1m" : timeframe}
          />
        </div>

        {/* Right Panel + Horizontal Resize Handle */}
        {showRightPanel && (
          <>
            <div
              onMouseDown={handleRightResizeStart}
              title="Drag to resize panel"
              className="hidden md:flex w-1 cursor-col-resize items-center justify-center hover:bg-primary/30 active:bg-primary/40 transition-colors bg-border/60 shrink-0"
            />
            <div
              className="hidden md:flex flex-col bg-card overflow-hidden shrink-0"
              style={{ width: rightPanelWidth }}
            >
              {rightPanel === "order" && (
                <OrderPanel
                  symbol={selectedSymbol}
                  symbolInfo={symbolInfo}
                  tick={tick}
                  accountId={activeAccountId}
                  oneClick={oneClick}
                  onToggleOneClick={toggleOneClick}
                  onConfirmOrder={setConfirmOrder}
                  accountBalance={account?.balance}
                  isFeedConnected={isFeedConnected}
                  soundMuted={soundMuted}
                  onToggleMute={toggleSoundMute}
                  onOrderSuccess={onOrderSuccess}
                />
              )}
              {rightPanel === "dom" && <DOMPanel symbol={selectedSymbol} tick={tick} />}
              {rightPanel === "watchlist" && (
                <WatchlistPanel
                  symbols={symbols}
                  ticks={ticks}
                  selectedSymbol={selectedSymbol}
                  onSelect={handleSymbolChange}
                  oneClick={oneClick}
                  accountId={activeAccountId}
                  isFeedConnected={isFeedConnected}
                  onAddAlert={() => openCreateAlert()}
                />
              )}
              {rightPanel === "alerts" && (
                <TelegramAlertsPanel
                  symbol={selectedSymbol}
                  currentPrice={tick?.bid}
                  pipDigits={pipDigits}
                  drawings={drawings}
                  onOpenCreateModal={() => openCreateAlert()}
                  onEditAlert={(a) => {
                    setEditingAlert(a);
                    setShowAlertModal(true);
                  }}
                />
              )}
              {rightPanel === "news" && (
                <div className="flex-1 overflow-y-auto p-2 space-y-2">
                  <MarketNewsFeed symbol={selectedSymbol} />
                </div>
              )}
              {rightPanel === "tv-analysis" && (
                <div className="flex-1 overflow-hidden">
                  <TradingViewTechnicalAnalysis
                    symbol={selectedSymbol}
                    theme={isDark ? "dark" : "light"}
                    interval={timeframe}
                    width="100%"
                    height="100%"
                  />
                </div>
              )}
            </div>
          </>
        )}

        {/* TradingView / FreeChart-style Far-Right Vertical Icon Dock */}
        <aside className="hidden md:flex flex-col items-center w-10 py-1.5 gap-1 border-l border-border bg-card shrink-0 select-none">
          <DockIconButton
            icon={List}
            label="Watchlist"
            active={showRightPanel && rightPanel === "watchlist"}
            onClick={() => handleSelectRightPanel("watchlist")}
          />
          <DockIconButton
            icon={Bell}
            label="Telegram & Price Alerts"
            active={showRightPanel && rightPanel === "alerts"}
            accentClass={
              showRightPanel && rightPanel === "alerts" ? "text-amber-400" : undefined
            }
            onClick={() => handleSelectRightPanel("alerts")}
          />
          <DockIconButton
            icon={Layers2}
            label="Object Tree"
            onClick={() => window.dispatchEvent(new CustomEvent("kandl:open-object-tree"))}
          />
          <DockIconButton
            icon={Code2}
            label="Kandl Script Editor"
            active={!bottomCollapsed && bottomTab === "scripts"}
            onClick={() => {
              if (!bottomCollapsed && bottomTab === "scripts") {
                setBottomCollapsed(true);
                safeStorage.setItem("bottomPanelCollapsed", "true");
              } else {
                setBottomTab("scripts");
                setBottomCollapsed(false);
                safeStorage.setItem("bottomPanelCollapsed", "false");
              }
            }}
          />
          {hasTrading && (
            <>
              <div className="w-5 border-t border-border my-0.5" />
              <DockIconButton
                icon={ArrowUpDown}
                label="Order Panel"
                active={showRightPanel && rightPanel === "order"}
                onClick={() => handleSelectRightPanel("order")}
              />
              <DockIconButton
                icon={Layers}
                label="Depth of Market"
                active={showRightPanel && rightPanel === "dom"}
                onClick={() => handleSelectRightPanel("dom")}
              />
              {!isHyperliquidMode() && (
                <>
                  <DockIconButton
                    icon={Newspaper}
                    label="News"
                    active={showRightPanel && rightPanel === "news"}
                    onClick={() => handleSelectRightPanel("news")}
                  />
                  <DockIconButton
                    icon={Star}
                    label="Technical Analysis"
                    active={showRightPanel && rightPanel === "tv-analysis"}
                    onClick={() => handleSelectRightPanel("tv-analysis")}
                  />
                </>
              )}
            </>
          )}
          <div className="flex-1" />
          <DockIconButton
            icon={Settings}
            label="Chart Settings (⌘,)"
            onClick={() => window.dispatchEvent(new CustomEvent("kandl:open-settings"))}
          />
          <DockIconButton
            icon={HelpCircle}
            label="Keyboard Shortcuts (?)"
            onClick={() => setShowShortcuts(true)}
          />
        </aside>
      </div>

      {/* Rich Create Price Alert Dialog (Alt+A or + on price axis) */}
      {showAlertModal && (
        <CreateAlertModal
          open={showAlertModal}
          onClose={() => {
            setShowAlertModal(false);
            setEditingAlert(null);
          }}
          symbol={editingAlert?.symbol ?? selectedSymbol}
          symbols={symbols}
          defaultPrice={alertModalPrice ?? tick?.bid}
          pipDigits={pipDigits}
          editingAlert={editingAlert}
        />
      )}

      {showTelegramSetup && (
        <TelegramSetupDialog onClose={() => setShowTelegramSetup(false)} />
      )}

      {/* Keyboard Shortcuts Reference Dialog (?) */}
      <ShortcutsDialog open={showShortcuts} onClose={() => setShowShortcuts(false)} />

      {/* Fly.io Capacity Protection Waiting Queue Banner */}
      {capacityQueue && !sessionTerminated && (
        <div
          role="status"
          className="fixed bottom-12 left-1/2 z-[90] -translate-x-1/2 w-[min(92vw,520px)] rounded-xl border border-amber-500/40 bg-card/95 px-4 py-3 shadow-2xl backdrop-blur-md"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-400">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-xs font-semibold text-foreground">
                Live viewer queue active · auto-retrying every ~{capacityQueue.retryAfterSec}s
              </p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {capacityQueue.message}
              </p>
              {!isAuthed && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => openAuth("signup", "Sign up free for priority live chart access")}
                    className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-[11px] font-semibold text-primary-foreground hover:opacity-90 transition-opacity"
                  >
                    Sign up free for priority slot
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3-Tab Simultaneous Session Limit Cutoff Modal */}
      {sessionTerminated && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">
                  Session limit exceeded ({sessionTerminated.maxTabs} active tabs max)
                </h2>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {sessionTerminated.message}
                </p>
              </div>
            </div>
            <div className="rounded-lg border border-border/70 bg-secondary/40 px-3 py-2.5 text-[11px] text-muted-foreground">
              Each account can stream live charts across up to{" "}
              <span className="font-semibold text-foreground">
                {sessionTerminated.maxTabs} active tabs
              </span>
              . Opening a 4th tab cuts off all active sessions to protect your stream. Close extra
              tabs, then reconnect.
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90 transition-opacity"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Reconnect this tab
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Mobile Alerts & Telegram Bot Drawer (small screens) ──── */}
      {mobileAlertsOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 flex flex-col justify-end bg-black/60 backdrop-blur-[1px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileAlertsOpen(false);
          }}
        >
          <div className="flex flex-col max-h-[85vh] bg-card border-t border-border rounded-t-2xl shadow-2xl overflow-hidden safe-area-bottom">
            <div className="flex items-center justify-between px-4 py-2 border-b border-border/70 shrink-0">
              <span className="text-xs font-semibold text-foreground">
                Alerts
              </span>
              <button
                type="button"
                onClick={() => setMobileAlertsOpen(false)}
                aria-label="Close alerts panel"
                className="p-1 rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto">
              <TelegramAlertsPanel
                symbol={selectedSymbol}
                currentPrice={tick?.bid}
                pipDigits={pipDigits}
                drawings={drawings}
                onOpenCreateModal={() => {
                  setMobileAlertsOpen(false);
                  openCreateAlert();
                }}
                onEditAlert={(a) => {
                  setMobileAlertsOpen(false);
                  setEditingAlert(a);
                  setShowAlertModal(true);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* ── Mobile Trading Panel (small screens only, trading adapters) ──── */}
      {hasTrading && (
        <div className="md:hidden">
        {!mobilePanelOpen && (
          <button
            onClick={() => setMobilePanelOpen(true)}
            className="fixed bottom-20 right-4 z-40 bg-primary text-primary-foreground rounded-full w-14 h-14 flex items-center justify-center shadow-lg active:scale-95 transition-transform"
          >
            <span className="text-2xl font-bold">$</span>
          </button>
        )}
        {mobilePanelOpen && (
          <div className="fixed inset-x-0 bottom-0 z-50 max-h-[70vh] overflow-y-auto bg-card border-t border-border rounded-t-2xl shadow-2xl safe-area-bottom">
            <div className="flex justify-center py-1">
              <button
                onClick={() => setMobilePanelOpen(false)}
                className="w-10 h-1.5 rounded-full bg-muted-foreground/30"
              />
            </div>
            <MobileTradingPanel
              symbol={selectedSymbol}
              bid={tick?.bid}
              ask={tick?.ask}
              positions={positions || []}
              onPlaceOrder={(order) => {
                if (oneClick) {
                  void submitOrderDirect({
                    ...order,
                    accountId: activeAccountId!,
                  } as PlaceOrderInput)
                    .then(onOrderSuccess)
                    .catch(() => {
                      // Already reported by submitOrderDirect.
                    });
                  setMobilePanelOpen(false);
                  return;
                }
                setConfirmOrder({
                  ...(order as PlaceOrderInput),
                  accountId: activeAccountId!,
                  _submit: () =>
                    submitOrderDirect({
                      ...order,
                      accountId: activeAccountId!,
                    } as PlaceOrderInput),
                });
                setMobilePanelOpen(false);
              }}
            />
          </div>
        )}
        </div>
      )}

    </div>
  );
}

