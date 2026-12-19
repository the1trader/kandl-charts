import type { BitmapCoordinatesRenderingScope } from "fancy-canvas";
import type {
  DrawingLine,
  DrawingLineStyle,
  DrawingTextAlignH,
} from "../../../pages/trading/constants";
import {
  alignedBlockOrigin,
  alignedLineOffset,
  labelMaskRect,
  lineLabelOrigin,
  resolveTextAlign,
  segmentIntersectsRect,
  segmentTextAnchor,
  type AlignBox,
} from "./text-align";
import {
  calcPosition,
  formatBalance,
  formatLots,
  formatMoney,
  formatPct,
  positionCalcInput,
  resolvePosStatsMode,
  shouldShowPosStats,
  type PosStatsMode,
  type PositionCalc,
} from "./position-calc";
import {
  effectivePositionLevels,
  formatHitTime,
  formatR,
  isProfitSide,
  normalizedPositionDrawing,
  type PositionLiveState,
  type PositionMarketMode,
} from "./position-live";
import { textColorOf } from "./settings-model";
import type { DrawCtxInfo, EntryState, ResolvedEntry, ResolvedFibLevel } from "./types";

const HANDLE_RADIUS = 4;
const LINE_WIDTH = 1;
const FIB_BAND_ALPHA = 0.08;
const RECT_FILL_ALPHA = 0.14;

function lineColor(d: DrawingLine): string {
  const op = d.opacity ?? 100;
  return op < 100 ? hexToRgba(d.color, Math.max(0, Math.min(1, op / 100))) : d.color;
}

interface BPt {
  x: number;
  y: number;
}

/**
 * Colour + alpha → rgba(). Handles #rgb / #rrggbb / #rrggbbaa and
 * rgb()/rgba() (the colour picker emits rgba() when its opacity < 100).
 * Embedded alpha MULTIPLIES with `alpha` — previously rgba() inputs fell
 * through unchanged, so a picked profit/loss colour rendered fully opaque
 * and position zones became solid blocks covering the candles.
 */
export function hexToRgba(color: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  const rgba = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(color.trim());
  if (rgba) {
    const embedded = rgba[4] !== undefined ? Math.max(0, Math.min(1, Number(rgba[4]))) : 1;
    return `rgba(${rgba[1]}, ${rgba[2]}, ${rgba[3]}, ${embedded * a})`;
  }
  const hex = color.trim().replace(/^#/, "");
  const short = /^([a-f\d])([a-f\d])([a-f\d])$/i.exec(hex);
  if (short) {
    const [r, g, b] = [short[1], short[2], short[3]].map((c) => parseInt(c! + c!, 16));
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  const m = /^([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})?$/i.exec(hex);
  if (!m) return color;
  const embedded = m[4] ? parseInt(m[4], 16) / 255 : 1;
  return `rgba(${parseInt(m[1]!, 16)}, ${parseInt(m[2]!, 16)}, ${parseInt(m[3]!, 16)}, ${embedded * a})`;
}

/** Mix a colour toward white for readable tag text on dark translucent bg. */
function tintForTag(color: string): string {
  const rgba = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i.exec(color.trim());
  const hex = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})/i.exec(color.trim());
  const rgb = rgba
    ? [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])]
    : hex
      ? [parseInt(hex[1]!, 16), parseInt(hex[2]!, 16), parseInt(hex[3]!, 16)]
      : null;
  if (!rgb) return "#e0e3ea";
  const mix = (c: number) => Math.round(c + (255 - c) * 0.45);
  return `rgb(${mix(rgb[0]!)}, ${mix(rgb[1]!)}, ${mix(rgb[2]!)})`;
}

/**
 * Position zone fill alpha. The tasteful default for a new position is
 * 0.07, but that is only a default — the user may set the full 0–100%
 * range in settings and the renderer must honour it (existing drawings
 * keep whatever value they were saved with).
 */
export const POS_FILL_MAX = 1;
export function posFillAlpha(fillOpacity: number | undefined): number {
  const v = fillOpacity ?? 0.07;
  if (!Number.isFinite(v)) return 0.07;
  return Math.max(0, Math.min(POS_FILL_MAX, v));
}

function toBitmap(scope: BitmapCoordinatesRenderingScope, x: number, y: number): BPt {
  return {
    x: Math.round(x * scope.horizontalPixelRatio),
    y: Math.round(y * scope.verticalPixelRatio),
  };
}

function showHandles(e: ResolvedEntry): boolean {
  return e.state === "hovered" || e.state === "selected";
}

// Dash pattern (media px) for each drawing line style.
function dashFor(style: DrawingLineStyle | undefined): readonly number[] | undefined {
  if (style === "dashed") return [6, 6];
  if (style === "dotted") return [2, 3];
  return undefined;
}

function applyDash(
  scope: BitmapCoordinatesRenderingScope,
  dash: readonly number[] | undefined,
): void {
  if (!dash) return;
  scope.context.setLineDash(dash.map((v) => v * scope.horizontalPixelRatio));
}

function strokeLine(
  scope: BitmapCoordinatesRenderingScope,
  a: BPt,
  b: BPt,
  color: string,
  widthMedia: number,
  dash?: readonly number[],
): void {
  const ctx = scope.context;
  const lw = Math.max(1, Math.round(widthMedia * scope.verticalPixelRatio));
  const half = lw % 2 === 1 ? 0.5 : 0;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = "butt";
  applyDash(scope, dash);
  ctx.beginPath();
  ctx.moveTo(a.x + half, a.y + half);
  ctx.lineTo(b.x + half, b.y + half);
  ctx.stroke();
  ctx.restore();
}

/** TradingView-style crisp hollow anchor ring (#131722 interior, #2962ff ring). */
function drawHandle(scope: BitmapCoordinatesRenderingScope, p: BPt, _color: string): void {
  const ctx = scope.context;
  ctx.save();
  ctx.beginPath();
  ctx.arc(p.x, p.y, HANDLE_RADIUS * scope.horizontalPixelRatio, 0, Math.PI * 2);
  ctx.fillStyle = "#131722";
  ctx.fill();
  ctx.lineWidth = 1.5 * scope.horizontalPixelRatio;
  ctx.strokeStyle = "#2962ff";
  ctx.stroke();
  ctx.restore();
}

export function renderEntry(
  scope: BitmapCoordinatesRenderingScope,
  e: ResolvedEntry,
  info: DrawCtxInfo,
): void {
  switch (e.d.type) {
    case "trendline":
      renderTrendline(scope, e, info);
      break;
    case "horizontal":
      renderHorizontal(scope, e, info);
      break;
    case "horizontal-ray":
      renderHorizontalRay(scope, e, info);
      break;
    case "path":
    case "brush":
    case "highlighter":
      renderPath(scope, e, info);
      break;
    case "callout":
      renderCallout(scope, e, info);
      break;
    case "price-label":
      renderPriceLabel(scope, e, info);
      break;
    case "rectangle":
      renderRectangle(scope, e);
      break;
    case "cross-line":
      renderCrossLine(scope, e, info);
      break;
    case "info-line":
    case "trend-angle":
      renderInfoLine(scope, e, info);
      break;
    case "date-range":
    case "price-range":
      renderRange(scope, e, info);
      break;
    case "fibonacci":
      renderFibonacci(scope, e);
      break;
    case "position":
      renderPosition(scope, e, info);
      break;
    case "vertical":
      renderVertical(scope, e, info);
      break;
    case "channel":
      renderChannel(scope, e);
      break;
    case "flat-channel":
      renderFlatChannel(scope, e);
      break;
    case "arc":
      renderArc(scope, e, info);
      break;
    case "pitchfork":
      renderPitchfork(scope, e, info);
      break;
    case "ellipse":
      renderEllipse(scope, e);
      break;
    case "arrow":
      renderArrow(scope, e, info);
      break;
    case "triangle":
      renderTriangle(scope, e);
      break;
    case "text":
      renderText(scope, e);
      break;
    case "fibextension":
      renderFibonacci(scope, e);
      break;
    default:
      break;
  }
}

// ── Parity tools: vertical / channel / shapes / text ─────────────────────────

/** Extend a bitmap segment to the pane edges per extendLeft/Right. */
function extendBitmapSegment(a: BPt, b: BPt, d: DrawingLine, paneWidth: number): [BPt, BPt] {
  const [left, right] = a.x <= b.x ? [a, b] : [b, a];
  if ((!d.extendLeft && !d.extendRight) || right.x - left.x < 0.5) return [a, b];
  const slope = (right.y - left.y) / (right.x - left.x);
  const outL = { ...left };
  const outR = { ...right };
  if (d.extendLeft) {
    outL.y -= slope * outL.x;
    outL.x = 0;
  }
  if (d.extendRight && paneWidth > outR.x) {
    outR.y += slope * (paneWidth - outR.x);
    outR.x = paneWidth;
  }
  return a.x <= b.x ? [outL, outR] : [outR, outL];
}

/** Stats readout at the geometric left/center/right of segment a→b. */
function drawStatsIfEnabled(
  scope: BitmapCoordinatesRenderingScope,
  e: ResolvedEntry,
  a: BPt,
  b: BPt,
): void {
  const isMeasure = e.d.id === "__measure__";
  const show =
    isMeasure || (Boolean(e.d.showStats) && (e.d.alwaysShowStats || e.state === "selected"));
  if (!show || !e.stats || e.stats.length === 0) return;
  const [left, right] = a.x <= b.x ? [a, b] : [b, a];
  const anchor =
    e.d.statsPosition === "left"
      ? left
      : e.d.statsPosition === "center"
        ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        : right;
  drawStatsBox(scope, anchor, e.stats, e.d, a);
}

