import {
  ArrowUpDown,
  Bell,
  Code2,
  HelpCircle,
  Layers,
  Layers2,
  List,
  type LucideIcon,
  Newspaper,
  Settings,
  Star,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { MobileAccountBar, MobileTradingPanel } from "../components/MobileTradingPanel.tsx";
import { NewsFeed as MarketNewsFeed } from "../components/TradingPowerFeatures.tsx";
import { TradingViewTechnicalAnalysis } from "../components/TradingViewWidgets.tsx";
import { isHyperliquidMode } from "../hyperliquid/ui/mode.ts";
import type { IndicatorType } from "../lib/indicators.ts";
import { safeStorage } from "../lib/safe-storage.ts";
import { cn } from "../lib/utils.ts";
import type { PlaceOrderInput } from "../services/schemas.ts";
import { updateChartPreferences } from "../hooks/useChartPreferences.ts";
import { useTradingStore } from "../services/store.tsx";
import { useTerminal } from "../terminal/use-terminal.ts";
import { BottomPanel } from "./trading/BottomPanel.tsx";
import { ChartPanel } from "./trading/ChartPanel.tsx";
import { ChartToolbar } from "./trading/ChartToolbar.tsx";
import { REPLAY_ENABLED, type Timeframe } from "./trading/constants.ts";
import { CreateAlertModal } from "./trading/CreateAlertModal.tsx";
import { DOMPanel } from "./trading/DOMPanel.tsx";
import { MarketClosedBanner } from "./trading/MarketClosedBanner.tsx";
import { OrderPanel } from "./trading/OrderPanel.tsx";
import { ReplayScrubber } from "./trading/ReplayScrubber.tsx";
import { ShortcutsDialog } from "./trading/ShortcutsDialog.tsx";
import { TelegramAlertsPanel } from "./trading/TelegramAlertsPanel.tsx";
import { WatchlistPanel } from "./trading/WatchlistPanel.tsx";

type RightPanelId = "order" | "dom" | "watchlist" | "alerts" | "news" | "tv-analysis";

const QUICK_TF_MAP: Record<string, Timeframe> = {
  "1": "1m",
  "1m": "1m",
  "5": "5m",
  "5m": "5m",
  "15": "15m",
  "15m": "15m",
  "30": "30m",
  "30m": "30m",
  "60": "1h",
  "1h": "1h",
  "240": "4h",
  "4h": "4h",
  d: "1d",
  "1d": "1d",
  w: "1w",
  "1w": "1w",
};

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
    setTimeframe: handleTimeframeChange,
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

  // ── Layout state ──
  const effectiveAccountId = activeAccountId ?? (hasTrading ? null : "kandl-owner");
  const [showIndicatorMenu, setShowIndicatorMenu] = useState(false);
  const [bottomTab, setBottomTab] = useState<
    "positions" | "orders" | "history" | "journal" | "scripts" | "calendar" | "news"
  >(hasTrading ? "positions" : "journal");
  const [bottomCollapsed, setBottomCollapsed] = useState<boolean>(() => {
    const saved = safeStorage.getItem("bottomPanelCollapsed");
    if (saved === "true") return true;
    if (saved === "false") return false;
    // In pure charting + alerts mode, maximize chart height by collapsing the bottom drawer by default.
    return !hasTrading;
  });
  const [rightPanel, setRightPanel] = useState<RightPanelId>("watchlist");
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [rightPanelWidth, setRightPanelWidth] = useState<number>(() => {
    const saved = safeStorage.getItem("rightPanelWidth");
    const parsed = saved ? parseInt(saved, 10) : 300;
    return Number.isFinite(parsed) && parsed >= 220 && parsed <= 480 ? parsed : 300;
  });
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [showAlertModal, setShowAlertModal] = useState(false);
  const [alertModalPrice, setAlertModalPrice] = useState<number | undefined>(undefined);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [quickTfInput, setQuickTfInput] = useState("");
  const quickTfTimerRef = useRef<number | null>(null);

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
  }, []);

  const handleSelectRightPanel = useCallback(
    (panel: RightPanelId) => {
      if (showRightPanel && rightPanel === panel) {
        setShowRightPanel(false);
      } else {
        setRightPanel(panel);
        setShowRightPanel(true);
      }
    },
    [showRightPanel, rightPanel],
  );

  const openCreateAlert = useCallback(
    (price?: number) => {
      setAlertModalPrice(price ?? tick?.bid);
      setShowAlertModal(true);
    },
    [tick?.bid],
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

  // ── TradingView-style global keyboard shortcuts & quick interval typing ──
  useEffect(() => {
    const clearQuickTf = () => {
      setQuickTfInput("");
      if (quickTfTimerRef.current !== null) {
        window.clearTimeout(quickTfTimerRef.current);
        quickTfTimerRef.current = null;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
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
        if (code === "KeyA") {
          e.preventDefault();
          openCreateAlert();
          return;
        }
        if (code === "KeyS") {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent("kandl:snapshot-copy"));
          return;
        }
        if (code === "KeyR") {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent("kandl:reset-view"));
          return;
        }
        if (code === "KeyL") {
          e.preventDefault();
          updateChartPreferences({
            priceScaleMode: chartPrefs.priceScaleMode === "log" ? "normal" : "log",
          });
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
      }

      if (mod || e.altKey) return;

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
      if (quickTfInput) {
        if (e.key === "Escape") {
          e.preventDefault();
          clearQuickTf();
          return;
        }
        if (e.key === "Backspace") {
          e.preventDefault();
          setQuickTfInput((prev) => prev.slice(0, -1));
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault();
          const matched = QUICK_TF_MAP[quickTfInput.toLowerCase()];
          if (matched && !isReplaying) handleTimeframeChange(matched);
          clearQuickTf();
          return;
        }
      }
      if (/^[0-9dDwWhHmM]$/.test(e.key) && !isReplaying) {
        const nextBuf = (quickTfInput + e.key).slice(0, 4);
        setQuickTfInput(nextBuf);
        if (quickTfTimerRef.current !== null) window.clearTimeout(quickTfTimerRef.current);
        quickTfTimerRef.current = window.setTimeout(() => setQuickTfInput(""), 2_500);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (quickTfTimerRef.current !== null) window.clearTimeout(quickTfTimerRef.current);
    };
  }, [
    chartPrefs.priceScaleMode,
    handleTimeframeChange,
    isReplaying,
    openCreateAlert,
    quickTfInput,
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

  // Loading a chart template swaps the whole indicator list; the toolbar's
  // own menu toggles one at a time.
  const setIndicators = useCallback(
    (next: IndicatorType[]) => {
      for (const type of next) if (!activeIndicators.includes(type)) toggleIndicator(type);
      for (const type of activeIndicators) if (!next.includes(type)) toggleIndicator(type);
    },
    [activeIndicators, toggleIndicator],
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
        onSymbolChange={setSelectedSymbol}
        timeframe={timeframe}
        onTimeframeChange={handleTimeframeChange}
        activeIndicators={activeIndicators}
        onToggleIndicator={toggleIndicator}
        showIndicatorMenu={showIndicatorMenu}
        onToggleIndicatorMenu={() => setShowIndicatorMenu((v) => !v)}
        drawingTool={drawingTool}
        onDrawingTool={setDrawingTool}
        drawings={drawings}
        onClearDrawings={clearDrawings}
        rightPanel={rightPanel}
        onRightPanel={handleSelectRightPanel}
        showRightPanel={showRightPanel}
        onToggleRightPanel={() => setShowRightPanel((v) => !v)}
        tick={tick}
        symbolInfo={symbolInfo}
        isReplaying={isReplaying}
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
        onOpenShortcuts={() => setShowShortcuts(true)}
        isDark={isDark}
      />

      <MarketClosedBanner symbolInfo={symbolInfo} />

      {/* ── Main Layout ──────────────────────────────────── */}
      <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
        {/* Chart + Bottom Panel */}
        <div className="flex flex-col flex-1 min-w-0">
          {/* Chart Area */}
          <div className="flex-1 min-h-[200px] relative">
            <ChartPanel
              candles={replayCandles ?? candles ?? []}
              selectedSymbol={selectedSymbol}
              timeframe={replayCandles ? "1m" : timeframe}
              isDark={isDark}
              activeIndicators={activeIndicators}
              drawingTool={drawingTool}
              drawings={drawings}
              onAddDrawing={addDrawing}
              onUpdateDrawing={updateDrawing}
              onRemoveDrawing={removeDrawing}
              onDrawingComplete={() => setDrawingTool("none")}
              onDrawingToolSelect={setDrawingTool}
              onUndoDrawing={undoDrawing}
              onRedoDrawing={redoDrawing}
              magnetMode={chartPrefs.magnetMode}
              stayInDrawingMode={chartPrefs.stayInDrawingMode}
              positions={chartPositions}
              orders={chartOrders}
              tick={replayCandles ? undefined : tick}
              liveCandle={replayCandles ? undefined : liveCandle}
              pipDigits={pipDigits}
              symbolInfo={symbolInfo}
              onModifyPosition={handleChartModifyPosition}
              replayTradeEvents={replayTradeEvents}
              isReplaying={isReplaying}
              activePlugins={activePlugins}
              onTogglePlugin={handleTogglePlugin}
              accountEquity={account?.equity ?? account?.balance ?? 0}
              accountId={activeAccountId}
              onQuickOrder={handleQuickOrder}
              onClearDrawings={clearDrawings}
              onClearIndicators={handleClearIndicators}
              hasTrading={hasTrading}
              onToggleIndicator={toggleIndicator}
              onOpenCreateAlert={openCreateAlert}
            />

            {/* TradingView-style quick timeframe typing pill */}
            {quickTfInput && (
              <div className="pointer-events-none absolute inset-x-0 top-10 z-40 flex justify-center">
                <div className="rounded-lg border border-border bg-card/95 px-4 py-2 shadow-2xl backdrop-blur-sm text-center">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    Change Interval
                  </div>
                  <div className="text-lg font-mono font-bold text-foreground">
                    {quickTfInput.toUpperCase()}
                    {QUICK_TF_MAP[quickTfInput.toLowerCase()] && (
                      <span className="ml-2 text-xs text-primary font-normal">
                        → {QUICK_TF_MAP[quickTfInput.toLowerCase()]} (Enter)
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
            onSelectPositionSymbol={setSelectedSymbol}
            onSelectOrderSymbol={setSelectedSymbol}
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
            candles={replayCandles ?? candles ?? []}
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
                  onSelect={setSelectedSymbol}
                  oneClick={oneClick}
                  accountId={activeAccountId}
                  isFeedConnected={isFeedConnected}
                />
              )}
              {rightPanel === "alerts" && (
                <TelegramAlertsPanel
                  symbol={selectedSymbol}
                  currentPrice={tick?.bid}
                  pipDigits={pipDigits}
                  drawings={drawings}
                  onOpenCreateModal={() => openCreateAlert()}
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
          onClose={() => setShowAlertModal(false)}
          symbol={selectedSymbol}
          symbols={symbols}
          defaultPrice={alertModalPrice ?? tick?.bid}
          pipDigits={pipDigits}
        />
      )}

      {/* Keyboard Shortcuts Reference Dialog (?) */}
      <ShortcutsDialog open={showShortcuts} onClose={() => setShowShortcuts(false)} />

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

