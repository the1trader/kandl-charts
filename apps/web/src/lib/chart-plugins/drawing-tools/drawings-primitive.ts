import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type {
  ISeriesPrimitiveAxisView,
  ISeriesPrimitivePaneRenderer,
  ISeriesPrimitivePaneView,
} from "lightweight-charts";
import type { DrawingLine } from "../../../pages/trading/constants";
import { PluginBase } from "../plugin-base";
import { renderEntry } from "./renderers";
import { makeResolveCtx, resolveEntry, timeToX } from "./resolve";
import {
  createPositionLiveEvaluator,
  type PositionCandle,
  type PositionMarketMode,
} from "./position-live";
import { axisDateLabels, axisPriceLabelEntries } from "./settings-model";
import type { DrawCtxInfo, EntryState, ResolvedEntry } from "./types";

export interface MarqueeRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

class DrawingsPaneRenderer implements ISeriesPrimitivePaneRenderer {
  private readonly _entries: ResolvedEntry[];
  private readonly _info: DrawCtxInfo;
  private readonly _marquee: MarqueeRect | null;

  constructor(entries: ResolvedEntry[], info: DrawCtxInfo, marquee: MarqueeRect | null) {
    this._entries = entries;
    this._info = info;
    this._marquee = marquee;
  }

  draw(target: CanvasRenderingTarget2D): void {
    target.useBitmapCoordinateSpace((scope) => {
      for (const e of this._entries) renderEntry(scope, e, this._info);
      if (this._marquee) {
        const ctx = scope.context;
        const hpr = scope.horizontalPixelRatio;
        const vpr = scope.verticalPixelRatio;
        const left = Math.round(Math.min(this._marquee.x1, this._marquee.x2) * hpr);
        const top = Math.round(Math.min(this._marquee.y1, this._marquee.y2) * vpr);
        const width = Math.round(Math.abs(this._marquee.x2 - this._marquee.x1) * hpr);
        const height = Math.round(Math.abs(this._marquee.y2 - this._marquee.y1) * vpr);
        if (width >= 1 && height >= 1) {
          const lw = Math.max(1, Math.round(hpr));
          const half = lw % 2 === 1 ? 0.5 : 0;
          ctx.save();
          ctx.fillStyle = "rgba(41, 98, 255, 0.14)";
          ctx.fillRect(left, top, width, height);
          ctx.strokeStyle = "#2962ff";
          ctx.lineWidth = lw;
          ctx.strokeRect(left + half, top + half, width, height);
          ctx.restore();
        }
      }
    });
  }
}

class DrawingsPaneView implements ISeriesPrimitivePaneView {
  private readonly _source: DrawingsPrimitive;
  private _entries: ResolvedEntry[] = [];
  private _marquee: MarqueeRect | null = null;

  constructor(source: DrawingsPrimitive) {
    this._source = source;
  }

  update(): void {
    this._entries = this._source.resolveEntries();
    this._marquee = this._source.marqueeRect();
  }

  renderer(): ISeriesPrimitivePaneRenderer {
    return new DrawingsPaneRenderer(this._entries, this._source.drawInfo(), this._marquee);
  }
}

class PriceAxisLabelView implements ISeriesPrimitiveAxisView {
  private readonly _source: DrawingsPrimitive;
  private readonly _price: number;
  private readonly _color: string;
  private _y: number | null = null;

  constructor(source: DrawingsPrimitive, price: number, color: string) {
    this._source = source;
    this._price = price;
    this._color = color;
  }

  update(): void {
    this._y = this._source.series.priceToCoordinate(this._price);
  }

  coordinate(): number {
    return this._y ?? -1;
  }

  visible(): boolean {
    return this._y !== null;
  }

  tickVisible(): boolean {
    return true;
  }

  text(): string {
    return this._source.series.priceFormatter().format(this._price);
  }

  textColor(): string {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(this._color.trim());
    if (m) {
      const lum =
        (0.299 * parseInt(m[1]!, 16) +
          0.587 * parseInt(m[2]!, 16) +
          0.114 * parseInt(m[3]!, 16)) /
        255;
      if (lum > 0.65) return "#131722";
    }
    return "#ffffff";
  }

  backColor(): string {
    return this._color;
  }
}

// Price-axis labels per the settings model: horizontal lines label by
// default (toggle can hide), other tools label anchors when Price labels
// is on or while selected. This is the consumer behind the toggle —
// previously the checkbox existed with no renderer behind it.
function appendAxisViews(
  views: PriceAxisLabelView[],
  d: DrawingLine,
  selectedIds: ReadonlySet<string>,
  source: DrawingsPrimitive,
): void {
  // Position entry/TP/SL tags carry their own neutral/green/red colours;
  // every other tool labels in its line colour.
  for (const label of axisPriceLabelEntries(d, selectedIds.has(d.id))) {
    views.push(new PriceAxisLabelView(source, label.price, label.color));
  }
}