function renderVertical(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry, info: DrawCtxInfo): void {
  if (e.x1 === null) return;
  const x = Math.round(e.x1 * scope.horizontalPixelRatio);
  strokeLine(
    scope,
    { x, y: 0 },
    { x, y: scope.bitmapSize.height },
    lineColor(e.d),
    e.d.width ?? 1.5,
    dashFor(e.d.lineStyle),
  );
  const block = measureTextBlock(scope, e.d);
  if (block) {
    const align = resolveTextAlign(e.d);
    const gap = 6 * scope.horizontalPixelRatio;
    const origin = alignedBlockOrigin(
      { x: 0, y: 0, width: scope.bitmapSize.width, height: scope.bitmapSize.height },
      block,
      { h: "left", v: align.v },
      6 * scope.verticalPixelRatio,
    );
    origin.x =
      align.h === "left"
        ? x - gap - block.width
        : align.h === "right"
          ? x + gap
          : x - block.width / 2;
    const inset = Math.min(4 * scope.horizontalPixelRatio, Math.max(0, (scope.bitmapSize.width - block.width) / 2));
    origin.x = Math.min(
      Math.max(origin.x, inset),
      Math.max(inset, scope.bitmapSize.width - block.width - inset),
    );
    const mask = labelMaskRect(origin, block, 4 * scope.horizontalPixelRatio);
    const struck = segmentIntersectsRect(
      { x, y: 0 },
      { x, y: scope.bitmapSize.height },
      mask,
    );
    drawTextBlock(scope, origin, block, e.d, align.h, struck ? info.background : undefined);
  }
  // No middle handle: dragging the line body moves it (TV behaviour).
}

// Parallel channel: the main anchor line plus a copy offset by (price3 − price1),
// with a translucent fill between them.
function renderChannel(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry): void {
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null) return;
  if (e.y3 == null) return;
  const dy = (e.y3 - e.y1) * scope.verticalPixelRatio;
  const a1 = toBitmap(scope, e.x1, e.y1);
  const b1 = toBitmap(scope, e.x2, e.y2);
  const [ea, eb] = extendBitmapSegment(a1, b1, e.d, scope.bitmapSize.width);
  const a2 = { x: ea.x, y: ea.y + dy };
  const b2 = { x: eb.x, y: eb.y + dy };
  const ctx = scope.context;
  ctx.save();
  ctx.fillStyle = hexToRgba(e.d.fillColor ?? e.d.color, e.d.fillOpacity ?? 0.1);
  ctx.beginPath();
  ctx.moveTo(ea.x, ea.y);
  ctx.lineTo(eb.x, eb.y);
  ctx.lineTo(b2.x, b2.y);
  ctx.lineTo(a2.x, a2.y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  const dash = dashFor(e.d.lineStyle);
  const stroke = lineColor(e.d);
  strokeLine(scope, ea, eb, stroke, e.d.width ?? LINE_WIDTH, dash);
  strokeLine(scope, a2, b2, stroke, e.d.width ?? LINE_WIDTH, dash);
  drawStatsIfEnabled(scope, e, a1, b1);
  drawBoxLabel(
    scope,
    {
      x: Math.min(a1.x, b1.x),
      y: Math.min(a1.y, b1.y, a1.y + dy, b1.y + dy),
      width: Math.abs(b1.x - a1.x),
      height:
        Math.max(a1.y, b1.y, a1.y + dy, b1.y + dy) -
        Math.min(a1.y, b1.y, a1.y + dy, b1.y + dy),
    },
    e.d,
  );
  if (showHandles(e)) {
    drawHandle(scope, a1, e.d.color);
    drawHandle(scope, b1, e.d.color);
    drawHandle(scope, a2, e.d.color);
  }
}

function renderEllipse(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry): void {
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null) return;
  const a = toBitmap(scope, e.x1, e.y1);
  const b = toBitmap(scope, e.x2, e.y2);
  const ctx = scope.context;
  const cx = (a.x + b.x) / 2;
  const cy = (a.y + b.y) / 2;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(e.d.fillColor ?? e.d.color, e.d.fillOpacity ?? RECT_FILL_ALPHA);
  ctx.fill();
  ctx.strokeStyle = lineColor(e.d);
  ctx.lineWidth = (e.d.width ?? 1.5) * scope.verticalPixelRatio;
  applyDash(scope, dashFor(e.d.lineStyle));
  ctx.stroke();
  ctx.restore();
  drawBoxLabel(
    scope,
    {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(b.x - a.x),
      height: Math.abs(b.y - a.y),
    },
    e.d,
  );
  if (showHandles(e)) drawRectHandles(scope, a, b, e.d.color);
}

function renderArrow(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry, info: DrawCtxInfo): void {
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null) return;
  const a = toBitmap(scope, e.x1, e.y1);
  const b = toBitmap(scope, e.x2, e.y2);
  const seg = e.seg ?? { x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2 };
  const sa = toBitmap(scope, seg.x1, seg.y1);
  const sb = toBitmap(scope, seg.x2, seg.y2);
  const stroke = lineColor(e.d);
  strokeLine(scope, sa, sb, stroke, e.d.width ?? LINE_WIDTH, dashFor(e.d.lineStyle));
  // The arrow tool's head is at the second anchor by construction; the
  // Ends picker can add/remove heads on either end.
  if (e.d.arrowEnd !== false) drawArrowhead(scope, sa, sb, stroke);
  if (e.d.arrowStart) drawArrowhead(scope, sb, sa, stroke);
  drawSegmentLabel(scope, a, b, e.d, 0, info);
  drawStatsIfEnabled(scope, e, a, b);
  if (showHandles(e)) {
    drawHandle(scope, a, e.d.color);
    drawHandle(scope, b, e.d.color);
  }
}

function drawArrowhead(
  scope: BitmapCoordinatesRenderingScope,
  from: BPt,
  to: BPt,
  color: string,
): void {
  const ctx = scope.context;
  const ang = Math.atan2(to.y - from.y, to.x - from.x);
  const len = 12 * scope.horizontalPixelRatio;
  const spread = Math.PI / 7;
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - len * Math.cos(ang - spread), to.y - len * Math.sin(ang - spread));
  ctx.lineTo(to.x - len * Math.cos(ang + spread), to.y - len * Math.sin(ang + spread));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function renderTriangle(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry): void {
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null) return;
  const a = toBitmap(scope, e.x1, e.y1);
  const b = toBitmap(scope, e.x2, e.y2);
  const ctx = scope.context;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo((a.x + b.x) / 2, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.lineTo(a.x, b.y);
  ctx.closePath();
  ctx.fillStyle = hexToRgba(e.d.fillColor ?? e.d.color, e.d.fillOpacity ?? RECT_FILL_ALPHA);
  ctx.fill();
  ctx.strokeStyle = lineColor(e.d);
  ctx.lineWidth = (e.d.width ?? 1.5) * scope.verticalPixelRatio;
  applyDash(scope, dashFor(e.d.lineStyle));
  ctx.stroke();
  ctx.restore();
  drawBoxLabel(
    scope,
    {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(b.x - a.x),
      height: Math.abs(b.y - a.y),
    },
    e.d,
  );
  if (showHandles(e)) {
    drawHandle(scope, a, e.d.color);
    drawHandle(scope, b, e.d.color);
  }
}

function textFont(d: ResolvedEntry["d"], sizePx: number): string {
  const style = d.italic ? "italic " : "";
  const weight = d.bold ? "bold " : "";
  return `${style}${weight}${Math.round(sizePx)}px sans-serif`;
}

interface TextBlock {
  lines: string[];
  widths: number[];
  width: number;
  height: number;
  lineH: number;
  size: number;
}

/** Measure a drawing's text (multi-line) at its font size, bitmap px. */
function measureTextBlock(
  scope: BitmapCoordinatesRenderingScope,
  d: DrawingLine,
  fallbackSize = 12,
): TextBlock | null {
  const raw = d.text?.trim() ? d.text : null;
  if (!raw) return null;
  const ctx = scope.context;
  const size = (d.fontSize ?? fallbackSize) * scope.verticalPixelRatio;
  const lines = raw.split("\n");
  ctx.save();
  ctx.font = textFont(d, size);
  const widths = lines.map((l) => ctx.measureText(l).width);
  ctx.restore();
  const lineH = size * 1.3;
  return {
    lines,
    widths,
    width: Math.max(...widths),
    height: lines.length * lineH,
    lineH,
    size,
  };
}

/** Draw a measured text block with its top-left at `origin`. */
function drawTextBlock(
  scope: BitmapCoordinatesRenderingScope,
  origin: BPt,
  block: TextBlock,
  d: DrawingLine,
  h: DrawingTextAlignH,
  maskColor?: string,
): void {
  const ctx = scope.context;
  ctx.save();
  // Line knockout: where the drawing's own line would strike through
  // its text (middle placement, steep lines, end labels), mask the
  // padded text bounds with the chart background first — TV-style.
  // A user text background already does this job.
  if (maskColor && !d.textBg) {
    const mask = labelMaskRect(origin, block, 4 * scope.horizontalPixelRatio);
    ctx.fillStyle = maskColor;
    ctx.fillRect(mask.x, mask.y, mask.width, mask.height);
  }
  // Optional text-box background/border (Text tab) behind every label kind.
  if (d.textBg || d.textBorder) {
    const pad = 4 * scope.horizontalPixelRatio;
    if (d.textBg) {
      ctx.fillStyle = d.textBgColor ?? "#1e222d";
      ctx.fillRect(origin.x - pad, origin.y - pad, block.width + pad * 2, block.height + pad * 2);
    }
    if (d.textBorder) {
      ctx.strokeStyle = d.textBorderColor ?? d.color;
      ctx.lineWidth = scope.horizontalPixelRatio;
      ctx.strokeRect(origin.x - pad, origin.y - pad, block.width + pad * 2, block.height + pad * 2);
    }
  }
  ctx.font = textFont(d, block.size);
  ctx.fillStyle = textColorOf(d);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  block.lines.forEach((l, i) => {
    const dx = alignedLineOffset(block.width, block.widths[i]!, h);
    ctx.fillText(l, origin.x + dx, origin.y + i * block.lineH);
  });
  ctx.restore();
}

