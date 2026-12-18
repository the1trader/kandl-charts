import { dist, distToSegment, type Pt, pointInBox } from "./geometry";
import { alignedBlockOrigin, resolveTextAlign } from "./text-align";
import type { Hit, HitCursor, PriceKey, ResolvedEntry, TimeKey } from "./types";

const HANDLE_TOLERANCE = 8;
const LINE_TOLERANCE = 6;

/** Pixel tolerances, scaled up for touch input (fat-finger friendly). */
interface Tol {
  handle: number;
  line: number;
}

/**
 * Topmost (last-drawn) drawing wins, matching visual stacking order.
 * `scale` multiplies hit tolerances — pass ~2 for touch input.
 */
export function hitTest(entries: ResolvedEntry[], p: Pt, scale = 1): Hit | null {
  const tol: Tol = { handle: HANDLE_TOLERANCE * scale, line: LINE_TOLERANCE * scale };
  for (let i = entries.length - 1; i >= 0; i--) {
    const hit = hitEntry(entries[i]!, p, tol);
    if (hit) return hit;
  }
  return null;
}

function hitEntry(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  switch (e.d.type) {
    case "trendline":
      return hitTrendline(e, p, tol);
    case "horizontal":
      return hitHorizontal(e, p, tol);
    case "horizontal-ray":
      return hitHorizontalRay(e, p, tol);
    case "path":
      return hitPath(e, p, tol);
    case "brush":
    case "highlighter":
      return hitBrush(e, p, tol);
    case "callout":
      return hitCallout(e, p, tol);
    case "cross-line":
      return hitCrossLine(e, p, tol);
    case "info-line":
    case "trend-angle":
      return hitTrendline(e, p, tol);
    case "price-label":
      return hitPriceLabel(e, p, tol);
    case "rectangle":
    case "date-range":
    case "price-range":
      return hitRectangle(e, p, tol);
    case "fibonacci":
      return hitFibonacci(e, p, tol);
    case "position":
      return hitPosition(e, p, tol);
    case "arrow":
      return hitTrendline(e, p, tol);
    case "fibextension":
      return hitFibonacci(e, p, tol);
    case "vertical":
      return hitVertical(e, p, tol);
    case "channel":
    case "flat-channel":
    case "arc":
    case "pitchfork":
      return hitChannel(e, p, tol);
    case "ellipse":
    case "triangle":
      return hitBoxShape(e, p, tol);
    case "text":
      return hitText(e, p, tol);
    default:
      return null;
  }
}

function hitVertical(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  if (e.x1 === null || Math.abs(p.x - e.x1) > tol.line) return null;
  return { id: e.d.id, region: { kind: "point", timeKey: "time", priceKey: null } };
}

function hitChannel(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  const anchor = anchorHit(e, p, tol);
  if (anchor) return anchor;
  if (e.x1 !== null && e.y3 != null && dist(p, { x: e.x1, y: e.y3 }) <= tol.handle) {
    return { id: e.d.id, region: { kind: "point", timeKey: "time3", priceKey: "price3" } };
  }
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null || e.y3 == null) return null;
  const dy = e.y3 - e.y1;
  const onMain = distToSegment(p, { x: e.x1, y: e.y1 }, { x: e.x2, y: e.y2 }) <= tol.line;
  const onOff = distToSegment(p, { x: e.x1, y: e.y3 }, { x: e.x2, y: e.y2 + dy }) <= tol.line;
  return onMain || onOff ? bodyHit(e) : null;
}

// Ellipse / triangle: corner anchors resize, body = inside the bounding box.
function hitBoxShape(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null) return null;
  const corner = rectCornerHit(e, p, tol);
  if (corner) return corner;
  return pointInBox(p, e.x1, e.y1, e.x2, e.y2, tol.line) ? bodyHit(e) : null;
}

function hitText(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  if (e.x1 === null || e.y1 === null) return null;
  const size = e.d.fontSize ?? 14;
  const lines = (e.d.text ?? "Text").split("\n");
  const longest = lines.reduce((m, l) => Math.max(m, l.length), 4);
  const w = longest * size * 0.6;
  const h = lines.length * size * 1.3;
  const origin = alignedBlockOrigin(
    { x: e.x1, y: e.y1, width: 0, height: 0 },
    { width: w, height: h },
    resolveTextAlign(e.d),
  );
  const inside =
    p.x >= origin.x - tol.line &&
    p.x <= origin.x + w + tol.line &&
    p.y >= origin.y - tol.line &&
    p.y <= origin.y + h + tol.line;
  return inside
    ? { id: e.d.id, region: { kind: "point", timeKey: "time", priceKey: "price" } }
    : null;
}

