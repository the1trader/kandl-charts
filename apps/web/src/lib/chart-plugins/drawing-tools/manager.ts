import type { IChartApi, ISeriesApi, SeriesType } from "lightweight-charts";
import type {
  DrawingLine,
  DrawingTool,
  DrawingType,
  MagnetMode,
} from "../../../pages/trading/constants";
import { DrawingsPrimitive, type PositionMarketData } from "./drawings-primitive";
import { dist, type Pt, snapAngle } from "./geometry";
import { hitTest } from "./hit-test";
import {
  clampHandlePrice,
  clampTargetPrice,
  defaultStopDistance,
  lastUsedRiskDistance,
  sideDir,
  stopDistanceFromCursor,
  stopPriceFor,
  type PositionSide,
} from "./position-placement";
import { makeResolveCtx, type ResolveCtx, resolveEntry, timeToX, xToTime } from "./resolve";
import { rightClickAction } from "./right-click";
import type { DataPoint, DrawingCallbacks, Hit, ResolvedEntry } from "./types";

export type { PositionMarketData };

// Releasing the pointer farther than this from the first anchor commits the
// drawing in one press-drag-release gesture (otherwise we wait for a second
// click), mirroring TradingView's dual placement modes.
const DRAG_COMMIT_THRESHOLD_PX = 10;

// Magnet mode: snap an anchor's price to the nearest O/H/L/C of the bar under
// the cursor when within this many pixels (TradingView's "weak magnet").
const MAGNET_THRESHOLD_PX = 14;

// Object snapping: snap a placed/dragged anchor onto another drawing's anchor
// when the cursor is within this many pixels of it.
const SNAP_ANCHOR_PX = 8;

// Touch input gets fat-finger-friendly hit tolerances and a long-press menu.
const TOUCH_HIT_SCALE = 2;
const LONG_PRESS_MS = 500;
const LONG_PRESS_CANCEL_PX = 10;

// TradingView keyboard shortcuts (Alt+key, matched on physical key code).
const TOOL_SHORTCUTS: Record<string, DrawingTool> = {
  KeyT: "trendline",
  KeyH: "horizontal",
  KeyJ: "horizontal-ray",
  KeyV: "vertical",
  KeyF: "fibonacci",
  KeyM: "measure",
  KeyB: "brush",
  KeyL: "long-position",
  KeyS: "short-position",
};

/** Alt+Shift+key tools (TradingView: rectangle, text). Alt+R alone resets the view. */
const TOOL_SHIFT_SHORTCUTS: Record<string, DrawingTool> = {
  KeyR: "rectangle",
  KeyT: "text",
};

interface OhlcBar {
  open: number;
  high: number;
  low: number;
  close: number;
}

function asOhlc(bar: object): OhlcBar | null {
  const b = bar as Partial<OhlcBar>;
  const valid =
    typeof b.open === "number" &&
    typeof b.high === "number" &&
    typeof b.low === "number" &&
    typeof b.close === "number";
  return valid ? (b as OhlcBar) : null;
}

/** Minimal cross-input event surface shared by mouse and touch paths. */
interface TakeoverEvt {
  shiftKey: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
}

function evtFromTouch(e: TouchEvent): TakeoverEvt {
  return {
    shiftKey: false,
    preventDefault: () => e.preventDefault(),
    stopPropagation: () => e.stopPropagation(),
  };
}

/** Drop undefined-valued keys so a style default never overwrites with undefined. */
function definedOnly<T extends object>(obj: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(obj) as Array<keyof T>) {
    if (obj[key] !== undefined) out[key] = obj[key];
  }
  return out;
}

function isTextInputTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName);
}

interface GroupMember {
  origin: DrawingLine;
  entry: ResolvedEntry;
}

interface DragState {
  hit: Hit;
  startX: number;
  startY: number;
  origin: DrawingLine;
  originEntry: ResolvedEntry;
  /** Other selected drawings that move together on body drags. */
  group: GroupMember[];
  moved: boolean;
  isTouch: boolean;
}

interface PlacingState {
  p1: DataPoint;
  startX: number;
  startY: number;
  /** Path tool: vertices clicked so far (p1 is the first). */
  pathPoints?: DataPoint[];
  /**
   * Position tool: stop distance fixed at placement start (see
   * position-placement.ts). The drag sets the target only; the stop never
   * follows it. Shift-dragging updates this distance instead.
   */
  posStopDist?: number;
  /** Position tool: latest target point from the drag (kept across Shift). */
  posTarget?: DataPoint;
}

export interface DrawingToolsManagerOptions {
  chart: IChartApi;
  series: ISeriesApi<SeriesType>;
  container: HTMLElement;
  /** Chart timeframe interval in seconds — used for whitespace extrapolation. */
  intervalSec: number;
  /** Current timeframe label, stamped on new drawings as createdTf. */
  timeframe: string;
  /** Account equity — drives the position tool's $-risk / size readout. */
  accountEquity?: number;
  /** Symbol contract size (units per 1.0 lot) for position quantity. */
  contractSize?: number;
  /** Chart background colour — masks lines behind drawing text. */
  background?: string;
  callbacks: DrawingCallbacks;
}

/**
 * TradingView-style interaction layer for chart drawings.
 *
 * Placement: arm a tool, then click-move-click or press-drag-release with a
 * live preview. Editing: hover highlights, drag anchors or bodies (Shift =
 * 45° snap, magnet = OHLC snap), shift-click multi-selects and body drags
 * move the whole group, Delete removes the selection, Escape cancels. Touch
 * gets scaled hit targets, drag support, and long-press for settings.
 * Pointer-down events that land on a drawing are stopped in the capture
 * phase so the chart never pans underneath a drag.
 */
export class DrawingToolsManager {
  private readonly chart: IChartApi;
  private readonly series: ISeriesApi<SeriesType>;
  private readonly container: HTMLElement;
  private readonly cb: DrawingCallbacks;
  private readonly primitive: DrawingsPrimitive;
  // Mutable: the chart instance persists across timeframe changes (TradingView
  // behavior), so these are updated in place via updateTimeframe rather than
  // recreating the manager.
  private intervalSec: number;
  private timeframe: string;

  private tool: DrawingTool = "none";
  private drawings: DrawingLine[] = [];
  private placing: PlacingState | null = null;
  private drag: DragState | null = null;
  private marquee: {
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    additive: boolean;
    baseIds: string[];
  } | null = null;
  private selectedIds: string[] = [];
  private hoveredId: string | null = null;
  private magnetMode: MagnetMode = "none";
  private stayInMode = false;
  private longPress: { timer: number; id: string; startPos: Pt } | null = null;
  // The measure tool is a throwaway gesture: its result lingers as a preview
  // (never committed/persisted) until the next pointer-down or Escape.
  private measureResult: DrawingLine | null = null;
  // Copy/paste clipboard (deep copies of the drawings copied with Ctrl/Cmd+C).
  private clipboard: DrawingLine[] = [];
  // Per-type style defaults new drawings inherit (set via the settings dialog).
  private styleDefaults: Record<string, Partial<DrawingLine>> = {};