/**
 * Label a line segment a→b: horizontal align picks the point along the
 * line (left end / middle / right end) with the text flush to that end,
 * vertical align puts the text above / on / below the line. The line
 * is masked behind the text bounds wherever it would strike through
 * (middle placement, steep segments), and the block is clamped inside
 * the pane so end labels never clip under the price axis.
 * `leftInset` shifts the left anchor right (horizontal ray's
 * historical near-anchor label). `maskSegments` defaults to a→b; pass
 * the drawn (extended) segment when it differs from the anchors.
 */
function drawSegmentLabel(
  scope: BitmapCoordinatesRenderingScope,
  a: BPt,
  b: BPt,
  d: DrawingLine,
  leftInset = 0,
  info?: DrawCtxInfo,
  maskSegments?: ReadonlyArray<readonly [BPt, BPt]>,
): void {
  const block = measureTextBlock(scope, d);
  if (!block) return;
  const align = resolveTextAlign(d);
  const anchor = segmentTextAnchor(a, b, align.h);
  if (align.h === "left" && leftInset) anchor.x += leftInset;
  const origin = lineLabelOrigin(
    anchor,
    block,
    align.v,
    6 * scope.verticalPixelRatio,
    { width: scope.bitmapSize.width, height: scope.bitmapSize.height },
    align.h,
  );
  const mask = labelMaskRect(origin, block, 4 * scope.horizontalPixelRatio);
  const struck = (maskSegments ?? [[a, b] as const]).some(([sa, sb]) =>
    segmentIntersectsRect(sa, sb, mask),
  );
  drawTextBlock(scope, origin, block, d, align.h, struck ? info?.background : undefined);
}

/** Label inside a shape's bounding box, aligned per the text settings. */
function drawBoxLabel(
  scope: BitmapCoordinatesRenderingScope,
  box: AlignBox,
  d: DrawingLine,
): void {
  const block = measureTextBlock(scope, d);
  if (!block) return;
  const align = resolveTextAlign(d);
  const origin = alignedBlockOrigin(box, block, align, 6 * scope.horizontalPixelRatio);
  drawTextBlock(scope, origin, block, d, align.h);
}

function renderText(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry): void {
  if (e.x1 === null || e.y1 === null) return;
  const ctx = scope.context;
  const hpr = scope.horizontalPixelRatio;
  const size = (e.d.fontSize ?? 14) * scope.verticalPixelRatio;
  const lines = (e.d.text ?? "Text").split("\n");
  const at = toBitmap(scope, e.x1, e.y1);
  const lineH = size * 1.3;
  const pad = 4 * hpr;
  const align = resolveTextAlign(e.d);

  ctx.save();
  ctx.font = textFont(e.d, size);
  ctx.textBaseline = "top";

  const widths = lines.map((l) => ctx.measureText(l).width);
  const textW = Math.max(...widths);
  const textH = lines.length * lineH;
  const boxW = textW + pad * 2;
  const boxH = textH + pad * 2;
  // The anchor is the aligned edge/corner of the text box: left/top is
  // the historical behavior, center/right/bottom grow the other way.
  const origin = alignedBlockOrigin(
    { x: at.x, y: at.y, width: 0, height: 0 },
    { width: textW, height: textH },
    align,
  );
  const bx = origin.x - pad;
  const by = origin.y - pad;

  if (e.d.textBg) {
    ctx.fillStyle = e.d.textBgColor ?? "#1e222d";
    ctx.fillRect(bx, by, boxW, boxH);
  }
  if (e.d.textBorder) {
    ctx.strokeStyle = e.d.textBorderColor ?? e.d.color;
    ctx.lineWidth = hpr;
    ctx.strokeRect(bx, by, boxW, boxH);
  }

  ctx.fillStyle = textColorOf(e.d);
  lines.forEach((l, i) => {
    const dx = alignedLineOffset(textW, widths[i]!, align.h);
    ctx.fillText(l, origin.x + dx, origin.y + i * lineH);
  });

  if (showHandles(e)) {
    ctx.strokeStyle = e.d.color;
    ctx.lineWidth = hpr;
    ctx.setLineDash([3 * hpr, 3 * hpr]);
    ctx.strokeRect(bx, by, boxW, boxH);
  }
  ctx.restore();
}

// ── Position tool (long/short risk-reward) ───────────────────────────────────

const POS_GREEN = "#089981";
const POS_RED = "#f23645";
const POS_AMBER = "#f0b90b";
const POS_NEUTRAL = "#787b86";

/**
 * Readability tokens for the position info surfaces (PR #9): solid card,
 * primary/secondary text. The card is opaque so stats stay legible over
 * candles; only the resting chip is slightly translucent (quiet).
 */
export const POSITION_CARD_TOKENS = {
  card: "#16181d",
  border: "#2e333f",
  text: "#e8eaef",
  secondary: "#b8bdc9",
  muted: "#9aa1b1",
} as const;

/**
 * Colour of the zone between entry and `level`, by DIRECTION +
 * side-of-entry — never by stored target/stop identity. Long: above
 * entry = profit colour, below = loss colour. Short: inverse. This is
 * what keeps a legacy inverted-anchor drawing (target saved on the loss
 * side) from painting its profit zone red; geometry is untouched.
 */
export function positionLevelColor(
  side: "long" | "short",
  entry: number,
  level: number,
  profitColor: string,
  lossColor: string,
): string {
  if (level === entry) return POS_NEUTRAL;
  return isProfitSide(side, entry, level) ? profitColor : lossColor;
}

/** Accent colour for a live state: profit/loss by direction, amber ambiguous. */
export function positionStateAccent(
  live: PositionLiveState | null,
  profitColor: string,
  lossColor: string,
): string {
  if (!live || live.status === "pending") return POS_NEUTRAL;
  if (live.status === "ambiguous") return POS_AMBER;
  if (live.status === "tp-hit") return profitColor;
  if (live.status === "sl-hit") return lossColor;
  if (live.rMultiple === 0) return POS_NEUTRAL;
  return live.inProfit ? profitColor : lossColor;
}

export type PositionInfoSurface = "chip" | "card" | "none";

/**
 * Exactly ONE info surface per position, in every mode — the expanded
 * card REPLACES the resting chip, never stacks with it (the old full
 * mode drew TP + SL + centre pills plus a completed badge at once).
 *
 * Resting-chip rule (design call): the chip is the resting surface
 * whenever the stats mode hides the card at rest. "Always" makes the
 * card itself the resting surface, so the chip never appears; "On
 * hover" shows chip at rest, card on hover/select/preview; "On select"
 * shows chip at rest and on hover, card on select (tap) / preview.
 * If the card has no data to show, the chip still shows rather than
 * leaving the position mute.
 */
export function positionInfoSurface(
  mode: PosStatsMode,
  state: EntryState,
  hasCardData: boolean,
  hasChip: boolean,
): PositionInfoSurface {
  if (shouldShowPosStats(mode, state) && hasCardData) return "card";
  if (hasChip) return "chip";
  return "none";
}

export interface PositionSurfacePlacement {
  x: number;
  y: number;
  side: "right" | "left" | "above" | "below";
}

/**
 * Place an info surface OUTSIDE the box: right of the box edge first
 * (future whitespace, vertically centred on entry), flipping to the
 * left edge near the pane's right side, then above/below the box when
 * the box spans too much width for either side. Final clamp keeps it
 * in-pane; the box itself never moves, so chip↔card has no layout jump.
 * All coords are media px.
 */
export function placePositionSurface(args: {
  xa: number;
  xb: number;
  yTop: number;
  yBottom: number;
  yEntry: number;
  width: number;
  height: number;
  paneWidth: number;
  paneHeight: number;
  gap?: number;
}): PositionSurfacePlacement {
  const gap = args.gap ?? 8;
  const margin = 4;
  const clampX = (x: number) =>
    Math.min(Math.max(x, margin), Math.max(margin, args.paneWidth - args.width - margin));
  const clampY = (y: number) =>
    Math.min(Math.max(y, margin), Math.max(margin, args.paneHeight - args.height - margin));
  const centredY = clampY(args.yEntry - args.height / 2);

  const rightX = args.xb + gap;
  if (rightX + args.width <= args.paneWidth - margin) {
    return { x: rightX, y: centredY, side: "right" };
  }
  const leftX = args.xa - gap - args.width;
  if (leftX >= margin) {
    return { x: leftX, y: centredY, side: "left" };
  }
  const centredX = clampX((args.xa + args.xb) / 2 - args.width / 2);
  const aboveY = args.yTop - gap - args.height;
  if (aboveY >= margin) {
    return { x: centredX, y: aboveY, side: "above" };
  }
  return { x: centredX, y: clampY(args.yBottom + gap), side: "below" };
}

/**
 * Subtle fade-in for chip↔card swaps. The canvas has no repaint loop of
 * its own, so the ramp floors at 0.88: the first frame after a swap is
 * already fully legible, and the next tick/hover repaint completes the
 * fade instead of leaving a stuck translucent card.
 */