function pointHit(
  e: ResolvedEntry,
  timeKey: TimeKey | null,
  priceKey: PriceKey | null,
  cursor?: HitCursor,
): Hit {
  return { id: e.d.id, region: { kind: "point", timeKey, priceKey, ...(cursor ? { cursor } : {}) } };
}

// Position handles: entry / target / stop sit at the box mid-x; the right edge
// resizes the box width. Body = anywhere inside the entry↔stop↔target span.
function hitPosition(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  const { x1, x2, y1, yStop, yTarget } = e;
  if (x1 === null || x2 === null || y1 === null) return null;
  const xa = Math.min(x1, x2);
  const xb = Math.max(x1, x2);
  const xm = (xa + xb) / 2;
  if (yTarget != null && dist(p, { x: xm, y: yTarget }) <= tol.handle) {
    return pointHit(e, null, "targetPrice");
  }
  if (yStop != null && dist(p, { x: xm, y: yStop }) <= tol.handle) {
    return pointHit(e, null, "stopPrice");
  }
  if (dist(p, { x: xm, y: y1 }) <= tol.handle) return pointHit(e, null, "price");
  if (dist(p, { x: xb, y: y1 }) <= tol.handle) return pointHit(e, "time2", null);
  const ys = [y1, yStop ?? y1, yTarget ?? y1];
  const top = Math.min(...ys);
  const bot = Math.max(...ys);
  const inside =
    p.x >= xa - tol.line && p.x <= xb + tol.line && p.y >= top - tol.line && p.y <= bot + tol.line;
  return inside ? bodyHit(e) : null;
}

function bodyHit(e: ResolvedEntry): Hit {
  return { id: e.d.id, region: { kind: "body" } };
}

/** Anchor-handle check shared by all two-point drawings. */
function anchorHit(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  if (e.x1 !== null && e.y1 !== null && dist(p, { x: e.x1, y: e.y1 }) <= tol.handle) {
    return { id: e.d.id, region: { kind: "point", timeKey: "time", priceKey: "price" } };
  }
  if (e.x2 !== null && e.y2 !== null && dist(p, { x: e.x2, y: e.y2 }) <= tol.handle) {
    return { id: e.d.id, region: { kind: "point", timeKey: "time2", priceKey: "price2" } };
  }
  return null;
}

function hitTrendline(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  const anchor = anchorHit(e, p, tol);
  if (anchor) return anchor;
  const seg =
    e.seg ??
    (e.x1 !== null && e.y1 !== null && e.x2 !== null && e.y2 !== null
      ? { x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2 }
      : null);
  if (!seg) return null;
  const near = distToSegment(p, { x: seg.x1, y: seg.y1 }, { x: seg.x2, y: seg.y2 }) <= tol.line;
  return near ? bodyHit(e) : null;
}

// A horizontal line only has a price — dragging it anywhere moves the price.
function hitHorizontal(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  if (e.y1 === null || Math.abs(p.y - e.y1) > tol.line) return null;
  return { id: e.d.id, region: { kind: "point", timeKey: null, priceKey: "price" } };
}

// Horizontal ray: anchor handle drags start time+price; the ray body
// (right of the anchor only) drags the whole drawing.
function hitHorizontalRay(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  if (e.x1 === null || e.y1 === null) return null;
  if (dist(p, { x: e.x1, y: e.y1 }) <= tol.handle) {
    return { id: e.d.id, region: { kind: "point", timeKey: "time", priceKey: "price" } };
  }
  if (p.x < e.x1 - tol.line || Math.abs(p.y - e.y1) > tol.line) return null;
  return bodyHit(e);
}

// Path: vertex handles drag that vertex; segments drag the whole path.
function hitPath(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  const pts = e.pathPts ?? [];
  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i]!;
    if (pt.x === null || pt.y === null) continue;
    if (dist(p, { x: pt.x, y: pt.y }) <= tol.handle) {
      return {
        id: e.d.id,
        region: { kind: "point", timeKey: "time", priceKey: "price", pointIndex: i },
      };
    }
  }
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (a.x === null || a.y === null || b.x === null || b.y === null) continue;
    if (distToSegment(p, { x: a.x, y: a.y }, { x: b.x, y: b.y }) <= tol.line) return bodyHit(e);
  }
  return null;
}

function hitBrush(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  const pts = e.pathPts ?? [];
  const lineTol = e.d.type === "highlighter" ? Math.max(tol.line, 8) : tol.line;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (a.x === null || a.y === null || b.x === null || b.y === null) continue;
    if (distToSegment(p, { x: a.x, y: a.y }, { x: b.x, y: b.y }) <= lineTol) return bodyHit(e);
  }
  return null;
}