  constructor(opts: DrawingToolsManagerOptions) {
    this.chart = opts.chart;
    this.series = opts.series;
    this.container = opts.container;
    this.cb = opts.callbacks;
    this.intervalSec = opts.intervalSec;
    this.timeframe = opts.timeframe;
    this.primitive = new DrawingsPrimitive();
    this.primitive.setIntervalSec(opts.intervalSec);
    this.primitive.setAccountEquity(opts.accountEquity ?? 0);
    this.primitive.setContractSize(opts.contractSize ?? 0);
    if (opts.background) this.primitive.setBackground(opts.background);
    this.series.attachPrimitive(this.primitive);
    this.container.addEventListener("mousedown", this.handleMouseDown, true);
    this.container.addEventListener("dblclick", this.handleDblClick);
    this.container.addEventListener("contextmenu", this.handleContextMenu);
    this.container.addEventListener("touchstart", this.handleTouchStart, {
      capture: true,
      passive: false,
    });
    window.addEventListener("mousemove", this.handleMouseMove);
    window.addEventListener("mouseup", this.handleMouseUp);
    window.addEventListener("touchmove", this.handleTouchMove, { passive: false });
    window.addEventListener("touchend", this.handleTouchEnd);
    window.addEventListener("touchcancel", this.handleTouchEnd);
    window.addEventListener("keydown", this.handleKeyDown);
  }

  destroy(): void {
    this.clearLongPress();
    this.container.removeEventListener("mousedown", this.handleMouseDown, true);
    this.container.removeEventListener("dblclick", this.handleDblClick);
    this.container.removeEventListener("contextmenu", this.handleContextMenu);
    this.container.removeEventListener("touchstart", this.handleTouchStart, true);
    window.removeEventListener("mousemove", this.handleMouseMove);
    window.removeEventListener("mouseup", this.handleMouseUp);
    window.removeEventListener("touchmove", this.handleTouchMove);
    window.removeEventListener("touchend", this.handleTouchEnd);
    window.removeEventListener("touchcancel", this.handleTouchEnd);
    window.removeEventListener("keydown", this.handleKeyDown);
    try {
      this.series.detachPrimitive(this.primitive);
    } catch {
      /* chart already removed */
    }
    this.container.style.cursor = "";
  }

  setTool(tool: DrawingTool): void {
    if (this.tool === tool) return;
    this.tool = tool;
    this.cancelPlacement();
    this.applyCursor(null);
  }

  setMagnetMode(mode: MagnetMode): void {
    this.magnetMode = mode;
  }

  setStyleDefaults(defaults: Record<string, Partial<DrawingLine>>): void {
    this.styleDefaults = defaults;
  }

  setStayInDrawingMode(enabled: boolean): void {
    this.stayInMode = enabled;
  }

  setAccountEquity(equity: number): void {
    this.primitive.setAccountEquity(equity);
  }

  setContractSize(contractSize: number): void {
    this.primitive.setContractSize(contractSize);
  }

  setBackground(background: string): void {
    this.primitive.setBackground(background);
  }

  /** Candles + live tick for position-tool tracking (derived state only). */
  setPositionMarketData(data: PositionMarketData | null): void {
    this.primitive.setPositionMarketData(data);
  }

  /**
   * Re-point the manager at a new timeframe without recreating it. The chart
   * and drawing primitive stay alive (so drawings never blink out on a TF
   * switch); only the interval used for whitespace extrapolation and the
   * createdTf stamped on new drawings change.
   */
  updateTimeframe(timeframe: string, intervalSec: number): void {
    this.timeframe = timeframe;
    this.intervalSec = intervalSec;
    this.primitive.setIntervalSec(intervalSec);
  }

  /** External selection (e.g. object tree row click). Unknown ids are dropped. */
  setSelection(ids: string[]): void {
    this.select(ids.filter((id) => this.drawings.some((d) => d.id === id)));
  }

  setDrawings(drawings: DrawingLine[]): void {
    // Mid-drag the local copy is authoritative; the post-onUpdate sync will
    // deliver the final state once the drag ends.
    if (this.drag) return;
    this.drawings = drawings.map((d) => ({ ...d }));
    const pruned = this.selectedIds.filter((id) => this.drawings.some((d) => d.id === id));
    if (pruned.length !== this.selectedIds.length) this.select(pruned);
    this.primitive.setDrawings(this.drawings);
  }

  // ── Coordinate helpers ─────────────────────────────────────────────

  private ctx(): ResolveCtx {
    return makeResolveCtx(this.chart, this.series, this.intervalSec);
  }

  /** Pointer position relative to the chart pane, or null when outside it. */
  private posFromClient(clientX: number, clientY: number): Pt | null {
    const rect = this.container.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const timeScale = this.chart.timeScale();
    const paneWidth = timeScale.width();
    const paneHeight = rect.height - timeScale.height();
    if (paneWidth <= 0 || x < 0 || y < 0 || x > paneWidth || y > paneHeight) return null;
    return { x, y };
  }

  /** Pointer position clamped inside the chart pane (used during marquee drags). */
  private clampedPosFromClient(clientX: number, clientY: number): Pt {
    const rect = this.container.getBoundingClientRect();
    const timeScale = this.chart.timeScale();
    const paneWidth = Math.max(1, timeScale.width());
    const paneHeight = Math.max(1, rect.height - timeScale.height());
    return {
      x: Math.max(0, Math.min(paneWidth, clientX - rect.left)),
      y: Math.max(0, Math.min(paneHeight, clientY - rect.top)),
    };
  }

  private eventPos(e: MouseEvent): Pt | null {
    return this.posFromClient(e.clientX, e.clientY);
  }

  private toPoint(p: Pt): DataPoint | null {
    const time = xToTime(this.ctx(), p.x);
    const price = this.series.coordinateToPrice(p.y);
    if (time === null || price === null) return null;
    return { time, price };
  }

  private resolveAll(): ResolvedEntry[] {
    const ctx = this.ctx();
    return this.drawings.map((d) => resolveEntry(d, ctx, "normal"));
  }

  // Build a drawing, then merge the user's saved style default for its type
  // (the measure gesture keeps its fixed look).
  private makeNew(
    tool: DrawingTool,
    p1: DataPoint,
    p2: DataPoint,
    posStopDist?: number,
  ): DrawingLine {
    const d = this.buildNew(tool, p1, p2, posStopDist);
    if (tool === "measure") return d;
    const def = this.styleDefaults[d.type];
    if (!def) return d;
    const merged: DrawingLine = { ...d, ...definedOnly(def) };
    if (d.type === "position") {
      // Geometry is placement state, never style: a saved default must not
      // move the entry/stop/target the drag just set.
      merged.side = d.side;
      merged.price = d.price;
      merged.stopPrice = d.stopPrice;
      merged.targetPrice = d.targetPrice;
    }
    // Preserve tool-specific ray / extended semantics even if regular trendline had extend off.
    if (tool === "ray") {
      merged.extendRight = true;
    } else if (tool === "extended") {
      merged.extendLeft = true;
      merged.extendRight = true;
    }
    return merged;
  }