export function positionSurfaceAlpha(elapsedMs: number): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0.88;
  return Math.min(1, 0.88 + 0.12 * (elapsedMs / 140));
}

const surfaceFade = new Map<string, { surface: PositionInfoSurface; since: number }>();

function surfaceAlphaFor(id: string, surface: PositionInfoSurface): number {
  const now = typeof performance !== "undefined" ? performance.now() : Date.now();
  const prev = surfaceFade.get(id);
  if (!prev || prev.surface !== surface) {
    if (surfaceFade.size > 128) surfaceFade.clear();
    surfaceFade.set(id, { surface, since: now });
    return positionSurfaceAlpha(0);
  }
  return positionSurfaceAlpha(now - prev.since);
}

function renderPosition(
  scope: BitmapCoordinatesRenderingScope,
  e: ResolvedEntry,
  info: DrawCtxInfo,
): void {
  const { x1, x2, y1, yStop, yTarget } = e;
  if (x1 === null || x2 === null || y1 === null || yStop == null || yTarget == null) return;
  const d = e.d;
  const xa = Math.min(x1, x2);
  const xb = Math.max(x1, x2);
  const profit = d.profitColor ?? POS_GREEN;
  const loss = d.lossColor ?? POS_RED;
  const side = d.side === "short" ? "short" : "long";
  const live = e.posLive ?? null;
  const completed =
    live != null && (live.status === "tp-hit" || live.status === "sl-hit" || live.status === "ambiguous");
  // Completed setups recede: dimmed zones + hatch, geometry stays editable.
  // Zone colour follows direction + side-of-entry, NOT stored target/stop
  // identity: a long's zone above entry is always the profit colour even
  // when a legacy drawing saved its target below entry (and vice versa).
  const fillAlpha = posFillAlpha(d.fillOpacity) * (completed ? 0.45 : 1);
  posZone(
    scope, xa, xb, y1, yTarget,
    positionLevelColor(side, d.price, d.targetPrice ?? d.price, profit, loss),
    fillAlpha,
  );
  posZone(
    scope, xa, xb, y1, yStop,
    positionLevelColor(side, d.price, d.stopPrice ?? d.price, profit, loss),
    fillAlpha,
  );
  if (completed) {
    hatchBox(
      scope, xa, xb, Math.min(yTarget, yStop), Math.max(yTarget, yStop),
      positionStateAccent(live, profit, loss),
    );
  }
  strokeLine(
    scope,
    toBitmap(scope, xa, y1),
    toBitmap(scope, xb, y1),
    hexToRgba(d.posEntryColor ?? "#d1d4dc", 0.75 * Math.max(0, Math.min(1, (d.opacity ?? 100) / 100))),
    Math.min(d.width ?? 1.5, 1.5),
    dashFor(d.lineStyle ?? "dashed"),
  );

  // Live progress: stronger fill from entry to the current price, a solid
  // edge line at that price, and a marker dot on the box's right edge.
  const mode = info.posMarketMode ?? "closed";
  if (live && live.status === "open" && e.yLive != null) {
    const yEdge = Math.min(Math.max(e.yLive, Math.min(yTarget, yStop)), Math.max(yTarget, yStop));
    // Progress fill + live edge: inProfit is direction-derived, so the
    // fill is profit-coloured exactly when price is on the profit side.
    const edgeColor = positionStateAccent(live, profit, loss);
    const a = toBitmap(scope, xa, Math.min(y1, yEdge));
    const b = toBitmap(scope, xb, Math.max(y1, yEdge));
    const ctx = scope.context;
    ctx.save();
    ctx.fillStyle = hexToRgba(edgeColor, 0.2);
    ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.restore();
    strokeLine(scope, toBitmap(scope, xa, yEdge), toBitmap(scope, xb, yEdge), hexToRgba(edgeColor, 0.9), 1.5);
    const dot = toBitmap(scope, xb, yEdge);
    ctx.save();
    ctx.beginPath();
    ctx.arc(dot.x, dot.y, 3 * scope.horizontalPixelRatio, 0, Math.PI * 2);
    ctx.fillStyle = edgeColor;
    ctx.fill();
    ctx.restore();
  }
  if (showHandles(e)) renderPositionHandles(scope, e, xa, xb, y1);

  // ONE info surface (see positionInfoSurface): resting = minimal chip
  // (state + R) at the entry edge; hover/select per the stats mode swaps
  // it for the expanded stats card — never both, never the old TP/SL/
  // centre pill trio. Calculator + labels read direction-normalized
  // levels so an inverted-anchor legacy drawing reports TP on the
  // profit side with matching RR/money.
  const nd = normalizedPositionDrawing(d);
  const input = positionCalcInput(nd, info);
  const chip = live ? liveChipText(live, mode) : null;
  const surface = positionInfoSurface(
    resolvePosStatsMode(d),
    e.state,
    input != null,
    chip != null,
  );
  const accent = positionStateAccent(live, profit, loss);
  const box = {
    xa,
    xb,
    yTop: Math.min(yTarget, yStop),
    yBottom: Math.max(yTarget, yStop),
    yEntry: y1,
  };
  if (surface === "card" && input) {
    const calc = calcPosition(input);
    const lines = d.compactStats
      ? [positionCompactCardLine(nd, calc, info, live)]
      : positionStatsCardLines(nd, calc, info, live);
    drawPositionSurface(scope, lines, {
      accent,
      profit,
      loss,
      box,
      alpha: surfaceAlphaFor(d.id, surface),
      kind: d.compactStats ? "compact" : "card",
    });
  } else if (surface === "chip" && chip) {
    drawPositionSurface(scope, [[{ text: chip, tone: "primary" }]], {
      accent,
      profit,
      loss,
      box,
      alpha: surfaceAlphaFor(d.id, surface),
      kind: "chip",
    });
  }

  // The drawing's own text label, aligned inside the whole setup box.
  const top = Math.min(yTarget, yStop);
  const bottom = Math.max(yTarget, yStop);
  const a = toBitmap(scope, xa, top);
  const b = toBitmap(scope, xb, bottom);
  drawBoxLabel(scope, { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y }, d);
}

/** Diagonal hatch over a completed position box (media coords). */
function hatchBox(
  scope: BitmapCoordinatesRenderingScope,
  xa: number,
  xb: number,
  yTop: number,
  yBottom: number,
  color: string,
): void {
  const ctx = scope.context;
  const a = toBitmap(scope, xa, yTop);
  const b = toBitmap(scope, xb, yBottom);
  if (b.x - a.x < 2 || b.y - a.y < 2) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y);
  ctx.clip();
  ctx.strokeStyle = hexToRgba(color, 0.16);
  ctx.lineWidth = Math.max(1, scope.horizontalPixelRatio);
  const step = 9 * scope.horizontalPixelRatio;
  const h = b.y - a.y;
  ctx.beginPath();
  for (let x = a.x - h; x < b.x; x += step) {
    ctx.moveTo(x, b.y);
    ctx.lineTo(x + h, a.y);
  }
  ctx.stroke();
  ctx.restore();
}

/** "TP hit +2.00R · 14:32" / "SL hit −1.00R · 09:15" / ambiguous flag. */
export function positionBadgeText(live: PositionLiveState): string {
  if (live.status === "ambiguous") {
    const when = live.ambiguousTime != null ? ` · ${formatHitTime(live.ambiguousTime)}` : "";
    return `TP+SL same candle · ambiguous${when}`;
  }
  if (!live.hit) return "";
  const label = live.hit.kind === "tp" ? "TP hit" : "SL hit";
  const r = live.rMultiple != null ? ` ${formatR(live.rMultiple)}` : "";
  const gap = live.hit.gap ? " · gap" : "";
  return `${label}${r} · ${formatHitTime(live.hit.time)}${gap}`;
}

/**
 * Resting chip — state + R only, nothing else: "Live +0.85R" /
 * "Last −0.40R" / "Pending" / "TP hit +2.00R" / "SL hit −1.00R" /
 * "TP+SL ambiguous". Hit time/gap and excursions live in the card.
 */
export function liveChipText(
  live: PositionLiveState,
  mode: PositionMarketMode,
): string | null {
  if (live.status === "pending") return "Pending";
  if (live.status === "ambiguous") return "TP+SL ambiguous";
  if (live.status === "tp-hit" || live.status === "sl-hit") {
    const label = live.status === "tp-hit" ? "TP hit" : "SL hit";
    return live.rMultiple != null ? `${label} ${formatR(live.rMultiple)}` : label;
  }
  if (live.rMultiple == null) return null;
  const label = mode === "live" ? "Live" : mode === "replay" ? "Replay" : "Last";
  return `${label} ${formatR(live.rMultiple)}`;
}

/**
 * One-line live summary for the stats pills. Money follows the calculator
 * quantity (R × effective risk money) when account/qty are set.
 */
export function positionLiveLine(
  d: DrawingLine,
  calc: PositionCalc,
  live: PositionLiveState,
  mode: PositionMarketMode,
  withExcursions: boolean,
): string {
  if (live.status === "pending") return "Pending · entry ahead";
  if (live.status === "ambiguous") return positionBadgeText(live);
  if (live.hit) return positionBadgeText(live);
  const label = mode === "live" ? "Live" : mode === "replay" ? "Replay" : "Last";
  const parts = [label];
  if (live.rMultiple != null) parts.push(formatR(live.rMultiple));
  if (live.pct != null && d.posShowPct !== false) parts.push(formatPct(live.pct));
  if (
    live.rMultiple != null &&
    calc.hasMoney &&
    d.posShowMoney !== false &&
    Math.abs(calc.slPnl) > 0
  ) {
    parts.push(formatMoney(live.rMultiple * Math.abs(calc.slPnl)));
  }
  if (withExcursions) {
    parts.push(`MFE ${formatR(live.mfeR)} · MAE ${formatR(live.maeR)}`);
  }
  return parts.join(" · ");
}

