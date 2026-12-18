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
import { axisDateLabels, axisPriceLabels } from "./settings-model";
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
  for (const price of axisPriceLabels(d, selectedIds.has(d.id))) {
    views.push(new PriceAxisLabelView(source, price, d.color));
  }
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

  /** Account context the position tool reads for its $-risk / size readout. */
  drawInfo(): DrawCtxInfo {
    return {
      accountEquity: this._accountEquity,
      contractSize: this._contractSize,
      background: this._background,
      priceFormat: (p: number) => this.series.priceFormatter().format(p),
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