  private buildNew(
    tool: DrawingTool,
    p1: DataPoint,
    p2: DataPoint,
    posStopDist?: number,
  ): DrawingLine {
    if (tool === "long-position" || tool === "short-position") {
      return this.makePosition(tool === "long-position" ? "long" : "short", p1, p2, posStopDist);
    }
    const base = {
      id: crypto.randomUUID(),
      color: tool === "trendline" || tool === "ray" || tool === "extended" ? "#2962ff" : "#f0b90b",
      width: 2,
      createdTf: this.timeframe,
    };
    if (tool === "horizontal") return { ...base, type: "horizontal", price: p1.price };
    if (tool === "horizontal-ray")
      return { ...base, type: "horizontal-ray", price: p1.price, time: p1.time };
    if (tool === "path" || tool === "brush" || tool === "highlighter")
      return this.makePath([p1, p2], tool);
    if (tool === "callout")
      return {
        ...base,
        type: "callout",
        price: p1.price,
        time: p1.time,
        price2: p2.price,
        time2: p2.time,
        text: "Text",
      };
    if (tool === "cross-line")
      return { ...base, type: "cross-line", price: p1.price, time: p1.time };
    if (tool === "price-label")
      return { ...base, type: "price-label", price: p1.price, time: p1.time };
    if (tool === "vertical") return { ...base, type: "vertical", price: p1.price, time: p1.time };
    const two = { ...base, price: p1.price, time: p1.time, price2: p2.price, time2: p2.time };
    if (tool === "ray") return { ...two, type: "trendline", extendRight: true };
    if (tool === "extended")
      return { ...two, type: "trendline", extendLeft: true, extendRight: true };
    if (tool === "measure")
      return { ...two, type: "trendline", color: "#b2b5be", lineStyle: "dashed" };
    if (tool === "flat-channel" || tool === "arc" || tool === "pitchfork") {
      return { ...two, type: tool, time3: p1.time, price3: 2 * p1.price - p2.price };
    }
    if (tool === "channel") {
      // Offset line defaults parallel and mirrored below so it's visible/draggable.
      return { ...two, type: "channel", time3: p1.time, price3: 2 * p1.price - p2.price };
    }
    if (tool === "text") return { ...two, type: "text", text: "Text" };
    return { ...two, type: tool as DrawingType };
  }

  private makePath(
    points: DataPoint[],
    type: "path" | "brush" | "highlighter" = "path",
  ): DrawingLine {
    const first = points[0]!;
    const last = points[points.length - 1]!;
    return {
      id: crypto.randomUUID(),
      type,
      color: type === "highlighter" ? "#f0b90b" : "#2962ff",
      width: type === "highlighter" ? 12 : 2,
      createdTf: this.timeframe,
      price: first.price,
      time: first.time,
      price2: last.price,
      time2: last.time,
      points: points.map((pt) => ({ ...pt })),
    };
  }

  // Position tool (TradingView workflow): entry = first anchor price; the
  // drag toward the profit side sets the target ONLY. The stop sits at a
  // fixed default distance on the loss side for the whole placement and
  // never mirrors the target (see position-placement.ts for the default
  // distance derivation and the cross-entry clamp). Both levels stay
  // independently draggable afterwards.
  private makePosition(
    side: PositionSide,
    p1: DataPoint,
    p2: DataPoint,
    posStopDist?: number,
  ): DrawingLine {
    const entry = p1.price;
    const stopDist = posStopDist ?? this.defaultStopDistanceFor(entry);
    return {
      id: crypto.randomUUID(),
      type: "position",
      side,
      color: side === "long" ? "#089981" : "#f23645",
      createdTf: this.timeframe,
      price: entry,
      time: Math.min(p1.time, p2.time),
      time2: Math.max(p1.time, p2.time),
      targetPrice: clampTargetPrice(side, entry, p2.price, stopDist),
      stopPrice: stopPriceFor(side, entry, stopDist),
      riskPct: 1,
      // Clean compact stats by default for new setups; saved defaults can
      // override. Positions saved before compact mode have no flag and keep
      // the full readout.
      compactStats: true,
      // Hidden at rest so zones don't cover candles; hover/select reveals.
      posStatsMode: "hover",
      width: 2,
    };
  }

  private positionSide(): PositionSide | null {
    if (this.tool === "long-position") return "long";
    if (this.tool === "short-position") return "short";
    return null;
  }

  /**
   * Default stop distance for a placement starting at `entry`: last-used
   * risk distance on this symbol, else 1× ATR(14) of the loaded candles
   * (derivation + clamps in position-placement.ts).
   */
  private defaultStopDistanceFor(entry: number): number {
    const candles = this.series
      .data()
      .slice(-64)
      .map((bar) => asOhlc(bar))
      .filter((c): c is OhlcBar => c !== null);
    return defaultStopDistance(entry, candles, lastUsedRiskDistance(this.drawings));
  }

  // ── Mouse handlers ─────────────────────────────────────────────────