function posZone(
  scope: BitmapCoordinatesRenderingScope,
  xa: number,
  xb: number,
  yFrom: number,
  yTo: number,
  color: string,
  fillAlpha: number,
): void {
  const ctx = scope.context;
  const a = toBitmap(scope, xa, Math.min(yFrom, yTo));
  const b = toBitmap(scope, xb, Math.max(yFrom, yTo));
  ctx.save();
  ctx.fillStyle = hexToRgba(color, Math.max(0, Math.min(1, fillAlpha)));
  ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
  ctx.strokeStyle = hexToRgba(color, 0.45);
  ctx.lineWidth = scope.verticalPixelRatio;
  ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
  ctx.restore();
}

function renderPositionHandles(
  scope: BitmapCoordinatesRenderingScope,
  e: ResolvedEntry,
  xa: number,
  xb: number,
  y1: number,
): void {
  const xm = (xa + xb) / 2;
  drawHandle(scope, toBitmap(scope, xm, y1), e.d.color);
  if (e.yTarget != null) drawHandle(scope, toBitmap(scope, xm, e.yTarget), e.d.color);
  if (e.yStop != null) drawHandle(scope, toBitmap(scope, xm, e.yStop), e.d.color);
  drawHandle(scope, toBitmap(scope, xb, y1), e.d.color);
}

export type PositionCardTone =
  | "primary"
  | "secondary"
  | "muted"
  | "profit"
  | "loss"
  | "amber";

export interface PositionCardSegment {
  text: string;
  tone: PositionCardTone;
}

/** One row of the stats card: coloured segments on a single baseline. */
export type PositionCardLine = PositionCardSegment[];

const seg = (text: string, tone: PositionCardTone = "primary"): PositionCardSegment => ({
  text,
  tone,
});

export function positionCardLineText(line: PositionCardLine): string {
  return line.map((s) => s.text).join("");
}

function signedDistance(info: DrawCtxInfo, dist: number): string {
  if (dist === 0) return info.priceFormat(0);
  return `${dist > 0 ? "+" : "−"}${info.priceFormat(Math.abs(dist))}`;
}

/** Directional % from entry: TP reads positive, SL negative, both sides. */
function directionalPct(side: "long" | "short", entry: number, level: number): number {
  if (entry === 0) return 0;
  return (((side === "short" ? -1 : 1) * (level - entry)) / entry) * 100;
}

function levelCardLine(
  label: "TP" | "SL",
  level: number,
  pnl: number,
  d: DrawingLine,
  calc: PositionCalc,
  info: DrawCtxInfo,
): PositionCardLine {
  const side = d.side === "short" ? "short" : "long";
  const parts: string[] = [label];
  if (d.posShowPrice !== false) parts.push(info.priceFormat(level));
  parts.push(signedDistance(info, level - d.price));
  if (d.posShowPct !== false) parts.push(formatPct(directionalPct(side, d.price, level)));
  if (d.posShowMoney !== false && calc.hasMoney) parts.push(formatMoney(pnl));
  return [seg(parts.join(" · "), label === "TP" ? "profit" : "loss")];
}

function stateCardLine(
  d: DrawingLine,
  calc: PositionCalc,
  info: DrawCtxInfo,
  live: PositionLiveState,
): PositionCardLine {
  if (live.status === "pending") return [seg("Pending · entry ahead", "muted")];
  if (live.status === "ambiguous") return [seg(positionBadgeText(live), "amber")];
  if (live.hit) {
    return [seg(positionBadgeText(live), live.hit.kind === "tp" ? "profit" : "loss")];
  }
  const tone: PositionCardTone =
    live.rMultiple === 0 ? "muted" : live.inProfit ? "profit" : "loss";
  return [
    seg(positionLiveLine(d, calc, live, info.posMarketMode ?? "closed", false), tone),
  ];
}

/**
 * Expanded stats card content — the single surface that replaces the
 * resting chip on hover/select (or rests in "Always" mode). Direction,
 * RR, live R/%/$, entry/TP/SL prices + distances, MFE/MAE and hit info
 * in one card. `d`/`calc` must be direction-normalized (the renderer
 * passes normalizedPositionDrawing output) so TP is the profit-side
 * level even for inverted-anchor legacy drawings.
 */
export function positionStatsCardLines(
  d: DrawingLine,
  calc: PositionCalc,
  info: DrawCtxInfo,
  live?: PositionLiveState | null,
): PositionCardLine[] {
  const levels = effectivePositionLevels(d);
  const entry = levels?.entry ?? d.price;
  const target = levels?.target ?? d.targetPrice ?? entry;
  const stop = levels?.stop ?? d.stopPrice ?? entry;
  const sideLabel = d.side === "short" ? "Short" : "Long";
  const head = [sideLabel, `RR ${calc.rr.toFixed(2)}`];
  if (calc.hasMoney) head.push(`${formatLots(calc, d.qtyPrecision ?? 2)} ${calc.qtyUnit}`);
  const lines: PositionCardLine[] = [[seg(head.join(" · "))]];
  if (live) {
    lines.push(stateCardLine(d, calc, info, live));
    if (live.status !== "pending") {
      lines.push([
        seg(`MFE ${formatR(live.mfeR)} · MAE ${formatR(live.maeR)}`, "secondary"),
      ]);
    }
  }
  const entryParts = [`Entry ${info.priceFormat(entry)}`];
  if (live?.status === "open" && live.currentPrice != null) {
    entryParts.push(
      `now ${info.priceFormat(live.currentPrice)} (${signedDistance(info, live.currentPrice - entry)})`,
    );
  }
  lines.push([seg(entryParts.join(" · "), "secondary")]);
  lines.push(levelCardLine("TP", target, calc.tpPnl, d, calc, info));
  lines.push(levelCardLine("SL", stop, calc.slPnl, d, calc, info));
  if (calc.hasMoney && d.posShowMoney !== false) {
    lines.push([
      seg(`Bal TP ${formatBalance(calc.balanceTp)} · SL ${formatBalance(calc.balanceSl)}`, "muted"),
    ]);
  }
  return lines;
}

/**
 * Compact mode: the same card collapsed to ONE line —
 * "Long · RR 2.00 · Live +1.00R · TP 110.00 · SL 95.00".
 */
export function positionCompactCardLine(
  d: DrawingLine,
  calc: PositionCalc,
  info: DrawCtxInfo,
  live?: PositionLiveState | null,
): PositionCardLine {
  const levels = effectivePositionLevels(d);
  const entry = levels?.entry ?? d.price;
  const target = levels?.target ?? d.targetPrice ?? entry;
  const stop = levels?.stop ?? d.stopPrice ?? entry;
  const sideLabel = d.side === "short" ? "Short" : "Long";
  const state = live ? liveChipText(live, info.posMarketMode ?? "closed") : null;
  const stateTone: PositionCardTone = !live
    ? "muted"
    : live.status === "ambiguous"
      ? "amber"
      : live.status === "tp-hit" || (live.status === "open" && live.inProfit)
        ? "profit"
        : live.status === "sl-hit" || (live.status === "open" && live.rMultiple !== 0)
          ? "loss"
          : "muted";
  const levelText = (label: string, level: number) =>
    d.posShowPrice !== false
      ? `${label} ${info.priceFormat(level)}`
      : `${label} ${signedDistance(info, level - entry)}`;
  const parts: PositionCardSegment[] = [
    seg(`${sideLabel} · RR ${calc.rr.toFixed(2)}`),
    seg(state ?? "Plan", stateTone),
    seg(levelText("TP", target), "profit"),
    seg(levelText("SL", stop), "loss"),
  ];
  return parts.flatMap((p, i) => (i === 0 ? [p] : [seg(" · ", "muted"), p]));
}

/** Plain-text compact card: exactly one line. */
export function compactPositionLines(
  d: DrawingLine,
  calc: PositionCalc,
  info: DrawCtxInfo,
  live?: PositionLiveState | null,
): string[] {
  return [positionCardLineText(positionCompactCardLine(d, calc, info, live))];
}

/** Plain-text projection of the expanded stats card. */
export function fullCenterLines(
  d: DrawingLine,
  calc: PositionCalc,
  info: DrawCtxInfo,
  live?: PositionLiveState | null,
): string[] {
  return positionStatsCardLines(d, calc, info, live).map(positionCardLineText);
}

/**
 * Paint the one info surface (chip / compact line / stats card) outside
 * the box edge with the readability tokens: solid #16181d card, #e8eaef
 * primary text, #b8bdc9 secondary. The chip is the quiet variant —
 * slightly translucent, accent dot, pill radius.
 */
