import { useQueryClient } from "@tanstack/react-query";
import { isHyperliquidMode } from "../../hyperliquid/ui/mode.ts";
import {
  type CandlestickData,
  ColorType,
  CrosshairMode,
  createChart,
  type HistogramData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesPrimitive,
  LineStyle,
  type LogicalRange,
  type SeriesMarker,
  type Time,
} from "lightweight-charts";
import { ListTree } from "lucide-react";
import {
  type Dispatch,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { KandlCanvasBadge } from "../../components/KandlLogo.tsx";
import {
  type ChartPreferences,
  updateChartPreferences,
  useChartPreferences,
} from "../../hooks/useChartPreferences.ts";
import {
  copyChartSnapshotToClipboard,
  downloadChartSnapshot,
  resolveSnapshotUsername,
  snapshotPixelRatio,
} from "../../lib/chartSnapshot.ts";
import { applyPaneMargins } from "../../lib/custom-indicators/pane-layout.ts";
import { BandsIndicator } from "../../lib/chart-plugins/bands-indicator/bands-indicator.ts";
import { DeltaTooltipPrimitive } from "../../lib/chart-plugins/delta-tooltip/delta-tooltip.ts";
import {
  detectCrossings,
  playAlertBeep,
} from "../../lib/chart-plugins/drawing-tools/line-alerts.ts";
import { plusButtonLaneShift, stackMarkerYs } from "./alertMarkerLayout.ts";
import { isPriceAxisX, isTimeAxisY, nextAxisTag, roundToTick } from "./axisPrice.ts";
import { CreateAlertModal } from "./CreateAlertModal.tsx";
import { applyOpacity } from "./settings/colorAlpha.ts";
import { isDrawingVisibleOnTf } from "../../lib/chart-plugins/drawing-tools/drawing-visibility.ts";
import { DrawingToolsManager } from "../../lib/chart-plugins/drawing-tools/manager.ts";
import { mergeLiveCandle } from "../../lib/chart-plugins/drawing-tools/position-live.ts";
import { CrosshairHighlightPrimitive } from "../../lib/chart-plugins/highlight-bar-crosshair/highlight-bar-crosshair.ts";
import { SessionBreaks } from "../../lib/chart-plugins/session-breaks/session-breaks.ts";
import { SessionHighlighting } from "../../lib/chart-plugins/session-highlighting/session-highlighting.ts";
import { TooltipPrimitive } from "../../lib/chart-plugins/tooltip/tooltip.ts";
import type { IndicatorType } from "../../lib/indicators.ts";
import { cn } from "../../lib/utils.ts";
import { useAuthGate } from "../../auth/index.ts";
import { getAuthState } from "../../auth/authStore.ts";
import { api } from "../../services/api.ts";
import { saveCachedCandles } from "../../services/candleCache.ts";
import { queryKeys } from "../../services/queries.ts";
import type { Candle, Order, Position, Symbol } from "../../services/schemas.ts";
import { toast } from "../../services/toast.ts";
import { wsClient } from "../../services/ws.ts";
import {
  CHART_COLORS,
  type DrawingLine,
  type DrawingTool,
  type MagnetMode,
  mergeChartColors,
  type Timeframe,
} from "./constants.ts";
import {
  intervalLabel,
  intervalMs as timeframeMs,
  isDailyOrHigher as isDailyOrHigherTf,
} from "./intervals.ts";
import { ChartContextMenu, PriceScaleContextMenu } from "./ChartContextMenu.tsx";
import { ChartSettingsDialog, type SettingsTabId } from "./ChartSettingsDialog.tsx";
import { ChartStatusLine, type StatusIndicatorItem } from "./ChartStatusLine.tsx";
import {
  IndicatorSettingsModal,
  type IndicatorSettingsTarget,
} from "./IndicatorSettingsModal.tsx";
import { toggleCustomScript } from "../../lib/custom-indicators/index.ts";
import {
  DrawingContextMenu,
  DrawingFloatingToolbar,
  DrawingSettingsDialog,
} from "./DrawingToolsOverlay.tsx";
import { settingsOpenAfterSelection } from "../../lib/chart-plugins/drawing-tools/settings-model.ts";
import { DrawingToolRail, FavoritesDrawingToolbar } from "./DrawingToolRail.tsx";
import { DRAWING_STYLES_EVENT, getStyleDefaults } from "./drawingStyles.ts";
import { NewsOverlay } from "./NewsOverlay.tsx";
import { ObjectTreePanel } from "./ObjectTreePanel.tsx";
import { useChallengeLevels } from "./useChallengeLevels.ts";
import {
  ChartBottomRangeBar,
  ChartNavButtons,
  ChartQuickScaleBar,
  type HiddenAlertMarkerItem,
  PriceAxisAlertMarkers,
  PriceAxisCountdownBadge,
  PriceAxisQuickAddButton,
  type QuickDateRange,
} from "./ChartOverlayWidgets.tsx";
import {
  buildTimeFormatters,
  hexWithOpacity,
  type StyledCandle,
  transformCandlesForStyle,
} from "./chartFormatters.ts";
import {
  findPrevDayClose,
  toLineStyle,
  toPriceScaleMode,
  useAlternateChartSeries,
  useChartAlertsOverlay,
  usePriceReferenceLines,
} from "./useChartEnhancements.ts";
import { useCustomIndicators } from "./useCustomIndicators.ts";
import { type IndicatorReadout, useIndicators } from "./useIndicators.ts";
import { useNewsOverlay } from "./useNewsOverlay.ts";
import { formatPositionPnlLabel } from "./positionPnlLabel.ts";
import { useSlTpDrag } from "./useSlTpDrag.ts";
import {
  getHubFeedStatus,
  kandlAlertsApi,
  subscribeHubFeedStatus,
  type PriceAlertItem,
} from "../../adapter/kandl-hub.ts";
import {
  barCloseCountdownText,
  detectSeriesAlignment,
  getCandleBucketTime,
  getCandleCloseTimeMs,
  getMinMove,
  type SessionAlignment,
  toUnixMs,
  toUnixSeconds,
} from "./utils.ts";
import { isMarketOpenNow } from "./marketHours.ts";

// ── Staleness recovery ─────────────────────────────────────────────────────
// Shared by the live-candle and tick-smoothing effects so either path can
// trigger a REST refetch when the chart falls more than 1.5 intervals behind
// wall-clock. Throttled to ≤1 refetch per 3 s across both callers.
function requestGapRefetch(
  refAtRef: { current: number },
  qc: ReturnType<typeof useQueryClient>,
  symbol: string,
  timeframe: string,
): void {
  const now = Date.now();
  if (now - refAtRef.current <= 3_000) return;
  refAtRef.current = now;
  qc.invalidateQueries({ queryKey: queryKeys.market.candles(symbol, timeframe) });
}

// ── Scroll-triggered history loading ─────────────────────────
// When the user scrolls to the left edge of loaded data, fetch the preceding
// window from the candle API and prepend it so the chart extends seamlessly.

const LOAD_MORE_THRESHOLD = 20; // trigger when fewer than N bars remain on the left
const LOAD_MORE_WINDOW = 500; // how many interval-widths to fetch per extension

type LoadMoreState = {
  loading: boolean;
  noMoreData: boolean;
  lastFetchedBeforeMs: number;
  // When > 0, use this as toMs for the next fetch instead of getSeriesOldestMs.
  // Set after an empty-range response so we skip over gaps (e.g. Forex weekends)
  // rather than permanently locking noMoreData on the first empty window.
  fetchFromMs: number;
  /** Consecutive empty windows; bounded so we stop probing past the dataset. */
  emptyWindows: number;
};

// A Forex weekend spans at most ~3 days, so a handful of empty windows in a row
// means the history really has ended rather than a gap. Without this bound the
// loader kept walking backwards one window per scroll forever.
const MAX_EMPTY_WINDOWS = 4;

function getSeriesOldestMs(series: ISeriesApi<"Candlestick">): number {
  const data = series.data();
  return data.length === 0 ? 0 : (data[0]!.time as number) * 1_000;
}

function isLoadMoreEligible(
  state: LoadMoreState,
  series: ISeriesApi<"Candlestick">,
  range: LogicalRange,
): boolean {
  if (state.loading || state.noMoreData) return false;
  const barsInfo = series.barsInLogicalRange(range);
  if ((barsInfo?.barsBefore ?? Number.POSITIVE_INFINITY) > LOAD_MORE_THRESHOLD) return false;
  // A shifted window from a previous empty-range response is always eligible —
  // we need to try the window before the gap (e.g. before a Forex weekend).
  if (state.fetchFromMs > 0) return true;
  const oldestMs = getSeriesOldestMs(series);
  if (oldestMs === 0) return false;
  return state.lastFetchedBeforeMs === 0 || oldestMs < state.lastFetchedBeforeMs;
}

function fetchOlderRange(
  symbol: string,
  timeframe: string,
  toMs: number,
  state: LoadMoreState,
  onLoaded: (bars: Candle[], loadedTimeframe: string) => void,
): void {
  const windowMs = LOAD_MORE_WINDOW * timeframeMs(timeframe);
  api
    .getCandles(symbol, timeframe, undefined, { fromMs: toMs - windowMs, toMs })
    .then((bars) => {
      if (bars.length === 0) {
        // Empty window — could be a gap (e.g. Forex weekend) rather than true
        // end of history. Shift the fetch boundary back one more window so the
        // next scroll event tries the range before this gap instead of stopping,
        // but give up once several windows in a row come back empty.
        state.emptyWindows += 1;
        const nextToMs = toMs - windowMs;
        if (nextToMs > 0 && state.emptyWindows < MAX_EMPTY_WINDOWS) {
          state.fetchFromMs = nextToMs;
        } else {
          state.noMoreData = true;
        }
      } else {
        state.emptyWindows = 0;
        const typed = bars as Candle[];
        saveCachedCandles(symbol, timeframe, typed, 0);
        onLoaded(typed, timeframe);
      }
    })
    .catch(() => {
      // Reset the fetch boundary so the user can retry by scrolling again.
      // Without this, a transient network error permanently blocks history
      // loading for the current view (lastFetchedBeforeMs stays set but no
      // bars were prepended, so the eligibility guard never clears).
      state.lastFetchedBeforeMs = 0;
    })
    .finally(() => {
      state.loading = false;
    });
}

function makeHistoryLoader(
  symbol: string,
  timeframeRef: { current: string },
  seriesRef: { current: ISeriesApi<"Candlestick"> | null },
  stateRef: { current: LoadMoreState },
  onLoaded: (bars: Candle[], loadedTimeframe: string) => void,
): (range: LogicalRange | null) => void {
  return (range) => {
    const series = seriesRef.current;
    if (!range || !series) return;
    const state = stateRef.current;
    if (!isLoadMoreEligible(state, series, range)) return;
    // Use the shifted boundary from a prior empty-range response when present,
    // otherwise fall back to the series' current oldest bar.
    const toMs = state.fetchFromMs > 0 ? state.fetchFromMs : getSeriesOldestMs(series);
    if (toMs === 0) return;
    state.loading = true;
    state.lastFetchedBeforeMs = toMs;
    state.fetchFromMs = 0;
    // Read the timeframe from a ref: the chart (and this subscription) persists
    // across TF changes, so the loader must always fetch the *current* TF.
    fetchOlderRange(symbol, timeframeRef.current, toMs, state, onLoaded);
  };
}

// ── Props ────────────────────────────────────────────────────

export interface ChartPanelProps {
  candles: Candle[];
  selectedSymbol: string;
  timeframe: Timeframe;
  isDark: boolean;
  activeIndicators: IndicatorType[];
  drawingTool: DrawingTool;
  drawings: DrawingLine[];
  onAddDrawing: (d: DrawingLine) => void;
  onUpdateDrawing?: (d: DrawingLine) => void;
  onRemoveDrawing?: (id: string) => void;
  /** Called when a drawing completes/cancels so the parent can disarm the tool. */
  onDrawingComplete?: () => void;
  /** Alt+T/H/F/R keyboard shortcut pressed — arm the given tool. */
  onDrawingToolSelect?: (t: DrawingTool) => void;
  onUndoDrawing?: () => void;
  onRedoDrawing?: () => void;
  /** Snap drawing anchors to candle O/H/L/C — off / weak (near) / strong (always). */
  magnetMode?: MagnetMode;
  /** Keep the drawing tool armed after each placement. */
  stayInDrawingMode?: boolean;
  positions: Position[];
  orders: Order[];
  tick?: { bid: number; ask: number; timestamp: number };
  liveCandle?: {
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    timestamp: number;
  };
  pipDigits: number;
  symbolInfo?: Symbol;
  onModifyPosition?: (
    positionId: string,
    mods: { takeProfit?: number | null; stopLoss?: number | null },
  ) => void;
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
  activePlugins?: string[];
  /** Toggle a chart plugin (session breaks etc.) — used by the settings dialog. */
  onTogglePlugin?: (id: string) => void;
  /** Account equity — feeds the position tool's $-risk / size readout. */
  accountEquity?: number;
  /** Active account — enables the challenge-aware level overlay. */
  accountId?: string | null;
  /** Context-menu quick order at the clicked price (opens the confirm dialog). */
  onQuickOrder?: (side: "BUY" | "SELL", type: "LIMIT" | "STOP", price: number) => void;
  /** Context-menu "Remove N drawings". */
  onClearDrawings?: () => void;
  /** Context-menu "Remove N indicators". */
  onClearIndicators?: () => void;
  /**
   * Session replay is active — candles are a historical slice, so the
   * staleness watchdog must not treat the old last-bar as a data gap.
   */
  isReplaying?: boolean;
  /** Bar Replay armed: next chart click picks the replay start bar. */
  barReplayArmed?: boolean;
  onBarReplayPick?: (timeSec: number) => void;
  /** False in self-hosted charting + alerts mode (hides mock news overlay). */
  hasTrading?: boolean;
  onToggleIndicator?: (type: IndicatorType) => void;
  /** Opens the rich Create Alert dialog prefilled with `price`. */
  onOpenCreateAlert?: (price?: number) => void;
  /**
   * Split-screen: the active pane owns the drawing rail, favorites
   * toolbar, global hotkey commands (snapshot/settings/reset/object
   * tree) and alert beeps. Inactive panes are quiet viewports.
   * Defaults to true so single-chart compositions are unchanged.
   */
  isActivePane?: boolean;
  /** Kandl badge + TradingView attribution; shown once per layout. */
  showBranding?: boolean;
  /** Crosshair-sync emit: hovered bar time (unix sec) or null on leave. */
  onCrosshairTime?: (timeSec: number | null) => void;
  /** Time-sync emit: visible date range while this pane is the source. */
  onVisibleTimeRange?: (range: { from: number; to: number }) => void;
  /** True while the pointer is over this pane (time-sync source gate). */
  isSyncSource?: boolean;
  /**
   * Line-cross alert toast/beep for this pane. Split-screen enables it
   * on the first pane per symbol only, so one crossing beeps once.
   * Defaults to isActivePane.
   */
  enableLineAlerts?: boolean;
  /** Register imperative sync handle (crosshair / time range receivers). */
  registerSyncHandle?: (handle: PaneSyncHandle | null) => void;
}

/** Imperative receivers for split-screen crosshair/time sync. */
export interface PaneSyncHandle {
  setCrosshair: (timeSec: number | null) => void;
  setVisibleTimeRange: (from: number, to: number) => void;
}

// ── Chart plugin overlays ─────────────────────────────────────────────────────

function getForexSessionColor(utcHour: number): string {
  if (utcHour >= 22 || utcHour < 8) return "rgba(255,200,50,0.04)";
  if (utcHour >= 8 && utcHour < 16) return "rgba(50,200,255,0.04)";
  if (utcHour >= 13) return "rgba(255,80,80,0.04)";
  return "transparent";
}

const forexSessionHighlighter = (date: Time): string =>
  getForexSessionColor(new Date((date as number) * 1000).getUTCHours());

interface PluginBuildCtx {
  isDark: boolean;
  timeframe: Timeframe;
  symbolCategory?: string;
}

const EQUITY_CATEGORY = /stock|equit|share|etf|index|indices/i;

// Session breaks are intraday-only — on daily+ charts every bar is already a
// full session. Equities/indices reset at 09:30 New York (RTH open); forex,
// crypto and everything else reset at 00:00 UTC.
function buildSessionBreaks(ctx: PluginBuildCtx): ISeriesPrimitive<Time> | null {
  const intervalMs = timeframeMs(ctx.timeframe);
  if (intervalMs >= 86_400_000) return null;
  return new SessionBreaks({
    color: ctx.isDark ? "rgba(130, 150, 190, 0.5)" : "rgba(90, 110, 150, 0.45)",
    sessionStart: EQUITY_CATEGORY.test(ctx.symbolCategory ?? "") ? "ny-0930" : "utc-midnight",
  });
}

const PLUGIN_FACTORIES: Record<string, (ctx: PluginBuildCtx) => ISeriesPrimitive<Time> | null> = {
  crosshair: ({ isDark }) =>
    new CrosshairHighlightPrimitive({
      color: isDark ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.05)",
    }),
  session: () => new SessionHighlighting(forexSessionHighlighter),
  "session-breaks": buildSessionBreaks,
  bands: () => new BandsIndicator(),
  tooltip: () => new TooltipPrimitive({}),
  "delta-tooltip": () => new DeltaTooltipPrimitive({}),
};

function buildPlugin(id: string, ctx: PluginBuildCtx): ISeriesPrimitive<Time> | null {
  return PLUGIN_FACTORIES[id]?.(ctx) ?? null;
}

// Shared OHLCV legend shape — derive the percent change once at the call site
// so the crosshair, candle, and tick paths all produce identical legend objects.
interface OhlcvLegend {
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  change: number;
}

function candleToLegend(c: CandlestickData<Time>, volume: number): OhlcvLegend {
  const change = c.open ? ((c.close - c.open) / c.open) * 100 : 0;
  return { o: c.open, h: c.high, l: c.low, c: c.close, v: volume, change };
}

// ── Real-time series update helpers ──────────────────────────────────────────
// Extracted from the live-candle / tick / bid-ask effects so each effect body
// stays under the cognitive-complexity limit. Behaviour is unchanged — these are
// pure relocations that operate on a shared context handed in by the effect.

type ChartColors = (typeof CHART_COLORS)["dark"];
type Ref<T> = { current: T };
type LiveCandleData = {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  timestamp: number;
};
type TickData = { bid: number; ask: number; timestamp: number };

interface RtCtx {
  series: ISeriesApi<"Candlestick">;
  volume: ISeriesApi<"Histogram"> | null;
  lastCandle: Ref<CandlestickData<Time> | null>;
  liveCandleTs: Ref<number>;
  lastServerCandleWallMs: Ref<number>;
  lastServerCandleBucket: Ref<number>;
  prevHaBar: Ref<CandlestickData<Time> | null>;
  lastHaBar: Ref<CandlestickData<Time> | null>;
  prevCloseForColor: Ref<number | null>;
  legendVol: Ref<number>;
  gapAt: Ref<number>;
  bidLine: Ref<IPriceLine | null>;
  askLine: Ref<IPriceLine | null>;
  midLine: Ref<IPriceLine | null>;
  colors: ChartColors;
  chartPrefs: ChartPreferences;
  timeframe: Timeframe;
  alignment: SessionAlignment;
  symbol: string;
  qc: ReturnType<typeof useQueryClient>;
  setLegend: Dispatch<SetStateAction<OhlcvLegend | null>>;
  syncAltLiveBar: (bar: CandlestickData<Time>) => void;
}