  private handleMouseDown = (e: MouseEvent): void => {
    if (e.button === 2) {
      // Right-button press with a tool in hand on the plot: stop the chart
      // panning under it, but do NOT put the tool down yet — that happens on
      // contextmenu, otherwise the menu would open on the same click.
      if (this.tool !== "none" && this.eventPos(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    if (e.button !== 0) return;
    const pos = this.eventPos(e);
    if (!pos) return;
    this.clearMeasure();
    if (this.tool !== "none") {
      this.placementStart(pos, e);
      return;
    }
    // TradingView Cmd/Ctrl + Drag marquee box selection (or Cmd/Ctrl + Click toggle).
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      e.stopPropagation();
      this.marquee = {
        startX: pos.x,
        startY: pos.y,
        curX: pos.x,
        curY: pos.y,
        additive: e.shiftKey,
        baseIds: e.shiftKey ? [...this.selectedIds] : [],
      };
      this.primitive.setMarquee({ x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y });
      this.applyCursor("crosshair");
      return;
    }
    this.selectionStart(pos, e, false);
  };

  private handleMouseMove = (e: MouseEvent): void => {
    if (this.marquee) {
      const clamped = this.clampedPosFromClient(e.clientX, e.clientY);
      this.marquee.curX = clamped.x;
      this.marquee.curY = clamped.y;
      const rect = {
        x1: this.marquee.startX,
        y1: this.marquee.startY,
        x2: clamped.x,
        y2: clamped.y,
      };
      this.primitive.setMarquee(rect);
      if (dist({ x: rect.x1, y: rect.y1 }, { x: rect.x2, y: rect.y2 }) >= 4) {
        const hitIds = entriesInMarquee(this.resolveAll(), rect);
        const merged = this.marquee.additive
          ? Array.from(new Set([...this.marquee.baseIds, ...hitIds]))
          : hitIds;
        this.select(merged);
      }
      return;
    }
    const pos = this.eventPos(e);
    if (this.drag) {
      if (pos) this.dragMove(pos, e.shiftKey);
      return;
    }
    if (!pos) {
      this.hoverHit(null);
      return;
    }
    if (this.placing) {
      this.placingMove(pos, e.shiftKey);
      return;
    }
    if (this.tool === "none") this.hoverHit(hitTest(this.resolveAll(), pos));
  };

  private handleMouseUp = (e: MouseEvent): void => {
    if (this.marquee) {
      const m = this.marquee;
      this.marquee = null;
      this.primitive.setMarquee(null);
      this.applyCursor(null);
      const dragged = dist({ x: m.startX, y: m.startY }, { x: m.curX, y: m.curY }) >= 4;
      if (dragged) {
        const hitIds = entriesInMarquee(this.resolveAll(), {
          x1: m.startX,
          y1: m.startY,
          x2: m.curX,
          y2: m.curY,
        });
        const merged = m.additive ? Array.from(new Set([...m.baseIds, ...hitIds])) : hitIds;
        this.select(merged);
      } else {
        const hit = hitTest(this.resolveAll(), { x: m.startX, y: m.startY });
        if (hit) this.toggleSelection(hit.id);
        else if (!m.additive) this.select([]);
      }
      return;
    }
    if (this.drag) {
      this.endDrag();
      return;
    }
    if (this.placing) this.maybeCommitPlacement(this.eventPos(e), e.shiftKey);
  };

  private handleDblClick = (e: MouseEvent): void => {
    if (this.tool === "path" && this.placing?.pathPoints) {
      e.preventDefault();
      e.stopPropagation();
      this.finishPath();
      return;
    }
    if (this.tool !== "none") return;
    const pos = this.eventPos(e);
    if (!pos) return;
    const hit = hitTest(this.resolveAll(), pos);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    this.select([hit.id]);
    this.cb.onRequestSettings?.(hit.id);
  };

  private handleContextMenu = (e: MouseEvent): void => {
    const pos = this.eventPos(e);
    // Outside the plot (price/time axis): the axis menu opens and an armed
    // tool stays armed — TradingView behavior, handled by ChartPanel.
    if (!pos) return;
    const hit = this.tool === "none" ? hitTest(this.resolveAll(), pos) : null;
    const action = rightClickAction({
      tool: this.tool,
      placing: this.placing !== null,
      pathPoints: this.tool === "path" ? (this.placing?.pathPoints?.length ?? 0) : 0,
      keepDrawing: this.stayInMode,
      onAxis: false,
      hitDrawing: hit !== null,
    });
    if (action === "chart-menu" || action === "axis-menu") return;
    e.preventDefault();
    e.stopPropagation();
    if (action === "drawing-menu") {
      if (!hit) return;
      if (!this.selectedIds.includes(hit.id)) this.select([hit.id]);
      this.cb.onContextMenu?.(hit.id, e.clientX, e.clientY);
      return;
    }
    // Tool in hand takes this right-click: put it down, open no menu. The
    // parent suppresses its chart menu for this click via the callback.
    this.cb.onRightClickPutDown?.();
    this.clearMeasure();
    if (action === "put-down-finish-path") {
      this.finishPath(true);
      return;
    }
    // Abandon a half-placed drawing (position included — nothing drops) or
    // simply deselect the armed tool. Keep-drawing mode does not save it.
    this.cancelPlacement();
    this.tool = "none";
    this.applyCursor(null);
    this.cb.onToolFinished();
  };

  // ── Touch handlers ─────────────────────────────────────────────────

  private handleTouchStart = (e: TouchEvent): void => {
    if (e.touches.length !== 1) return; // pinch / two-finger → chart
    const t = e.touches[0]!;
    const pos = this.posFromClient(t.clientX, t.clientY);
    if (!pos) return;
    if (this.tool !== "none") {
      this.placementStart(pos, evtFromTouch(e));
      return;
    }
    const hit = this.selectionStart(pos, evtFromTouch(e), true);
    if (hit) this.startLongPress(hit.id, pos);
  };

  private handleTouchMove = (e: TouchEvent): void => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0]!;
    const pos = this.posFromClient(t.clientX, t.clientY);
    this.cancelLongPressIfMoved(pos);
    if (this.drag) {
      e.preventDefault(); // keep the page/chart from scrolling mid-drag
      if (pos) this.dragMove(pos, false);
      return;
    }
    if (this.placing && pos) this.placingMove(pos, false);
  };

  private handleTouchEnd = (e: TouchEvent): void => {
    this.clearLongPress();
    if (this.drag) {
      this.endDrag();
      return;
    }
    if (!this.placing) return;
    const t = e.changedTouches[0];
    this.maybeCommitPlacement(t ? this.posFromClient(t.clientX, t.clientY) : null, false);
  };

  private startLongPress(id: string, pos: Pt): void {
    this.clearLongPress();
    const timer = window.setTimeout(() => {
      this.longPress = null;
      this.drag = null; // long-press opens settings instead of dragging
      this.applyCursor(null);
      this.cb.onRequestSettings?.(id);
    }, LONG_PRESS_MS);
    this.longPress = { timer, id, startPos: pos };
  }

  private cancelLongPressIfMoved(pos: Pt | null): void {
    if (!this.longPress) return;
    if (!pos || dist(pos, this.longPress.startPos) > LONG_PRESS_CANCEL_PX) this.clearLongPress();
  }

  private clearLongPress(): void {
    if (!this.longPress) return;
    window.clearTimeout(this.longPress.timer);
    this.longPress = null;
  }

