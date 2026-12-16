/**
 * Canvas 2D renderers for Kandl Script visual primitives.
 *
 * Uses `BitmapCoordinatesRenderingScope` from `fancy-canvas` with viewport
 * culling and horizontal coordinate clamping (`[-20, paneWidth + 20]`) so deep
 * zoom and pan stay locked at 60fps.
 */

import type { BitmapCoordinatesRenderingScope } from "fancy-canvas";
import type { SceneLineStyle, SceneMarkerShape } from "./types.ts";

const CULL_PAD = 20;
const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif';

export interface ResolvedBgZone {
  x1: number;
  x2: number;
  color: string;
  label?: string;
  labelColor?: string;
}

export interface ResolvedBox {
  x1: number;
  x2: number;
  yTop: number;
  yBottom: number;
  fillColor: string;
  borderColor?: string;
  borderWidth: number;
  borderStyle: SceneLineStyle;
  midlineColor?: string;
  label?: string;
  labelColor?: string;
  labelPosition: "top" | "bottom" | "center";
}

export interface ResolvedLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  lineWidth: number;
  lineStyle: SceneLineStyle;
  label?: string;
  labelColor?: string;
}

export interface ResolvedHLine {
  y: number;
  color: string;
  lineWidth: number;
  lineStyle: SceneLineStyle;
  title?: string;
}

export interface ResolvedMarker {
  x: number;
  y: number;
  position: "aboveBar" | "belowBar";
  shape: SceneMarkerShape;
  color: string;
  text?: string;
}

export interface ResolvedLabel {
  x: number;
  y: number;
  text: string;
  color: string;
  bgColor?: string;
  align: "left" | "center" | "right";
}

export interface BackgroundRenderPayload {
  bgZones: ResolvedBgZone[];
  boxes: ResolvedBox[];
  paneWidth: number;
}