function intervalSecOf(tf: Timeframe): number {
  return (timeframeMs(tf)) / 1000;
}

// Compute the display candle for a live update (Heikin-Ashi + hollow / opacity /
// prev-close coloring) without mutating the raw OHLC bar stored in `lastCandle`.
function toLivePaintBar(bar: CandlestickData<Time>, ctx: RtCtx): StyledCandle<Time> {
  const { chartPrefs, colors } = ctx;
  let baseBar: CandlestickData<Time> = bar;

  if (chartPrefs.chartStyle === "heikin-ashi") {
    const isSameBucket = ctx.lastHaBar.current != null && ctx.lastHaBar.current.time === bar.time;
    const prevHa = isSameBucket ? ctx.prevHaBar.current : ctx.lastHaBar.current;
    if (!isSameBucket) ctx.prevHaBar.current = prevHa;
    const haOpen = prevHa ? (prevHa.open + prevHa.close) / 2 : (bar.open + bar.close) / 2;
    const haClose = (bar.open + bar.high + bar.low + bar.close) / 4;
    const haBar: CandlestickData<Time> = {
      time: bar.time,
      open: haOpen,
      high: Math.max(bar.high, haOpen, haClose),
      low: Math.min(bar.low, haOpen, haClose),
      close: haClose,
    };
    ctx.lastHaBar.current = haBar;
    baseBar = haBar;
  }

  const isHollow = chartPrefs.chartStyle === "hollow";
  const op = chartPrefs.candleOpacity;
  if (!isHollow && !chartPrefs.colorBarsByPrevClose && op >= 100) {
    return baseBar;
  }

  const isUp =
    chartPrefs.colorBarsByPrevClose && ctx.prevCloseForColor.current != null
      ? baseBar.close >= ctx.prevCloseForColor.current
      : baseBar.close >= baseBar.open;
  const withOp = (c: string) => (op < 100 ? hexWithOpacity(c, op) : c);
  const rawBody = isUp ? colors.up : colors.down;
  const rawBorder = isUp
    ? chartPrefs.candleBorderUpColor || colors.up
    : chartPrefs.candleBorderDownColor || colors.down;
  const rawWick = isUp
    ? chartPrefs.candleWickUpColor || colors.up
    : chartPrefs.candleWickDownColor || colors.down;

  return {
    ...baseBar,
    color: isHollow && baseBar.close >= baseBar.open ? colors.background : withOp(rawBody),
    borderColor: withOp(rawBorder),
    wickColor: withOp(rawWick),
  };
}

// Paint the authoritative server volume bar for the current candle.
function paintServerVolume(live: LiveCandleData, barTime: Time, ctx: RtCtx): void {
  if (!ctx.volume || live.volume == null) return;
  ctx.legendVol.current = live.volume;
  try {
    ctx.volume.update({
      time: barTime,
      value: live.volume,
      color: live.close >= live.open ? ctx.colors.volumeUp : ctx.colors.volumeDown,
    });
  } catch {
    /* safe to ignore */
  }
}

// Primary: server-aggregated CandleUpdate (authoritative OHLCV).
function applyServerCandle(live: LiveCandleData, ctx: RtCtx): void {
  const ts = toUnixSeconds(live.timestamp);
  if (Number.isNaN(ts) || ts <= 0 || !ctx.lastCandle.current) return;
  const prevTs = ctx.lastCandle.current.time as number;
  if (ts < prevTs) return;
  if (ts - prevTs > intervalSecOf(ctx.timeframe) * 1.5) {
    requestGapRefetch(ctx.gapAt, ctx.qc, ctx.symbol, ctx.timeframe);
  }
  if (ts > prevTs) {
    ctx.prevCloseForColor.current = ctx.lastCandle.current.close;
  }
  const bar: CandlestickData<Time> = {
    time: ts as Time,
    open: live.open,
    high: live.high,
    low: live.low,
    close: live.close,
  };
  try {
    ctx.series.update(toLivePaintBar(bar, ctx));
  } catch {
    /* timestamp older than series — leave lastCandleRef aligned with plotted data */
    return;
  }
  ctx.lastCandle.current = bar;
  ctx.liveCandleTs.current = toUnixMs(live.timestamp);
  ctx.lastServerCandleWallMs.current = Date.now();
  ctx.lastServerCandleBucket.current = ts;
  ctx.syncAltLiveBar(bar);
  paintServerVolume(live, ts as Time, ctx);
  ctx.setLegend(candleToLegend(bar, live.volume || 0));
}

// Build the tick-smoothed bar for the current bucket (continuation or fresh).
// Uses MT5 Bid price so live candles match broker Bid OHLC with zero +spread/2 inflation.
function buildTickBar(
  prev: CandlestickData<Time>,
  isContinuation: boolean,
  bucketTime: Time,
  bid: number,
  ctx: RtCtx,
): CandlestickData<Time> | null {
  if (isContinuation) {
    return {
      time: bucketTime,
      open: prev.open,
      high: Math.max(prev.high, bid),
      low: Math.min(prev.low, bid),
      close: bid,
    };
  }
  if ((bucketTime as number) <= (prev.time as number)) return null;
  if ((bucketTime as number) - (prev.time as number) > intervalSecOf(ctx.timeframe) * 1.5) {
    requestGapRefetch(ctx.gapAt, ctx.qc, ctx.symbol, ctx.timeframe);
  }
  return {
    time: bucketTime,
    open: bid,
    high: bid,
    low: bid,
    close: bid,
  };
}

// A new bucket has no aggregated volume yet — seed it at 0 so a fresh candle
// never inherits the previous bar's full-height volume.
function paintTickVolume(
  bar: CandlestickData<Time>,
  isContinuation: boolean,
  bucketTime: Time,
  ctx: RtCtx,
): void {
  if (!ctx.volume) return;
  if (!isContinuation) ctx.legendVol.current = 0;
  try {
    ctx.volume.update({
      time: bucketTime,
      value: ctx.legendVol.current,
      color: bar.close >= bar.open ? ctx.colors.volumeUp : ctx.colors.volumeDown,
    });
  } catch {
    /* safe to ignore */
  }
}

// Secondary: tick smoothing between server CandleUpdate pulses.
function applyTick(tick: TickData, ctx: RtCtx): void {
  if (!tick.timestamp || !Number.isFinite(tick.bid) || tick.bid <= 0) return;
  const tickMs = toUnixMs(tick.timestamp);
  if (ctx.liveCandleTs.current && tickMs <= ctx.liveCandleTs.current) return;
  const prev = ctx.lastCandle.current;
  if (!prev) return;
  const prevSec = prev.time as number;
  let bucketSec = getCandleBucketTime(tickMs, ctx.timeframe, ctx.alignment);
  // If the tick falls inside the currently active bar's lifespan, keep it on
  // `prev` instead of ever spawning a misaligned mid-bar phantom candle.
  if (
    tickMs >= prevSec * 1000 &&
    tickMs < getCandleCloseTimeMs(prevSec, ctx.timeframe, ctx.alignment)
  ) {
    bucketSec = prevSec;
  }
  const bucketTime = bucketSec as Time;
  // Let authoritative Hub CandleUpdate drive the bar cleanly when it recently
  // updated this same bucket, avoiding double-painting flicker.
  if (
    ctx.lastServerCandleBucket.current === (bucketTime as number) &&
    ctx.lastServerCandleWallMs.current > 0 &&
    Date.now() - ctx.lastServerCandleWallMs.current < 1_500
  ) {
    return;
  }
  const bid = tick.bid;
  const isContinuation = prev.time === bucketTime;
  const bar = buildTickBar(prev, isContinuation, bucketTime, bid, ctx);
  if (!bar) return;
  if (!isContinuation) ctx.prevCloseForColor.current = prev.close;
  ctx.lastCandle.current = bar;
  try {
    ctx.series.update(toLivePaintBar(bar, ctx));
  } catch {
    /* safe to ignore */
  }
  ctx.syncAltLiveBar(bar);
  paintTickVolume(bar, isContinuation, bucketTime, ctx);
  ctx.setLegend((prevLegend) => ({
    ...candleToLegend(bar, 0),
    v: isContinuation ? (prevLegend?.v ?? 0) : 0,
  }));
}

function removePriceLineSafe(ref: Ref<IPriceLine | null>, series: ISeriesApi<"Candlestick">): void {
  if (!ref.current) return;
  try {
    series.removePriceLine(ref.current);
  } catch {
    /* ignore */
  }
  ref.current = null;
}

// Move an existing price line in place (applyOptions) or create it — avoids the
// remove+create churn that flickers the chart at tick rate.
function upsertPriceLine(
  ref: Ref<IPriceLine | null>,
  series: ISeriesApi<"Candlestick">,
  enabled: boolean,
  opts: Parameters<ISeriesApi<"Candlestick">["createPriceLine"]>[0],
): void {
  if (!enabled) {
    removePriceLineSafe(ref, series);
    return;
  }
  if (ref.current) {
    try {
      ref.current.applyOptions(opts);
      return;
    } catch {
      ref.current = null;
    }
  }
  ref.current = series.createPriceLine(opts);
}

function applyBidAskLines(
  tick: TickData | undefined,
  prefs: { showBidLine: boolean; showAskLine: boolean },
  ctx: RtCtx,
): void {
  const series = ctx.series;
  if (!tick) {
    removePriceLineSafe(ctx.bidLine, series);
    removePriceLineSafe(ctx.askLine, series);
    removePriceLineSafe(ctx.midLine, series);
    return;
  }
  upsertPriceLine(ctx.bidLine, series, prefs.showBidLine, {
    price: tick.bid,
    color: ctx.colors.bidLine,
    lineWidth: 1,
    lineStyle: LineStyle.Dotted,
    axisLabelVisible: true,
    title: "Bid",
    axisLabelColor: ctx.colors.bidLabelBg,
    axisLabelTextColor: "#ffffff",
  });
  upsertPriceLine(ctx.askLine, series, prefs.showAskLine, {
    price: tick.ask,
    color: ctx.colors.askLine,
    lineWidth: 1,
    lineStyle: LineStyle.Dotted,
    axisLabelVisible: true,
    title: "Ask",
    axisLabelColor: ctx.colors.askLabelBg,
    axisLabelTextColor: "#ffffff",
  });
  // Never leave a ghost mid-price line behind when Bid & Ask lines are explicitly disabled.
  removePriceLineSafe(ctx.midLine, series);
}

function detachPlugins(series: ISeriesApi<"Candlestick">, list: ISeriesPrimitive<Time>[]): void {
  for (const p of list) {
    try {
      series.detachPrimitive(p);
    } catch {
      /* stale ref */
    }
  }
}

function attachPlugins(
  series: ISeriesApi<"Candlestick">,
  ids: string[],
  ctx: PluginBuildCtx,
  list: ISeriesPrimitive<Time>[],
): void {
  for (const id of ids) {
    const p = buildPlugin(id, ctx);
    if (p) {
      try {
        series.attachPrimitive(p);
        list.push(p);
      } catch {
        /* ignore */
      }
    }
  }
}

// ── Server-data (setData) helpers ────────────────────────────────────────────
// Extracted from the historical-fetch / periodic-sync effect so its body stays
// under the complexity limit. Pure relocations — behaviour is unchanged.

function liveBarFrom(live: LiveCandleData): CandlestickData<Time> | null {
  const ts = toUnixSeconds(live.timestamp);
  if (Number.isNaN(ts) || ts <= 0) return null;
  return { time: ts as Time, open: live.open, high: live.high, low: live.low, close: live.close };
}

function legendFromSeries(
  chartData: CandlestickData<Time>[],
  volumeData: HistogramData<Time>[],
): OhlcvLegend | null {
  const last = chartData[chartData.length - 1];
  if (!last) return null;
  const vol = volumeData.length > 0 ? (volumeData[volumeData.length - 1]?.value ?? 0) : 0;
  return candleToLegend(last, vol);
}

function scrollOrFit(chart: IChartApi | null, barCount: number): void {
  const ts = chart?.timeScale();
  if (!ts) return;
  if (barCount > 150) ts.scrollToPosition(8, false);
  else ts.fitContent();
}

// Re-apply the latest live bar after a periodic refetch (viewport preserved).
function reapplyLive(
  live: LiveCandleData | undefined,
  lastHistBarSec: number,
  ctx: RtCtx,
): void {
  if (!live) return;
  const bar = liveBarFrom(live);
  if (!bar) return;
  const liveTs = bar.time as number;
  if (liveTs < lastHistBarSec) return;
  try {
    ctx.series.update(toLivePaintBar(bar, ctx));
    ctx.lastCandle.current = bar;
    ctx.liveCandleTs.current = toUnixMs(live.timestamp);
    ctx.lastServerCandleWallMs.current = Date.now();
    ctx.lastServerCandleBucket.current = liveTs;
    ctx.syncAltLiveBar(bar);
  } catch {
    /* safe to ignore */
  }
  paintServerVolume(live, bar.time, ctx);
  ctx.setLegend(candleToLegend(bar, live.volume || 0));
}

// Replay the buffered live candle immediately after history is painted so the
// last bar isn't stuck at the final historical close until the next tick.
function replayBufferedLive(
  buffered: LiveCandleData | undefined,
  chartData: CandlestickData<Time>[],
  ctx: RtCtx,
): void {
  if (!buffered) return;
  const liveTs = toUnixSeconds(buffered.timestamp);
  const lastHistBarSec = (chartData[chartData.length - 1]?.time as number) ?? 0;
  if (Number.isNaN(liveTs) || liveTs <= 0 || liveTs < lastHistBarSec) return;
  const liveBar = liveBarFrom(buffered);
  if (!liveBar) return;
  try {
    ctx.series.update(toLivePaintBar(liveBar, ctx));
    ctx.lastCandle.current = liveBar;
    ctx.liveCandleTs.current = toUnixMs(buffered.timestamp);
    ctx.lastServerCandleWallMs.current = Date.now();
    ctx.lastServerCandleBucket.current = liveTs;
    ctx.syncAltLiveBar(liveBar);
  } catch {
    /* safe to ignore — timestamp may be older than series */
  }
  paintServerVolume(buffered, liveBar.time, ctx);
  ctx.setLegend(candleToLegend(liveBar, buffered.volume || 0));
}

// If the freshest bar is >2 intervals stale, schedule one delayed refetch to
// close the gap before any live CandleUpdate paints over it. Throttled to 3 s.
function scheduleStaleRefetch(
  chartData: CandlestickData<Time>[],
  ctx: RtCtx,
): (() => void) | undefined {
  const lastBarSec = (chartData[chartData.length - 1]?.time as number) ?? 0;
  const nowSec = Math.floor(Date.now() / 1000);
  if (lastBarSec <= 0 || nowSec - lastBarSec <= intervalSecOf(ctx.timeframe) * 2) return undefined;
  const now = Date.now();
  if (now - ctx.gapAt.current <= 3_000) return undefined;
  ctx.gapAt.current = now;
  const { symbol, timeframe, qc } = ctx;
  const timer = window.setTimeout(() => {
    qc.invalidateQueries({ queryKey: queryKeys.market.candles(symbol, timeframe) });
  }, 1_500);
  return () => window.clearTimeout(timer);
}

// ── Position / order overlay helpers ─────────────────────────────────────────

type SlTpField = "takeProfit" | "stopLoss";
interface SlTpEntry {
  line: IPriceLine;
  price: number;
  positionId: string;
  field: SlTpField;
  side: string;
  entryPrice: number;
  quantity: number;
}
type SlTpMap = Map<string, SlTpEntry>;
interface OverlayOpts {
  symbol: string;
  colors: ChartColors;
  contractSize: number;
  pnlMode: ChartPreferences["positionPnlMode"];
  pipDigits: number;
}

function clearPriceLines(series: ISeriesApi<"Candlestick">, list: IPriceLine[]): void {
  for (const pl of list) {
    try {
      series.removePriceLine(pl);
    } catch {
      /* ignore */
    }
  }
}

// One SL or TP line for a position, registered in the drag-to-edit map.
function addSlTpLine(
  series: ISeriesApi<"Candlestick">,
  pos: Position,
  field: SlTpField,
  price: number,
  out: IPriceLine[],
  map: SlTpMap,
  opts: OverlayOpts,
): void {
  const isTp = field === "takeProfit";
  const pnlLabel = formatPositionPnlLabel({
    mode: opts.pnlMode,
    side: pos.side,
    entryPrice: pos.entryPrice,
    targetPrice: price,
    quantity: pos.quantity,
    contractSize: opts.contractSize,
    pipDigits: opts.pipDigits,
  });
  const line = series.createPriceLine({
    price,
    color: isTp ? opts.colors.tpLine : opts.colors.slLine,
    lineWidth: 2,
    lineStyle: LineStyle.Dashed,
    axisLabelVisible: true,
    title: `${isTp ? "TP" : "SL"}  ${pnlLabel}`,
  });
  out.push(line);
  map.set(`${pos.id}:${isTp ? "tp" : "sl"}`, {
    line,
    price,
    positionId: pos.id,
    field,
    side: pos.side,
    entryPrice: pos.entryPrice,
    quantity: pos.quantity,
  });
}

function addPositionOverlay(
  series: ISeriesApi<"Candlestick">,
  pos: Position,
  opts: OverlayOpts,
  out: IPriceLine[],
  map: SlTpMap,
): void {
  if (pos.symbolName !== opts.symbol || !Number.isFinite(pos.entryPrice)) return;
  out.push(
    series.createPriceLine({
      price: pos.entryPrice,
      color: pos.side === "LONG" ? opts.colors.positionLong : opts.colors.positionShort,
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      axisLabelVisible: true,
      title: `${pos.side === "LONG" ? "buy" : "sell"} ${pos.quantity.toFixed(2)}`,
    }),
  );
  if (typeof pos.takeProfit === "number" && Number.isFinite(pos.takeProfit)) {
    addSlTpLine(series, pos, "takeProfit", pos.takeProfit, out, map, opts);
  }
  if (typeof pos.stopLoss === "number" && Number.isFinite(pos.stopLoss)) {
    addSlTpLine(series, pos, "stopLoss", pos.stopLoss, out, map, opts);
  }
}

function addOrderOverlay(
  series: ISeriesApi<"Candlestick">,
  ord: Order,
  symbol: string,
  orderColor: string,
  out: IPriceLine[],
): void {
  if (
    ord.symbolName !== symbol ||
    ord.status !== "PENDING" ||
    !Number.isFinite(ord.price as number)
  ) {
    return;
  }
  out.push(
    series.createPriceLine({
      price: ord.price as number,
      color: orderColor,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: `[P] ${ord.side} ${ord.type} ${ord.quantity}`,
    }),
  );
}

// ── Chart interaction handlers ───────────────────────────────────────────────