function drawPositionSurface(
  scope: BitmapCoordinatesRenderingScope,
  lines: PositionCardLine[],
  opts: {
    accent: string;
    profit: string;
    loss: string;
    box: { xa: number; xb: number; yTop: number; yBottom: number; yEntry: number };
    alpha: number;
    kind: "chip" | "compact" | "card";
  },
): void {
  if (lines.length === 0) return;
  const ctx = scope.context;
  const hpr = scope.horizontalPixelRatio;
  const vpr = scope.verticalPixelRatio;
  const { kind, accent, alpha } = opts;
  const padX = kind === "chip" ? 9 : 11;
  const padY = kind === "chip" ? 4 : kind === "compact" ? 6 : 8;
  const lineH = kind === "chip" ? 14 : 15;
  const stripW = kind === "chip" ? 0 : 3;
  const dotW = kind === "chip" ? 11 : 0;
  const fontFor = (i: number) =>
    kind === "card" && i === 0
      ? `600 ${Math.round(12 * vpr)}px sans-serif`
      : `${kind === "chip" ? "500 " : ""}${Math.round(11 * vpr)}px sans-serif`;

  ctx.save();
  let textW = 0;
  lines.forEach((line, i) => {
    ctx.font = fontFor(i);
    const w = line.reduce((sum, s) => sum + ctx.measureText(s.text).width, 0) / hpr;
    textW = Math.max(textW, w);
  });
  const width = textW + padX * 2 + stripW + dotW;
  const height = lines.length * lineH + padY * 2;
  const placement = placePositionSurface({
    ...opts.box,
    width,
    height,
    paneWidth: scope.bitmapSize.width / hpr,
    paneHeight: scope.bitmapSize.height / vpr,
  });
  const bx = placement.x * hpr;
  const by = placement.y * vpr;
  const bw = width * hpr;
  const bh = height * vpr;
  const radius = (kind === "chip" ? height / 2 : 8) * hpr;

  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, radius);
  ctx.fillStyle = hexToRgba(POSITION_CARD_TOKENS.card, (kind === "chip" ? 0.86 : 0.97) * alpha);
  ctx.fill();
  ctx.strokeStyle =
    kind === "chip"
      ? hexToRgba(accent, 0.45 * alpha)
      : hexToRgba(POSITION_CARD_TOKENS.border, alpha);
  ctx.lineWidth = hpr;
  ctx.stroke();

  if (stripW > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, radius);
    ctx.clip();
    ctx.fillStyle = hexToRgba(accent, alpha);
    ctx.fillRect(bx, by, stripW * hpr, bh);
    ctx.restore();
  }
  if (kind === "chip") {
    ctx.beginPath();
    ctx.arc(bx + (padX + 3) * hpr, by + bh / 2, 3 * hpr, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(accent, alpha);
    ctx.fill();
  }

  const toneColor = (tone: PositionCardTone): string => {
    switch (tone) {
      case "secondary":
        return POSITION_CARD_TOKENS.secondary;
      case "muted":
        return POSITION_CARD_TOKENS.muted;
      case "profit":
        return tintForTag(opts.profit);
      case "loss":
        return tintForTag(opts.loss);
      case "amber":
        return tintForTag(POS_AMBER);
      default:
        return POSITION_CARD_TOKENS.text;
    }
  };
  ctx.textBaseline = "top";
  lines.forEach((line, i) => {
    ctx.font = fontFor(i);
    let x = bx + (padX + stripW + dotW) * hpr;
    const y = by + (padY + i * lineH + (lineH - 11) / 2) * vpr;
    for (const s of line) {
      ctx.fillStyle = hexToRgba(toneColor(s.tone), alpha);
      ctx.fillText(s.text, x, y);
      x += ctx.measureText(s.text).width;
    }
  });
  ctx.restore();
}

// Reusable dark readout box (position stats, text labels).
function drawLabelBox(
  scope: BitmapCoordinatesRenderingScope,
  x: number,
  y: number,
  lines: string[],
  borderColor: string,
  alignH: DrawingTextAlignH = "left",
): void {
  const ctx = scope.context;
  const hpr = scope.horizontalPixelRatio;
  const vpr = scope.verticalPixelRatio;
  ctx.save();
  ctx.font = `${Math.round(10 * vpr)}px monospace`;
  const lineH = 13 * vpr;
  const pad = 6 * hpr;
  const widths = lines.map((l) => ctx.measureText(l).width);
  const textW = Math.max(...widths);
  const width = textW + pad * 2;
  const height = lines.length * lineH + pad;
  const bx = Math.min(x, scope.bitmapSize.width - width);
  const by = Math.min(Math.max(y, 0), scope.bitmapSize.height - height);
  ctx.fillStyle = "rgba(20, 24, 35, 0.92)";
  ctx.beginPath();
  ctx.roundRect(bx, by, width, height, 4 * hpr);
  ctx.fill();
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = "#e0e3ea";
  ctx.textBaseline = "top";
  lines.forEach((l, i) =>
    ctx.fillText(l, bx + pad + alignedLineOffset(textW, widths[i]!, alignH), by + pad / 2 + i * lineH),
  );
  ctx.restore();
}

function renderTrendline(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry, info: DrawCtxInfo): void {
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null) return;
  const a = toBitmap(scope, e.x1, e.y1);
  const b = toBitmap(scope, e.x2, e.y2);
  const seg = e.seg ?? { x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2 };
  const sa = toBitmap(scope, seg.x1, seg.y1);
  const sb = toBitmap(scope, seg.x2, seg.y2);
  const stroke = lineColor(e.d);
  strokeLine(scope, sa, sb, stroke, e.d.width ?? LINE_WIDTH, dashFor(e.d.lineStyle));
  if (e.d.arrowEnd) drawArrowhead(scope, sa, sb, stroke);
  if (e.d.arrowStart) drawArrowhead(scope, sb, sa, stroke);
  if (showHandles(e)) {
    drawHandle(scope, a, stroke);
    drawHandle(scope, b, stroke);
  }
  drawSegmentLabel(scope, a, b, e.d, 0, info, [[sa, sb]]);
  if (e.d.alertEnabled) {
    const right = a.x >= b.x ? a : b;
    drawAlertBadge(scope, right.x, right.y);
  }
  drawStatsIfEnabled(scope, e, a, b);
}

// Δprice / % / bars / angle readout near the second anchor (TV-style).
function drawStatsBox(
  scope: BitmapCoordinatesRenderingScope,
  at: BPt,
  stats: string[],
  d: { color: string },
  from: BPt,
): void {
  const ctx = scope.context;
  const hpr = scope.horizontalPixelRatio;
  const vpr = scope.verticalPixelRatio;
  const angleDeg = Math.round((Math.atan2(from.y - at.y, at.x - from.x) * 180) / Math.PI);
  const lines = [...stats, `${angleDeg}°`];
  ctx.save();
  ctx.font = `${Math.round(10 * vpr)}px monospace`;
  const lineH = 13 * vpr;
  const pad = 6 * hpr;
  const width = Math.max(...lines.map((l) => ctx.measureText(l).width)) + pad * 2;
  const height = lines.length * lineH + pad;
  const x = Math.min(at.x + 10 * hpr, scope.bitmapSize.width - width);
  const y = Math.min(at.y + 10 * vpr, scope.bitmapSize.height - height);
  ctx.fillStyle = "rgba(20, 24, 35, 0.92)";
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 4 * hpr);
  ctx.fill();
  ctx.strokeStyle = d.color;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = "#e0e3ea";
  ctx.textBaseline = "top";
  lines.forEach((line, i) => {
    ctx.fillText(line, x + pad, y + pad / 2 + i * lineH);
  });
  ctx.restore();
}

function renderHorizontal(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry, info: DrawCtxInfo): void {
  if (e.y1 === null) return;
  const y = Math.round(e.y1 * scope.verticalPixelRatio);
  const stroke = lineColor(e.d);
  strokeLine(
    scope,
    { x: 0, y },
    { x: scope.bitmapSize.width, y },
    stroke,
    e.d.width ?? LINE_WIDTH,
    dashFor(e.d.lineStyle),
  );
  drawSegmentLabel(scope, { x: 0, y }, { x: scope.bitmapSize.width, y }, e.d, 0, info);
  // No centre handle: dragging the line body moves it (TV behaviour).
  if (e.d.alertEnabled) {
    drawAlertBadge(scope, scope.bitmapSize.width - 14 * scope.horizontalPixelRatio, y);
  }
}

// One-sided horizontal ray: starts at its anchor, extends to the right edge.
function renderHorizontalRay(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry, info: DrawCtxInfo): void {
  if (e.x1 === null || e.y1 === null) return;
  const y = Math.round(e.y1 * scope.verticalPixelRatio);
  const x = Math.round(e.x1 * scope.horizontalPixelRatio);
  const stroke = lineColor(e.d);
  strokeLine(
    scope,
    { x, y },
    { x: scope.bitmapSize.width, y },
    stroke,
    e.d.width ?? LINE_WIDTH,
    dashFor(e.d.lineStyle),
  );
  // Left (the default) keeps the historical near-anchor label position.
  drawSegmentLabel(
    scope,
    { x, y },
    { x: scope.bitmapSize.width, y },
    e.d,
    32 * scope.horizontalPixelRatio,
    info,
  );
  if (showHandles(e)) drawHandle(scope, { x, y }, stroke);
  if (e.d.alertEnabled) {
    drawAlertBadge(scope, scope.bitmapSize.width - 14 * scope.horizontalPixelRatio, y);
  }
}

