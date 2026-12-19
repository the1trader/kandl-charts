import type { DrawingLine, DrawingType } from "../../../pages/trading/constants";
import { isProfitSide } from "./position-live";

/**
 * Per-tool drawing-settings capability matrix — the single source of truth
 * for which customization controls a tool gets in the settings panel and
 * which axis labels it renders. Every flag here MUST have a consumer in
 * renderers.ts / drawings-primitive.ts; a control with no consumer is a
 * bug, not a feature. Ray / extended / measure are placement aliases
 * stored as trendline (extend flags), so they share the trendline row.
 */

export type ExtendKind = "segment" | "channel" | "pitchfork" | "rect-right" | null;

export interface ToolCaps {
  /** User text label renders (Text tab). Brush/highlighter have none. */
  text: boolean;
  /** Line colour/width/style row applies (text tool has no line). */
  line: boolean;
  extend: ExtendKind;
  /** Price-axis label toggle. */
  priceLabels: boolean;
  /** Time-axis date label toggle (vertical / cross-line). */
  dateLabel: boolean;
  /** Δprice/bars/angle stats readout (Info section). */
  stats: boolean;
  /** Background fill colour + opacity. */
  fill: boolean;
  /** Arrowhead end pickers. */
  ends: boolean;
}

const NONE: ToolCaps = {
  text: false,
  line: true,
  extend: null,
  priceLabels: false,
  dateLabel: false,
  stats: false,
  fill: false,
  ends: false,
};

const SEGMENT: ToolCaps = {
  ...NONE,
  text: true,
  extend: "segment",
  priceLabels: true,
  stats: true,
};

const SHAPE: ToolCaps = { ...NONE, text: true, priceLabels: true, fill: true };

export const TOOL_CAPS: Record<DrawingType, ToolCaps> = {
  trendline: { ...SEGMENT, ends: true },
  arrow: { ...SEGMENT, ends: true },
  // Info line / trend angle always show their readout — that IS the tool,
  // so no separate Stats toggle (it would be a dead duplicate).
  "info-line": { ...SEGMENT, stats: false },
  "trend-angle": { ...SEGMENT, stats: false },
  horizontal: { ...NONE, text: true, priceLabels: true },
  "horizontal-ray": { ...NONE, text: true, priceLabels: true },
  vertical: { ...NONE, text: true, dateLabel: true },
  "cross-line": { ...NONE, text: true, priceLabels: true, dateLabel: true },
  channel: { ...SEGMENT, extend: "channel", fill: true },
  "flat-channel": { ...SEGMENT, extend: "channel", fill: true },
  rectangle: { ...SHAPE, extend: "rect-right" },
  ellipse: { ...SHAPE },
  triangle: { ...SHAPE },
  "date-range": { ...SHAPE },
  "price-range": { ...SHAPE },
  fibonacci: { ...NONE, text: true, priceLabels: true },
  fibextension: { ...NONE, text: true, priceLabels: true },
  path: { ...NONE, text: true },
  brush: { ...NONE },
  highlighter: { ...NONE },
  arc: { ...NONE, text: true, priceLabels: true },
  pitchfork: { ...NONE, text: true, extend: "pitchfork", priceLabels: true },
  text: { ...NONE, text: true, line: false },
  callout: { ...NONE, text: true },
  "price-label": { ...NONE, text: true, priceLabels: true },
  position: { ...NONE, text: true, priceLabels: true },
};

export function toolCaps(type: DrawingType): ToolCaps {
  return TOOL_CAPS[type] ?? NONE;
}

/**
 * Price-axis labels are on by default for horizontal lines and positions
 * (TV shows entry/TP/SL axis tags for a position at rest); other tools
 * opt in. An explicit toggle off always wins.
 */
export function priceLabelsOn(d: Pick<DrawingLine, "type" | "showPriceLabels">): boolean {
  if (d.type === "horizontal" || d.type === "horizontal-ray" || d.type === "position") {
    return d.showPriceLabels !== false;
  }
  return d.showPriceLabels === true;
}

