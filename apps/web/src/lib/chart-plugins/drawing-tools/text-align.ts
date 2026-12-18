import type {
  DrawingLine,
  DrawingTextAlignH,
  DrawingTextAlignV,
  DrawingType,
} from "../../../pages/trading/constants";

export interface TextAlign {
  h: DrawingTextAlignH;
  v: DrawingTextAlignV;
}

export interface AlignBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AlignPoint {
  x: number;
  y: number;
}

/**
 * Alignment a drawing renders with when the user never picked one.
 * These match the historical hard-coded label positions, so existing
 * drawings look unchanged: line labels sat centered above the line
 * (the horizontal ray near its anchor — its "left"), text/callout
 * labels grew right-and-down from their anchor, shape labels center.
 */
export function defaultTextAlign(type: DrawingType): TextAlign {
  switch (type) {
    case "text":
    case "callout":
      return { h: "left", v: "top" };
    case "horizontal-ray":
      return { h: "left", v: "top" };
    case "price-label":
      // Historical pill sat right of and above its anchor point.
      return { h: "left", v: "bottom" };
    case "rectangle":
    case "ellipse":
    case "triangle":
    case "channel":
    case "flat-channel":
    case "vertical":
      return { h: "center", v: "middle" };
    default:
      return { h: "center", v: "top" };
  }
}

const H_VALUES: readonly string[] = ["left", "center", "right"];
const V_VALUES: readonly string[] = ["top", "middle", "bottom"];

/** Stored alignment with per-tool defaults; junk values fall back. */
export function resolveTextAlign(
  d: Pick<DrawingLine, "type" | "textAlignH" | "textAlignV">,
): TextAlign {
  const def = defaultTextAlign(d.type);
  return {
    h: d.textAlignH && H_VALUES.includes(d.textAlignH) ? d.textAlignH : def.h,
    v: d.textAlignV && V_VALUES.includes(d.textAlignV) ? d.textAlignV : def.v,
  };
}

/**
 * Top-left origin of a text block of `block` size placed inside `box`
 * per alignment, inset by `pad` on the aligned edges.
 */
export function alignedBlockOrigin(
  box: AlignBox,
  block: { width: number; height: number },
  align: TextAlign,
  pad = 0,
): AlignPoint {
  const x =
    align.h === "left"
      ? box.x + pad
      : align.h === "right"
        ? box.x + box.width - block.width - pad
        : box.x + (box.width - block.width) / 2;
  const y =
    align.v === "top"
      ? box.y + pad
      : align.v === "bottom"
        ? box.y + box.height - block.height - pad
        : box.y + (box.height - block.height) / 2;
  return { x, y };
}

/** X offset of one line inside a block of `blockWidth` per horizontal align. */
export function alignedLineOffset(
  blockWidth: number,
  lineWidth: number,
  h: DrawingTextAlignH,
): number {
  if (h === "left") return 0;
  if (h === "right") return blockWidth - lineWidth;
  return (blockWidth - lineWidth) / 2;
}

/**
 * Point along segment a→b where a line label sits for horizontal align:
 * left = geometric left end, center = midpoint, right = geometric right
 * end (independent of the order the anchors were clicked).
 */
export function segmentTextAnchor(a: AlignPoint, b: AlignPoint, h: DrawingTextAlignH): AlignPoint {
  const [left, right] = a.x <= b.x ? [a, b] : [b, a];
  if (h === "left") return { ...left };
  if (h === "right") return { ...right };
  return { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
}

/**
 * Top-left origin of a text block labelling a line at `anchor` (a point
 * on the line). Horizontal align is flush with the anchor end — left:
 * text starts at the anchor, right: text ends at the anchor, center:
 * centered — so an end label never spills past the line's end into the
 * price axis. Vertical align sits above ("top"), centered on
 * ("middle"), or below ("bottom") the line, separated by `gap`.
 * Clamped inside `pane` with a small inset when given, so labels at
 * the pane edge shift inside the plot instead of clipping under the
 * axis labels.
 */
export function lineLabelOrigin(
  anchor: AlignPoint,
  block: { width: number; height: number },
  v: DrawingTextAlignV,
  gap: number,
  pane?: { width: number; height: number },
  h: DrawingTextAlignH = "center",
): AlignPoint {
  let x =
    h === "left"
      ? anchor.x
      : h === "right"
        ? anchor.x - block.width
        : anchor.x - block.width / 2;
  let y =
    v === "top"
      ? anchor.y - gap - block.height
      : v === "bottom"
        ? anchor.y + gap
        : anchor.y - block.height / 2;
  if (pane) {
    const insetX = Math.min(4, Math.max(0, (pane.width - block.width) / 2));
    const insetY = Math.min(2, Math.max(0, (pane.height - block.height) / 2));
    x = Math.min(Math.max(x, insetX), Math.max(insetX, pane.width - block.width - insetX));
    y = Math.min(Math.max(y, insetY), Math.max(insetY, pane.height - block.height - insetY));
  }
  return { x, y };
}

/** Padded bounds a line must not strike through behind a text block. */
export function labelMaskRect(
  origin: AlignPoint,
  block: { width: number; height: number },
  pad: number,
): AlignBox {
  return {
    x: origin.x - pad,
    y: origin.y - pad,
    width: block.width + pad * 2,
    height: block.height + pad * 2,
  };
}

/** True when segment a→b passes through `rect` (Liang–Barsky clip). */
export function segmentIntersectsRect(
  a: AlignPoint,
  b: AlignPoint,
  rect: AlignBox,
): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  return (
    clip(-dx, a.x - rect.x) &&
    clip(dx, rect.x + rect.width - a.x) &&
    clip(-dy, a.y - rect.y) &&
    clip(dy, rect.y + rect.height - a.y)
  );
}