/**
 * Market data the position tool evaluates against, pushed per pane by
 * ChartPanel: the pane's candles (already sliced to the replay cursor in
 * replay), the live/last tick, and how that price may be labelled.
 */
export interface PositionMarketData {
  candles: readonly PositionCandle[];
  livePrice: number | null;
  /** Tick time, unix seconds. */
  liveTime: number | null;
  mode: PositionMarketMode;
  /** Replay cursor, unix seconds; evaluation never sees past it. */
  cutoffTime: number | null;
}

/** Date/time label on the time axis for vertical / cross-line drawings. */
class TimeAxisLabelView implements ISeriesPrimitiveAxisView {
  private readonly _source: DrawingsPrimitive;
  private readonly _time: number;
  private readonly _color: string;
  private _x: number | null = null;

  constructor(source: DrawingsPrimitive, time: number, color: string) {
    this._source = source;
    this._time = time;
    this._color = color;
  }

  update(): void {
    this._x = this._source.timeCoordinate(this._time);
  }

  coordinate(): number {
    return this._x ?? -1;
  }

  visible(): boolean {
    return this._x !== null;
  }

  tickVisible(): boolean {
    return true;
  }

  text(): string {
    return new Date(this._time * 1000).toLocaleString(undefined, {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }

  textColor(): string {
    return "#ffffff";
  }

  backColor(): string {
    return this._color;
  }
}

/**
 * Single series primitive that renders every user drawing (plus the in-flight
 * preview) on one canvas pass. Interaction state (hover/selection) is pushed
 * in by DrawingToolsManager.
 */
export class DrawingsPrimitive extends PluginBase {
  private _drawings: DrawingLine[] = [];
  private _preview: DrawingLine | null = null;
  private _selectedIds: Set<string> = new Set();
  private _hoveredId: string | null = null;
  private _marquee: MarqueeRect | null = null;
  private _intervalSec = 60;
  private _accountEquity = 0;
  private _contractSize = 0;
  private _background = "#0b0e14";
  private _market: PositionMarketData | null = null;
  private readonly _posEvaluator = createPositionLiveEvaluator();
  private _rafId: number | null = null;
  private _staleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly _paneViews = [new DrawingsPaneView(this)];
  private _axisViews: PriceAxisLabelView[] = [];
  private _timeAxisViews: TimeAxisLabelView[] = [];

  setDrawings(drawings: DrawingLine[]): void {
    this._drawings = drawings;
    this._rebuildAxisViews();
    this.requestUpdate();
  }

  setPreview(d: DrawingLine | null): void {
    this._preview = d;
    this.requestUpdate();
  }

  setSelected(ids: readonly string[]): void {
    this._selectedIds = new Set(ids);
    this._rebuildAxisViews();
    this.requestUpdate();
  }

  setHovered(id: string | null): void {
    if (this._hoveredId === id) return;
    this._hoveredId = id;
    this.requestUpdate();
  }

  setMarquee(rect: MarqueeRect | null): void {
    this._marquee = rect;
    this.requestUpdate();
  }

  marqueeRect(): MarqueeRect | null {
    return this._marquee;
  }

  setAccountEquity(equity: number): void {
    if (this._accountEquity === equity) return;
    this._accountEquity = equity;
    this.requestUpdate();
  }

  setContractSize(contractSize: number): void {
    if (this._contractSize === contractSize) return;
    this._contractSize = contractSize;
    this.requestUpdate();
  }

  /** Chart background, so label masks match the canvas behind them. */
  setBackground(background: string): void {
    if (!background || this._background === background) return;
    this._background = background;
    this.requestUpdate();
  }

  /**
   * Push the pane's candles + live tick for position tracking. Repaints
   * are rAF-coalesced and skipped entirely when no position is on the
   * pane or nothing relevant changed, so tick rate never becomes redraw
   * rate. Derived state only — drawings/sync payload are untouched.
   */
  setPositionMarketData(data: PositionMarketData | null): void {
    const prev = this._market;
    this._market = data;
    this._armStaleTimer();
    if (!this._hasPosition()) return;
    if (
      prev &&
      data &&
      prev.candles === data.candles &&
      prev.livePrice === data.livePrice &&
      prev.mode === data.mode &&
      prev.cutoffTime === data.cutoffTime
    ) {
      return;
    }
    this._scheduleUpdate();
  }

  private _hasPosition(): boolean {
    return (
      this._preview?.type === "position" ||
      this._drawings.some((d) => d.type === "position" && !d.hidden)
    );
  }

  private _scheduleUpdate(): void {
    if (this._rafId != null) return;
    if (typeof requestAnimationFrame !== "function") {
      this.requestUpdate();
      return;
    }
    this._rafId = requestAnimationFrame(() => {
      this._rafId = null;
      this.requestUpdate();
    });
  }

  /**
   * A live tick that stops arriving (market close, feed drop) must not
   * keep labelling the price "Live": flip to last-price state once the
   * tick is older than max(90s, 2 intervals).
   */
  private _armStaleTimer(): void {
    if (this._staleTimer != null) {
      clearTimeout(this._staleTimer);
      this._staleTimer = null;
    }
    const m = this._market;
    if (!m || m.mode !== "live" || m.liveTime == null) return;
    const staleAfterMs = Math.max(90_000, this._intervalSec * 2_000);
    const delay = m.liveTime * 1000 + staleAfterMs - Date.now();
    if (delay <= 0) {
      this._market = { ...m, mode: "closed" };
      return;
    }
    this._staleTimer = setTimeout(() => {
      this._staleTimer = null;
      if (this._market?.mode === "live") {
        this._market = { ...this._market, mode: "closed" };
        if (this._hasPosition()) this._scheduleUpdate();
      }
    }, delay);
  }

  override detached(): void {
    if (this._rafId != null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (this._staleTimer != null) {
      clearTimeout(this._staleTimer);
      this._staleTimer = null;
    }
    super.detached();
  }

  /** Account context the position tool reads for its $-risk / size readout. */
  drawInfo(): DrawCtxInfo {
    return {
      accountEquity: this._accountEquity,
      contractSize: this._contractSize,
      background: this._background,
      priceFormat: (p: number) => this.series.priceFormatter().format(p),
      posMarketMode: this._market?.mode ?? "closed",
    };
  }

  setIntervalSec(intervalSec: number): void {
    if (this._intervalSec === intervalSec) return;
    this._intervalSec = intervalSec;
    // The interval drives whitespace extrapolation of anchors past either data
    // edge — repaint so a timeframe switch re-resolves drawings immediately
    // rather than waiting for the next unrelated chart paint.
    this.requestUpdate();
  }

  updateAllViews(): void {
    for (const v of this._paneViews) v.update();
    for (const v of this._axisViews) v.update();
    for (const v of this._timeAxisViews) v.update();
  }

  /** X coordinate for an anchor time, with off-grid extrapolation. */
  timeCoordinate(time: number): number | null {
    try {
      return timeToX(makeResolveCtx(this.chart, this.series, this._intervalSec), time);
    } catch {
      return null;
    }
  }

  paneViews(): readonly ISeriesPrimitivePaneView[] {
    return this._paneViews;
  }

  priceAxisViews(): readonly ISeriesPrimitiveAxisView[] {
    return this._axisViews;
  }

  timeAxisViews(): readonly ISeriesPrimitiveAxisView[] {
    return this._timeAxisViews;
  }

  resolveEntries(): ResolvedEntry[] {
    const ctx = makeResolveCtx(this.chart, this.series, this._intervalSec);
    const entries = this._drawings.map((d) => resolveEntry(d, ctx, this._stateFor(d.id)));
    if (this._preview) entries.push(resolveEntry(this._preview, ctx, "preview"));
    // Derived live-tracking state per position (memoized candle scan +
    // tick overlay in the evaluator; geometry/sync payload untouched).
    const m = this._market;
    if (m) {
      for (const e of entries) {
        if (e.d.type !== "position") continue;
        e.posLive = this._posEvaluator.evaluate(e.d, m.candles, {
          livePrice: m.livePrice,
          liveTime: m.liveTime,
          cutoffTime: m.cutoffTime,
        });
        e.yLive =
          e.posLive?.currentPrice != null
            ? this.series.priceToCoordinate(e.posLive.currentPrice)
            : null;
      }
    }
    return entries;
  }

  private _stateFor(id: string): EntryState {
    if (this._selectedIds.has(id)) return "selected";
    if (id === this._hoveredId) return "hovered";
    return "normal";
  }

  private _rebuildAxisViews(): void {
    const views: PriceAxisLabelView[] = [];
    const timeViews: TimeAxisLabelView[] = [];
    for (const d of this._drawings) {
      appendAxisViews(views, d, this._selectedIds, this);
      for (const time of axisDateLabels(d)) {
        timeViews.push(new TimeAxisLabelView(this, time, d.color));
      }
    }
    this._axisViews = views;
    this._timeAxisViews = timeViews;
  }
}