// Path: polyline through every clicked vertex, in click order.
function renderPath(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry, info: DrawCtxInfo): void {
  const pts = (e.pathPts ?? []).filter(
    (pt): pt is { x: number; y: number } => pt.x !== null && pt.y !== null,
  );
  if (pts.length === 0) return;
  const dash = dashFor(e.d.lineStyle);
  const width =
    e.d.type === "highlighter" ? (e.d.width ?? 12) : e.d.type === "brush" ? (e.d.width ?? 2) : (e.d.width ?? LINE_WIDTH);
  const color =
    e.d.type === "highlighter" && e.d.opacity == null
      ? hexToRgba(e.d.color, 0.35)
      : lineColor(e.d);
  for (let i = 1; i < pts.length; i++) {
    strokeLine(
      scope,
      toBitmap(scope, pts[i - 1]!.x, pts[i - 1]!.y),
      toBitmap(scope, pts[i]!.x, pts[i]!.y),
      color,
      width,
      dash,
    );
  }
  if (e.d.type === "path" && pts.length >= 2) {
    drawSegmentLabel(
      scope,
      toBitmap(scope, pts[0]!.x, pts[0]!.y),
      toBitmap(scope, pts[pts.length - 1]!.x, pts[pts.length - 1]!.y),
      e.d,
      0,
      info,
      pts.slice(1).map((pt, i) => [
        toBitmap(scope, pts[i]!.x, pts[i]!.y),
        toBitmap(scope, pt.x, pt.y),
      ] as const),
    );
  }
  if (e.d.type === "path" && (e.state === "preview" || showHandles(e))) {
    for (const pt of pts) drawHandle(scope, toBitmap(scope, pt.x, pt.y), e.d.color);
  }
}

// Callout: leader line from anchor point to a text box.
function renderCallout(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry, info: DrawCtxInfo): void {
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null) return;
  const a = toBitmap(scope, e.x1, e.y1);
  const b = toBitmap(scope, e.x2, e.y2);
  strokeLine(scope, a, b, lineColor(e.d), e.d.width ?? LINE_WIDTH, dashFor(e.d.lineStyle));
  drawHandle(scope, a, e.d.color);
  const block = measureTextBlock(scope, { ...e.d, text: e.d.text ?? "Text" }, 12);
  if (block) {
    const align = resolveTextAlign(e.d);
    const origin = alignedBlockOrigin({ x: b.x, y: b.y, width: 0, height: 0 }, block, align);
    const inset = 4 * scope.horizontalPixelRatio;
    origin.x = Math.min(Math.max(origin.x, inset), Math.max(inset, scope.bitmapSize.width - block.width - inset));
    origin.y = Math.min(Math.max(origin.y, inset), Math.max(inset, scope.bitmapSize.height - block.height - inset));
    const mask = labelMaskRect(origin, block, 4 * scope.horizontalPixelRatio);
    const struck = segmentIntersectsRect(a, b, mask);
    drawTextBlock(scope, origin, block, e.d, align.h, struck ? info.background : undefined);
  }
  if (showHandles(e)) drawHandle(scope, b, e.d.color);
}

// Price label: pill tag pinned at the clicked price.
function renderPriceLabel(
  scope: BitmapCoordinatesRenderingScope,
  e: ResolvedEntry,
  info: DrawCtxInfo,
): void {
  if (e.x1 === null || e.y1 === null) return;
  const at = toBitmap(scope, e.x1, e.y1);
  const ctx = scope.context;
  const hpr = scope.horizontalPixelRatio;
  const vpr = scope.verticalPixelRatio;
  const size = (e.d.fontSize ?? 11) * vpr;
  const label = e.d.text?.trim() ? e.d.text : info.priceFormat(e.d.price);
  ctx.save();
  ctx.font = textFont(e.d, size);
  const textW = ctx.measureText(label).width;
  const padX = 6 * hpr;
  const padY = 3 * vpr;
  const width = textW + padX * 2;
  const height = size * 1.3 + padY * 2;
  const align = resolveTextAlign(e.d);
  const origin = alignedBlockOrigin(
    { x: at.x, y: at.y, width: 0, height: 0 },
    { width, height },
    align,
  );
  const bx = Math.min(Math.max(origin.x, 0), Math.max(0, scope.bitmapSize.width - width));
  const by = Math.min(Math.max(origin.y, 0), Math.max(0, scope.bitmapSize.height - height));
  ctx.fillStyle = e.d.textBg ? (e.d.textBgColor ?? "#1e222d") : "rgba(20, 24, 35, 0.92)";
  ctx.beginPath();
  ctx.roundRect(bx, by, width, height, 4 * hpr);
  ctx.fill();
  ctx.strokeStyle = e.d.textBorder ? (e.d.textBorderColor ?? lineColor(e.d)) : lineColor(e.d);
  ctx.lineWidth = Math.max(1, (e.d.width ?? 1) * vpr);
  applyDash(scope, dashFor(e.d.lineStyle));
  ctx.stroke();
  ctx.fillStyle = textColorOf(e.d);
  ctx.textBaseline = "middle";
  ctx.fillText(label, bx + padX, by + height / 2);
  ctx.restore();
  if (showHandles(e)) drawHandle(scope, at, e.d.color);
}

// Date / price range: TV-style measured box with readout label.
function renderRange(
  scope: BitmapCoordinatesRenderingScope,
  e: ResolvedEntry,
  info: DrawCtxInfo,
): void {
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null) return;
  renderRectangle(scope, e);
  const d = e.d;
  let lines: string[];
  if (d.type === "price-range" && d.price2 != null) {
    const diff = d.price2 - d.price;
    const pct = d.price !== 0 ? (diff / d.price) * 100 : 0;
    lines = [
      `${diff >= 0 ? "+" : "-"}${info.priceFormat(Math.abs(diff))} (${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%)`,
    ];
  } else {
    const secs = Math.abs((d.time2 ?? 0) - (d.time ?? 0));
    const days = secs / 86400;
    lines = [days >= 1 ? `${days.toFixed(days >= 10 ? 0 : 1)} days` : `${(secs / 3600).toFixed(1)} hours`];
  }
  const at = toBitmap(scope, Math.min(e.x1, e.x2), Math.min(e.y1, e.y2));
  const corner = toBitmap(scope, Math.max(e.x1, e.x2), Math.max(e.y1, e.y2));
  drawBoxLabel(scope, { x: at.x, y: at.y, width: corner.x - at.x, height: corner.y - at.y }, d);
  drawLabelBox(scope, at.x, at.y - 22 * scope.verticalPixelRatio, lines, d.color);
}

function renderCrossLine(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry, info: DrawCtxInfo): void {
  if (e.x1 === null || e.y1 === null) return;
  const x = Math.round(e.x1 * scope.horizontalPixelRatio);
  const y = Math.round(e.y1 * scope.verticalPixelRatio);
  const dash = dashFor(e.d.lineStyle);
  strokeLine(scope, { x: 0, y }, { x: scope.bitmapSize.width, y }, lineColor(e.d), e.d.width ?? LINE_WIDTH, dash);
  strokeLine(scope, { x, y: 0 }, { x, y: scope.bitmapSize.height }, lineColor(e.d), e.d.width ?? LINE_WIDTH, dash);
  drawSegmentLabel(scope, { x: 0, y }, { x: scope.bitmapSize.width, y }, e.d, 0, info, [
    [{ x: 0, y }, { x: scope.bitmapSize.width, y }],
    [{ x, y: 0 }, { x, y: scope.bitmapSize.height }],
  ]);
  if (showHandles(e)) drawHandle(scope, { x, y }, e.d.color);
}

function renderInfoLine(
  scope: BitmapCoordinatesRenderingScope,
  e: ResolvedEntry,
  info: DrawCtxInfo,
): void {
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null) return;
  const a = toBitmap(scope, e.x1, e.y1);
  const b = toBitmap(scope, e.x2, e.y2);
  const seg = e.seg ?? { x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2 };
  strokeLine(
    scope,
    toBitmap(scope, seg.x1, seg.y1),
    toBitmap(scope, seg.x2, seg.y2),
    lineColor(e.d),
    e.d.width ?? LINE_WIDTH,
    dashFor(e.d.lineStyle),
  );
  drawSegmentLabel(scope, a, b, e.d, 0, info, [
    [toBitmap(scope, seg.x1, seg.y1), toBitmap(scope, seg.x2, seg.y2)],
  ]);
  const d = e.d;
  let lines: string[];
  if (d.type === "trend-angle") {
    const ang = (Math.atan2(e.y1 - e.y2, e.x2 - e.x1) * 180) / Math.PI;
    lines = [`${ang.toFixed(1)}°`];
  } else {
    const diff = (d.price2 ?? d.price) - d.price;
    const pct = d.price !== 0 ? (diff / d.price) * 100 : 0;
    const secs = Math.abs((d.time2 ?? 0) - (d.time ?? 0));
    const span = secs >= 86400 ? `${(secs / 86400).toFixed(1)}d` : `${(secs / 3600).toFixed(1)}h`;
    lines = [
      `${diff >= 0 ? "+" : "-"}${info.priceFormat(Math.abs(diff))} (${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%)`,
      span,
    ];
  }
  drawLabelBox(scope, (a.x + b.x) / 2, (a.y + b.y) / 2 - 14 * scope.verticalPixelRatio, lines, d.color);
  if (showHandles(e)) {
    drawHandle(scope, a, d.color);
    drawHandle(scope, b, d.color);
  }
}