/** Date-axis label defaults on for vertical / cross-line (TV). */
export function dateLabelOn(d: Pick<DrawingLine, "type" | "showDateLabel">): boolean {
  if (d.type !== "vertical" && d.type !== "cross-line") return false;
  return d.showDateLabel !== false;
}

/** One price-axis label: the price and its tag colour. */
export interface AxisPriceLabel {
  price: number;
  color: string;
}

/** Neutral entry-tag colour for positions (TV grey). */
export const POS_ENTRY_AXIS_COLOR = "#787b86";
export const POS_TP_AXIS_COLOR = "#089981";
export const POS_SL_AXIS_COLOR = "#f23645";

/**
 * Price-axis labels for one drawing. Horizontal lines always label
 * (unless switched off); positions label entry (neutral) and both levels
 * at rest like TradingView, respecting the drawing's own profit/loss/
 * entry colours. A level's tag colour follows direction + side-of-entry
 * (long: above entry = profit colour, below = loss; short inverse) —
 * the same rule as the zones — so an inverted-anchor legacy drawing's
 * axis tags match its zones instead of contradicting them. Other tools
 * label their anchors when Price labels is on, or while selected.
 * Vertical lines never label a price.
 */
export function axisPriceLabelEntries(d: DrawingLine, selected: boolean): AxisPriceLabel[] {
  if (d.type === "vertical" || d.type === "text" || d.type === "brush" || d.type === "highlighter") {
    return [];
  }
  if (d.type === "position") {
    if (!priceLabelsOn(d)) return [];
    const out: AxisPriceLabel[] = [];
    const push = (price: number | undefined, color: string) => {
      if (price != null && Number.isFinite(price) && !out.some((l) => l.price === price)) {
        out.push({ price, color });
      }
    };
    push(d.price, d.posEntryColor ?? POS_ENTRY_AXIS_COLOR);
    const side = d.side === "short" ? "short" : "long";
    const levelColor = (level: number | undefined) =>
      level != null && isProfitSide(side, d.price, level)
        ? (d.profitColor ?? POS_TP_AXIS_COLOR)
        : (d.lossColor ?? POS_SL_AXIS_COLOR);
    push(d.stopPrice, levelColor(d.stopPrice));
    push(d.targetPrice, levelColor(d.targetPrice));
    return out;
  }
  if (d.type === "horizontal" || d.type === "horizontal-ray") {
    return priceLabelsOn(d) && Number.isFinite(d.price) ? [{ price: d.price, color: d.color }] : [];
  }
  if (!priceLabelsOn(d) && !selected) return [];
  const out: AxisPriceLabel[] = [];
  const push = (price: number | undefined) => {
    if (price != null && Number.isFinite(price) && !out.some((l) => l.price === price)) {
      out.push({ price, color: d.color });
    }
  };
  push(d.price);
  if (d.type !== "cross-line" && d.type !== "price-label" && d.type !== "callout") {
    push(d.price2);
  }
  return out;
}

/** Prices only (back-compat for existing callers/tests). */
export function axisPriceLabels(d: DrawingLine, selected: boolean): number[] {
  return axisPriceLabelEntries(d, selected).map((l) => l.price);
}

/** Anchor times to label on the time axis (vertical / cross-line). */
export function axisDateLabels(d: DrawingLine): number[] {
  if (!dateLabelOn(d) || d.time == null || !Number.isFinite(d.time)) return [];
  return [d.time];
}

/** Label text colour: explicit textColor wins, legacy drawings follow line. */
export function textColorOf(d: Pick<DrawingLine, "color" | "textColor">): string {
  return d.textColor ?? d.color;
}

/**
 * Settings-dialog open state after a selection change. The dialog stays
 * open while exactly one drawing is selected (double-click select-then-
 * request ordering can never close it in the same gesture, and clicking
 * another single drawing retargets the panel); it closes on deselect
 * (empty-chart click) or multi-select.
 */
export function settingsOpenAfterSelection(wasOpen: boolean, ids: string[]): boolean {
  return wasOpen && ids.length === 1;
}