  // ── Keyboard ───────────────────────────────────────────────────────

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (isTextInputTarget(e.target)) return;
    if (this.handleHistoryShortcut(e) || this.handleToolShortcut(e)) return;
    if (this.handleClipboardShortcut(e) || this.handleArrowNudge(e)) return;
    if (e.key === "Enter" && this.tool === "path" && this.placing?.pathPoints) {
      e.preventDefault();
      this.finishPath();
      return;
    }
    if (e.key === "Escape") {
      this.handleEscape();
      return;
    }
    if (
      (e.key === "Delete" || e.key === "Backspace") &&
      this.selectedIds.length > 0 &&
      !this.drag
    ) {
      e.preventDefault();
      this.removeSelected();
    }
  };

  /** Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y redo. */
  private handleHistoryShortcut(e: KeyboardEvent): boolean {
    if (!e.ctrlKey && !e.metaKey) return false;
    if (e.code === "KeyZ") {
      e.preventDefault();
      if (e.shiftKey) this.cb.onRedo?.();
      else this.cb.onUndo?.();
      return true;
    }
    if (e.code === "KeyY") {
      e.preventDefault();
      this.cb.onRedo?.();
      return true;
    }
    return false;
  }

  /** Alt+T/H/F/R arms the matching drawing tool. */
  private handleToolShortcut(e: KeyboardEvent): boolean {
    if (!e.altKey || e.ctrlKey || e.metaKey) return false;
    const tool = e.shiftKey ? TOOL_SHIFT_SHORTCUTS[e.code] : TOOL_SHORTCUTS[e.code];
    if (!tool) return false;
    e.preventDefault();
    this.cb.onSelectTool?.(tool);
    return true;
  }

  /** Ctrl/Cmd+C copy, +V paste, +D duplicate the current selection. */
  private handleClipboardShortcut(e: KeyboardEvent): boolean {
    if (!e.ctrlKey && !e.metaKey) return false;
    if (e.code === "KeyC") {
      this.copySelected();
      return true;
    }
    if (e.code === "KeyV") {
      e.preventDefault();
      this.pasteClipboard();
      return true;
    }
    if (e.code === "KeyD") {
      e.preventDefault();
      this.copySelected();
      this.pasteClipboard();
      return true;
    }
    return false;
  }

  /** Arrow keys nudge the selection 1px (10px with Shift). */
  private handleArrowNudge(e: KeyboardEvent): boolean {
    const deltas: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const d = deltas[e.key];
    if (!d || this.selectedIds.length === 0) return false;
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    this.nudgeSelected(d[0] * step, d[1] * step);
    return true;
  }

  private copySelected(): void {
    this.clipboard = this.drawings
      .filter((d) => this.selectedIds.includes(d.id))
      .map((d) => ({ ...d, points: d.points?.map((v) => ({ ...v })) }));
  }

  private pasteClipboard(): void {
    if (this.clipboard.length === 0) return;
    const dt = this.intervalSec * 3; // paste a few bars to the right
    const created = this.clipboard.map((d) => this.offsetCopy(d, dt));
    this.drawings = [...this.drawings, ...created];
    this.primitive.setDrawings(this.drawings);
    for (const d of created) this.cb.onAdd({ ...d });
    this.select(created.map((c) => c.id));
  }

  private offsetCopy(d: DrawingLine, dt: number): DrawingLine {
    return {
      ...d,
      id: crypto.randomUUID(),
      time: d.time != null ? d.time + dt : undefined,
      time2: d.time2 != null ? d.time2 + dt : undefined,
      time3: d.time3 != null ? d.time3 + dt : undefined,
      points: d.points?.map((v) => ({ time: v.time + dt, price: v.price })),
    };
  }

  private nudgeSelected(dx: number, dy: number): void {
    const entries = this.resolveAll();
    const updates: DrawingLine[] = [];
    for (const id of this.selectedIds) {
      const origin = this.drawings.find((d) => d.id === id);
      const entry = entries.find((en) => en.d.id === id);
      if (!origin || !entry || origin.locked) continue;
      const u = this.shiftDrawing(origin, entry, dx, dy);
      if (u) updates.push(u);
    }
    if (updates.length === 0) return;
    const byId = new Map(updates.map((u) => [u.id, u]));
    this.drawings = this.drawings.map((d) => byId.get(d.id) ?? d);
    this.primitive.setDrawings(this.drawings);
    for (const u of updates) this.cb.onUpdate({ ...u });
  }

  private handleEscape(): void {
    this.clearMeasure();
    if (this.marquee) {
      this.marquee = null;
      this.primitive.setMarquee(null);
      this.applyCursor(null);
    }
    if (this.tool !== "none") {
      // Esc is the same put-down as right-click: a path with 2+ vertices
      // finishes, anything half-placed is abandoned.
      if (this.tool === "path" && (this.placing?.pathPoints?.length ?? 0) >= 2) {
        this.finishPath(true);
        return;
      }
      this.tool = "none";
      this.cancelPlacement();
      this.applyCursor(null);
      this.cb.onToolFinished();
      return;
    }
    this.select([]);
  }

  // ── Placement ──────────────────────────────────────────────────────

  private placementStart(pos: Pt, e: TakeoverEvt): void {
    const pt = this.pointFor(pos, e.shiftKey, this.placementAnchorPx());
    if (!pt) return;
    // Take the event over so the chart doesn't pan while drawing.
    e.preventDefault();
    e.stopPropagation();
    if (
      this.tool === "horizontal" ||
      this.tool === "horizontal-ray" ||
      this.tool === "vertical" ||
      this.tool === "text" ||
      this.tool === "price-label" ||
      this.tool === "cross-line"
    ) {
      this.commitDrawing(this.makeNew(this.tool, pt, pt));
      return;
    }
    if (this.tool === "path") {
      this.pathClick(pos, pt);
      return;
    }
    if (this.tool === "brush" || this.tool === "highlighter") {
      this.placing = { p1: pt, startX: pos.x, startY: pos.y, pathPoints: [pt] };
      this.primitive.setPreview(this.makePath([pt, pt], this.tool));
      return;
    }
    if (this.placing) {
      const side = this.positionSide();
      if (side && e.shiftKey) {
        // Shift-click finishes placement by setting the stop; the target
        // stays where the drag left it.
        this.placing.posStopDist = stopDistanceFromCursor(side, this.placing.p1.price, pt.price);
        this.commitPlacement(this.placing.p1, this.placing.posTarget ?? pt);
        return;
      }
      this.commitPlacement(this.placing.p1, pt);
      return;
    }
    const side = this.positionSide();
    if (side) {
      // Fix the stop distance now; the whole drag then sets the target
      // only. Preview starts at 1R so the box is visible before dragging.
      const stopDist = this.defaultStopDistanceFor(pt.price);
      const target = { time: pt.time, price: pt.price + sideDir(side) * stopDist };
      this.placing = {
        p1: pt,
        startX: pos.x,
        startY: pos.y,
        posStopDist: stopDist,
        posTarget: target,
      };
      this.primitive.setPreview(this.makeNew(this.tool, pt, target, stopDist));
      return;
    }
    this.placing = { p1: pt, startX: pos.x, startY: pos.y };
    this.primitive.setPreview(this.makeNew(this.tool, pt, pt));
  }

  // Path tool: every click drops a vertex. Clicking the last vertex again,
  // double-clicking, or pressing Enter finishes (TradingView behavior).
  private pathClick(pos: Pt, pt: DataPoint): void {
    if (!this.placing?.pathPoints) {
      this.placing = { p1: pt, startX: pos.x, startY: pos.y, pathPoints: [pt] };
      this.primitive.setPreview(this.makePath([pt, pt]));
      return;
    }
    const points = this.placing.pathPoints;
    const last = points[points.length - 1]!;
    const lastX = timeToX(this.ctx(), last.time);
    const lastY = this.series.priceToCoordinate(last.price);
    if (
      points.length >= 2 &&
      lastX !== null &&
      lastY !== null &&
      dist(pos, { x: lastX, y: lastY }) <= 6
    ) {
      this.finishPath();
      return;
    }
    points.push(pt);
    this.primitive.setPreview(this.makePath(points));
  }

  private finishPath(forcePutDown = false): void {
    const points = this.placing?.pathPoints;
    if (!points || points.length < 2) {
      this.cancelPlacement();
      if (forcePutDown) {
        this.tool = "none";
        this.applyCursor(null);
        this.cb.onToolFinished();
      }
      return;
    }
    // Style defaults for path drawings, like every other tool.
    const d = this.makePath(points);
    const def = this.styleDefaults[d.type];
    this.commitDrawing(def ? { ...d, ...definedOnly(def), points: d.points } : d, forcePutDown);
  }

  // Branches the measure tool (a throwaway readout) away from the persist path.
  private commitPlacement(p1: DataPoint, p2: DataPoint): void {
    if (this.tool === "measure") {
      this.finishMeasure(p1, p2);
      return;
    }
    this.commitDrawing(this.makeNew(this.tool, p1, p2, this.placing?.posStopDist));
  }

  private finishMeasure(p1: DataPoint, p2: DataPoint): void {
    this.placing = null;
    this.measureResult = {
      id: "measure",
      type: "trendline",
      color: "#b2b5be",
      lineStyle: "dashed",
      price: p1.price,
      time: p1.time,
      price2: p2.price,
      time2: p2.time,
    };
    this.primitive.setPreview(this.measureResult);
    this.tool = "none";
    this.applyCursor(null);
    this.cb.onToolFinished();
  }

  private clearMeasure(): void {
    if (!this.measureResult) return;
    this.measureResult = null;
    this.primitive.setPreview(null);
  }

  private placingMove(pos: Pt, shiftKey: boolean): void {
    const pt = this.pointFor(pos, shiftKey, this.placementAnchorPx());
    if (!pt || !this.placing) return;
    if (this.tool === "path" && this.placing.pathPoints) {
      this.primitive.setPreview(this.makePath([...this.placing.pathPoints, pt]));
      return;
    }
    if ((this.tool === "brush" || this.tool === "highlighter") && this.placing.pathPoints) {
      const points = this.placing.pathPoints;
      const last = points[points.length - 1]!;
      const lastX = timeToX(this.ctx(), last.time);
      const lastY = this.series.priceToCoordinate(last.price);
      if (lastX === null || lastY === null || dist(pos, { x: lastX, y: lastY }) >= 3) {
        points.push(pt);
      }
      this.primitive.setPreview(this.makePath(points, this.tool));
      return;
    }
    const side = this.positionSide();
    if (side) {
      // Drag sets the target only — the stop stays at its fixed distance.
      // Shift-drag instead sets the stop distance, target untouched.
      if (shiftKey) {
        this.placing.posStopDist = stopDistanceFromCursor(side, this.placing.p1.price, pt.price);
      } else {
        this.placing.posTarget = pt;
      }
      this.primitive.setPreview(
        this.makeNew(
          this.tool,
          this.placing.p1,
          this.placing.posTarget ?? pt,
          this.placing.posStopDist,
        ),
      );
      return;
    }
    this.primitive.setPreview(this.makeNew(this.tool, this.placing.p1, pt));
  }

  private maybeCommitPlacement(pos: Pt | null, shiftKey: boolean): void {
    if (this.tool === "path") return; // vertices commit on click, finish explicitly
    if (this.tool === "brush" || this.tool === "highlighter") {
      const points = this.placing?.pathPoints ?? [];
      const d = this.makePath(points.length >= 2 ? points : [points[0]!, points[0]!], this.tool);
      const def = this.styleDefaults[d.type];
      this.commitDrawing(def ? { ...d, ...definedOnly(def), points: d.points } : d);
      return;
    }
    const placing = this.placing!;
    if (!pos || dist(pos, { x: placing.startX, y: placing.startY }) < DRAG_COMMIT_THRESHOLD_PX) {
      return;
    }
    const pt = this.pointFor(pos, shiftKey, this.placementAnchorPx());
    if (!pt) return;
    const side = this.positionSide();
    if (side && shiftKey) {
      // Released while Shift-dragging the stop: commit with the target the
      // drag set before Shift, not the stop-side release point.
      placing.posStopDist = stopDistanceFromCursor(side, placing.p1.price, pt.price);
      this.commitPlacement(placing.p1, placing.posTarget ?? pt);
      return;
    }
    this.commitPlacement(placing.p1, pt);
  }

  private commitDrawing(d: DrawingLine, forcePutDown = false): void {
    this.placing = null;
    this.primitive.setPreview(null);
    this.drawings = [...this.drawings, d];
    this.primitive.setDrawings(this.drawings);
    this.cb.onAdd({ ...d });
    // Keep-drawing keeps the tool armed — except a right-click/Esc finish,
    // which puts it down even in keep-drawing mode (TradingView).
    if (!forcePutDown && this.stayInMode && this.tool !== "none") return;
    this.select([d.id]);
    this.tool = "none";
    this.applyCursor(null);
    this.cb.onToolFinished();
  }

  private cancelPlacement(): void {
    this.placing = null;
    this.primitive.setPreview(null);
  }

  // ── Selection & dragging ───────────────────────────────────────────

  private selectionStart(pos: Pt, e: TakeoverEvt, isTouch: boolean): Hit | null {
    const entries = this.resolveAll();
    const hit = hitTest(entries, pos, isTouch ? TOUCH_HIT_SCALE : 1);
    if (!hit) {
      if (!e.shiftKey) this.select([]);
      return null;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.shiftKey) {
      this.toggleSelection(hit.id);
      return hit;
    }
    if (!this.selectedIds.includes(hit.id)) this.select([hit.id]);
    this.beginDrag(hit, pos, entries, isTouch);
    return hit;
  }

  private toggleSelection(id: string): void {
    const next = this.selectedIds.includes(id)
      ? this.selectedIds.filter((x) => x !== id)
      : [...this.selectedIds, id];
    this.select(next);
  }

  private beginDrag(hit: Hit, pos: Pt, entries: ResolvedEntry[], isTouch: boolean): void {
    const origin = this.drawings.find((d) => d.id === hit.id);
    const originEntry = entries.find((en) => en.d.id === hit.id);
    // Locked drawings are selectable (so they can be unlocked) but never drag.
    if (!origin || !originEntry || origin.locked) return;
    const group = hit.region.kind === "body" ? this.groupFor(hit.id, entries) : [];
    this.drag = {
      hit,
      startX: pos.x,
      startY: pos.y,
      origin: { ...origin },
      originEntry,
      group,
      moved: false,
      isTouch,
    };
    // Resizing keeps the directional arrow; moving the body shows grabbing.
    this.applyCursor(hit.region.kind === "point" ? (hit.region.cursor ?? "grabbing") : "grabbing");
  }

  /** Other selected, unlocked drawings that ride along on a body drag. */
  private groupFor(primaryId: string, entries: ResolvedEntry[]): GroupMember[] {
    if (this.selectedIds.length < 2 || !this.selectedIds.includes(primaryId)) return [];
    const out: GroupMember[] = [];
    for (const id of this.selectedIds) {
      if (id === primaryId) continue;
      const origin = this.drawings.find((d) => d.id === id);
      const entry = entries.find((en) => en.d.id === id);
      if (origin && entry && !origin.locked) out.push({ origin: { ...origin }, entry });
    }
    return out;
  }

  private dragMove(pos: Pt, shiftKey: boolean): void {
    const drag = this.drag!;
    const updates = this.computeDragUpdates(drag, pos, shiftKey);
    if (updates.length === 0) return;
    drag.moved = true;
    const byId = new Map(updates.map((u) => [u.id, u]));
    this.drawings = this.drawings.map((d) => byId.get(d.id) ?? d);
    this.primitive.setDrawings(this.drawings);
  }

  private computeDragUpdates(drag: DragState, pos: Pt, shiftKey: boolean): DrawingLine[] {
    if (drag.hit.region.kind !== "body") {
      const u = this.dragPoint(drag, pos, shiftKey);
      return u ? [u] : [];
    }
    const dx = pos.x - drag.startX;
    const dy = pos.y - drag.startY;
    const updates: DrawingLine[] = [];
    const primary = this.shiftDrawing(drag.origin, drag.originEntry, dx, dy);
    if (!primary) return [];
    updates.push(primary);
    for (const g of drag.group) {
      const u = this.shiftDrawing(g.origin, g.entry, dx, dy);
      if (u) updates.push(u);
    }
    return updates;
  }

  private dragPoint(drag: DragState, pos: Pt, shiftKey: boolean): DrawingLine | null {
    if (drag.hit.region.kind !== "point") return null;
    const pt = this.pointFor(pos, shiftKey, this.dragAnchorPx(drag));
    if (!pt) return null;
    const pointIndex = drag.hit.region.kind === "point" ? drag.hit.region.pointIndex : undefined;
    if (drag.origin.type === "path" && pointIndex != null && drag.origin.points) {
      const points = drag.origin.points.map((v, i) => (i === pointIndex ? pt : v));
      const first = points[0]!;
      const last = points[points.length - 1]!;
      return {
        ...drag.origin,
        points,
        time: first.time,
        price: first.price,
        time2: last.time,
        price2: last.price,
      };
    }
    const updated: DrawingLine = { ...drag.origin };
    const { timeKey, priceKey } = drag.hit.region;
    if (timeKey) updated[timeKey] = pt.time;
    if (priceKey) updated[priceKey] = pt.price;
    if (
      drag.origin.type === "position" &&
      (priceKey === "targetPrice" || priceKey === "stopPrice")
    ) {
      // TP/SL handles are independent, but a level never crosses the entry:
      // dragging across pins it on its own side instead of inverting the
      // setup (same clamp as placement).
      const entry = drag.origin.price;
      const other =
        priceKey === "targetPrice" ? drag.origin.stopPrice : drag.origin.targetPrice;
      updated[priceKey] = clampHandlePrice(
        drag.origin.side === "short" ? "short" : "long",
        entry,
        priceKey === "targetPrice" ? "target" : "stop",
        pt.price,
        other != null ? Math.abs(entry - other) : 0,
      );
    }
    return updated;
  }

  /** Move a whole drawing by a pixel delta (body / group drag). */
  private shiftDrawing(
    origin: DrawingLine,
    entry: ResolvedEntry,
    dx: number,
    dy: number,
  ): DrawingLine | null {
    if (origin.type === "horizontal") {
      if (entry.y1 === null) return null;
      const price = this.series.coordinateToPrice(entry.y1 + dy);
      return price === null ? null : { ...origin, price };
    }
    if (origin.type === "vertical") {
      const p = this.shiftPoint(entry.x1, entry.y1, dx, 0);
      return p ? { ...origin, time: p.time } : null;
    }
    if (origin.type === "cross-line") {
      const p = this.shiftPoint(entry.x1, entry.y1, dx, dy);
      return p ? { ...origin, time: p.time, price: p.price } : null;
    }
    if (origin.type === "horizontal-ray") {
      const p = this.shiftPoint(entry.x1, entry.y1, dx, dy);
      return p ? { ...origin, time: p.time, price: p.price } : null;
    }
    if ((origin.type === "path" || origin.type === "brush" || origin.type === "highlighter") && origin.points) {
      const p = this.shiftPoint(entry.x1, entry.y1, dx, dy);
      if (!p) return null;
      const dTime = p.time - (origin.time ?? p.time);
      const dPrice = p.price - origin.price;
      const points = origin.points.map((v) => ({ time: v.time + dTime, price: v.price + dPrice }));
      const first = points[0]!;
      const last = points[points.length - 1]!;
      return {
        ...origin,
        points,
        time: first.time,
        price: first.price,
        time2: last.time,
        price2: last.price,
      };
    }
    if (origin.type === "position") return this.shiftPosition(origin, entry, dx, dy);
    if (origin.type === "channel" || origin.type === "flat-channel" || origin.type === "arc" || origin.type === "pitchfork")
      return this.shiftChannel(origin, entry, dx, dy);
    const p1 = this.shiftPoint(entry.x1, entry.y1, dx, dy);
    const p2 = this.shiftPoint(entry.x2, entry.y2, dx, dy);
    if (!p1 || !p2) return null;
    return { ...origin, time: p1.time, price: p1.price, time2: p2.time, price2: p2.price };
  }

  // Body-drag a parallel channel: move all three anchors together.
  private shiftChannel(
    origin: DrawingLine,
    entry: ResolvedEntry,
    dx: number,
    dy: number,
  ): DrawingLine | null {
    const p1 = this.shiftPoint(entry.x1, entry.y1, dx, dy);
    const p2 = this.shiftPoint(entry.x2, entry.y2, dx, dy);
    const p3 = this.shiftPoint(entry.x1, entry.y3 ?? entry.y1, dx, dy);
    if (!p1 || !p2 || !p3) return null;
    return {
      ...origin,
      time: p1.time,
      price: p1.price,
      time2: p2.time,
      price2: p2.price,
      time3: p3.time,
      price3: p3.price,
    };
  }

  // Body-drag a position: shift the box in time and every price row together.
  private shiftPosition(
    origin: DrawingLine,
    entry: ResolvedEntry,
    dx: number,
    dy: number,
  ): DrawingLine | null {
    const p = this.shiftPoint(entry.x1, entry.y1, dx, dy);
    if (!p) return null;
    const dPrice = p.price - origin.price;
    const dTime = p.time - (origin.time ?? p.time);
    return {
      ...origin,
      time: (origin.time ?? 0) + dTime,
      time2: (origin.time2 ?? 0) + dTime,
      price: p.price,
      stopPrice: origin.stopPrice != null ? origin.stopPrice + dPrice : undefined,
      targetPrice: origin.targetPrice != null ? origin.targetPrice + dPrice : undefined,
    };
  }

  private shiftPoint(x: number | null, y: number | null, dx: number, dy: number): DataPoint | null {
    if (x === null || y === null) return null;
    return this.toPoint({ x: x + dx, y: y + dy });
  }

  private endDrag(): void {
    const drag = this.drag!;
    this.drag = null;
    this.applyCursor(null);
    if (!drag.moved) return;
    const ids = [drag.hit.id, ...drag.group.map((g) => g.origin.id)];
    for (const id of ids) {
      const d = this.drawings.find((x) => x.id === id);
      if (d) this.cb.onUpdate({ ...d });
    }
  }

  // ── Snapping (Shift = 45° angle, magnet = OHLC price) ──────────────

  /**
   * Resolve a cursor position to a data point, applying Shift angle-snap
   * (trendlines, when an opposite anchor exists) or magnet OHLC snapping.
   */
  private pointFor(pos: Pt, shiftKey: boolean, angleAnchor: Pt | null): DataPoint | null {
    const snapped = this.snapToNearbyAnchor(pos);
    if (snapped) return snapped;
    if (shiftKey && angleAnchor) return this.toPoint(snapAngle(angleAnchor, pos));
    const pt = this.toPoint(pos);
    if (!pt || this.magnetMode === "none") return pt;
    return this.magnetSnap(pt, pos.y);
  }

  // Snap an anchor to a nearby *other* drawing's anchor (object snapping). The
  // currently-selected drawings are skipped so dragging never snaps to itself.
  private snapToNearbyAnchor(pos: Pt): DataPoint | null {
    for (const e of this.resolveAll()) {
      if (this.selectedIds.includes(e.d.id)) continue;
      for (const c of this.anchorPoints(e)) {
        if (dist(pos, { x: c.x, y: c.y }) <= SNAP_ANCHOR_PX)
          return { time: c.time, price: c.price };
      }
    }
    return null;
  }

  private anchorPoints(e: ResolvedEntry): Array<{ x: number; y: number } & DataPoint> {
    const d = e.d;
    const out: Array<{ x: number; y: number } & DataPoint> = [];
    if (e.x1 != null && e.y1 != null && d.time != null) {
      out.push({ x: e.x1, y: e.y1, time: d.time, price: d.price });
    }
    if (e.x2 != null && e.y2 != null && d.time2 != null && d.price2 != null) {
      out.push({ x: e.x2, y: e.y2, time: d.time2, price: d.price2 });
    }
    if (d.type === "path" && d.points && e.pathPts) {
      d.points.forEach((v, i) => {
        const px = e.pathPts![i];
        if (px && px.x !== null && px.y !== null) {
          out.push({ x: px.x, y: px.y, time: v.time, price: v.price });
        }
      });
    }
    if (e.x3 != null && e.y3 != null && d.time3 != null && d.price3 != null) {
      out.push({ x: e.x3, y: e.y3, time: d.time3, price: d.price3 });
    }
    return out;
  }

  /** Pixel position of the first anchor while placing a trendline. */
  private placementAnchorPx(): Pt | null {
    if (!this.placing || this.tool !== "trendline") return null;
    const x = timeToX(this.ctx(), this.placing.p1.time);
    const y = this.series.priceToCoordinate(this.placing.p1.price);
    return x !== null && y !== null ? { x, y } : null;
  }

  /** Pixel position of the anchor opposite the one being dragged. */
  private dragAnchorPx(drag: DragState): Pt | null {
    if (drag.origin.type !== "trendline" || drag.hit.region.kind !== "point") return null;
    const en = drag.originEntry;
    const movingP1 = drag.hit.region.timeKey === "time";
    const x = movingP1 ? en.x2 : en.x1;
    const y = movingP1 ? en.y2 : en.y1;
    return x !== null && y !== null ? { x, y } : null;
  }

  private magnetSnap(pt: DataPoint, cursorY: number): DataPoint {
    const candle = this.candleAt(pt.time);
    if (!candle) return pt;
    let bestPrice = pt.price;
    // Strong magnet always snaps to the nearest OHLC; weak only when close.
    let bestDist = this.magnetMode === "strong" ? Number.POSITIVE_INFINITY : MAGNET_THRESHOLD_PX;
    for (const price of [candle.open, candle.high, candle.low, candle.close]) {
      const y = this.series.priceToCoordinate(price);
      if (y === null) continue;
      const d = Math.abs(y - cursorY);
      if (d < bestDist) {
        bestDist = d;
        bestPrice = price;
      }
    }
    return { time: pt.time, price: bestPrice };
  }

  /** Binary search the series data for the bar at the given unix time. */
  private candleAt(time: number): OhlcBar | null {
    const data = this.series.data();
    let lo = 0;
    let hi = data.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const t = data[mid]!.time as number;
      if (t === time) return asOhlc(data[mid]!);
      if (t < time) lo = mid + 1;
      else hi = mid - 1;
    }
    return null;
  }

  // ── State helpers ──────────────────────────────────────────────────

  private removeSelected(): void {
    const ids = this.selectedIds;
    this.select([]);
    this.drawings = this.drawings.filter((d) => !ids.includes(d.id));
    this.primitive.setDrawings(this.drawings);
    for (const id of ids) this.cb.onRemove(id);
  }

  private select(ids: string[]): void {
    const same =
      ids.length === this.selectedIds.length && ids.every((id, i) => id === this.selectedIds[i]);
    if (same) return;
    this.selectedIds = ids;
    this.primitive.setSelected(ids);
    this.cb.onSelectionChange?.([...ids]);
  }

  private hoverHit(hit: Hit | null): void {
    const id = hit?.id ?? null;
    if (id !== this.hoveredId) {
      this.hoveredId = id;
      this.primitive.setHovered(id);
    }
    this.applyCursor(
      hit ? (hit.region.kind === "point" && hit.region.cursor ? hit.region.cursor : "pointer") : null,
    );
  }

  private applyCursor(cursor: string | null): void {
    if (cursor) {
      this.container.style.cursor = cursor;
      return;
    }
    this.container.style.cursor = this.tool !== "none" ? "crosshair" : "";
  }
}

