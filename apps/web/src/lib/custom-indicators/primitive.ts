/**
 * Lightweight Charts v4.2.3 series primitive for rendering Kandl Script visual
 * output (`boxes`, `bgZones`, `lines`, `hlines`, `markers`, `labels`) with
 * dual z-order pane views (background behind candles, foreground in front) and
 * price-axis pills for `hlines` with `axisLabel: true`.
 */

import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type {
  ISeriesPrimitiveAxisView,
  ISeriesPrimitivePaneRenderer,
  ISeriesPrimitivePaneView,
  SeriesPrimitivePaneViewZOrder,
  Time,
} from "lightweight-charts";
import { PluginBase } from "../chart-plugins/plugin-base.ts";
import {
  renderBackgroundPass,
  renderForegroundPass,
  type BackgroundRenderPayload,
  type ForegroundRenderPayload,
  type ResolvedBgZone,
  type ResolvedBox,
  type ResolvedHLine,
  type ResolvedLabel,
  type ResolvedLine,
  type ResolvedMarker,
} from "./renderers.ts";
import { makeTimeResolver } from "./time-resolve.ts";
import type { OutputScene } from "./types.ts";

class BackgroundPaneRenderer implements ISeriesPrimitivePaneRenderer {
  private readonly _payload: BackgroundRenderPayload;

  constructor(payload: BackgroundRenderPayload) {
    this._payload = payload;
  }

  draw(target: CanvasRenderingTarget2D): void {
    target.useBitmapCoordinateSpace((scope) => {
      renderBackgroundPass(scope, this._payload);
    });
  }
}

class ForegroundPaneRenderer implements ISeriesPrimitivePaneRenderer {
  private readonly _payload: ForegroundRenderPayload;

  constructor(payload: ForegroundRenderPayload) {
    this._payload = payload;
  }

  draw(target: CanvasRenderingTarget2D): void {
    target.useBitmapCoordinateSpace((scope) => {
      renderForegroundPass(scope, this._payload);
    });
  }
}

class BackgroundPaneView implements ISeriesPrimitivePaneView {
  private readonly _source: CustomIndicatorPrimitive;
  private _payload: BackgroundRenderPayload = { bgZones: [], boxes: [], paneWidth: 0 };

  constructor(source: CustomIndicatorPrimitive) {
    this._source = source;
  }

  update(): void {
    this._payload = this._source.resolveBackground();
  }

  renderer(): ISeriesPrimitivePaneRenderer {
    return new BackgroundPaneRenderer(this._payload);
  }

  zOrder(): SeriesPrimitivePaneViewZOrder {
    return "bottom";
  }
}

class ForegroundPaneView implements ISeriesPrimitivePaneView {
  private readonly _source: CustomIndicatorPrimitive;
  private _payload: ForegroundRenderPayload = {
    lines: [],
    hlines: [],
    markers: [],
    labels: [],
    paneWidth: 0,
  };

  constructor(source: CustomIndicatorPrimitive) {
    this._source = source;
  }

  update(): void {
    this._payload = this._source.resolveForeground();
  }

  renderer(): ISeriesPrimitivePaneRenderer {
    return new ForegroundPaneRenderer(this._payload);
  }

  zOrder(): SeriesPrimitivePaneViewZOrder {
    return "top";
  }
}

class CustomHLineAxisView implements ISeriesPrimitiveAxisView {
  private readonly _source: CustomIndicatorPrimitive;
  private readonly _price: number;
  private readonly _color: string;
  private _y: number | null = null;

  constructor(source: CustomIndicatorPrimitive, price: number, color: string) {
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
    return "#ffffff";
  }

  backColor(): string {
    return this._color;
  }
}

interface BarBounds {
  high: number;
  low: number;
}

function isOhlcDatum(d: unknown): d is { time: Time; high: number; low: number } {
  return (
    typeof d === "object" &&
    d !== null &&
    "high" in d &&
    "low" in d &&
    typeof (d as { high: unknown }).high === "number" &&
    typeof (d as { low: unknown }).low === "number"
  );
}

/**
 * Series primitive that draws one or more Kandl Script `OutputScene`s on a
 * single candlestick series.
 */
export class CustomIndicatorPrimitive extends PluginBase {
  private _scenes: OutputScene[] = [];
  private _intervalSec = 60;
  private readonly _bgView = new BackgroundPaneView(this);
  private readonly _fgView = new ForegroundPaneView(this);
  private readonly _paneViews: readonly ISeriesPrimitivePaneView[] = [
    this._bgView,
    this._fgView,
  ];
  private _axisViews: CustomHLineAxisView[] = [];

  setScene(scene: OutputScene | null): void {
    this._scenes = scene ? [scene] : [];
    this._rebuildAxisViews();
    this.requestUpdate();
  }

  setScenes(scenes: readonly OutputScene[]): void {
    this._scenes = [...scenes];
    this._rebuildAxisViews();
    this.requestUpdate();
  }

  setIntervalSec(intervalSec: number): void {
    if (this._intervalSec === intervalSec) return;
    this._intervalSec = intervalSec;
    this.requestUpdate();
  }

  updateAllViews(): void {
    this._bgView.update();
    this._fgView.update();
    for (const av of this._axisViews) av.update();
  }

  paneViews(): readonly ISeriesPrimitivePaneView[] {
    return this._paneViews;
  }