// Flat top/bottom: diagonal line + horizontal line, filled between.
function renderFlatChannel(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry): void {
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null || e.y3 == null) return;
  const a = toBitmap(scope, e.x1, e.y1);
  const b = toBitmap(scope, e.x2, e.y2);
  const c = toBitmap(scope, e.x1, e.y3);
  const dpt = toBitmap(scope, e.x2, e.y3);
  const dash = dashFor(e.d.lineStyle);
  const [ea, eb] = extendBitmapSegment(a, b, e.d, scope.bitmapSize.width);
  const ec = { x: ea.x, y: c.y };
  const ed = { x: eb.x, y: dpt.y };
  const ctx2 = scope.context;
  ctx2.save();
  ctx2.fillStyle = hexToRgba(e.d.fillColor ?? e.d.color, e.d.fillOpacity ?? 0.1);
  ctx2.beginPath();
  ctx2.moveTo(ea.x, ea.y);
  ctx2.lineTo(eb.x, eb.y);
  ctx2.lineTo(ed.x, ed.y);
  ctx2.lineTo(ec.x, ec.y);
  ctx2.closePath();
  ctx2.fill();
  ctx2.restore();
  strokeLine(scope, ea, eb, lineColor(e.d), e.d.width ?? LINE_WIDTH, dash);
  strokeLine(scope, ec, ed, lineColor(e.d), e.d.width ?? LINE_WIDTH, dash);
  drawStatsIfEnabled(scope, e, a, b);
  drawBoxLabel(
    scope,
    {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y, c.y),
      width: Math.abs(b.x - a.x),
      height: Math.max(a.y, b.y, c.y) - Math.min(a.y, b.y, c.y),
    },
    e.d,
  );
  if (showHandles(e)) {
    drawHandle(scope, a, e.d.color);
    drawHandle(scope, b, e.d.color);
    drawHandle(scope, c, e.d.color);
  }
}

// Arc: quadratic curve through start, control (3rd anchor), end.
function renderArc(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry, info: DrawCtxInfo): void {
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null || e.x3 == null || e.y3 == null) return;
  const a = toBitmap(scope, e.x1, e.y1);
  const b = toBitmap(scope, e.x2, e.y2);
  const c = toBitmap(scope, e.x3, e.y3);
  const ctx = scope.context;
  ctx.save();
  ctx.strokeStyle = lineColor(e.d);
  ctx.lineWidth = Math.max(1, Math.round((e.d.width ?? LINE_WIDTH) * scope.verticalPixelRatio));
  applyDash(scope, dashFor(e.d.lineStyle));
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.quadraticCurveTo(c.x, c.y, b.x, b.y);
  ctx.stroke();
  ctx.restore();
  drawSegmentLabel(scope, a, b, e.d, 0, info);
  if (showHandles(e)) {
    drawHandle(scope, a, e.d.color);
    drawHandle(scope, b, e.d.color);
    drawHandle(scope, c, e.d.color);
  }
}

// Pitchfork: median line from handle (p1) through midpoint of tine anchors
// (p2, p3 at x1), tines parallel to median through each anchor, extended right.
function renderPitchfork(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry, info: DrawCtxInfo): void {
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null || e.y3 == null) return;
  const midY = (e.y2 + e.y3) / 2;
  const dx = e.x2 - e.x1;
  const dy = midY - e.y1;
  const ext =
    e.d.extendRight === false || dx === 0
      ? 0
      : Math.max(0, (scope.bitmapSize.width / scope.horizontalPixelRatio - e.x2) / dx);
  const dash = dashFor(e.d.lineStyle);
  const line = (x: number, y: number) =>
    strokeLine(
      scope,
      toBitmap(scope, x, y),
      toBitmap(scope, x + dx * (1 + ext), y + dy * (1 + ext)),
      lineColor(e.d),
      e.d.width ?? LINE_WIDTH,
      dash,
    );
  line(e.x1, e.y1);
  line(e.x1, e.y2);
  line(e.x1, e.y3);
  strokeLine(scope, toBitmap(scope, e.x1, e.y2), toBitmap(scope, e.x1, e.y3), lineColor(e.d), e.d.width ?? LINE_WIDTH, dash);
  drawSegmentLabel(scope, toBitmap(scope, e.x1, e.y1), toBitmap(scope, e.x2, midY), e.d, 0, info);
  if (showHandles(e)) {
    drawHandle(scope, toBitmap(scope, e.x1, e.y1), e.d.color);
    drawHandle(scope, toBitmap(scope, e.x1, e.y2), e.d.color);
    drawHandle(scope, toBitmap(scope, e.x1, e.y3), e.d.color);
  }
}

// Amber bell dot marking a line that fires an alert when price crosses it.
function drawAlertBadge(scope: BitmapCoordinatesRenderingScope, x: number, y: number): void {
  const ctx = scope.context;
  const r = 4 * scope.horizontalPixelRatio;
  ctx.save();
  ctx.fillStyle = "#f0b90b";
  ctx.strokeStyle = "#1b1f2a";
  ctx.lineWidth = scope.horizontalPixelRatio;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function renderRectangle(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry): void {
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null) return;
  const a = toBitmap(scope, e.x1, e.y1);
  const b = toBitmap(scope, e.x2, e.y2);
  const ctx = scope.context;
  const stroke = lineColor(e.d);
  const left = Math.min(a.x, b.x);
  const right =
    e.d.type === "rectangle" && e.d.extendRight ? scope.bitmapSize.width : Math.max(a.x, b.x);
  ctx.save();
  ctx.fillStyle = hexToRgba(e.d.fillColor ?? e.d.color, e.d.fillOpacity ?? RECT_FILL_ALPHA);
  ctx.fillRect(left, Math.min(a.y, b.y), right - left, Math.abs(b.y - a.y));
  ctx.strokeStyle = stroke;
  ctx.lineWidth = (e.d.width ?? LINE_WIDTH) * scope.verticalPixelRatio;
  applyDash(scope, dashFor(e.d.lineStyle));
  ctx.strokeRect(left, Math.min(a.y, b.y), right - left, Math.abs(b.y - a.y));
  ctx.restore();
  drawBoxLabel(
    scope,
    {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(b.x - a.x),
      height: Math.abs(b.y - a.y),
    },
    e.d,
  );
  if (showHandles(e)) drawRectHandles(scope, a, b, stroke, true);
}

function drawRectHandles(
  scope: BitmapCoordinatesRenderingScope,
  a: BPt,
  b: BPt,
  color: string,
  edgeMidpoints = false,
): void {
  drawHandle(scope, a, color);
  drawHandle(scope, b, color);
  drawHandle(scope, { x: a.x, y: b.y }, color);
  drawHandle(scope, { x: b.x, y: a.y }, color);
  if (!edgeMidpoints) return;
  // TradingView-style side handles: each one resizes a single edge.
  const midX = (a.x + b.x) / 2;
  const midY = (a.y + b.y) / 2;
  drawHandle(scope, { x: midX, y: a.y }, color);
  drawHandle(scope, { x: midX, y: b.y }, color);
  drawHandle(scope, { x: a.x, y: midY }, color);
  drawHandle(scope, { x: b.x, y: midY }, color);
}

function renderFibonacci(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry): void {
  if (e.x1 === null || e.x2 === null || !e.fibLevels || e.fibLevels.length === 0) return;
  const xA = Math.round(Math.min(e.x1, e.x2) * scope.horizontalPixelRatio);
  const xB = Math.round(Math.max(e.x1, e.x2) * scope.horizontalPixelRatio);
  renderFibBands(scope, e, xA, xB);
  for (const lvl of e.fibLevels) renderFibLevel(scope, e, lvl, xA, xB);
  renderFibConnector(scope, e);
  const ys = e.fibLevels
    .map((l) => l.y)
    .filter((y): y is number => y !== null)
    .map((y) => y * scope.verticalPixelRatio);
  if (ys.length > 0) {
    drawBoxLabel(
      scope,
      { x: xA, y: Math.min(...ys), width: xB - xA, height: Math.max(...ys) - Math.min(...ys) },
      e.d,
    );
  }
}

function renderFibBands(
  scope: BitmapCoordinatesRenderingScope,
  e: ResolvedEntry,
  xA: number,
  xB: number,
): void {
  const levels = e.fibLevels!;
  const ctx = scope.context;
  for (let i = 0; i < levels.length - 1; i++) {
    const top = levels[i]!;
    const bottom = levels[i + 1]!;
    if (top.y === null || bottom.y === null) continue;
    const yA = Math.round(top.y * scope.verticalPixelRatio);
    const yB = Math.round(bottom.y * scope.verticalPixelRatio);
    ctx.fillStyle = hexToRgba(bottom.color, e.d.fillOpacity ?? FIB_BAND_ALPHA);
    ctx.fillRect(xA, Math.min(yA, yB), xB - xA, Math.abs(yB - yA));
  }
}

function renderFibLevel(
  scope: BitmapCoordinatesRenderingScope,
  e: ResolvedEntry,
  lvl: ResolvedFibLevel,
  xA: number,
  xB: number,
): void {
  if (lvl.y === null) return;
  const y = Math.round(lvl.y * scope.verticalPixelRatio);
  const op = (e.d.opacity ?? 100) / 100;
  strokeLine(
    scope,
    { x: xA, y },
    { x: xB, y },
    op < 1 ? hexToRgba(lvl.color, op) : lvl.color,
    e.d.width ?? 1,
    dashFor(e.d.lineStyle),
  );
  const ctx = scope.context;
  ctx.save();
  ctx.font = `${Math.round(10 * scope.verticalPixelRatio)}px monospace`;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillStyle = lvl.color;
  ctx.fillText(lvl.label, xA - 6 * scope.horizontalPixelRatio, y);
  ctx.restore();
}

// Dashed diagonal between the two anchors, like TradingView's fib trend
// connector — also where the drag handles live.
function renderFibConnector(scope: BitmapCoordinatesRenderingScope, e: ResolvedEntry): void {
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null) return;
  const a = toBitmap(scope, e.x1, e.y1);
  const b = toBitmap(scope, e.x2, e.y2);
  strokeLine(scope, a, b, lineColor(e.d), 1, [4, 4]);
  if (showHandles(e)) {
    drawHandle(scope, a, e.d.color);
    drawHandle(scope, b, e.d.color);
  }
}
