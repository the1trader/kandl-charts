import { useMemo } from "react";
import { useChartDrawings } from "../../hooks/useChartDrawings.ts";
import type { IndicatorType } from "../../lib/indicators.ts";
import { useCandles } from "../../services/queries.ts";
import type { Candle, Order, Position, Symbol } from "../../services/schemas.ts";
import { useTradingStore } from "../../services/store.tsx";
import { ChartPanel, type PaneSyncHandle } from "./ChartPanel.tsx";
import type { DrawingLine, DrawingTool, MagnetMode, Timeframe } from "./constants.ts";
import type { ChartPaneState } from "./multiChartLayout.ts";
import { getPipDigits } from "./utils.ts";

/**
 * One split-screen pane.
 *
 * Every pane subscribes its own symbol/timeframe through the existing
 * data paths: candles via useCandles (React Query, hub fan-out), tick +
 * live candle from the trading store (keyed by symbol / symbol:tf),
 * drawings via useChartDrawings (per symbol, broadcast-synced across
 * panes of the same symbol).
 *
 * The ACTIVE pane additionally receives the terminal bundle (replay
 * slicing, bar-replay, terminal drawings + undo stacks) so toolbar,
 * watchlist, tab title and replay keep acting on it exactly as the
 * single chart did. Inactive panes are full charts minus that bundle:
 * drawing tool disarmed, no rail, no global hotkey commands.
 */

export interface ActivePaneBundle {
  candles: Candle[];
  /** Session replay forces 1m regardless of pane timeframe. */
  timeframeOverride?: Timeframe;
  tick?: { bid: number; ask: number; timestamp: number };
  liveCandle?: {
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    timestamp: number;
  };
  drawings: DrawingLine[];
  onAddDrawing: (d: DrawingLine) => void;
  onUpdateDrawing: (d: DrawingLine) => void;
  onRemoveDrawing: (id: string) => void;
  onUndoDrawing: () => void;
  onRedoDrawing: () => void;
  isReplaying: boolean;
  barReplayArmed: boolean;
  onBarReplayPick: (timeSec: number) => void;
  replayTradeEvents?: Array<{
    id: string;
    type: "entry" | "exit" | "violation";
    timestamp: string;
    symbolName: string | null;
    side: string | null;
    price: number | null;
    pnl: number | null;
    ruleCode?: string;
  }>;
}

export interface ChartPaneProps {
  pane: ChartPaneState;
  isActive: boolean;
  /** Maximized (Alt+Enter) or the only visible pane on mobile. */
  showBranding: boolean;
  enableLineAlerts: boolean;
  isSyncSource: boolean;
  symbols: Symbol[];
  isDark: boolean;
  activeIndicators: IndicatorType[];
  drawingTool: DrawingTool;
  magnetMode: MagnetMode;
  stayInDrawingMode: boolean;
  positions: Position[];
  orders: Order[];
  activePlugins: string[];
  onTogglePlugin: (id: string) => void;
  accountEquity: number;
  accountId: string | null;
  hasTrading: boolean;
  /** Auth gate for inactive-pane drawing edits (page owns the gate). */
  requireAuth: (label: string, onAllowed: () => void) => boolean;
  onDrawingComplete: () => void;
  onDrawingToolSelect: (t: DrawingTool) => void;
  onModifyPosition: (
    positionId: string,
    mods: { takeProfit?: number | null; stopLoss?: number | null },
  ) => void;
  onQuickOrder: (side: "BUY" | "SELL", type: "LIMIT" | "STOP", price: number) => void;
  onClearDrawings: () => void;
  onClearIndicators: () => void;
  onToggleIndicator: (type: IndicatorType) => void;
  onOpenCreateAlert: (price?: number) => void;
  activeBundle: ActivePaneBundle | null;
  onCrosshairTime: (paneId: string, timeSec: number | null) => void;
  onVisibleTimeRange: (paneId: string, range: { from: number; to: number }) => void;
  registerSyncHandle: (paneId: string, handle: PaneSyncHandle | null) => void;
}

