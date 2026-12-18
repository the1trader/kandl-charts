import type { DrawingLine, DrawingType } from "../../../pages/trading/constants";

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
  /** Midpoint handle on the main segment. */
  midpoint: boolean;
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
  midpoint: false,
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
  midpoint: true,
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

/** Price-axis labels are on by default only for horizontal lines (TV). */
export function priceLabelsOn(d: Pick<DrawingLine, "type" | "showPriceLabels">): boolean {
  if (d.type === "horizontal" || d.type === "horizontal-ray") return d.showPriceLabels !== false;
  return d.showPriceLabels === true;
}

/** Date-axis label defaults on for vertical / cross-line (TV). */
export function dateLabelOn(d: Pick<DrawingLine, "type" | "showDateLabel">): boolean {
  if (d.type !== "vertical" && d.type !== "cross-line") return false;
  return d.showDateLabel !== false;
}

/**
 * Prices to label on the price axis for one drawing. Horizontal lines
 * always label (unless switched off); other tools label their anchors
 * when Price labels is on, or while selected (TradingView behavior).
 * Vertical lines never label a price — theirs is meaningless.
 */
export function axisPriceLabels(d: DrawingLine, selected: boolean): number[] {
  if (d.type === "vertical" || d.type === "text" || d.type === "brush" || d.type === "highlighter") {
    return [];
  }
  if (d.type === "horizontal" || d.type === "horizontal-ray") {
    return priceLabelsOn(d) && Number.isFinite(d.price) ? [d.price] : [];
  }
  if (!priceLabelsOn(d) && !selected) return [];
  const prices: number[] = [];
  const push = (p: number | undefined) => {
    if (p != null && Number.isFinite(p) && !prices.includes(p)) prices.push(p);
  };
  push(d.price);
  if (d.type === "position") {
    push(d.stopPrice);
    push(d.targetPrice);
  } else if (d.type !== "cross-line" && d.type !== "price-label" && d.type !== "callout") {
    push(d.price2);
  }
  return prices;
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