function hitCallout(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  const anchor = anchorHit(e, p, tol);
  if (anchor) return anchor;
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null) return null;
  const nearLine = distToSegment(p, { x: e.x1, y: e.y1 }, { x: e.x2, y: e.y2 }) <= tol.line;
  const nearBox = p.x >= e.x2 - tol.line && p.x <= e.x2 + 120 && Math.abs(p.y - e.y2) <= 24;
  return nearLine || nearBox ? bodyHit(e) : null;
}

function hitPriceLabel(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  if (e.x1 === null || e.y1 === null) return null;
  const inside = p.x >= e.x1 - tol.line && p.x <= e.x1 + 90 && Math.abs(p.y - e.y1) <= 14;
  return inside
    ? { id: e.d.id, region: { kind: "point", timeKey: "time", priceKey: "price" } }
    : null;
}

function hitCrossLine(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  if (e.x1 === null || e.y1 === null) return null;
  if (dist(p, { x: e.x1, y: e.y1 }) <= tol.handle) {
    return { id: e.d.id, region: { kind: "point", timeKey: "time", priceKey: "price" } };
  }
  return Math.abs(p.y - e.y1) <= tol.line || Math.abs(p.x - e.x1) <= tol.line
    ? bodyHit(e)
    : null;
}

function hitRectangle(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  if (e.x1 === null || e.y1 === null || e.x2 === null || e.y2 === null) return null;
  const corner = rectCornerHit(e, p, tol);
  if (corner) return corner;
  const edge = rectEdgeHit(e, p, tol);
  if (edge) return edge;
  return pointInBox(p, e.x1, e.y1, e.x2, e.y2, tol.line) ? bodyHit(e) : null;
}

// Each corner maps to the time/price keys it controls, so dragging a derived
// corner (e.g. x1,y2) resizes via time + price2 like TradingView.
function rectCornerHit(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  const x1 = e.x1!;
  const y1 = e.y1!;
  const x2 = e.x2!;
  const y2 = e.y2!;
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;
  const corners = [
    { x: x1, y: y1, timeKey: "time", priceKey: "price" },
    { x: x2, y: y2, timeKey: "time2", priceKey: "price2" },
    { x: x1, y: y2, timeKey: "time", priceKey: "price2" },
    { x: x2, y: y1, timeKey: "time2", priceKey: "price" },
  ] as const;
  for (const c of corners) {
    if (dist(p, c) <= tol.handle) {
      // The cursor follows the on-screen diagonal, not the anchor order: a
      // rectangle drawn bottom-up still shows the right arrow direction.
      const cursor: HitCursor =
        (c.x - cx) * (c.y - cy) >= 0 ? "nwse-resize" : "nesw-resize";
      return pointHit(e, c.timeKey, c.priceKey, cursor);
    }
  }
  return null;
}

/**
 * Mid-edge handles, TradingView-style. Each one moves a single side, so the hit
 * region carries only the time key (left/right) or the price key (top/bottom).
 * The key is picked from the geometric edge, not the anchor order, so a
 * rectangle drawn top-to-bottom still resizes the edge under the cursor.
 */
function rectEdgeHit(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  const x1 = e.x1!;
  const y1 = e.y1!;
  const x2 = e.x2!;
  const y2 = e.y2!;
  const left = Math.min(x1, x2);
  const right = Math.max(x1, x2);
  const top = Math.min(y1, y2);
  const bottom = Math.max(y1, y2);
  const midX = (left + right) / 2;
  const midY = (top + bottom) / 2;

  const leftTimeKey: TimeKey = x1 <= x2 ? "time" : "time2";
  const rightTimeKey: TimeKey = x1 <= x2 ? "time2" : "time";
  const topPriceKey: PriceKey = y1 <= y2 ? "price" : "price2";
  const bottomPriceKey: PriceKey = y1 <= y2 ? "price2" : "price";

  if (dist(p, { x: midX, y: top }) <= tol.handle) {
    return pointHit(e, null, topPriceKey, "ns-resize");
  }
  if (dist(p, { x: midX, y: bottom }) <= tol.handle) {
    return pointHit(e, null, bottomPriceKey, "ns-resize");
  }
  if (dist(p, { x: left, y: midY }) <= tol.handle) {
    return pointHit(e, leftTimeKey, null, "ew-resize");
  }
  if (dist(p, { x: right, y: midY }) <= tol.handle) {
    return pointHit(e, rightTimeKey, null, "ew-resize");
  }
  return null;
}

function hitFibonacci(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  const anchor = anchorHit(e, p, tol);
  if (anchor) return anchor;
  if (e.x1 === null || e.x2 === null || !e.fibLevels) return null;
  if (p.x < Math.min(e.x1, e.x2) - tol.line) return null;
  if (p.x > Math.max(e.x1, e.x2) + tol.line) return null;
  const onLevel = e.fibLevels.some((lvl) => lvl.y !== null && Math.abs(p.y - lvl.y) <= tol.line);
  return onLevel ? bodyHit(e) : null;
}