// ── Marquee box intersection helpers (Cmd/Ctrl + drag multi-select) ──────────

function segIntersectsBox(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): boolean {
  const inBox = (x: number, y: number) => x >= minX && x <= maxX && y >= minY && y <= maxY;
  if (inBox(ax, ay) || inBox(bx, by)) return true;
  // Liang-Barsky line clipping against [minX, maxX] x [minY, maxY]
  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0;
  let t1 = 1;
  const checks: ReadonlyArray<readonly [number, number]> = [
    [-dx, ax - minX],
    [dx, maxX - ax],
    [-dy, ay - minY],
    [dy, maxY - ay],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

function entryIntersectsMarquee(
  e: ResolvedEntry,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): boolean {
  const { d } = e;
  if (d.type === "horizontal") {
    return e.y1 !== null && e.y1 >= minY && e.y1 <= maxY;
  }
  if (d.type === "horizontal-ray") {
    return (
      e.y1 !== null && e.x1 !== null && e.y1 >= minY && e.y1 <= maxY && e.x1 <= maxX
    );
  }
  if ((d.type === "path" || d.type === "brush" || d.type === "highlighter") && e.pathPts) {
    for (let i = 1; i < e.pathPts.length; i++) {
      const a = e.pathPts[i - 1]!;
      const b = e.pathPts[i]!;
      if (a.x === null || a.y === null || b.x === null || b.y === null) continue;
      if (segIntersectsBox(a.x, a.y, b.x, b.y, minX, minY, maxX, maxY)) return true;
    }
    return false;
  }
  if (d.type === "vertical") {
    return e.x1 !== null && e.x1 >= minX && e.x1 <= maxX;
  }
  if (d.type === "trendline" || d.type === "arrow") {
    const seg = e.seg ?? (e.x1 !== null && e.y1 !== null && e.x2 !== null && e.y2 !== null
      ? { x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2 }
      : null);
    if (!seg) return false;
    return segIntersectsBox(seg.x1, seg.y1, seg.x2, seg.y2, minX, minY, maxX, maxY);
  }
  if (d.type === "text") {
    if (e.x1 === null || e.y1 === null) return false;
    return e.x1 >= minX - 24 && e.x1 <= maxX + 24 && e.y1 >= minY - 16 && e.y1 <= maxY + 16;
  }
  const xs = [e.x1, e.x2].filter((v): v is number => v !== null);
  const ys = [e.y1, e.y2, e.y3, e.yStop, e.yTarget].filter(
    (v): v is number => v != null,
  );
  if (xs.length === 0 || ys.length === 0) return false;
  const bx1 = Math.min(...xs);
  const bx2 = Math.max(...xs);
  const by1 = Math.min(...ys);
  const by2 = Math.max(...ys);
  return bx2 >= minX && bx1 <= maxX && by2 >= minY && by1 <= maxY;
}

export function entriesInMarquee(
  entries: readonly ResolvedEntry[],
  rect: { x1: number; y1: number; x2: number; y2: number },
): string[] {
  const minX = Math.min(rect.x1, rect.x2);
  const maxX = Math.max(rect.x1, rect.x2);
  const minY = Math.min(rect.y1, rect.y2);
  const maxY = Math.max(rect.y1, rect.y2);
  const ids: string[] = [];
  for (const e of entries) {
    if (entryIntersectsMarquee(e, minX, minY, maxX, maxY)) ids.push(e.d.id);
  }
  return ids;
}