  priceAxisViews(): readonly ISeriesPrimitiveAxisView[] {
    return this._axisViews;
  }

  resolveBackground(): BackgroundRenderPayload {
    const resolver = makeTimeResolver(this.chart, this.series, this._intervalSec);
    const paneWidth = resolver.paneWidth();
    const halfBar = Math.max(2, resolver.barSpacing() * 0.45);
    const bgZones: ResolvedBgZone[] = [];
    const boxes: ResolvedBox[] = [];

    for (const scene of this._scenes) {
      for (const z of scene.bgZones) {
        const x1 = resolver.timeToX(z.startTime);
        const x2 = resolver.timeToX(z.endTime);
        if (x1 === null || x2 === null) continue;
        bgZones.push({
          x1: Math.min(x1, x2) - halfBar,
          x2: Math.max(x1, x2) + halfBar,
          color: z.color,
          label: z.label,
          labelColor: z.labelColor,
        });
      }

      for (const b of scene.boxes) {
        const x1 = resolver.timeToX(b.startTime);
        const x2Raw = resolver.timeToX(b.endTime);
        const yHigh = resolver.priceToY(b.high);
        const yLow = resolver.priceToY(b.low);
        if (x1 === null || x2Raw === null || yHigh === null || yLow === null) continue;

        const left = Math.min(x1, x2Raw) - halfBar;
        const right = b.extendRight
          ? Math.max(Math.max(x1, x2Raw) + halfBar, paneWidth)
          : Math.max(x1, x2Raw) + halfBar;

        boxes.push({
          x1: left,
          x2: right,
          yTop: yHigh,
          yBottom: yLow,
          fillColor: b.fillColor,
          borderColor: b.borderColor,
          borderWidth: b.borderWidth ?? 1,
          borderStyle: b.borderStyle ?? "solid",
          midlineColor: b.midlineColor,
          label: b.label,
          labelColor: b.labelColor,
          labelPosition: b.labelPosition ?? "top",
        });
      }
    }

    return { bgZones, boxes, paneWidth };
  }

  resolveForeground(): ForegroundRenderPayload {
    const resolver = makeTimeResolver(this.chart, this.series, this._intervalSec);
    const paneWidth = resolver.paneWidth();
    const lines: ResolvedLine[] = [];
    const hlines: ResolvedHLine[] = [];
    const markers: ResolvedMarker[] = [];
    const labels: ResolvedLabel[] = [];

    // Lazy lookup map for bar high/low when a marker omits explicit price.
    let barBoundsMap: Map<number, BarBounds> | null = null;
    const getBarBounds = (unixSec: number): BarBounds | undefined => {
      if (!barBoundsMap) {
        barBoundsMap = new Map<number, BarBounds>();
        const seriesData = this.series.data();
        for (let i = 0; i < seriesData.length; i++) {
          const d = seriesData[i];
          if (isOhlcDatum(d) && typeof d.time === "number") {
            barBoundsMap.set(d.time, { high: d.high, low: d.low });
          }
        }
      }
      return barBoundsMap.get(unixSec);
    };

    for (const scene of this._scenes) {
      for (const hl of scene.hlines) {
        if ((hl.pane ?? "main") !== "main") continue;
        const y = resolver.priceToY(hl.price);
        if (y === null) continue;
        hlines.push({
          y,
          color: hl.color,
          lineWidth: hl.lineWidth ?? 1,
          lineStyle: hl.lineStyle ?? "dashed",
          title: hl.title,
        });
      }

      for (const ln of scene.lines) {
        const x1 = resolver.timeToX(ln.startTime);
        const x2 = resolver.timeToX(ln.endTime);
        const y1 = resolver.priceToY(ln.startPrice);
        const y2 = resolver.priceToY(ln.endPrice);
        if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
        lines.push({
          x1,
          y1,
          x2,
          y2,
          color: ln.color,
          lineWidth: ln.lineWidth ?? 1,
          lineStyle: ln.lineStyle ?? "solid",
          label: ln.label,
          labelColor: ln.labelColor,
        });
      }

      for (const m of scene.markers) {
        const x = resolver.timeToX(m.time);
        if (x === null) continue;
        let anchorPrice = m.price;
        if (anchorPrice === undefined) {
          const bounds = getBarBounds(m.time);
          if (!bounds) continue;
          anchorPrice = m.position === "aboveBar" ? bounds.high : bounds.low;
        }
        const y = resolver.priceToY(anchorPrice);
        if (y === null) continue;
        markers.push({
          x,
          y,
          position: m.position,
          shape: m.shape,
          color: m.color,
          text: m.text,
        });
      }

      for (const lb of scene.labels) {
        const x = resolver.timeToX(lb.time);
        const y = resolver.priceToY(lb.price);
        if (x === null || y === null) continue;
        labels.push({
          x,
          y,
          text: lb.text,
          color: lb.color ?? "#f8fafc",
          bgColor: lb.bgColor,
          align: lb.align ?? "left",
        });
      }
    }

    return { lines, hlines, markers, labels, paneWidth };
  }

  private _rebuildAxisViews(): void {
    const views: CustomHLineAxisView[] = [];
    for (const scene of this._scenes) {
      for (const hl of scene.hlines) {
        if ((hl.pane ?? "main") === "main" && hl.axisLabel) {
          views.push(new CustomHLineAxisView(this, hl.price, hl.color));
        }
      }
    }
    this._axisViews = views;
  }
}