export function ChartPane(props: ChartPaneProps) {
  const { pane, isActive, activeBundle } = props;
  const { symbol, timeframe } = pane;

  // Own data (always subscribed; active pane prefers the terminal bundle
  // so replay slicing applies, but its own query keeps the cache warm
  // for when another pane activates).
  const { data: ownCandles = [] } = useCandles(symbol, timeframe, 1000);
  const ownTick = useTradingStore((s) => s.ticks[symbol]);
  const ownLiveCandle = useTradingStore((s) => s.liveCandleUpdates[`${symbol}:${timeframe}`]);
  const ownDrawings = useChartDrawings(symbol, timeframe);

  const symbolInfo = useMemo(
    () => props.symbols.find((s) => s.name === symbol),
    [props.symbols, symbol],
  );
  const pipDigits = useMemo(() => getPipDigits(symbolInfo, symbol), [symbolInfo, symbol]);

  const bundle = isActive ? activeBundle : null;

  return (
    <ChartPanel
      candles={bundle ? bundle.candles : ownCandles}
      selectedSymbol={symbol}
      timeframe={bundle?.timeframeOverride ?? timeframe}
      isDark={props.isDark}
      activeIndicators={props.activeIndicators}
      drawingTool={isActive ? props.drawingTool : "none"}
      drawings={bundle ? bundle.drawings : ownDrawings.drawings}
      onAddDrawing={
        bundle
          ? bundle.onAddDrawing
          : (d) => props.requireAuth("Sign up to draw on the chart", () => ownDrawings.addDrawing(d))
      }
      onUpdateDrawing={
        bundle
          ? bundle.onUpdateDrawing
          : (d) => props.requireAuth("Sign up to edit drawings", () => ownDrawings.updateDrawing(d))
      }
      onRemoveDrawing={
        bundle
          ? bundle.onRemoveDrawing
          : (id) => props.requireAuth("Sign up to manage drawings", () => ownDrawings.removeDrawing(id))
      }
      onDrawingComplete={props.onDrawingComplete}
      onDrawingToolSelect={props.onDrawingToolSelect}
      onUndoDrawing={bundle ? bundle.onUndoDrawing : ownDrawings.undo}
      onRedoDrawing={bundle ? bundle.onRedoDrawing : ownDrawings.redo}
      magnetMode={props.magnetMode}
      stayInDrawingMode={props.stayInDrawingMode}
      positions={props.positions}
      orders={props.orders}
      tick={bundle ? bundle.tick : ownTick}
      liveCandle={bundle ? bundle.liveCandle : ownLiveCandle}
      pipDigits={pipDigits}
      symbolInfo={symbolInfo}
      onModifyPosition={props.onModifyPosition}
      replayTradeEvents={bundle?.replayTradeEvents}
      isReplaying={bundle?.isReplaying ?? false}
      barReplayArmed={bundle?.barReplayArmed ?? false}
      onBarReplayPick={bundle?.onBarReplayPick}
      activePlugins={props.activePlugins}
      onTogglePlugin={props.onTogglePlugin}
      accountEquity={props.accountEquity}
      accountId={props.accountId}
      onQuickOrder={props.onQuickOrder}
      onClearDrawings={isActive ? props.onClearDrawings : ownDrawings.clearDrawings}
      onClearIndicators={props.onClearIndicators}
      hasTrading={props.hasTrading}
      onToggleIndicator={props.onToggleIndicator}
      onOpenCreateAlert={props.onOpenCreateAlert}
      isActivePane={isActive}
      showBranding={props.showBranding}
      enableLineAlerts={props.enableLineAlerts}
      isSyncSource={props.isSyncSource}
      onCrosshairTime={(t) => props.onCrosshairTime(pane.id, t)}
      onVisibleTimeRange={(r) => props.onVisibleTimeRange(pane.id, r)}
      registerSyncHandle={(h) => props.registerSyncHandle(pane.id, h)}
    />
  );
}