// Crosshair left the series — restore the legend to the latest live bar exactly
// once so it doesn't stay frozen on the last hovered candle.
function restoreLegendOnLeave(
  restored: Ref<boolean>,
  lastCandle: Ref<CandlestickData<Time> | null>,
  legendVol: Ref<number>,
  setLegend: Dispatch<SetStateAction<OhlcvLegend | null>>,
): void {
  if (!restored.current && lastCandle.current) {
    setLegend(candleToLegend(lastCandle.current, legendVol.current));
  }
  restored.current = true;
}

// ── Replay trade-event marker helpers ────────────────────────────────────────

type ReplayTradeEvent = NonNullable<ChartPanelProps["replayTradeEvents"]>[number];

function entryMarker(ev: ReplayTradeEvent, time: Time): SeriesMarker<Time> {
  const isBuy = ev.side === "BUY";
  return {
    time,
    position: isBuy ? "belowBar" : "aboveBar",
    color: isBuy ? "#2196F3" : "#FF9800",
    shape: isBuy ? "arrowUp" : "arrowDown",
    text: isBuy ? "B" : "S",
  };
}

function exitMarker(ev: ReplayTradeEvent, time: Time): SeriesMarker<Time> {
  const profit = ev.pnl != null && ev.pnl >= 0;
  const text = ev.pnl != null ? `${ev.pnl >= 0 ? "+" : ""}$${Math.abs(ev.pnl).toFixed(0)}` : "Exit";
  return {
    time,
    position: profit ? "aboveBar" : "belowBar",
    color: profit ? "#089981" : "#f23645",
    shape: "circle",
    text,
  };
}

function buildReplayMarker(
  ev: ReplayTradeEvent,
  timeframe: Timeframe,
  alignment: SessionAlignment,
): SeriesMarker<Time> | null {
  const evMs = new Date(ev.timestamp).getTime();
  if (Number.isNaN(evMs)) return null;
  const time = getCandleBucketTime(evMs, timeframe, alignment) as Time;
  if (ev.type === "entry") return entryMarker(ev, time);
  if (ev.type === "exit") return exitMarker(ev, time);
  return {
    time,
    position: "aboveBar",
    color: "#FF1744",
    shape: "square",
    text: ev.ruleCode ?? "Rule",
  };
}

// ── HUD presentational sub-components ────────────────────────────────────────
// Extracted so overlay branching doesn't inflate ChartPanel's cognitive complexity.

/**
 * Tracks the pixel Y-coordinate of `price` AND the live width of the active
 * price scale so the unified TradingView price + countdown badge stays flush
 * and pixel-aligned during ticks, pans, zooms, and window resizes.
 */
function useLastPriceY(
  chartRef: React.RefObject<IChartApi | null>,
  candleSeriesRef: React.RefObject<ISeriesApi<"Candlestick"> | null>,
  containerRef: React.RefObject<HTMLDivElement | null>,
  enabled: boolean,
  price: number | null,
  side: "right" | "left",
  chartEpoch: number,
): { y: number | null; scaleWidth: number } {
  const [metric, setMetric] = useState<{ y: number | null; scaleWidth: number }>({
    y: null,
    scaleWidth: 68,
  });

  useEffect(() => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    if (!chart || !series || !enabled || price == null || !Number.isFinite(price)) return;

    let rafId = 0;
    const measure = () => {
      const coord = series.priceToCoordinate(price);
      const height = containerRef.current?.clientHeight ?? 0;
      let sw = 68;
      try {
        const measured = chart.priceScale(side).width();
        if (Number.isFinite(measured) && measured >= 44) sw = Math.round(measured);
      } catch {
        /* ignore */
      }
      const nextY =
        typeof coord === "number" &&
        Number.isFinite(coord) &&
        coord >= 0 &&
        (height <= 0 || coord <= height - 34)
          ? coord
          : null;
      setMetric((prev) => (prev.y === nextY && prev.scaleWidth === sw ? prev : { y: nextY, scaleWidth: sw }));
    };
    const schedule = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        measure();
      });
    };

    schedule();
    const timeScale = chart.timeScale();
    timeScale.subscribeVisibleLogicalRangeChange(schedule);
    window.addEventListener("resize", schedule);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("resize", schedule);
      try {
        timeScale.unsubscribeVisibleLogicalRangeChange(schedule);
      } catch {
        /* ignore during chart teardown */
      }
    };
  }, [chartRef, candleSeriesRef, containerRef, enabled, price, side, chartEpoch]);

  return enabled && price != null ? metric : { y: null, scaleWidth: metric.scaleWidth };
}

/**
 * Computes live Y-coordinates for active alerts when full alert lines are hidden,
 * powering TradingView-style side-arrow alert markers that expand on hover.
 */
function useHiddenAlertMarkers(
  chartRef: React.RefObject<IChartApi | null>,
  candleSeriesRef: React.RefObject<ISeriesApi<"Candlestick"> | null>,
  containerRef: React.RefObject<HTMLDivElement | null>,
  enabled: boolean,
  alerts: readonly PriceAlertItem[],
  drawings: readonly DrawingLine[],
  selectedSymbol: string,
  chartEpoch: number,
  priceTickKey: number | null,
): { markers: HiddenAlertMarkerItem[]; scaleWidth: number; paneHeight: number } {
  const [state, setState] = useState<{
    markers: HiddenAlertMarkerItem[];
    scaleWidth: number;
    paneHeight: number;
  }>({
    markers: [],
    scaleWidth: 68,
    paneHeight: 0,
  });

  const combined = useMemo(() => {
    if (!enabled) return [];
    const list: Array<Omit<HiddenAlertMarkerItem, "y" | "displayY">> = alerts.map((a) => ({
      id: a.id,
      symbol: a.symbol,
      price: a.targetPrice,
      condition: a.condition,
      note: a.note || undefined,
      enabled: a.enabled,
      source: "hub" as const,
    }));

    // Also include alert-enabled horizontal line/ray drawings not already matched by a Hub alert
    for (const d of drawings) {
      if (!d.alertEnabled || d.hidden) continue;
      if (d.type !== "horizontal" && d.type !== "horizontal-ray") continue;
      if (!Number.isFinite(d.price) || d.price <= 0) continue;
      const dup = list.some((c) => Math.abs(c.price - d.price) < 1e-9);
      if (dup) continue;
      list.push({
        id: `drawing-${d.id}`,
        symbol: selectedSymbol,
        price: d.price,
        condition: "cross",
        note: d.text || undefined,
        enabled: true,
        source: "drawing" as const,
      });
    }
    return list;
  }, [enabled, alerts, drawings, selectedSymbol]);

  useEffect(() => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    if (!chart || !series || !enabled || combined.length === 0) {
      return;
    }

    let rafId = 0;
    const measure = () => {
      const height = containerRef.current?.clientHeight ?? 0;
      let sw = 68;
      try {
        const measured = chart.priceScale("right").width();
        if (Number.isFinite(measured) && measured >= 44) sw = Math.round(measured);
      } catch {
        /* ignore */
      }
      const next: HiddenAlertMarkerItem[] = [];
      for (const item of combined) {
        const coord = series.priceToCoordinate(item.price);
        if (
          typeof coord === "number" &&
          Number.isFinite(coord) &&
          coord >= 10 &&
          (height <= 0 || coord <= height - 30)
        ) {
          next.push({ ...item, y: coord });
        }
      }
      setState({ markers: next, scaleWidth: sw, paneHeight: height });
    };
    const schedule = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        measure();
      });
    };

    schedule();
    const timeScale = chart.timeScale();
    timeScale.subscribeVisibleLogicalRangeChange(schedule);
    window.addEventListener("resize", schedule);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("resize", schedule);
      try {
        timeScale.unsubscribeVisibleLogicalRangeChange(schedule);
      } catch {
        /* ignore */
      }
    };
  }, [chartRef, candleSeriesRef, containerRef, enabled, combined, chartEpoch, priceTickKey]);

  return enabled && combined.length > 0
    ? state
    : { markers: [], scaleWidth: state.scaleWidth, paneHeight: state.paneHeight };
}

// Floating toolbar / settings dialog for the currently selected drawing.
// Extracted so the selection branching doesn't inflate ChartPanel's CC.
function DrawingOverlays({
  drawing,
  selectedCount = 1,
  showSettings,
  currentTf,
  accountEquity,
  symbolContractSize,
  onPatchAll,
  onUpdate,
  onClone,
  onRemove,
  onOpenSettings,
  onCloseSettings,
  onAddAlert,
}: {
  drawing: DrawingLine | null;
  selectedCount?: number;
  showSettings: boolean;
  currentTf: string;
  accountEquity?: number;
  symbolContractSize?: number;
  onPatchAll?: (patch: Partial<DrawingLine>) => void;
  onUpdate: (d: DrawingLine) => void;
  onClone: () => void;
  onRemove: () => void;
  onOpenSettings: () => void;
  onCloseSettings: () => void;
  onAddAlert?: (d: DrawingLine) => void;
}) {
  if (!drawing) return null;
  if (showSettings && selectedCount === 1) {
    return (
      <DrawingSettingsDialog
        drawing={drawing}
        currentTf={currentTf}
        accountEquity={accountEquity}
        symbolContractSize={symbolContractSize}
        onUpdate={onUpdate}
        onRemove={onRemove}
        onClose={onCloseSettings}
      />
    );
  }
  return (
    <DrawingFloatingToolbar
      drawing={drawing}
      selectedCount={selectedCount}
      onPatchAll={onPatchAll}
      onUpdate={onUpdate}
      onClone={onClone}
      onRemove={onRemove}
      onOpenSettings={onOpenSettings}
      onAddAlert={onAddAlert}
    />
  );
}

// Object-tree toggle button + panel. Extracted so the open/close branching
// doesn't inflate ChartPanel's cognitive complexity.
function ObjectTreeOverlay({
  drawings,
  selectedIds,
  pipDigits,
  currentTf,
  activeIndicators,
  onToggleIndicator,
  lockAllDrawings,
  onToggleLockAllDrawings,
  hideAllDrawings,
  onToggleHideAllDrawings,
  onClearDrawings,
  open,
  onToggle,
  onSelect,
  onUpdate,
  onRemove,
  onReorder,
}: {
  drawings: DrawingLine[];
  selectedIds: string[];
  pipDigits: number;
  currentTf: string;
  activeIndicators?: IndicatorType[];
  onToggleIndicator?: (type: IndicatorType) => void;
  lockAllDrawings?: boolean;
  onToggleLockAllDrawings?: () => void;
  hideAllDrawings?: boolean;
  onToggleHideAllDrawings?: () => void;
  onClearDrawings?: () => void;
  open: boolean;
  onToggle: () => void;
  onSelect: (d: DrawingLine) => void;
  onUpdate: (d: DrawingLine) => void;
  onRemove: (id: string) => void;
  onReorder: (d: DrawingLine, dir: "front" | "back") => void;
}) {
  if (!open && drawings.length === 0 && (activeIndicators?.length ?? 0) === 0) return null;
  return (
    <>
      <button
        type="button"
        title="Object tree (drawings & indicators)"
        onClick={onToggle}
        className={cn(
          "absolute bottom-7 left-[106px] max-sm:left-14 z-10 p-1.5 rounded-md border border-border bg-card/90 shadow",
          open ? "text-primary" : "text-muted-foreground hover:text-foreground",
        )}
      >
        <ListTree className="h-3.5 w-3.5" />
      </button>
      {open && (
        <ObjectTreePanel
          drawings={drawings}
          selectedIds={selectedIds}
          pipDigits={pipDigits}
          currentTf={currentTf}
          activeIndicators={activeIndicators}
          onToggleIndicator={onToggleIndicator}
          lockAllDrawings={lockAllDrawings}
          onToggleLockAllDrawings={onToggleLockAllDrawings}
          hideAllDrawings={hideAllDrawings}
          onToggleHideAllDrawings={onToggleHideAllDrawings}
          onClearDrawings={onClearDrawings}
          onSelect={onSelect}
          onUpdate={onUpdate}
          onRemove={onRemove}
          onReorder={onReorder}
          onClose={onToggle}
        />
      )}
    </>
  );
}

// ═══════════════════════════════════════════════════════════
// CHART PANEL (lightweight-charts)
// ═══════════════════════════════════════════════════════════