export interface ForegroundRenderPayload {
  lines: ResolvedLine[];
  hlines: ResolvedHLine[];
  markers: ResolvedMarker[];
  labels: ResolvedLabel[];
  paneWidth: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function dashFor(style: SceneLineStyle): readonly number[] | null {
  if (style === "dashed") return [6, 4];
  if (style === "dotted") return [2, 3];
  return null;
}

function applyLineDash(
  scope: BitmapCoordinatesRenderingScope,
  style: SceneLineStyle,
): void {
  const dash = dashFor(style);
  if (dash) {
    scope.context.setLineDash(dash.map((v) => v * scope.horizontalPixelRatio));
  } else {
    scope.context.setLineDash([]);
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

// ── Background Pass (zOrder: "bottom") ───────────────────────────────────────

export function renderBackgroundPass(
  scope: BitmapCoordinatesRenderingScope,
  payload: BackgroundRenderPayload,
): void {
  const ctx = scope.context;
  const hpr = scope.horizontalPixelRatio;
  const vpr = scope.verticalPixelRatio;
  const minX = -CULL_PAD;
  const maxX = payload.paneWidth + CULL_PAD;
  const bitmapHeight = scope.bitmapSize.height;

  // 1. Full-height shaded background zones (e.g. session tint columns).
  for (let i = 0; i < payload.bgZones.length; i++) {
    const z = payload.bgZones[i]!;
    const rawLeft = Math.min(z.x1, z.x2);
    const rawRight = Math.max(z.x1, z.x2);
    if (rawRight < minX || rawLeft > maxX) continue;

    const left = clamp(rawLeft, minX, maxX);
    const right = clamp(rawRight, minX, maxX);
    const bx = Math.round(left * hpr);
    const bw = Math.max(1, Math.round((right - left) * hpr));

    ctx.save();
    ctx.fillStyle = z.color;
    ctx.fillRect(bx, 0, bw, bitmapHeight);

    if (z.label && right - left >= 24) {
      const fontSize = Math.round(10 * vpr);
      ctx.font = `600 ${fontSize}px ${FONT_FAMILY}`;
      ctx.fillStyle = z.labelColor ?? "rgba(255, 255, 255, 0.72)";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(z.label, bx + Math.round(6 * hpr), Math.round(8 * vpr));
    }
    ctx.restore();
  }

  // 2. Price-bounded boxes (e.g. ICT Killzone High/Low boxes with midlines).
  for (let i = 0; i < payload.boxes.length; i++) {
    const b = payload.boxes[i]!;
    const rawLeft = Math.min(b.x1, b.x2);
    const rawRight = Math.max(b.x1, b.x2);
    if (rawRight < minX || rawLeft > maxX) continue;

    const left = clamp(rawLeft, minX, maxX);
    const right = clamp(rawRight, minX, maxX);
    const top = Math.min(b.yTop, b.yBottom);
    const bottom = Math.max(b.yTop, b.yBottom);

    const bx = Math.round(left * hpr);
    const by = Math.round(top * vpr);
    const bw = Math.max(1, Math.round((right - left) * hpr));
    const bh = Math.max(1, Math.round((bottom - top) * vpr));

    ctx.save();
    ctx.fillStyle = b.fillColor;
    ctx.fillRect(bx, by, bw, bh);

    if (b.borderColor && b.borderWidth > 0) {
      ctx.strokeStyle = b.borderColor;
      ctx.lineWidth = Math.max(1, b.borderWidth * hpr);
      applyLineDash(scope, b.borderStyle);
      ctx.strokeRect(bx + 0.5, by + 0.5, Math.max(1, bw - 1), Math.max(1, bh - 1));
    }

    if (b.midlineColor && bh >= 4) {
      const midY = Math.round(((top + bottom) / 2) * vpr) + 0.5;
      ctx.strokeStyle = b.midlineColor;
      ctx.lineWidth = Math.max(1, hpr);
      ctx.setLineDash([4 * hpr, 4 * hpr]);
      ctx.beginPath();
      ctx.moveTo(bx, midY);
      ctx.lineTo(bx + bw, midY);
      ctx.stroke();
    }

    if (b.label && right - left >= 18) {
      const fontSize = Math.round(10 * vpr);
      ctx.setLineDash([]);
      ctx.font = `600 ${fontSize}px ${FONT_FAMILY}`;
      ctx.fillStyle = b.labelColor ?? b.borderColor ?? "#e2e8f0";
      ctx.textAlign = "left";
      const padX = Math.round(5 * hpr);
      const padY = Math.round(4 * vpr);
      if (b.labelPosition === "bottom") {
        ctx.textBaseline = "bottom";
        ctx.fillText(b.label, bx + padX, by + bh - padY);
      } else if (b.labelPosition === "center") {
        ctx.textBaseline = "middle";
        ctx.fillText(b.label, bx + padX, by + Math.round(bh / 2));
      } else {
        ctx.textBaseline = "bottom";
        // Place caption cleanly just above the top edge (or inside if near top of pane).
        if (by > fontSize + padY * 2) {
          ctx.fillText(b.label, bx + padX, by - padY);
        } else {
          ctx.textBaseline = "top";
          ctx.fillText(b.label, bx + padX, by + padY);
        }
      }
    }

    ctx.restore();
  }
}

// ── Foreground Pass (zOrder: "top") ──────────────────────────────────────────

export function renderForegroundPass(
  scope: BitmapCoordinatesRenderingScope,
  payload: ForegroundRenderPayload,
): void {
  const ctx = scope.context;
  const hpr = scope.horizontalPixelRatio;
  const vpr = scope.verticalPixelRatio;
  const minX = -CULL_PAD;
  const maxX = payload.paneWidth + CULL_PAD;
  const bitmapWidth = scope.bitmapSize.width;
  const bitmapHeight = scope.bitmapSize.height;

  // 1. Horizontal price levels (hlines on main pane).
  for (let i = 0; i < payload.hlines.length; i++) {
    const hl = payload.hlines[i]!;
    const by = Math.round(hl.y * vpr) + 0.5;
    if (by < -CULL_PAD * vpr || by > bitmapHeight + CULL_PAD * vpr) continue;

    ctx.save();
    ctx.strokeStyle = hl.color;
    ctx.lineWidth = Math.max(1, hl.lineWidth * vpr);
    applyLineDash(scope, hl.lineStyle);
    ctx.beginPath();
    ctx.moveTo(0, by);
    ctx.lineTo(bitmapWidth, by);
    ctx.stroke();

    if (hl.title) {
      const fontSize = Math.round(10 * vpr);
      ctx.setLineDash([]);
      ctx.font = `600 ${fontSize}px ${FONT_FAMILY}`;
      const padX = Math.round(6 * hpr);
      const padY = Math.round(3 * vpr);
      const textW = ctx.measureText(hl.title).width;
      const pillW = textW + padX * 2;
      const pillH = fontSize + padY * 2;
      const pillX = bitmapWidth - pillW - Math.round(6 * hpr);
      const pillY = by - pillH - Math.round(2 * vpr);

      ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
      drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 3 * hpr);
      ctx.fill();

      ctx.fillStyle = hl.color;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(hl.title, pillX + padX, pillY + pillH / 2);
    }
    ctx.restore();
  }

  // 2. Finite trend / level segments (lines).
  for (let i = 0; i < payload.lines.length; i++) {
    const ln = payload.lines[i]!;
    const rawMin = Math.min(ln.x1, ln.x2);
    const rawMax = Math.max(ln.x1, ln.x2);
    if (rawMax < minX || rawMin > maxX) continue;

    // Clip x against viewport bounds along segment slope to avoid huge coordinates.
    let x1 = ln.x1;
    let y1 = ln.y1;
    let x2 = ln.x2;
    let y2 = ln.y2;
    if (x2 !== x1) {
      const slope = (y2 - y1) / (x2 - x1);
      if (x1 < minX) {
        y1 += slope * (minX - x1);
        x1 = minX;
      } else if (x1 > maxX) {
        y1 += slope * (maxX - x1);
        x1 = maxX;
      }
      if (x2 < minX) {
        y2 += slope * (minX - x2);
        x2 = minX;
      } else if (x2 > maxX) {
        y2 += slope * (maxX - x2);
        x2 = maxX;
      }
    }

    const bx1 = Math.round(x1 * hpr) + 0.5;
    const by1 = Math.round(y1 * vpr) + 0.5;
    const bx2 = Math.round(x2 * hpr) + 0.5;
    const by2 = Math.round(y2 * vpr) + 0.5;

    ctx.save();
    ctx.strokeStyle = ln.color;
    ctx.lineWidth = Math.max(1, ln.lineWidth * vpr);
    applyLineDash(scope, ln.lineStyle);
    ctx.beginPath();
    ctx.moveTo(bx1, by1);
    ctx.lineTo(bx2, by2);
    ctx.stroke();

    if (ln.label && Math.abs(x2 - x1) >= 16) {
      const fontSize = Math.round(10 * vpr);
      ctx.setLineDash([]);
      ctx.font = `600 ${fontSize}px ${FONT_FAMILY}`;
      ctx.fillStyle = ln.labelColor ?? ln.color;
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      const labelX = Math.max(bx1, bx2) - Math.round(4 * hpr);
      const labelY = (bx2 >= bx1 ? by2 : by1) - Math.round(3 * vpr);
      ctx.fillText(ln.label, labelX, labelY);
    }
    ctx.restore();
  }

  // 3. Bar-anchored markers (arrows, circles, squares, diamonds).
  for (let i = 0; i < payload.markers.length; i++) {
    const m = payload.markers[i]!;
    if (m.x < minX || m.x > maxX) continue;

    const offsetPx = m.position === "aboveBar" ? -10 : 10;
    const bx = Math.round(m.x * hpr);
    const by = Math.round((m.y + offsetPx) * vpr);
    const r = Math.round(4.5 * hpr);

    ctx.save();
    ctx.fillStyle = m.color;

    switch (m.shape) {
      case "arrowUp": {
        ctx.beginPath();
        ctx.moveTo(bx, by - r);
        ctx.lineTo(bx + r, by + r);
        ctx.lineTo(bx - r, by + r);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case "arrowDown": {
        ctx.beginPath();
        ctx.moveTo(bx, by + r);
        ctx.lineTo(bx + r, by - r);
        ctx.lineTo(bx - r, by - r);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case "square": {
        ctx.fillRect(bx - r, by - r, r * 2, r * 2);
        break;
      }
      case "diamond": {
        ctx.beginPath();
        ctx.moveTo(bx, by - r * 1.15);
        ctx.lineTo(bx + r * 1.15, by);
        ctx.lineTo(bx, by + r * 1.15);
        ctx.lineTo(bx - r * 1.15, by);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case "circle":
      default: {
        ctx.beginPath();
        ctx.arc(bx, by, r, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
    }

    if (m.text) {
      const fontSize = Math.round(10 * vpr);
      ctx.font = `600 ${fontSize}px ${FONT_FAMILY}`;
      ctx.fillStyle = m.color;
      ctx.textAlign = "center";
      ctx.textBaseline = m.position === "aboveBar" ? "bottom" : "top";
      const textY = m.position === "aboveBar" ? by - r - Math.round(2 * vpr) : by + r + Math.round(2 * vpr);
      ctx.fillText(m.text, bx, textY);
    }
    ctx.restore();
  }

  // 4. Text labels & callout pills.
  for (let i = 0; i < payload.labels.length; i++) {
    const lb = payload.labels[i]!;
    if (lb.x < minX || lb.x > maxX || !lb.text) continue;

    const bx = Math.round(lb.x * hpr);
    const by = Math.round(lb.y * vpr);
    const fontSize = Math.round(11 * vpr);

    ctx.save();
    ctx.font = `600 ${fontSize}px ${FONT_FAMILY}`;
    const padX = Math.round(6 * hpr);
    const padY = Math.round(3 * vpr);
    const textW = ctx.measureText(lb.text).width;
    const pillW = textW + padX * 2;
    const pillH = fontSize + padY * 2;

    let leftX = bx;
    if (lb.align === "center") leftX = bx - pillW / 2;
    else if (lb.align === "right") leftX = bx - pillW;

    const topY = by - pillH / 2;

    if (lb.bgColor) {
      ctx.fillStyle = lb.bgColor;
      drawRoundedRect(ctx, leftX, topY, pillW, pillH, 4 * hpr);
      ctx.fill();
    }

    ctx.fillStyle = lb.color;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(lb.text, leftX + padX, by);
    ctx.restore();
  }
}