export function ChartPanel({
  candles,
  selectedSymbol,
  timeframe,
  isDark,
  activeIndicators,
  drawingTool,
  drawings,
  onAddDrawing,
  onUpdateDrawing,
  onRemoveDrawing,
  onDrawingComplete,
  onDrawingToolSelect,
  onUndoDrawing,
  onRedoDrawing,
  magnetMode = "none",
  stayInDrawingMode = false,
  positions,
  orders,
  tick,
  liveCandle,
  pipDigits,
  symbolInfo,
  onModifyPosition,
  replayTradeEvents,
  activePlugins = [],
  onTogglePlugin,
  accountEquity = 0,
  accountId,
  onQuickOrder,
  onClearDrawings,
  onClearIndicators,
  isReplaying = false,
  barReplayArmed = false,
  onBarReplayPick,
  hasTrading = true,
  onToggleIndicator,
  onOpenCreateAlert,
  isActivePane = true,
  showBranding = true,
  onCrosshairTime,
  onVisibleTimeRange,
  isSyncSource = false,
  enableLineAlerts,
  registerSyncHandle,
}: ChartPanelProps) {
  const queryClient = useQueryClient();
  const lastGapRefetchAtRef = useRef<number>(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);

  // Scroll-triggered historical extension — older bars prepended as the user
  // scrolls left past what the initial deep-fetch already loaded.
  const [historicalExtra, setHistoricalExtra] = useState<{ view: string; bars: Candle[] }>({
    view: `${selectedSymbol}:${timeframe}`,
    bars: [],
  });
  const loadMoreRef = useRef<LoadMoreState>({
    loading: false,
    noMoreData: false,
    lastFetchedBeforeMs: 0,
    fetchFromMs: 0,
    emptyWindows: 0,
  });
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const priceLineRef = useRef<IPriceLine[]>([]);
  const drawingManagerRef = useRef<DrawingToolsManager | null>(null);
  // Current timeframe mirrored in a ref so the persistent chart's history
  // loader always fetches the active TF (the chart is no longer recreated on
  // TF change — see the TF-change effect below).
  const timeframeRef = useRef(timeframe);
  const chartPluginsRef = useRef<ISeriesPrimitive<Time>[]>([]);
  const bidLineRef = useRef<IPriceLine | null>(null);
  const askLineRef = useRef<IPriceLine | null>(null);
  const midLineRef = useRef<IPriceLine | null>(null);

  // ── Refs for smooth real-time streaming ────────────────
  const lastCandleRef = useRef<CandlestickData<Time> | null>(null);
  const lastLoadKeyRef = useRef<string>("");
  const latestLiveCandleRef = useRef<{
    key: string;
    candle: typeof liveCandle | undefined;
  }>({ key: "", candle: undefined });
  // Authoritative server candle timestamp, normalised to unix MILLISECONDS —
  // used to ignore ticks that pre-date the latest server CandleUpdate.
  const liveCandleTsRef = useRef<number>(0);
  // Wall-clock ms + bucket timestamp of the last server CandleUpdate so ticks
  // don't double-paint the same candle within 1500ms of an authoritative update.
  const lastServerCandleWallMsRef = useRef<number>(0);
  const lastServerCandleBucketRef = useRef<number>(0);
  // Heikin-Ashi and prev-close tracking refs for seamless live candle styling.
  const prevHaBarRef = useRef<CandlestickData<Time> | null>(null);
  const lastHaBarRef = useRef<CandlestickData<Time> | null>(null);
  const prevCloseForColorRef = useRef<number | null>(null);
  // Track previous bar count & oldest bar time so prepending historicalExtra
  // shifts the visible logical range without jumping the viewport.
  const prevSeriesMetaRef = useRef<{ loadKey: string; len: number; firstTime: number }>({
    loadKey: "",
    len: 0,
    firstTime: 0,
  });
  // Last known volume — needed to keep the volume bar coloured during tick
  // smoothing without overwriting the value with 0.
  const legendVolRef = useRef<number>(0);

  // ── SL/TP drag-to-edit state ──
  const slTpLinesRef = useRef<SlTpMap>(new Map());

  // Increments every time the chart instance is (re)created. Hooks that bind
  // DOM/series listeners (SL/TP drag, challenge levels) depend on this so they
  // re-bind against the live chart — without it they'd capture null refs on
  // mount (the create-effect runs after them) and never attach.
  const [chartEpoch, setChartEpoch] = useState(0);

  // ── Split-screen sync (crosshair / time) ──
  // Callbacks go through refs so the chart-create effect never re-runs
  // for sync wiring. Applying a remote crosshair/range suppresses our
  // own emit briefly so panes can't echo each other into a loop.
  const onCrosshairTimeRef = useRef(onCrosshairTime);
  const onVisibleTimeRangeRef = useRef(onVisibleTimeRange);
  const isSyncSourceRef = useRef(isSyncSource);
  const suppressSyncEmitUntilRef = useRef(0);
  useEffect(() => {
    onCrosshairTimeRef.current = onCrosshairTime;
    onVisibleTimeRangeRef.current = onVisibleTimeRange;
    isSyncSourceRef.current = isSyncSource;
  }, [onCrosshairTime, onVisibleTimeRange, isSyncSource]);
  useEffect(() => {
    if (!registerSyncHandle) return;
    registerSyncHandle({
      setCrosshair: (timeSec) => {
        const chart = chartRef.current;
        const series = candleSeriesRef.current;
        if (!chart || !series) return;
        suppressSyncEmitUntilRef.current = Date.now() + 120;
        if (timeSec == null) {
          chart.clearCrosshairPosition();
          return;
        }
        // Price anchor: close of the bar at/just before the synced time,
        // so the horizontal line sits on this pane's own candle.
        const data = series.data() as CandlestickData<Time>[];
        let price: number | null = null;
        for (let i = data.length - 1; i >= 0; i--) {
          if ((data[i]!.time as number) <= timeSec) {
            price = data[i]!.close;
            break;
          }
        }
        if (price == null) {
          chart.clearCrosshairPosition();
          return;
        }
        chart.setCrosshairPosition(price, timeSec as Time, series);
      },
      setVisibleTimeRange: (from, to) => {
        const chart = chartRef.current;
        if (!chart) return;
        suppressSyncEmitUntilRef.current = Date.now() + 250;
        try {
          chart.timeScale().setVisibleRange({ from: from as Time, to: to as Time });
        } catch {
          /* range outside loaded data on this timeframe: ignore */
        }
      },
    });
    return () => registerSyncHandle(null);
  }, [registerSyncHandle, chartEpoch]);

  // OHLCV legend state
  const [legend, setLegend] = useState<OhlcvLegend | null>(null);
  // Candle countdown state: session-aligned time to the forming bar's
  // close for every timeframe (W/M show the period close as "Xd H:MM").
  // Empty while the market is closed or replaying — there is no forming
  // bar to count to, and the banner already carries the opens-in time.
  const [countdown, setCountdown] = useState("");
  const countdownText = countdown;
  // True once the legend has been restored to the latest bar after the crosshair
  // left the series — prevents re-setting (and re-rendering) on every off-series
  // mouse move while the cursor sits outside the plotted data.
  const legendRestoredRef = useRef(true);

  const chartPrefs = useChartPreferences();
  const feedStatus = useSyncExternalStore(subscribeHubFeedStatus, getHubFeedStatus);
  const marketStatus =
    feedStatus.feedSource === "live" ||
    feedStatus.feedSource === "exness-mt5" ||
    feedStatus.feedSource === "ctrader"
      ? "live"
      : feedStatus.feedSource === "simulated"
        ? "demo"
        : "offline";
  const { requireAuth } = useAuthGate();
  // Theme palette with the user's Chart Settings color overrides applied.
  // Everything downstream (chart options, bid/ask lines, position overlays,
  // volume bars) reads from this merged object.
  const colors = useMemo(
    () => mergeChartColors(isDark ? CHART_COLORS.dark : CHART_COLORS.light, chartPrefs),
    [isDark, chartPrefs],
  );

  // Scroll-loaded history is tagged with the view it belongs to, so a symbol
  // or timeframe change drops it during render rather than from a reset effect
  // — stale out-of-range candles can never be mixed into the new view, not even
  // for one frame. The imperative loader state is reset in the same effect that
  // rebuilds the loader (below).
  useEffect(() => {
    // Async so the mutation happens after commit rather than in the body.
    const id = setTimeout(() => {
      loadMoreRef.current = {
        loading: false,
        noMoreData: false,
        lastFetchedBeforeMs: 0,
        fetchFromMs: 0,
        emptyWindows: 0,
      };
      lastGapRefetchAtRef.current = 0;
    }, 0);
    return () => clearTimeout(id);
  }, [selectedSymbol, timeframe]);

  // ── Drawing selection (floating toolbar / settings dialog / object tree) ──
  const [selectedDrawingIds, setSelectedDrawingIds] = useState<string[]>([]);
  const [showDrawingSettings, setShowDrawingSettings] = useState(false);
  const [showObjectTree, setShowObjectTree] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ id: string; x: number; y: number } | null>(null);

  // Magnet cycling from the left rail (none → weak → strong), persisted with
  // the rest of the chart preferences.
  const onCycleMagnet = useCallback(() => {
    const order: MagnetMode[] = ["none", "weak", "strong"];
    const next = order[(order.indexOf(magnetMode) + 1) % order.length] ?? "none";
    updateChartPreferences({ magnetMode: next, drawingMagnet: next !== "none" });
  }, [magnetMode]);

  // ── Chart-wide context menu + settings dialog ──
  // When a right-click lands on a drawing the DrawingToolsManager opens the
  // drawing menu and sets this flag synchronously (native listeners fire before
  // React's delegated onContextMenu), so the chart menu stays closed.
  const drawingMenuOpenedRef = useRef(false);
  const [chartMenu, setChartMenu] = useState<{ x: number; y: number; price: number | null } | null>(
    null,
  );
  const [priceScaleMenu, setPriceScaleMenu] = useState<{ x: number; y: number } | null>(null);
  const [showChartSettings, setShowChartSettings] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTabId | undefined>(undefined);
  const openSettingsAt = useCallback(
    (tab?: SettingsTabId) => {
      requireAuth("Sign up to customize your chart", () => {
        setSettingsInitialTab(tab);
        setShowChartSettings(true);
      });
    },
    [requireAuth],
  );
  const openChartSettings = useCallback(() => openSettingsAt(undefined), [openSettingsAt]);
  const [hiddenIndicators, setHiddenIndicators] = useState<Set<string>>(() => new Set());
  const [indicatorSettingsTarget, setIndicatorSettingsTarget] =
    useState<IndicatorSettingsTarget | null>(null);
  // All currently selected drawings (supports TradingView Cmd/Ctrl+drag marquee multi-select).
  const selectedDrawings = useMemo(
    () =>
      selectedDrawingIds.length > 0
        ? drawings.filter((d) => selectedDrawingIds.includes(d.id))
        : [],
    [drawings, selectedDrawingIds],
  );
  const primarySelectedDrawing = selectedDrawings[0] ?? null;
  const selectedDrawing = selectedDrawings.length === 1 ? primarySelectedDrawing : null;

  // Drawings actually shown on this chart: respects global hideAll/lockAll,
  // per-drawing hidden flag, and timeframe visibility scope.
  const visibleDrawings = useMemo(() => {
    if (chartPrefs.hideAllDrawings) return [];
    return drawings
      .filter((d) => !d.hidden && isDrawingVisibleOnTf(d, timeframe))
      .map((d) => (chartPrefs.lockAllDrawings ? { ...d, locked: true } : d));
  }, [drawings, timeframe, chartPrefs.hideAllDrawings, chartPrefs.lockAllDrawings]);

  // TradingView-style "+" quick-action button along the right price axis.
  // It glides with the pointer (single pointer source, rAF-coalesced —
  // see handleChartWrapperPointerMove) and freezes only while its popover
  // menu is open. It must NOT freeze on button hover: that made the tag
  // stick under the pointer, then jump a button-height on exit.
  const [axisQuickAdd, setAxisQuickAdd] = useState<{
    y: number;
    price: number;
    scaleWidth: number;
  } | null>(null);
  const [axisMenuOpen, setAxisMenuOpen] = useState(false);
  const axisMenuOpenRef = useRef(false);
  useEffect(() => {
    axisMenuOpenRef.current = axisMenuOpen;
  }, [axisMenuOpen]);
  // Latest pointer sample awaiting the next animation frame.
  const axisTagPendingRef = useRef<{ y: number; price: number; scaleWidth: number } | null>(null);
  const axisTagRafRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (axisTagRafRef.current != null) cancelAnimationFrame(axisTagRafRef.current);
    },
    [],
  );

  // Stable refs so the chart-create effect doesn't re-run on every parent render
  // when these props are unstable (e.g. inline onAddDrawing).
  const drawingToolRef = useRef(drawingTool);
  const drawingsRef = useRef(visibleDrawings);
  const magnetRef = useRef(magnetMode);
  const stayInModeRef = useRef(stayInDrawingMode);
  const accountEquityRef = useRef(accountEquity);
  const symbolInfoRef = useRef(symbolInfo);
  const tickTimestampRef = useRef<number | null>(null);
  const styleDefaultsRef = useRef(getStyleDefaults());
  const onAddDrawingRef = useRef(onAddDrawing);
  const onUpdateDrawingRef = useRef(onUpdateDrawing);
  const onRemoveDrawingRef = useRef(onRemoveDrawing);
  const onDrawingCompleteRef = useRef(onDrawingComplete);
  const onDrawingToolSelectRef = useRef(onDrawingToolSelect);
  const onUndoDrawingRef = useRef(onUndoDrawing);
  const onRedoDrawingRef = useRef(onRedoDrawing);
  useEffect(() => {
    drawingToolRef.current = drawingTool;
    drawingManagerRef.current?.setTool(drawingTool);
  }, [drawingTool]);
  useEffect(() => {
    drawingsRef.current = visibleDrawings;
    drawingManagerRef.current?.setDrawings(visibleDrawings);
  }, [visibleDrawings]);
  useEffect(() => {
    magnetRef.current = magnetMode;
    drawingManagerRef.current?.setMagnetMode(magnetMode);
  }, [magnetMode]);
  useEffect(() => {
    accountEquityRef.current = accountEquity;
    drawingManagerRef.current?.setAccountEquity(accountEquity);
  }, [accountEquity]);
  useEffect(() => {
    tickTimestampRef.current = tick ? toUnixMs(tick.timestamp) : null;
  }, [tick]);
  useEffect(() => {
    symbolInfoRef.current = symbolInfo;
    drawingManagerRef.current?.setContractSize(symbolInfo?.contractSize ?? 0);
  }, [symbolInfo]);
  useEffect(() => {
    // Label masks must match the canvas behind the text.
    drawingManagerRef.current?.setBackground(colors.background);
  }, [colors.background]);
  useEffect(() => {
    const refresh = () => {
      styleDefaultsRef.current = getStyleDefaults();
      drawingManagerRef.current?.setStyleDefaults(styleDefaultsRef.current);
    };
    window.addEventListener(DRAWING_STYLES_EVENT, refresh);
    return () => window.removeEventListener(DRAWING_STYLES_EVENT, refresh);
  }, []);
  useEffect(() => {
    stayInModeRef.current = stayInDrawingMode;
    drawingManagerRef.current?.setStayInDrawingMode(stayInDrawingMode);
  }, [stayInDrawingMode]);
  useEffect(() => {
    onAddDrawingRef.current = onAddDrawing;
    onUpdateDrawingRef.current = onUpdateDrawing;
    onRemoveDrawingRef.current = onRemoveDrawing;
    onDrawingCompleteRef.current = onDrawingComplete;
    onDrawingToolSelectRef.current = onDrawingToolSelect;
    onUndoDrawingRef.current = onUndoDrawing;
    onRedoDrawingRef.current = onRedoDrawing;
  });

  // Apply a style/lock/hide patch to every selected drawing at once (multi-select toolbar).
  const handleBulkPatchDrawings = useCallback(
    (patch: Partial<DrawingLine>) => {
      if (!onUpdateDrawing) return;
      for (const d of selectedDrawings) {
        onUpdateDrawing({ ...d, ...patch });
      }
    },
    [selectedDrawings, onUpdateDrawing],
  );

  // Clone all selected drawings, offset 5 bars right so copies are visible.
  const handleCloneDrawing = useCallback(() => {
    if (selectedDrawings.length === 0) return;
    const offsetSec = ((timeframeMs(timeframe)) / 1000) * 5;
    for (const d of selectedDrawings) {
      onAddDrawing({
        ...d,
        id: crypto.randomUUID(),
        time: d.time != null ? d.time + offsetSec : undefined,
        time2: d.time2 != null ? d.time2 + offsetSec : undefined,
        time3: d.time3 != null ? d.time3 + offsetSec : undefined,
      });
    }
  }, [selectedDrawings, timeframe, onAddDrawing]);

  const handleRemoveSelectedDrawings = useCallback(() => {
    if (!onRemoveDrawing || selectedDrawings.length === 0) return;
    for (const d of selectedDrawings) {
      onRemoveDrawing(d.id);
    }
    setSelectedDrawingIds([]);
  }, [selectedDrawings, onRemoveDrawing]);

  // Z-order: bring to front = above the current max, send to back = below min.
  const handleReorderDrawing = useCallback(
    (d: DrawingLine, dir: "front" | "back") => {
      const zs = drawings.map((x) => x.zIndex ?? 0);
      const zIndex = dir === "front" ? Math.max(...zs, 0) + 1 : Math.min(...zs, 0) - 1;
      onUpdateDrawing?.({ ...d, zIndex });
    },
    [drawings, onUpdateDrawing],
  );

  // Object-tree row click → select on the chart (no-op for drawings that are
  // hidden or scoped off this timeframe, since the manager doesn't know them).
  const handleObjectTreeSelect = useCallback((d: DrawingLine) => {
    drawingManagerRef.current?.setSelection([d.id]);
  }, []);

  // ── Extracted hooks ────────────────────────────────────────
  // Merge scroll-loaded historical extension (older) with the live data (newer).
  // useChartData deduplicates by timestamp, so overlap is safe.
  const allCandles = useMemo(() => {
    // Bars loaded for a different symbol/timeframe are discarded during render,
    // so a view switch can never mix stale out-of-range candles into the chart.
    const extra =
      historicalExtra.view === `${selectedSymbol}:${timeframe}` ? historicalExtra.bars : [];
    return extra.length === 0 ? candles : [...extra, ...candles];
  }, [historicalExtra, candles, selectedSymbol, timeframe]);
  const effectiveDigits = chartPrefs.pricePrecision >= 0 ? chartPrefs.pricePrecision : pipDigits;
  const { chartData: rawChartData, volumeData } = useChartData(allCandles, colors);
  const sessionAlignment = useMemo(
    () =>
      detectSeriesAlignment(
        rawChartData,
        timeframe,
        getHubFeedStatus().sessionAlignment ?? "utc",
      ),
    [rawChartData, timeframe],
  );
  // Position-tool live tracking feed: this pane's candles (replay already
  // slices them to the cursor and drops the tick) + the live/last price.
  // The primitive rAF-coalesces repaints and skips work with no position
  // on the pane; derived state only, drawings are never mutated.
  const posCandles = useMemo(
    () =>
      rawChartData.map((c) => ({
        time: c.time as number,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      })),
    [rawChartData],
  );
  useEffect(() => {
    const liveBar = liveCandle
      ? {
          time: toUnixSeconds(liveCandle.timestamp),
          open: liveCandle.open,
          high: liveCandle.high,
          low: liveCandle.low,
          close: liveCandle.close,
        }
      : null;
    const tickSec = tick ? toUnixSeconds(tick.timestamp) : null;
    const liveTime = tickSec ?? (liveBar ? liveBar.time : null);
    const staleAfterSec = Math.max(90, (timeframeMs(timeframe) / 1000) * 2);
    const fresh =
      liveTime != null && Date.now() / 1000 - liveTime <= staleAfterSec;
    drawingManagerRef.current?.setPositionMarketData({
      candles: isReplaying ? posCandles : mergeLiveCandle(posCandles, liveBar),
      livePrice:
        tick?.bid ?? liveCandle?.close ?? posCandles[posCandles.length - 1]?.close ?? null,
      liveTime,
      mode: isReplaying ? "replay" : fresh ? "live" : "closed",
      cutoffTime: isReplaying
        ? (posCandles[posCandles.length - 1]?.time ?? null)
        : null,
    });
  }, [posCandles, tick, liveCandle, isReplaying, timeframe, chartEpoch]);
  const volumeValues = useMemo(() => volumeData.map((v) => v.value), [volumeData]);
  const styledChartData = useMemo(
    () =>
      transformCandlesForStyle(rawChartData, chartPrefs.chartStyle, {
        upColor: colors.up,
        downColor: colors.down,
        borderUpColor: chartPrefs.candleBorderUpColor || colors.up,
        borderDownColor: chartPrefs.candleBorderDownColor || colors.down,
        wickUpColor: chartPrefs.candleWickUpColor || colors.up,
        wickDownColor: chartPrefs.candleWickDownColor || colors.down,
        hollowBg: colors.background,
        colorBarsByPrevClose: chartPrefs.colorBarsByPrevClose,
        candleOpacity: chartPrefs.candleOpacity,
        volumes: chartPrefs.chartStyle === "volume-candles" ? volumeValues : undefined,
      }),
    [
      rawChartData,
      chartPrefs.chartStyle,
      colors.up,
      colors.down,
      colors.background,
      chartPrefs.candleBorderUpColor,
      chartPrefs.candleBorderDownColor,
      chartPrefs.candleWickUpColor,
      chartPrefs.candleWickDownColor,
      chartPrefs.colorBarsByPrevClose,
      chartPrefs.candleOpacity,
      volumeValues,
    ],
  );
  // Plain OHLC series (no per-bar color overrides) for indicators, custom scripts,
  // alternate chart styles, price reference lines, and news overlay so tweaking
  // colors/opacity never triggers unnecessary recomputation.
  const chartData = rawChartData;

  const {
    newsConfig,
    setNewsConfig,
    showNewsConfigDialog,
    setShowNewsConfigDialog,
    newsPopup,
    setNewsPopup,
  } = useNewsOverlay(containerRef, chartRef, selectedSymbol, isDark, chartData);

  const dragPrice = useSlTpDrag(
    containerRef,
    chartRef,
    candleSeriesRef,
    slTpLinesRef,
    drawingTool,
    onModifyPosition,
    effectiveDigits,
    symbolInfo,
    chartEpoch,
    chartPrefs.enableSlTpDrag,
  );

  // ── Challenge-aware rule levels (daily loss / max DD / profit target) ──
  const challengeFlags = useMemo(
    () => ({
      enabled: chartPrefs.challengeOverlay && !!accountId && !isHyperliquidMode(),
      dailyLoss: chartPrefs.challengeDailyLossLine,
      maxDrawdown: chartPrefs.challengeMaxDrawdownLine,
      profitTarget: chartPrefs.challengeProfitTargetLine,
    }),
    [
      chartPrefs.challengeOverlay,
      chartPrefs.challengeDailyLossLine,
      chartPrefs.challengeMaxDrawdownLine,
      chartPrefs.challengeProfitTargetLine,
      accountId,
    ],
  );
  useChallengeLevels({
    accountId,
    selectedSymbol,
    positions,
    tick,
    contractSize: symbolInfo?.contractSize || 100000,
    accountEquity,
    candleSeriesRef,
    flags: challengeFlags,
    chartEpoch,
  });

  // ── Chart context-menu actions ──
  const handleChartContextMenu = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (drawingMenuOpenedRef.current) {
      drawingMenuOpenedRef.current = false;
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const distFromRight = rect.right - e.clientX;
    // Right-clicking directly on the right price scale opens the Price Scale menu.
    if (distFromRight >= 0 && distFromRight <= 82) {
      setChartMenu(null);
      setPriceScaleMenu({ x: e.clientX, y: e.clientY });
      return;
    }
    const raw = candleSeriesRef.current?.coordinateToPrice(e.clientY - rect.top);
    const price = typeof raw === "number" && Number.isFinite(raw) ? raw : null;
    setPriceScaleMenu(null);
    setChartMenu({ x: e.clientX, y: e.clientY, price });
  }, []);

  const handleResetView = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.timeScale().resetTimeScale();
    chart.priceScale("right").applyOptions({ autoScale: true });
    chart.priceScale("left").applyOptions({ autoScale: true });
    chart.timeScale().scrollToRealTime();
  }, []);

  // Navigation buttons (Canvas > Navigation): scroll by bars / zoom bar spacing.
  const handleNavScrollBars = useCallback((bars: number) => {
    const ts = chartRef.current?.timeScale();
    if (!ts) return;
    const range = ts.getVisibleLogicalRange();
    if (!range) return;
    ts.setVisibleLogicalRange({ from: range.from + bars, to: range.to + bars });
  }, []);
  const handleNavZoom = useCallback((factor: number) => {
    const ts = chartRef.current?.timeScale();
    if (!ts) return;
    const range = ts.getVisibleLogicalRange();
    if (!range) return;
    const center = (range.from + range.to) / 2;
    const half = Math.max(5, ((range.to - range.from) / 2) * (1 / factor));
    ts.setVisibleLogicalRange({ from: center - half, to: center + half });
  }, []);

  const handleSelectDateRange = useCallback(
    (range: QuickDateRange) => {
      const chart = chartRef.current;
      if (!chart || chartData.length === 0) return;
      if (range === "All") {
        chart.timeScale().fitContent();
        return;
      }
      const lastBar = chartData[chartData.length - 1];
      if (!lastBar) return;
      const to = lastBar.time as number;
      const day = 86_400;
      let from = to - day;
      if (range === "1D") from = to - day;
      else if (range === "5D") from = to - 5 * day;
      else if (range === "1M") from = to - 30 * day;
      else if (range === "3M") from = to - 90 * day;
      else if (range === "6M") from = to - 180 * day;
      else if (range === "1Y") from = to - 365 * day;
      else if (range === "YTD") {
        const y = new Date(to * 1000).getUTCFullYear();
        from = Math.floor(Date.UTC(y, 0, 1) / 1000);
      }
      const firstTime = chartData[0]!.time as number;
      const clampedFrom = Math.max(firstTime, from);
      try {
        if (clampedFrom < to) {
          chart.timeScale().setVisibleRange({ from: clampedFrom as Time, to: to as Time });
        } else {
          chart.timeScale().fitContent();
        }
      } catch {
        chart.timeScale().fitContent();
      }
    },
    [chartData],
  );

  const handleCopyPrice = useCallback(
    (price: number) => {
      const text = price.toFixed(effectiveDigits);
      void navigator.clipboard
        ?.writeText(text)
        .then(() => toast.success("Copied", text))
        .catch(() => toast.error("Copy failed", "Clipboard unavailable"));
    },
    [effectiveDigits],
  );

  const handleAddAlert = useCallback(
    (price: number) => {
      if (onOpenCreateAlert) {
        onOpenCreateAlert(price);
        return;
      }
      const rounded = roundToTick(price, symbolInfo?.tickSize ?? 0, effectiveDigits);
      onAddDrawing({
        id: crypto.randomUUID(),
        type: "horizontal",
        price: rounded,
        color: "#f0b90b",
        alertEnabled: true,
        createdTf: timeframe,
      });
      toast.info("Alert set", `${selectedSymbol} at ${rounded}`);
    },
    [onOpenCreateAlert, onAddDrawing, effectiveDigits, timeframe, selectedSymbol, symbolInfo?.tickSize],
  );

  const handleDrawHorizontalLine = useCallback(
    (price: number) => {
      const rounded = roundToTick(price, symbolInfo?.tickSize ?? 0, effectiveDigits);
      const defaults = getStyleDefaults().horizontal;
      onAddDrawing({
        id: crypto.randomUUID(),
        type: "horizontal",
        price: rounded,
        color: defaults?.color ?? "#2962ff",
        opacity: defaults?.opacity,
        width: defaults?.width ?? 2,
        lineStyle: defaults?.lineStyle ?? "solid",
        createdTf: timeframe,
      });
      toast.info("Horizontal line", `${selectedSymbol} @ ${rounded.toFixed(effectiveDigits)}`);
    },
    [onAddDrawing, effectiveDigits, timeframe, selectedSymbol, symbolInfo?.tickSize],
  );

  const handleDrawHorizontalAlertLine = useCallback(
    (price: number) => {
      const rounded = roundToTick(price, symbolInfo?.tickSize ?? 0, effectiveDigits);
      onAddDrawing({
        id: crypto.randomUUID(),
        type: "horizontal",
        price: rounded,
        color: "#f0b90b",
        lineStyle: "dashed",
        alertEnabled: true,
        createdTf: timeframe,
      });
      toast.info("Alert line set", `${selectedSymbol} @ ${rounded.toFixed(effectiveDigits)}`);
    },
    [onAddDrawing, effectiveDigits, timeframe, selectedSymbol, symbolInfo?.tickSize],
  );

  const handleToggleIndicatorVisibility = useCallback(
    (id: string) => {
      if (chartPrefs.hideAllIndicators) {
        updateChartPreferences({ hideAllIndicators: false });
      }
      setHiddenIndicators((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [chartPrefs.hideAllIndicators],
  );

  const handleToggleFavoriteTool = useCallback(
    (tool: DrawingTool) => {
      requireAuth("Sign up to save favorite tools", () => {
      const current = chartPrefs.favoriteDrawingTools;
      const exists = current.includes(tool);
      const next = exists ? current.filter((t) => t !== tool) : [...current, tool];
      updateChartPreferences({
        favoriteDrawingTools: next,
        ...(exists ? {} : { showFavoritesToolbar: true }),
      });
      });
    },
    [chartPrefs.favoriteDrawingTools, requireAuth],
  );

  const { activeBuiltInSubPanes, readIndicatorValues } = useIndicators(
    chartRef,
    candleSeriesRef,
    chartData,
    activeIndicators,
    isDark,
    volumeData,
    chartEpoch,
    hiddenIndicators,
    chartPrefs.hideAllIndicators,
    chartPrefs.showIndicatorPriceLabels,
  );
  const { activeCustomSubPanes, resultsByScriptId, enabledScripts } = useCustomIndicators({
    chartRef,
    candleSeriesRef,
    chartData,
    volumeData,
    timeframe,
    selectedSymbol,
    timezone: chartPrefs.timezone,
    chartEpoch,
    activeBuiltInSubPanes,
    showVolume: chartPrefs.showVolume,
    hiddenIndicators,
    hideAllIndicators: chartPrefs.hideAllIndicators,
    showPriceLabels: chartPrefs.showIndicatorPriceLabels,
  });

  const handleOpenIndicatorSettings = useCallback(
    (id: string) => {
      if (id.startsWith("custom:")) {
        const scriptId = id.slice("custom:".length);
        const script = enabledScripts.find((s) => s.id === scriptId);
        if (!script) return;
        const declaredInputs = resultsByScriptId[scriptId]?.declaredInputs ?? [];
        setIndicatorSettingsTarget({ kind: "custom", script, declaredInputs });
        return;
      }
      setIndicatorSettingsTarget({ kind: "builtin", type: id as IndicatorType });
    },
    [enabledScripts, resultsByScriptId],
  );

  const handleRemoveStatusIndicator = useCallback(
    (id: string) => {
      if (id.startsWith("custom:")) {
        const scriptId = id.slice("custom:".length);
        toggleCustomScript(scriptId, false);
        return;
      }
      onToggleIndicator?.(id as IndicatorType);
    },
    [onToggleIndicator],
  );

  const handleDrawingAlert = useCallback(
    (d: DrawingLine) => {
      if (d.alertEnabled) {
        onUpdateDrawing?.({ ...d, alertEnabled: false });
        toast.info("Alert removed", `Removed line alert on ${selectedSymbol}`);
        return;
      }
      onUpdateDrawing?.({ ...d, alertEnabled: true });
      const refPrice = d.type === "horizontal" ? d.price : (d.price2 ?? d.price);
      if (onOpenCreateAlert && Number.isFinite(refPrice) && refPrice > 0) {
        onOpenCreateAlert(refPrice);
      } else {
        toast.success(
          "Line alert enabled",
          `${selectedSymbol} will alert when price crosses this ${d.type}`,
        );
      }
    },
    [onUpdateDrawing, onOpenCreateAlert, selectedSymbol],
  );
  const allSubPanes = useMemo(
    () => [...activeBuiltInSubPanes, ...activeCustomSubPanes],
    [activeBuiltInSubPanes, activeCustomSubPanes],
  );

  const alertOverlayPrefs = useMemo(
    () => ({
      visible: chartPrefs.showAlertLines,
      color: chartPrefs.colorAlertLine,
      style: chartPrefs.alertLineStyle,
      onlyActive: chartPrefs.alertOnlyActiveLines,
    }),
    [
      chartPrefs.showAlertLines,
      chartPrefs.colorAlertLine,
      chartPrefs.alertLineStyle,
      chartPrefs.alertOnlyActiveLines,
    ],
  );
  const activeSymbolAlerts = useChartAlertsOverlay(
    candleSeriesRef,
    selectedSymbol,
    effectiveDigits,
    chartEpoch,
    alertOverlayPrefs,
  );

  const priceRefLineOpts = useMemo(
    () => ({
      showHighLow: chartPrefs.showHighLowLines,
      showPrevDayClose: chartPrefs.showPrevDayCloseLine,
      prevDayCloseColor: chartPrefs.colorPrevDayCloseLine,
      pipDigits: effectiveDigits,
      chartEpoch,
    }),
    [
      chartPrefs.showHighLowLines,
      chartPrefs.showPrevDayCloseLine,
      chartPrefs.colorPrevDayCloseLine,
      effectiveDigits,
      chartEpoch,
    ],
  );
  usePriceReferenceLines(chartRef, candleSeriesRef, chartData, priceRefLineOpts);

  const syncAltLiveBar = useAlternateChartSeries(
    chartRef,
    candleSeriesRef,
    chartPrefs.chartStyle,
    chartData,
    colors,
    effectiveDigits,
    chartEpoch,
    chartPrefs.lineSeriesColor,
  );

  // Live indicator readouts for ChartStatusLine (latest bar by default, updated
  // to crosshair bar values during hover).
  const [statusIndicators, setStatusIndicators] = useState<IndicatorReadout[]>([]);
  const readIndicatorValuesRef = useRef(readIndicatorValues);
  useEffect(() => {
    readIndicatorValuesRef.current = readIndicatorValues;
  }, [readIndicatorValues]);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const next = readIndicatorValues();
      setStatusIndicators((prev) => (prev.length === 0 && next.length === 0 ? prev : next));
    });
    return () => cancelAnimationFrame(id);
  }, [
    readIndicatorValues,
    chartData,
    activeIndicators,
    isDark,
    chartEpoch,
    hiddenIndicators,
    chartPrefs.hideAllIndicators,
  ]);

  // Keep colors / prefs / precision in refs so `createChart` and `makeRtCtx`
  // never tear down the chart or re-run `series.setData()` on preference tweaks.
  const colorsRef = useRef(colors);
  const chartPrefsRef = useRef(chartPrefs);
  const effectiveDigitsRef = useRef(effectiveDigits);
  useEffect(() => {
    colorsRef.current = colors;
    chartPrefsRef.current = chartPrefs;
    effectiveDigitsRef.current = effectiveDigits;
  }, [colors, chartPrefs, effectiveDigits]);

  const activeScaleSide: "right" | "left" =
    chartPrefs.scalesPlacement === "left" ? "left" : "right";
  const countdownAnchorPrice =
    liveCandle?.close ?? tick?.bid ?? rawChartData[rawChartData.length - 1]?.close ?? null;
  const useUnifiedPriceCountdown =
    chartPrefs.showCountdownOnScale &&
    Boolean(countdownText) &&
    countdownAnchorPrice != null;
  const lastPriceMetric = useLastPriceY(
    chartRef,
    candleSeriesRef,
    containerRef,
    useUnifiedPriceCountdown,
    countdownAnchorPrice,
    activeScaleSide,
    chartEpoch,
  );
  const lastPriceY = lastPriceMetric.y;

  const hiddenAlertMarkers = useHiddenAlertMarkers(
    chartRef,
    candleSeriesRef,
    containerRef,
    true,
    activeSymbolAlerts,
    drawings,
    selectedSymbol,
    chartEpoch,
    countdownAnchorPrice,
  );

  // ── Alert marker actions (TV: click → Edit / Pause / Delete popover) ──
  const [editingAlert, setEditingAlert] = useState<PriceAlertItem | null>(null);
  // Lines hidden → every alert is a bell; lines shown → only paused bells
  // (active alerts already have their line + axis label).
  const visibleAlertMarkers = useMemo(() => {
    const list = chartPrefs.showAlertLines
      ? hiddenAlertMarkers.markers.filter((m) => m.enabled === false)
      : hiddenAlertMarkers.markers;
    const stacked = stackMarkerYs(list);
    return list.map((m) => ({ ...m, displayY: stacked.get(m.id) ?? m.y }));
  }, [hiddenAlertMarkers.markers, chartPrefs.showAlertLines]);
  const plusLaneShift = axisQuickAdd
    ? plusButtonLaneShift(
        axisQuickAdd.y,
        visibleAlertMarkers.map((m) => m.displayY ?? m.y),
      )
    : 0;
  const alertPriceFromY = useCallback((y: number): number | null => {
    const price = candleSeriesRef.current?.coordinateToPrice(y);
    return typeof price === "number" && Number.isFinite(price) && price > 0 ? price : null;
  }, []);
  const drawingForMarker = useCallback(
    (marker: HiddenAlertMarkerItem) =>
      marker.source === "drawing"
        ? drawings.find((d) => `drawing-${d.id}` === marker.id)
        : undefined,
    [drawings],
  );
  const handleEditAlertMarker = useCallback(
    (marker: HiddenAlertMarkerItem) => {
      if (marker.source === "drawing") {
        const d = drawingForMarker(marker);
        if (d) {
          setSelectedDrawingIds([d.id]);
          setShowDrawingSettings(true);
        }
        return;
      }
      const alert = activeSymbolAlerts.find((a) => a.id === marker.id);
      if (alert) setEditingAlert(alert);
    },
    [activeSymbolAlerts, drawingForMarker],
  );
  const handleToggleAlertMarker = useCallback(
    (marker: HiddenAlertMarkerItem) => {
      const paused = marker.enabled === false;
      if (marker.source === "drawing") {
        const d = drawingForMarker(marker);
        if (!d) return;
        onUpdateDrawing?.({ ...d, alertEnabled: false });
        toast.withAction(
          "info",
          "Alert paused",
          `${marker.symbol} alert line at ${marker.price.toFixed(effectiveDigits)}`,
          {
            label: "Undo",
            onAction: () => onUpdateDrawing?.({ ...d, alertEnabled: true }),
          },
        );
        return;
      }
      void kandlAlertsApi
        .update(marker.id, { enabled: paused })
        .then(() => {
          toast.withAction(
            "info",
            paused ? "Alert resumed" : "Alert paused",
            `${marker.symbol} at ${marker.price.toFixed(effectiveDigits)}`,
            {
              label: "Undo",
              onAction: () => {
                void kandlAlertsApi.update(marker.id, { enabled: !paused }).catch(() => {
                  toast.error("Undo failed", "Could not restore the alert state");
                });
              },
            },
          );
        })
        .catch((err: unknown) => {
          toast.error(
            paused ? "Resume failed" : "Pause failed",
            err instanceof Error ? err.message : "Could not update the alert",
          );
        });
    },
    [drawingForMarker, effectiveDigits, onUpdateDrawing],
  );
  const handleDeleteAlertMarker = useCallback(
    (marker: HiddenAlertMarkerItem) => {
      if (marker.source === "drawing") {
        const d = drawingForMarker(marker);
        if (!d) return;
        onRemoveDrawing?.(d.id);
        toast.withAction(
          "info",
          "Alert line deleted",
          `${marker.symbol} at ${marker.price.toFixed(effectiveDigits)}`,
          { label: "Undo", onAction: () => onAddDrawing(d) },
        );
        return;
      }
      const alert = activeSymbolAlerts.find((a) => a.id === marker.id);
      void kandlAlertsApi
        .remove(marker.id)
        .then(() => {
          toast.withAction(
            "info",
            "Alert deleted",
            `${marker.symbol} at ${marker.price.toFixed(effectiveDigits)}`,
            {
              label: "Undo",
              onAction: () => {
                if (!alert) return;
                void kandlAlertsApi
                  .create({
                    symbol: alert.symbol,
                    condition: alert.condition,
                    targetPrice: alert.targetPrice,
                    note: alert.note,
                    oneShot: alert.oneShot,
                    sound: alert.sound,
                    telegramEnabled: alert.telegramEnabled,
                  })
                  .then(async (created) => {
                    // Recreate preserves every user field; a paused alert
                    // is re-paused so Undo restores the exact prior state.
                    if (!alert.enabled) {
                      await kandlAlertsApi.update(created.id, { enabled: false });
                    }
                    toast.success("Alert restored", `${alert.symbol} at ${alert.targetPrice}`);
                  })
                  .catch(() => {
                    toast.error("Undo failed", "Could not recreate the alert");
                  });
              },
            },
          );
        })
        .catch((err: unknown) => {
          toast.error(
            "Delete failed",
            err instanceof Error ? err.message : "Could not delete the alert",
          );
        });
    },
    [activeSymbolAlerts, drawingForMarker, effectiveDigits, onAddDrawing, onRemoveDrawing],
  );
  const handleMoveAlertMarker = useCallback(
    (marker: HiddenAlertMarkerItem, rawPrice: number) => {
      const newPrice = roundToTick(rawPrice, symbolInfo?.tickSize ?? 0, effectiveDigits);
      if (newPrice === marker.price) return;
      const label = `${marker.symbol} ${marker.price.toFixed(effectiveDigits)} → ${newPrice.toFixed(effectiveDigits)}`;
      if (marker.source === "drawing") {
        const d = drawingForMarker(marker);
        if (!d) return;
        onUpdateDrawing?.({ ...d, price: newPrice });
        toast.withAction("info", "Alert moved", label, {
          label: "Undo",
          onAction: () => onUpdateDrawing?.({ ...d, price: marker.price }),
        });
        return;
      }
      void kandlAlertsApi
        .update(marker.id, { targetPrice: newPrice })
        .then(() => {
          toast.withAction("info", "Alert moved", label, {
            label: "Undo",
            onAction: () => {
              void kandlAlertsApi
                .update(marker.id, { targetPrice: marker.price })
                .catch(() => toast.error("Undo failed", "Could not move the alert back"));
            },
          });
        })
        .catch((err: unknown) => {
          toast.error(
            "Move failed",
            err instanceof Error ? err.message : "Could not move the alert",
          );
        });
    },
    [drawingForMarker, effectiveDigits, onUpdateDrawing, symbolInfo?.tickSize],
  );

  // Global toolbar / hotkey command bridge (snapshot, settings, reset view, object tree)
  useEffect(() => {
    if (!isActivePane) return;
    const captureMeta = (canvas: HTMLCanvasElement) => {
      // Photo = chart as rendered, no restructuring (Thomas 2026-12-19):
      // price/countdown honour user settings. takeScreenshot captures
      // the axes + native last-price label, but NOT the HTML unified
      // price+countdown badge — which also suppresses the native label
      // while shown. So pass the badge through only when it is actually
      // rendered, replicated as-is; hidden by settings = absent.
      const axisBadge =
        useUnifiedPriceCountdown && lastPriceY != null
          ? {
              y: lastPriceY,
              priceText:
                chartPrefs.showSymbolLastPriceLabel &&
                countdownAnchorPrice != null
                  ? countdownAnchorPrice.toFixed(effectiveDigits)
                  : undefined,
              countdownText,
              color:
                legend && legend.c < legend.o ? colors.down : colors.up,
              scaleWidth: lastPriceMetric.scaleWidth,
              side: activeScaleSide,
            }
          : null;
      return {
        symbol: selectedSymbol,
        timeframe,
        isDark,
        // "@username" creator line when signed in; undefined = kandl.one only.
        username: resolveSnapshotUsername(getAuthState().user),
        capturedAtMs: Date.now(),
        // Capture stamp in the chart's timezone, not UTC.
        timezone: chartPrefs.timezone,
        axisBadge,
        // Derive scale from the captured canvas vs chart CSS width so
        // overlays (badge/pill/logo) can never double-scale on retina.
        pixelRatio: snapshotPixelRatio(
          canvas.width,
          chartRef.current?.chartElement().clientWidth ?? 0,
          window.devicePixelRatio,
        ),
      };
    };
    const onSnapshotCopy = () => {
      const chart = chartRef.current;
      if (!chart) return;
      try {
        const canvas = chart.takeScreenshot();
        void copyChartSnapshotToClipboard(canvas, captureMeta(canvas))
          .then((outcome) => {
            if (outcome === "copied") {
              toast.success("Snapshot copied", "Chart PNG copied to your clipboard");
            } else {
              toast.success("Snapshot saved", "Chart PNG downloaded");
            }
          })
          .catch(() => toast.error("Snapshot failed", "Could not capture chart image"));
      } catch {
        toast.error("Snapshot failed", "Chart canvas unavailable");
      }
    };
    const onSnapshotDownload = () => {
      const chart = chartRef.current;
      if (!chart) return;
      try {
        const canvas = chart.takeScreenshot();
        void downloadChartSnapshot(canvas, captureMeta(canvas))
          .then(() => toast.success("Snapshot downloaded", `${selectedSymbol} ${intervalLabel(timeframe)} PNG`))
          .catch(() => toast.error("Download failed", "Could not export PNG"));
      } catch {
        toast.error("Download failed", "Chart canvas unavailable");
      }
    };
    const onOpenSettings = () => openChartSettings();
    const onReset = () => handleResetView();
    const onOpenObjTree = () => setShowObjectTree((v) => !v);

    window.addEventListener("kandl:snapshot-copy", onSnapshotCopy);
    window.addEventListener("kandl:snapshot-download", onSnapshotDownload);
    window.addEventListener("kandl:open-settings", onOpenSettings);
    window.addEventListener("kandl:reset-view", onReset);
    window.addEventListener("kandl:open-object-tree", onOpenObjTree);
    return () => {
      window.removeEventListener("kandl:snapshot-copy", onSnapshotCopy);
      window.removeEventListener("kandl:snapshot-download", onSnapshotDownload);
      window.removeEventListener("kandl:open-settings", onOpenSettings);
      window.removeEventListener("kandl:reset-view", onReset);
      window.removeEventListener("kandl:open-object-tree", onOpenObjTree);
    };
  }, [isActivePane, selectedSymbol, timeframe, tick, useUnifiedPriceCountdown, lastPriceY, chartPrefs.showSymbolLastPriceLabel, countdownAnchorPrice, effectiveDigits, countdownText, legend, colors, isDark, marketStatus, sessionAlignment, chartPrefs.timezone, lastPriceMetric.scaleWidth, activeScaleSide, handleResetView, openChartSettings, symbolInfo, isReplaying]);

  // ── Replay trade event markers ─────────────────────────────
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;
    if (
      !chartPrefs.showExecutionsOnChart ||
      !replayTradeEvents ||
      replayTradeEvents.length === 0
    ) {
      series.setMarkers([]);
      return;
    }
    const markers: SeriesMarker<Time>[] = [];
    for (const ev of replayTradeEvents) {
      const marker = buildReplayMarker(ev, timeframe, sessionAlignment);
      if (marker) markers.push(marker);
    }
    // lightweight-charts requires markers sorted by time ascending
    markers.sort((a, b) => (a.time as number) - (b.time as number));
    series.setMarkers(markers);
    return () => {
      series.setMarkers([]);
    };
  }, [
    replayTradeEvents,
    timeframe,
    chartPrefs.showExecutionsOnChart,
    chartEpoch,
    sessionAlignment,
  ]);

  // ── Candle close countdown timer ───────────────────────────
  // Counts to the forming bar's close on the active series session
  // alignment (NY 5pm close vs UTC midnight), for every timeframe.
  // Hidden while the market is closed (same marketHours decision as the
  // Market closed banner — bucket math alone invents a phantom weekend
  // bar and counts to it) and while replaying (wall clock is not the
  // replay cursor). Hyperliquid markets trade around the clock.
  useEffect(() => {
    const tick = () => {
      const now = Date.now();
      const marketOpen =
        !isReplaying &&
        (isHyperliquidMode() ||
          isMarketOpenNow(symbolInfoRef.current, now, tickTimestampRef.current));
      setCountdown(barCloseCountdownText(now, timeframe, sessionAlignment, marketOpen) ?? "");
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [timeframe, sessionAlignment, isReplaying]);

  // ── Create / destroy the chart instance ────────────────────
  useEffect(() => {
    if (!containerRef.current) return;

    const initColors = colorsRef.current;
    const initPrefs = chartPrefsRef.current;
    const initDigits = effectiveDigitsRef.current;
    const minMove = getMinMove(initDigits);
    const wmBase = initPrefs.colorWatermark || (isDark ? "#ffffff" : "#000000");

    const chart = createChart(containerRef.current, {
      layout: {
        // Licence: attribution via the small TradingView link beside the
        // Kandl badge below (NOTICE allows link instead of the logo, which
        // rendered oversized and crushed our own branding on phone).
        attributionLogo: false,
        background: { type: ColorType.Solid, color: initColors.background },
        textColor: initColors.text,
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif",
        fontSize: initPrefs.scaleFontSize,
      },
      grid: {
        vertLines: {
          visible: initPrefs.showVertGrid,
          color: initColors.grid,
          style: toLineStyle(initPrefs.gridStyle),
        },
        horzLines: {
          visible: initPrefs.showHorzGrid,
          color: initColors.grid,
          style: toLineStyle(initPrefs.gridStyle),
        },
      },
      crosshair: {
        mode:
          initPrefs.crosshairMode === "magnet" ? CrosshairMode.Magnet : CrosshairMode.Normal,
        vertLine: {
          color: applyOpacity(initColors.crosshair, initPrefs.crosshairOpacity),
          width: initPrefs.crosshairWidth as 1 | 2 | 3 | 4,
          style: toLineStyle(initPrefs.crosshairStyle),
          labelBackgroundColor: "#363a45",
          labelVisible: initPrefs.showCrosshairLabels,
        },
        horzLine: {
          color: applyOpacity(initColors.crosshair, initPrefs.crosshairOpacity),
          width: initPrefs.crosshairWidth as 1 | 2 | 3 | 4,
          style: toLineStyle(initPrefs.crosshairStyle),
          labelBackgroundColor: "#363a45",
          labelVisible: initPrefs.showCrosshairLabels,
        },
      },
      rightPriceScale: {
        borderColor: initColors.grid,
        scaleMargins: {
          top: initPrefs.priceScaleMarginTop / 100,
          bottom: initPrefs.priceScaleMarginBottom / 100,
        },
        autoScale: true,
        alignLabels: true,
        borderVisible: true,
        entireTextOnly: false,
        ticksVisible: false,
        minimumWidth: 68,
      },
      leftPriceScale: {
        ticksVisible: false,
      },
      timeScale: {
        borderColor: initColors.grid,
        timeVisible: !isDailyOrHigherTf(timeframeRef.current),
        secondsVisible: timeframeRef.current === "1m",
        barSpacing: 8,
        rightOffset:
          initPrefs.rightOffsetBars > 0
            ? initPrefs.rightOffsetBars
            : timeframeRef.current === "1m"
              ? 10
              : 8,
        minBarSpacing: 0.5,
        fixLeftEdge: false,
        fixRightEdge: false,
        borderVisible: true,
      },
      watermark: {
        visible: initPrefs.showWatermark,
        text: initPrefs.watermarkText.trim() || selectedSymbol,
        fontSize: initPrefs.watermarkFontSize,
        color: hexWithOpacity(wmBase, initPrefs.watermarkOpacity),
        horzAlign: "center",
        vertAlign: "center",
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        // Lock price to bar ratio: price axis can no longer be drag-scaled
        // independently of bar spacing.
        axisPressedMouseMove: { time: true, price: !initPrefs.lockPriceToBarRatio },
        axisDoubleClickReset: { time: true, price: !initPrefs.lockPriceToBarRatio },
      },
    });

    chartRef.current = chart;

    const candleSeries = chart.addCandlestickSeries({
      upColor: initColors.up,
      downColor: initColors.down,
      borderUpColor: initPrefs.candleBorderUpColor || initColors.up,
      borderDownColor: initPrefs.candleBorderDownColor || initColors.down,
      wickUpColor: initPrefs.candleWickUpColor || initColors.up,
      wickDownColor: initPrefs.candleWickDownColor || initColors.down,
      priceFormat: {
        type: "price",
        precision: initDigits,
        minMove,
      },
      lastValueVisible: initPrefs.showSymbolLastPriceLabel,
      priceLineVisible: initPrefs.showSymbolLastPriceLine,
      priceLineWidth: 1,
      priceLineColor: "",
      priceLineStyle: LineStyle.Dotted,
    });
    candleSeriesRef.current = candleSeries;

    // Volume histogram at the bottom of the chart
    const volumeSeries = chart.addHistogramSeries({
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
    });
    chart.priceScale("volume").applyOptions({
      scaleMargins: { top: 0.85, bottom: 0 },
    });
    volumeSeriesRef.current = volumeSeries;

    // Subscribe to crosshair move for OHLCV legend + live indicator values + right price-axis "+" button
    chart.subscribeCrosshairMove((param) => {
      if (Date.now() >= suppressSyncEmitUntilRef.current) {
        const t = typeof param?.time === "number" ? param.time : null;
        onCrosshairTimeRef.current?.(t);
      }
      // NOTE: the axis "+" tag is deliberately NOT fed from crosshairMove.
      // param.point.y is not the pointer y in magnet mode (it snaps to the
      // hovered candle's OHLC), and alternating it with the wrapper
      // pointermove y made the tag oscillate/jump. One source only:
      // handleChartWrapperPointerMove.
      if (!param?.time) {
        if (!legendRestoredRef.current) {
          const latestInds = readIndicatorValuesRef.current();
          setStatusIndicators((prev) =>
            prev.length === 0 && latestInds.length === 0 ? prev : latestInds,
          );
        }
        restoreLegendOnLeave(legendRestoredRef, lastCandleRef, legendVolRef, setLegend);
        return;
      }
      legendRestoredRef.current = false;
      const hoveredInds = readIndicatorValuesRef.current(param.seriesData);
      setStatusIndicators((prev) =>
        prev.length === 0 && hoveredInds.length === 0 ? prev : hoveredInds,
      );
      const data = param.seriesData.get(candleSeries) as CandlestickData<Time> | undefined;
      if (data) {
        const vol = param.seriesData.get(volumeSeries) as HistogramData<Time> | undefined;
        setLegend(candleToLegend(data, vol?.value || 0));
      }
    });

    // Handle resize
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        chart.applyOptions({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        });
      }
    });
    ro.observe(containerRef.current);

    // Interactive drawing layer (place / preview / select / drag / delete) —
    // callbacks go through refs so the create-effect doesn't depend on them.
    const drawingManager = new DrawingToolsManager({
      chart,
      series: candleSeries,
      container: containerRef.current,
      intervalSec: (timeframeMs(timeframeRef.current)) / 1000,
      timeframe: timeframeRef.current,
      accountEquity: accountEquityRef.current,
      contractSize: symbolInfoRef.current?.contractSize ?? 0,
      background: colorsRef.current.background,
      callbacks: {
        onAdd: (d) => onAddDrawingRef.current(d),
        onUpdate: (d) => onUpdateDrawingRef.current?.(d),
        onRemove: (id) => onRemoveDrawingRef.current?.(id),
        onToolFinished: () => onDrawingCompleteRef.current?.(),
        onSelectionChange: (ids) => {
          setSelectedDrawingIds(ids);
          // Stay open while exactly one drawing is selected: the
          // select-then-request double-click ordering must never close
          // the dialog in the same gesture that opens it. Deselect /
          // multi-select still closes it.
          setShowDrawingSettings((prev) => settingsOpenAfterSelection(prev, ids));
        },
        onRequestSettings: (id) => {
          setSelectedDrawingIds([id]);
          setShowDrawingSettings(true);
        },
        onContextMenu: (id, clientX, clientY) => {
          drawingMenuOpenedRef.current = true;
          setSelectedDrawingIds([id]);
          setContextMenu({ id, x: clientX, y: clientY });
        },
        // Right-click put an armed tool down (TV): suppress the chart menu
        // for this click; the next right-click opens it.
        onRightClickPutDown: () => {
          drawingMenuOpenedRef.current = true;
          setChartMenu(null);
          setPriceScaleMenu(null);
        },
        onSelectTool: (t) => onDrawingToolSelectRef.current?.(t),
        onUndo: () => onUndoDrawingRef.current?.(),
        onRedo: () => onRedoDrawingRef.current?.(),
      },
    });
    drawingManager.setDrawings(drawingsRef.current);
    drawingManager.setTool(drawingToolRef.current);
    drawingManager.setMagnetMode(magnetRef.current);
    drawingManager.setStyleDefaults(styleDefaultsRef.current);
    drawingManager.setStayInDrawingMode(stayInModeRef.current);
    drawingManagerRef.current = drawingManager;

    // Subscribe to time-scale scrolling so we can load older bars when the
    // user scrolls past the leftmost loaded candle (infinite history pattern).
    // `historyLoadCancelled` guards against a stale fetch resolving after a
    // symbol/timeframe/theme change: the cleanup sets it to true before
    // unsubscribing so any in-flight `onLoaded` callback is silently dropped.
    let historyLoadCancelled = false;
    const handleRangeChange = makeHistoryLoader(
      selectedSymbol,
      timeframeRef,
      candleSeriesRef,
      loadMoreRef,
      (bars, loadedTimeframe) => {
        if (historyLoadCancelled || loadedTimeframe !== timeframeRef.current) return;
        const view = `${selectedSymbol}:${loadedTimeframe}`;
        setHistoricalExtra((prev) =>
          prev.view === view
            ? { view, bars: [...bars, ...prev.bars] }
            : { view, bars: [...bars] },
        );
      },
    );
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleRangeChange);
    // Time-sync emit: only while this pane is the hovered source, so
    // programmatic range changes in receiver panes never fight back.
    const handleTimeSyncRange = () => {
      if (!isSyncSourceRef.current) return;
      if (Date.now() < suppressSyncEmitUntilRef.current) return;
      const range = chart.timeScale().getVisibleRange();
      if (range && typeof range.from === "number" && typeof range.to === "number") {
        onVisibleTimeRangeRef.current?.({ from: range.from, to: range.to });
      }
    };
    chart.timeScale().subscribeVisibleTimeRangeChange(handleTimeSyncRange);

    // Signal listener-binding hooks that a live chart instance now exists.
    setChartEpoch((e) => e + 1);

    return () => {
      historyLoadCancelled = true;
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRangeChange);
      chart.timeScale().unsubscribeVisibleTimeRangeChange(handleTimeSyncRange);
      ro.disconnect();
      drawingManager.destroy();
      drawingManagerRef.current = null;
      setSelectedDrawingIds([]);
      setShowDrawingSettings(false);
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      bidLineRef.current = null;
      askLineRef.current = null;
      midLineRef.current = null;
      chartPluginsRef.current = [];
      // Clear per-chart state so it doesn't bleed into the recreated chart
      // (theme toggle also destroys/recreates the chart instance).
      lastCandleRef.current = null;
      legendVolRef.current = 0;
      liveCandleTsRef.current = 0;
      lastServerCandleWallMsRef.current = 0;
      lastServerCandleBucketRef.current = 0;
      prevHaBarRef.current = null;
      lastHaBarRef.current = null;
      prevCloseForColorRef.current = null;
      prevSeriesMetaRef.current = { loadKey: "", len: 0, firstTime: 0 };
      lastLoadKeyRef.current = "";
      loadMoreRef.current = {
        loading: false,
        noMoreData: false,
        emptyWindows: 0,
        lastFetchedBeforeMs: 0,
        fetchFromMs: 0,
      };
      lastGapRefetchAtRef.current = 0;
    };
  }, [isDark, selectedSymbol]); // Re-create ONLY on theme or symbol change —
  // all color, precision, scale, grid, watermark, and timeframe updates apply
  // instantaneously via applyOptions() without destroying the chart or losing scroll/zoom.

  // Update watermark live (text, fontSize, color + opacity, visibility)
  useEffect(() => {
    const baseColor = chartPrefs.colorWatermark || (isDark ? "#ffffff" : "#000000");
    chartRef.current?.applyOptions({
      watermark: {
        visible: chartPrefs.showWatermark,
        text: chartPrefs.watermarkText.trim() || selectedSymbol,
        fontSize: chartPrefs.watermarkFontSize,
        color: hexWithOpacity(baseColor, chartPrefs.watermarkOpacity),
        horzAlign: "center",
        vertAlign: "center",
      },
    });
  }, [
    selectedSymbol,
    isDark,
    chartPrefs.showWatermark,
    chartPrefs.watermarkText,
    chartPrefs.watermarkFontSize,
    chartPrefs.colorWatermark,
    chartPrefs.watermarkOpacity,
    chartEpoch,
  ]);

  // ── Live candle appearance & precision (no chart recreation) ──
  useEffect(() => {
    const up = colors.up;
    const down = colors.down;
    const isHollow = chartPrefs.chartStyle === "hollow";
    const borderUp = chartPrefs.candleBorderUpColor || up;
    const borderDown = chartPrefs.candleBorderDownColor || down;
    const wickUp = chartPrefs.candleWickUpColor || up;
    const wickDown = chartPrefs.candleWickDownColor || down;
    const op = chartPrefs.candleOpacity;
    const withOp = (c: string) => (op < 100 ? hexWithOpacity(c, op) : c);

    candleSeriesRef.current?.applyOptions({
      upColor: isHollow ? colors.background : withOp(up),
      downColor: withOp(down),
      borderUpColor: withOp(borderUp),
      borderDownColor: withOp(borderDown),
      wickUpColor: withOp(wickUp),
      wickDownColor: withOp(wickDown),
      wickVisible: chartPrefs.showWicks,
      borderVisible: isHollow ? true : chartPrefs.showCandleBorders,
      priceLineVisible: chartPrefs.showSymbolLastPriceLine,
      lastValueVisible:
        chartPrefs.showSymbolLastPriceLabel && !(useUnifiedPriceCountdown && lastPriceY != null),
      priceFormat: {
        type: "price",
        precision: effectiveDigits,
        minMove: getMinMove(effectiveDigits),
      },
    });
  }, [
    chartPrefs.chartStyle,
    chartPrefs.candleBorderUpColor,
    chartPrefs.candleBorderDownColor,
    chartPrefs.candleWickUpColor,
    chartPrefs.candleWickDownColor,
    chartPrefs.candleOpacity,
    chartPrefs.showWicks,
    chartPrefs.showCandleBorders,
    chartPrefs.showSymbolLastPriceLine,
    chartPrefs.showSymbolLastPriceLabel,
    useUnifiedPriceCountdown,
    lastPriceY,
    colors.up,
    colors.down,
    colors.background,
    effectiveDigits,
    chartEpoch,
  ]);

  useEffect(() => {
    volumeSeriesRef.current?.applyOptions({ visible: chartPrefs.showVolume });
  }, [chartPrefs.showVolume, chartEpoch]);

  // Lock price to bar ratio (Scales and lines): live-toggle price-axis scaling.
  useEffect(() => {
    chartRef.current?.applyOptions({
      handleScale: {
        axisPressedMouseMove: { time: true, price: !chartPrefs.lockPriceToBarRatio },
        axisDoubleClickReset: { time: true, price: !chartPrefs.lockPriceToBarRatio },
      },
    });
  }, [chartPrefs.lockPriceToBarRatio, chartEpoch]);

  // ── Live pane margins (non-overlapping oscillators + custom sub-panes vs user scale margins) ──
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    if (allSubPanes.length > 0) {
      applyPaneMargins(chart, allSubPanes, chartPrefs.showVolume);
      return;
    }
    try {
      chart.priceScale("right").applyOptions({
        scaleMargins: {
          top: chartPrefs.priceScaleMarginTop / 100,
          bottom: chartPrefs.priceScaleMarginBottom / 100,
        },
      });
    } catch {
      /* ignore during chart teardown */
    }
    if (chartPrefs.showVolume) {
      try {
        chart.priceScale("volume").applyOptions({ scaleMargins: { top: 0.85, bottom: 0 } });
      } catch {
        /* ignore */
      }
    }
  }, [
    allSubPanes,
    chartPrefs.showVolume,
    chartPrefs.priceScaleMarginTop,
    chartPrefs.priceScaleMarginBottom,
    chartEpoch,
  ]);

  // ── Live layout, grid, crosshair, price scale, time formatters & right offset ──
  useEffect(() => {
    const gridLineStyle = toLineStyle(chartPrefs.gridStyle);
    const chLineStyle = toLineStyle(chartPrefs.crosshairStyle);
    const bgOpt =
      chartPrefs.backgroundType === "gradient" && chartPrefs.colorBackgroundBottom
        ? {
            type: ColorType.VerticalGradient as const,
            topColor: colors.background,
            bottomColor: chartPrefs.colorBackgroundBottom,
          }
        : { type: ColorType.Solid as const, color: colors.background };
    const scaleBorder = chartPrefs.colorScaleLines || colors.grid;
    const isLeftScale = chartPrefs.scalesPlacement === "left";
    const isDailyOrHigher = isDailyOrHigherTf(timeframe);
    const { timeFormatter, tickMarkFormatter } = buildTimeFormatters(
      chartPrefs.timezone,
      chartPrefs.timeFormat,
      chartPrefs.dateFormat,
      {
        hideTime: isDailyOrHigher,
        nyCloseDateShift: isDailyOrHigher && sessionAlignment === "ny_close",
      },
    );
    const rightOffset =
      chartPrefs.rightOffsetBars > 0
        ? chartPrefs.rightOffsetBars
        : timeframe === "1m"
          ? 10
          : 6;

    chartRef.current?.applyOptions({
      layout: {
        // Licence: attribution via the small TradingView link beside the
        // Kandl badge below (NOTICE allows link instead of the logo, which
        // rendered oversized and crushed our own branding on phone).
        attributionLogo: false,
        background: bgOpt,
        textColor: colors.text,
        fontSize: chartPrefs.scaleFontSize,
      },
      grid: {
        vertLines: {
          visible: chartPrefs.showVertGrid,
          color: colors.grid,
          style: gridLineStyle,
        },
        horzLines: {
          visible: chartPrefs.showHorzGrid,
          color: colors.grid,
          style: gridLineStyle,
        },
      },
      crosshair: {
        mode: chartPrefs.crosshairMode === "magnet" ? CrosshairMode.Magnet : CrosshairMode.Normal,
        vertLine: {
          color: applyOpacity(colors.crosshair, chartPrefs.crosshairOpacity),
          width: chartPrefs.crosshairWidth as 1 | 2 | 3 | 4,
          style: chLineStyle,
          labelVisible: chartPrefs.showCrosshairLabels,
        },
        horzLine: {
          color: applyOpacity(colors.crosshair, chartPrefs.crosshairOpacity),
          width: chartPrefs.crosshairWidth as 1 | 2 | 3 | 4,
          style: chLineStyle,
          labelVisible: chartPrefs.showCrosshairLabels,
        },
      },
      leftPriceScale: {
        visible: isLeftScale,
        borderColor: scaleBorder,
        mode: toPriceScaleMode(chartPrefs.priceScaleMode),
        invertScale: chartPrefs.priceScaleInverted,
        alignLabels: chartPrefs.noOverlappingLabels,
        ticksVisible: false,
      },
      rightPriceScale: {
        visible: !isLeftScale,
        borderColor: scaleBorder,
        mode: toPriceScaleMode(chartPrefs.priceScaleMode),
        invertScale: chartPrefs.priceScaleInverted,
        alignLabels: chartPrefs.noOverlappingLabels,
        ticksVisible: false,
      },
      localization: { timeFormatter },
      timeScale: {
        borderColor: scaleBorder,
        timeVisible: !isDailyOrHigher,
        secondsVisible: timeframe === "1m",
        rightOffset,
        minBarSpacing: 0.5,
        tickMarkFormatter,
      },
    });
    candleSeriesRef.current?.applyOptions({
      priceScaleId: isLeftScale ? "left" : "right",
    });
  }, [
    colors.background,
    colors.text,
    colors.grid,
    colors.crosshair,
    chartPrefs.backgroundType,
    chartPrefs.colorBackgroundBottom,
    chartPrefs.colorScaleLines,
    chartPrefs.scalesPlacement,
    chartPrefs.noOverlappingLabels,
    chartPrefs.showVertGrid,
    chartPrefs.showHorzGrid,
    chartPrefs.gridStyle,
    chartPrefs.crosshairMode,
    chartPrefs.crosshairStyle,
    chartPrefs.crosshairWidth,
    chartPrefs.crosshairOpacity,
    chartPrefs.showCrosshairLabels,
    chartPrefs.priceScaleMode,
    chartPrefs.priceScaleInverted,
    chartPrefs.scaleFontSize,
    chartPrefs.rightOffsetBars,
    chartPrefs.timezone,
    chartPrefs.timeFormat,
    chartPrefs.dateFormat,
    timeframe,
    sessionAlignment,
    chartEpoch,
  ]);

  // Timeframe change — update ref and drawing manager in place without recreating the chart.
  useEffect(() => {
    timeframeRef.current = timeframe;
    drawingManagerRef.current?.updateTimeframe(
      timeframe,
      (timeframeMs(timeframe)) / 1000,
    );
  }, [timeframe]);

  // Narrow live WS candle stream strictly to active chart pane(s) (+ base TF).
  useEffect(() => {
    return wsClient.retainCandleTopic(selectedSymbol, timeframe);
  }, [selectedSymbol, timeframe]);

  // Bundle the refs/config the real-time helpers need. Reads colors & prefs from
  // refs so toggling preferences never changes `makeRtCtx` identity or triggers
  // a full `series.setData()` replay.
  const makeRtCtx = useCallback(
    (series: ISeriesApi<"Candlestick">): RtCtx => ({
      series,
      volume: volumeSeriesRef.current,
      lastCandle: lastCandleRef,
      liveCandleTs: liveCandleTsRef,
      lastServerCandleWallMs: lastServerCandleWallMsRef,
      lastServerCandleBucket: lastServerCandleBucketRef,
      prevHaBar: prevHaBarRef,
      lastHaBar: lastHaBarRef,
      prevCloseForColor: prevCloseForColorRef,
      legendVol: legendVolRef,
      gapAt: lastGapRefetchAtRef,
      bidLine: bidLineRef,
      askLine: askLineRef,
      midLine: midLineRef,
      colors: colorsRef.current,
      chartPrefs: chartPrefsRef.current,
      timeframe,
      alignment: sessionAlignment,
      symbol: selectedSymbol,
      qc: queryClient,
      setLegend,
      syncAltLiveBar,
    }),
    [timeframe, sessionAlignment, selectedSymbol, queryClient, syncAltLiveBar],
  );

  // Keep latest live candle tagged with its symbol:timeframe key (avoids stale
  // closure AND prevents replaying a previous timeframe's live bar on TF switch).
  useEffect(() => {
    latestLiveCandleRef.current = {
      key: `${selectedSymbol}:${timeframe}`,
      candle: liveCandle,
    };
  }, [liveCandle, selectedSymbol, timeframe]);

  // Update candle data from server (historical fetch / periodic sync / style change)
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series || styledChartData.length === 0 || rawChartData.length === 0) return;
    const ctx = makeRtCtx(series);
    const loadKey = `${selectedSymbol}:${timeframe}`;
    const isNewChart = lastLoadKeyRef.current !== loadKey;

    const prevMeta = prevSeriesMetaRef.current;
    const curRange = !isNewChart
      ? (chartRef.current?.timeScale().getVisibleLogicalRange() ?? null)
      : null;
    const newFirstTime = (styledChartData[0]?.time as number) ?? 0;
    const prependedCount =
      !isNewChart &&
      prevMeta.loadKey === loadKey &&
      prevMeta.len > 0 &&
      styledChartData.length > prevMeta.len &&
      newFirstTime < prevMeta.firstTime
        ? styledChartData.length - prevMeta.len
        : 0;

    series.setData(styledChartData);
    volumeSeriesRef.current?.setData(volumeData);
    prevSeriesMetaRef.current = {
      loadKey,
      len: styledChartData.length,
      firstTime: newFirstTime,
    };

    if (prependedCount > 0 && curRange) {
      try {
        chartRef.current?.timeScale().setVisibleLogicalRange({
          from: curRange.from + prependedCount,
          to: curRange.to + prependedCount,
        });
      } catch {
        /* ignore */
      }
    }

    ctx.lastCandle.current = rawChartData[rawChartData.length - 1] ?? null;
    ctx.prevCloseForColor.current =
      rawChartData.length >= 2 ? (rawChartData[rawChartData.length - 2]?.close ?? null) : null;
    ctx.prevHaBar.current =
      styledChartData.length >= 2 ? (styledChartData[styledChartData.length - 2] ?? null) : null;
    ctx.lastHaBar.current = styledChartData[styledChartData.length - 1] ?? null;

    setLegend(legendFromSeries(rawChartData, volumeData));

    const buffered =
      latestLiveCandleRef.current.key === loadKey ? latestLiveCandleRef.current.candle : undefined;
    const lastHistBarSec = (rawChartData[rawChartData.length - 1]?.time as number) ?? 0;
    if (!isNewChart) {
      // Periodic refetch / prepend / style update — preserve viewport, re-apply live bar.
      reapplyLive(buffered, lastHistBarSec, ctx);
      return;
    }

    scrollOrFit(chartRef.current, styledChartData.length);
    lastLoadKeyRef.current = loadKey;
    ctx.liveCandleTs.current = 0;
    ctx.lastServerCandleWallMs.current = 0;
    ctx.lastServerCandleBucket.current = 0;
    replayBufferedLive(buffered, rawChartData, ctx);
    return scheduleStaleRefetch(rawChartData, ctx);
  }, [styledChartData, rawChartData, volumeData, selectedSymbol, timeframe, makeRtCtx, chartEpoch]);

  // ── Real-time candle updates ──────────────────────────

  // Primary: server-aggregated CandleUpdate events (OHLCV from candle aggregator).
  // No client-side throttle — the WS layer already batches at ~50ms; throttling
  // again here just adds latency without reducing render work (lightweight-charts
  // batches DOM writes internally and series.update is O(1)). The guard below
  // skips painting until history exists so a live WS candle can't render alone.
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series || !liveCandle || !lastCandleRef.current) return;
    // Never paint a live candle for a new symbol/timeframe onto the previous
    // series while the new timeframe's candles are still loading.
    if (lastLoadKeyRef.current !== `${selectedSymbol}:${timeframe}`) return;
    applyServerCandle(liveCandle, makeRtCtx(series));
  }, [liveCandle, makeRtCtx, selectedSymbol, timeframe]);

  // Secondary: tick-based smoothing between server CandleUpdate pulses.
  // Server CandleUpdate is authoritative — when it arrives next it will
  // overwrite this tick-merged bar via series.update.
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series || !tick) return;
    // Never paint ticks for a new symbol/timeframe onto the previous series
    // before setData() has loaded the active view's candles.
    if (lastLoadKeyRef.current !== `${selectedSymbol}:${timeframe}`) return;
    applyTick(tick, makeRtCtx(series));
  }, [tick, makeRtCtx, selectedSymbol, timeframe]);

  // ── Line-cross price alerts (client-side, in-session) ──────────
  // Fire a toast + beep when the live mid price crosses an alert-enabled
  // horizontal line or trendline. Drawings are read from a ref so this runs
  // only on tick changes.
  const alertMidRef = useRef<number | null>(null);
  const alertFiredRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    if (!tick || !(enableLineAlerts ?? isActivePane)) return;
    const mid = (tick.bid + tick.ask) / 2;
    const prev = alertMidRef.current;
    alertMidRef.current = mid;
    if (prev === null) return;
    const nowSec = Math.floor(tick.timestamp / 1000);
    const crossed = detectCrossings(drawingsRef.current, prev, mid, nowSec, alertFiredRef.current);
    for (const d of crossed) {
      if (chartPrefsRef.current.alertShowToast) {
        toast.info(
          "Price alert",
          d.alertMessage ?? `${selectedSymbol} crossed your ${d.type} @ ${mid.toFixed(effectiveDigits)}`,
        );
      }
      if (chartPrefsRef.current.alertPlaySound) {
        playAlertBeep(chartPrefsRef.current.alertSoundType);
      }
    }
  }, [tick, selectedSymbol, effectiveDigits, enableLineAlerts, isActivePane]);

  // ── Staleness watchdog ────────────────────────────────────────
  // Guards against the case where CandleUpdates stop arriving entirely
  // (data-provider disconnect, aggregator restart). Both the live-candle and
  // tick effects only run when their props change, so this interval is the
  // only recovery path when neither prop is updating.
  useEffect(() => {
    // Replay shows a historical slice — its last bar is hours or days old by
    // design, so the staleness check would fire a refetch loop. Skip it.
    if (isReplaying) return;
    const intervalSec = (timeframeMs(timeframe)) / 1000;
    const id = setInterval(() => {
      if (!lastCandleRef.current) return;
      const staleSec = Date.now() / 1000 - (lastCandleRef.current.time as number);
      if (staleSec < intervalSec * 2) return;
      requestGapRefetch(lastGapRefetchAtRef, queryClient, selectedSymbol, timeframe);
    }, 30_000);
    return () => clearInterval(id);
  }, [selectedSymbol, timeframe, queryClient, isReplaying]);

  // ── Chart plugin overlays ──────────────────────────────────
  // Re-runs when active plugins change or the chart is recreated (isDark /
  // symbol / timeframe), so primitives are always attached to the live series.
  const symbolCategory = symbolInfo?.category;
  useEffect(() => {
    if (!candleSeriesRef.current) return;
    const series = candleSeriesRef.current;
    detachPlugins(series, chartPluginsRef.current);
    chartPluginsRef.current = [];
    attachPlugins(
      series,
      activePlugins,
      { isDark, timeframe, symbolCategory },
      chartPluginsRef.current,
    );
  }, [activePlugins, isDark, selectedSymbol, timeframe, symbolCategory]);

  // ── Live bid/ask price tracking lines ──────────────────────
  // applyBidAskLines moves the existing price lines in-place (applyOptions) or
  // creates them — remove+create would force two full chart redraws per tick.
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;
    applyBidAskLines(
      tick,
      { showBidLine: chartPrefs.showBidLine, showAskLine: chartPrefs.showAskLine },
      makeRtCtx(series),
    );
  }, [
    tick,
    chartPrefs.showBidLine,
    chartPrefs.showAskLine,
    colors.bidLine,
    colors.askLine,
    colors.bidLabelBg,
    colors.askLabelBg,
    makeRtCtx,
    chartEpoch,
  ]);

  // ── Position/order overlays ────────────────────────────────
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;
    const lines = priceLineRef.current;
    clearPriceLines(series, lines);
    priceLineRef.current = [];
    slTpLinesRef.current.clear();
    if (!chartPrefs.overlayPositionsOnChart) return;

    const opts: OverlayOpts = {
      symbol: selectedSymbol,
      colors,
      contractSize: symbolInfo?.contractSize || 100000,
      pnlMode: chartPrefs.positionPnlMode,
      pipDigits: effectiveDigits,
    };
    for (const pos of positions) {
      addPositionOverlay(series, pos, opts, priceLineRef.current, slTpLinesRef.current);
    }
    if (chartPrefs.showPendingOrdersOnChart) {
      for (const ord of orders) {
        addOrderOverlay(series, ord, selectedSymbol, colors.orderLine, priceLineRef.current);
      }
    }
  }, [
    positions,
    orders,
    selectedSymbol,
    chartData,
    symbolInfo,
    colors,
    chartPrefs.overlayPositionsOnChart,
    chartPrefs.showPendingOrdersOnChart,
    chartPrefs.positionPnlMode,
    effectiveDigits,
    chartEpoch,
  ]);

  const countdownBadgeColor = legend && legend.c < legend.o ? colors.down : colors.up;

  // Last day change (status line): latest close vs previous day close.
  const lastDayChange = useMemo(() => {
    if (!chartPrefs.showLastDayChange || chartData.length === 0) return null;
    const pdc = findPrevDayClose(chartData);
    const last = chartData[chartData.length - 1];
    if (pdc == null || !pdc || !last) return null;
    return ((last.close - pdc) / pdc) * 100;
  }, [chartPrefs.showLastDayChange, chartData]);

  // Sole source for the axis "+" tag: the pointer itself. Price is read
  // from the pointer y at event time (live ticks / axis rescale between
  // events never move the tag), samples are rAF-coalesced so a burst of
  // pointermove events costs one render per frame with the latest sample,
  // and nextAxisTag tick-snaps the price with hysteresis. No freeze while
  // hovering the "+" button — it glides under the pointer like TV, so it
  // never sticks then jumps. Frozen only while its menu is open.
  const handleChartWrapperPointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return; // hover affordance; touch pans the chart
    if (axisMenuOpenRef.current || !chartPrefsRef.current.showPlusButton) return;
    const container = containerRef.current;
    const series = candleSeriesRef.current;
    if (!container || !series) return;
    const rect = container.getBoundingClientRect();
    const y = e.clientY - rect.top;
    if (y <= 10 || y >= rect.height - 28) return;
    const p = series.coordinateToPrice(y);
    if (typeof p !== "number" || !Number.isFinite(p) || p <= 0) return;
    const scaleWidth = Math.max(
      56,
      Math.round(chartRef.current?.priceScale("right").width() || 68),
    );
    axisTagPendingRef.current = { y, price: p, scaleWidth };
    if (axisTagRafRef.current != null) return;
    axisTagRafRef.current = requestAnimationFrame(() => {
      axisTagRafRef.current = null;
      const pending = axisTagPendingRef.current;
      axisTagPendingRef.current = null;
      if (!pending || axisMenuOpenRef.current) return;
      setAxisQuickAdd((prev) =>
        nextAxisTag(
          prev,
          pending.y,
          pending.price,
          pending.scaleWidth,
          symbolInfoRef.current?.tickSize ?? 0,
          effectiveDigitsRef.current,
        ),
      );
    });
  }, []);

  const combinedStatusIndicators = useMemo<StatusIndicatorItem[]>(() => {
    const customItems: StatusIndicatorItem[] = enabledScripts.map((script) => ({
      id: `custom:${script.id}`,
      label: script.name,
      title: script.name,
      args: "",
      color: "#2962ff",
      hidden: chartPrefs.hideAllIndicators || hiddenIndicators.has(`custom:${script.id}`),
    }));
    return [...statusIndicators, ...customItems];
  }, [statusIndicators, enabledScripts, chartPrefs.hideAllIndicators, hiddenIndicators]);

  return (
    <div className="flex flex-col w-full h-full">
      <div
        className="group/chart relative flex-1 min-h-0"
        onPointerMove={handleChartWrapperPointerMove}
        onMouseLeave={() => {
          if (axisTagRafRef.current != null) cancelAnimationFrame(axisTagRafRef.current);
          axisTagRafRef.current = null;
          axisTagPendingRef.current = null;
          if (!axisMenuOpenRef.current) setAxisQuickAdd(null);
        }}
      >
      {/* TradingView-style granular top-left status line */}
      <ChartStatusLine
        selectedSymbol={selectedSymbol}
        symbolDisplayName={symbolInfo?.displayName}
        timeframe={timeframe}
        legend={legend}
        countdown={countdownText}
        tick={tick}
        pipDigits={effectiveDigits}
        showOhlcLegend={chartPrefs.showOhlcLegend}
        showStatusLogo={chartPrefs.showStatusLogo}
        showStatusTitle={chartPrefs.showStatusTitle}
        statusTitleMode={chartPrefs.statusTitleMode}
        showOpenMarketStatus={chartPrefs.showOpenMarketStatus}
        marketStatus={marketStatus}
        showStatusOhlc={chartPrefs.showStatusOhlc}
        showStatusChange={chartPrefs.showStatusChange}
        showLastDayChange={chartPrefs.showLastDayChange}
        lastDayChange={lastDayChange}
        showStatusVolume={chartPrefs.showStatusVolume}
        showStatusBidAsk={
          chartPrefs.showStatusBidAsk && (chartPrefs.showBidLine || chartPrefs.showAskLine)
        }
        showBuySellButtons={chartPrefs.showBuySellButtons}
        showStatusIndicators={chartPrefs.showStatusIndicators}
        showStatusIndicatorTitles={chartPrefs.showStatusIndicatorTitles}
        showStatusIndicatorArgs={chartPrefs.showStatusIndicatorArgs}
        showStatusIndicatorValues={chartPrefs.showStatusIndicatorValues}
        statusIndicatorsCollapsed={chartPrefs.statusIndicatorsCollapsed}
        showStatusBackground={chartPrefs.showStatusBackground}
        statusBackgroundOpacity={chartPrefs.statusBackgroundOpacity}
        hideAllIndicators={chartPrefs.hideAllIndicators}
        showCountdown={chartPrefs.showCountdown}
        indicators={combinedStatusIndicators}
        onToggleIndicatorVisibility={handleToggleIndicatorVisibility}
        onIndicatorSettings={handleOpenIndicatorSettings}
        onRemoveIndicator={handleRemoveStatusIndicator}
        onClearIndicators={onClearIndicators}
        onQuickOrder={onQuickOrder}
        onOpenSettings={() => openSettingsAt("status")}
      />

      {/* TradingView-style Indicator Settings Modal (Built-in & Custom Scripts) */}
      <IndicatorSettingsModal
        target={indicatorSettingsTarget}
        onClose={() => setIndicatorSettingsTarget(null)}
      />

      {/* Drag-to-edit tooltip */}
      {dragPrice && (
        <div
          className="absolute left-1/2 -translate-x-1/2 z-20 pointer-events-none"
          style={{ top: dragPrice.y - 32 }}
        >
          <div
            className={cn(
              "px-2 py-1 rounded text-[11px] font-mono font-bold shadow-lg border",
              dragPrice.field === "TP"
                ? "bg-[#089981]/20 text-[#089981] border-[#089981]/40"
                : "bg-[#f23645]/20 text-[#f23645] border-[#f23645]/40",
            )}
          >
            {dragPrice.field} → {dragPrice.price.toFixed(effectiveDigits)}
            <span
              className={dragPrice.pnlUsd >= 0 ? "ml-1.5 text-[#089981]" : "ml-1.5 text-[#f23645]"}
            >
              {dragPrice.pnlUsd >= 0 ? "+" : ""}${dragPrice.pnlUsd.toFixed(2)}
            </span>
          </div>
        </div>
      )}

      {/* Selected-drawing floating toolbar / settings dialog (supports 1 or many selected) */}
      <DrawingOverlays
        drawing={primarySelectedDrawing}
        selectedCount={selectedDrawings.length}
        showSettings={showDrawingSettings}
        currentTf={timeframe}
        accountEquity={accountEquity}
        symbolContractSize={symbolInfo?.contractSize ?? 0}
        onPatchAll={handleBulkPatchDrawings}
        onUpdate={(d) => onUpdateDrawing?.(d)}
        onClone={handleCloneDrawing}
        onRemove={handleRemoveSelectedDrawings}
        onOpenSettings={() => setShowDrawingSettings(true)}
        onCloseSettings={() => setShowDrawingSettings(false)}
        onAddAlert={handleDrawingAlert}
      />

      {contextMenu && selectedDrawing && (
        <DrawingContextMenu
          drawing={selectedDrawing}
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={() => setContextMenu(null)}
          onSettings={() => setShowDrawingSettings(true)}
          onDuplicate={handleCloneDrawing}
          onReorder={(dir) => handleReorderDrawing(selectedDrawing, dir)}
          onToggleLock={() =>
            onUpdateDrawing?.({ ...selectedDrawing, locked: !selectedDrawing.locked })
          }
          onToggleAlert={() => handleDrawingAlert(selectedDrawing)}
          onRemove={() => onRemoveDrawing?.(selectedDrawing.id)}
        />
      )}

      {/* Object tree: toggle button + panel listing every drawing & indicator */}
      <ObjectTreeOverlay
        drawings={drawings}
        selectedIds={selectedDrawingIds}
        pipDigits={effectiveDigits}
        currentTf={timeframe}
        activeIndicators={activeIndicators}
        onToggleIndicator={onToggleIndicator}
        lockAllDrawings={chartPrefs.lockAllDrawings}
        onToggleLockAllDrawings={() =>
          updateChartPreferences({ lockAllDrawings: !chartPrefs.lockAllDrawings })
        }
        hideAllDrawings={chartPrefs.hideAllDrawings}
        onToggleHideAllDrawings={() =>
          updateChartPreferences({ hideAllDrawings: !chartPrefs.hideAllDrawings })
        }
        onClearDrawings={onClearDrawings}
        open={showObjectTree}
        onToggle={() => setShowObjectTree((v) => !v)}
        onSelect={handleObjectTreeSelect}
        onUpdate={(d) => onUpdateDrawing?.(d)}
        onRemove={(id) => onRemoveDrawing?.(id)}
        onReorder={handleReorderDrawing}
      />

      {/* News overlay (hidden in pure self-hosted charting mode and Hyperliquid mode) */}
      {hasTrading && !isHyperliquidMode() && (
        <NewsOverlay
          newsConfig={newsConfig}
          setNewsConfig={setNewsConfig}
          showNewsConfigDialog={showNewsConfigDialog}
          setShowNewsConfigDialog={setShowNewsConfigDialog}
          newsPopup={newsPopup}
          setNewsPopup={setNewsPopup}
          isDark={isDark}
          pipDigits={effectiveDigits}
          containerRef={containerRef}
        />
      )}

      {/* Chart-wide right-click menu (TradingView-style) */}
      {chartMenu && (
        <ChartContextMenu
          x={chartMenu.x}
          y={chartMenu.y}
          price={chartMenu.price}
          pipDigits={effectiveDigits}
          symbol={selectedSymbol}
          tick={tick}
          drawingsCount={visibleDrawings.length}
          indicatorsCount={activeIndicators.length}
          prefs={chartPrefs}
          onClose={() => setChartMenu(null)}
          onResetView={handleResetView}
          onCopyPrice={handleCopyPrice}
          onAddAlert={handleAddAlert}
          onDrawHorizontalLine={handleDrawHorizontalLine}
          onQuickOrder={onQuickOrder}
          onOpenObjectTree={() => setShowObjectTree(true)}
          onRemoveAllDrawings={onClearDrawings}
          onClearIndicators={onClearIndicators}
          onOpenSettings={openChartSettings}
        />
      )}

      {/* Price-scale right-click menu (TradingView-style) */}
      {priceScaleMenu && (
        <PriceScaleContextMenu
          x={priceScaleMenu.x}
          y={priceScaleMenu.y}
          prefs={chartPrefs}
          onClose={() => setPriceScaleMenu(null)}
          onResetScale={handleResetView}
          onOpenSettings={() => openSettingsAt("scales")}
        />
      )}

      <ChartSettingsDialog
        open={showChartSettings}
        onClose={() => setShowChartSettings(false)}
        prefs={chartPrefs}
        isDark={isDark}
        activePlugins={activePlugins}
        onTogglePlugin={onTogglePlugin}
        onOpenNewsConfig={() => setShowNewsConfigDialog(true)}
        hasAccount={!!accountId}
        initialTab={settingsInitialTab}
      />

      {/* Bar Replay pick layer: captures the click that chooses the start
          bar, above the drawing layer so no drawing is placed by accident. */}
      {barReplayArmed && (
        <div
          role="button"
          aria-label="Click a bar to start bar replay"
          className="absolute inset-0 z-20 cursor-crosshair"
          onClick={(e) => {
            const chart = chartRef.current;
            const container = containerRef.current;
            if (!chart || !container) return;
            const rect = container.getBoundingClientRect();
            const time = chart.timeScale().coordinateToTime(e.clientX - rect.left);
            if (typeof time === "number" && Number.isFinite(time)) {
              onBarReplayPick?.(time);
            }
          }}
        />
      )}

      {/* Chart container — cursor is managed imperatively by DrawingToolsManager */}
      <div
        ref={containerRef}
        className="w-full h-full cursor-crosshair"
        onContextMenu={handleChartContextMenu}
        onDoubleClick={(e) => {
          const chart = chartRef.current;
          const rect = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - rect.left;
          const y = e.clientY - rect.top;
          // TradingView: double-click the price bar = fit/reset view.
          // Distinguished by the actual price-scale width, so plot
          // double-click (settings / drawing settings) is untouched.
          const side = chartPrefs.scalesPlacement === "left" ? "left" : "right";
          const scaleWidth = chart?.priceScale(side).width() ?? 0;
          if (chart && isPriceAxisX(x, rect.width, scaleWidth, side)) {
            handleResetView();
            return;
          }
          const axisHeight = chart?.timeScale().height() ?? 0;
          if (chart && isTimeAxisY(y, rect.height, axisHeight)) {
            chart.timeScale().resetTimeScale();
            chart.timeScale().scrollToRealTime();
            return;
          }
          if (drawingTool === "none" && selectedDrawingIds.length === 0) {
            openChartSettings();
          }
        }}
      />

      {/* Bottom-left belongs to Kandl branding (once per layout). */}
      {showBranding && (
        <div className="absolute bottom-8 left-3 z-10 pointer-events-none">
          <KandlCanvasBadge isDark={isDark} />
        </div>
      )}
      {/* Licence-required TradingView attribution: small, bottom-right,
          clear of the quick-scale bar and price axis. */}
      {showBranding && (
      <a
        href="https://www.tradingview.com/"
        target="_blank"
        rel="noreferrer"
        title="Charting library by TradingView"
        className={
          isDark
            ? "absolute bottom-1 right-[92px] z-10 text-[9px] leading-none text-white/30 hover:text-white/55"
            : "absolute bottom-1 right-[92px] z-10 text-[9px] leading-none text-slate-900/30 hover:text-slate-900/55"
        }
      >
        Charting by TradingView
      </a>
      )}

      {/* TradingView-style bottom-right quick scale bar (Log / % / Auto / Live) */}
      <ChartQuickScaleBar
        prefs={chartPrefs}
        onResetView={handleResetView}
        onJumpToLive={() => chartRef.current?.timeScale().scrollToRealTime()}
      />

      {/* TradingView navigation buttons (Canvas > Navigation visibility) */}
      <ChartNavButtons
        prefs={chartPrefs}
        onScrollBars={handleNavScrollBars}
        onZoom={handleNavZoom}
        onJumpToLive={() => chartRef.current?.timeScale().scrollToRealTime()}
      />

      {/* TradingView-style unified last-price + bar-countdown badge on the price scale */}
      {useUnifiedPriceCountdown && lastPriceY != null && (
        <PriceAxisCountdownBadge
          y={lastPriceY}
          priceText={
            chartPrefs.showSymbolLastPriceLabel && countdownAnchorPrice != null
              ? countdownAnchorPrice.toFixed(effectiveDigits)
              : undefined
          }
          text={countdownText}
          color={countdownBadgeColor}
          priceScaleWidth={lastPriceMetric.scaleWidth}
          side={activeScaleSide}
        />
      )}

      {/* TradingView-style side-arrow alert markers when alert lines are hidden (hover expands + shows preview line) */}
      {visibleAlertMarkers.length > 0 && (
        <PriceAxisAlertMarkers
          markers={visibleAlertMarkers}
          pipDigits={effectiveDigits}
          priceScaleWidth={hiddenAlertMarkers.scaleWidth}
          alertColor={chartPrefs.colorAlertLine || "#f59e0b"}
          lastPrice={countdownAnchorPrice}
          lastPriceY={lastPriceY}
          paneHeight={hiddenAlertMarkers.paneHeight}
          priceFromY={alertPriceFromY}
          onEditAlert={handleEditAlertMarker}
          onToggleAlert={handleToggleAlertMarker}
          onDeleteAlert={handleDeleteAlertMarker}
          onMoveAlert={handleMoveAlertMarker}
        />
      )}

      {editingAlert && (
        <CreateAlertModal
          open
          onClose={() => setEditingAlert(null)}
          symbol={editingAlert.symbol}
          symbols={[{ name: editingAlert.symbol }]}
          pipDigits={effectiveDigits}
          editingAlert={editingAlert}
        />
      )}

      {/* TradingView-style "+" quick-action button along the right price scale */}
      {chartPrefs.showPlusButton && axisQuickAdd && drawingTool === "none" && (
        <PriceAxisQuickAddButton
          y={axisQuickAdd.y}
          price={axisQuickAdd.price}
          pipDigits={effectiveDigits}
          priceScaleWidth={axisQuickAdd.scaleWidth}
          laneShift={plusLaneShift}
          symbol={selectedSymbol}
          tick={tick}
          menuOpen={axisMenuOpen}
          onMenuOpenChange={setAxisMenuOpen}
          onAddAlert={handleAddAlert}
          onDrawHorizontalLine={handleDrawHorizontalLine}
          onDrawHorizontalAlertLine={handleDrawHorizontalAlertLine}
          onQuickOrder={onQuickOrder}
          onCopyPrice={handleCopyPrice}
        />
      )}

      {/* Draggable Floating Favorites Drawing Toolbar (TradingView starred tools) */}
      {isActivePane && chartPrefs.showFavoritesToolbar && chartPrefs.favoriteDrawingTools.length > 0 && (
        <FavoritesDrawingToolbar
          favoriteTools={chartPrefs.favoriteDrawingTools}
          activeTool={drawingTool}
          onSelectTool={(t) => onDrawingToolSelect?.(t)}
          onToggleFavorite={handleToggleFavoriteTool}
          posX={chartPrefs.favoritesToolbarX}
          posY={chartPrefs.favoritesToolbarY}
          onPositionChange={(x, y) =>
            updateChartPreferences({ favoritesToolbarX: x, favoritesToolbarY: y })
          }
        />
      )}

      {/* Left tool rail — docked to the chart edge, vertically centred, exactly
          where TradingView puts it. Collapse state persists in chartPrefs.showDrawingRail. */}
      {isActivePane && (
      <DrawingToolRail
        drawingTool={drawingTool}
        onDrawingTool={(t) => onDrawingToolSelect?.(t)}
        magnetMode={magnetMode}
        onCycleMagnet={onCycleMagnet}
        stayInDrawingMode={stayInDrawingMode}
        onToggleStayInDrawingMode={() =>
          updateChartPreferences({ stayInDrawingMode: !stayInDrawingMode })
        }
        lockAllDrawings={chartPrefs.lockAllDrawings}
        onToggleLockAllDrawings={() =>
          updateChartPreferences({ lockAllDrawings: !chartPrefs.lockAllDrawings })
        }
        hideAllDrawings={chartPrefs.hideAllDrawings}
        onToggleHideAllDrawings={() =>
          updateChartPreferences({ hideAllDrawings: !chartPrefs.hideAllDrawings })
        }
        hideAllIndicators={chartPrefs.hideAllIndicators}
        onToggleHideAllIndicators={() =>
          updateChartPreferences({ hideAllIndicators: !chartPrefs.hideAllIndicators })
        }
        drawingCount={visibleDrawings.length}
        indicatorCount={activeIndicators.length}
        onOpenObjectTree={() => setShowObjectTree((v) => !v)}
        onClearDrawings={onClearDrawings}
        onClearIndicators={onClearIndicators}
        favoriteTools={chartPrefs.favoriteDrawingTools}
        onToggleFavoriteTool={handleToggleFavoriteTool}
        showFavoritesToolbar={chartPrefs.showFavoritesToolbar}
        onToggleFavoritesToolbar={() =>
          updateChartPreferences({ showFavoritesToolbar: !chartPrefs.showFavoritesToolbar })
        }
        collapsed={!chartPrefs.showDrawingRail}
        onToggleCollapsed={() =>
          updateChartPreferences({ showDrawingRail: !chartPrefs.showDrawingRail })
        }
      />
      )}
      </div>
      <ChartBottomRangeBar prefs={chartPrefs} onSelectRange={handleSelectDateRange} />
    </div>
  );
}

// ── Local helper: Build chart data (candles + volume) ────────

type CandleRow = CandlestickData<Time> & { volume: number };

// Treat values below 1e12 as seconds, at/above as milliseconds.
function secOrMsToMs(v: number): number {
  return v < 1_000_000_000_000 ? v * 1000 : v;
}

// Normalise a raw candle's timestamp (seconds, ms, or ISO string) to unix seconds.
function candleTimeSec(c: Candle): number {
  let tMs = NaN;
  if (typeof c.time === "number" && c.time > 0) tMs = secOrMsToMs(c.time);
  else if (typeof c.timestamp === "number" && c.timestamp > 0) tMs = secOrMsToMs(c.timestamp);
  else if (typeof c.timestamp === "string") tMs = Date.parse(c.timestamp);
  return Number.isNaN(tMs) ? NaN : Math.floor(tMs / 1000);
}

function toCandleRow(c: Candle): CandleRow {
  return {
    time: candleTimeSec(c) as Time,
    open: Number(c.open),
    high: Number(c.high),
    low: Number(c.low),
    close: Number(c.close),
    volume: Number(c.volume) || 0,
  };
}

// Keep the last row for each timestamp (input must be time-sorted ascending).
function dedupeByTime(sorted: CandleRow[]): CandleRow[] {
  const out: CandleRow[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i]!;
    const next = sorted[i + 1];
    if (!next || (cur.time as number) !== (next.time as number)) out.push(cur);
  }
  return out;
}

function useChartData(candles: Candle[], colors: { volumeUp: string; volumeDown: string }) {
  return useMemo(() => {
    const sorted = candles
      .map(toCandleRow)
      .filter((c) => !Number.isNaN(c.time as number) && (c.time as number) > 0)
      .sort((a, b) => (a.time as number) - (b.time as number));
    const deduped = dedupeByTime(sorted);

    const chartData: CandlestickData<Time>[] = deduped.map(({ volume: _v, ...rest }) => rest);
    const volumeData: HistogramData<Time>[] = deduped.map((c) => ({
      time: c.time,
      value: c.volume,
      color: c.close >= c.open ? colors.volumeUp : colors.volumeDown,
    }));

    return { chartData, volumeData };
  }, [candles, colors.volumeUp, colors.volumeDown]);
}
