import { readTraderPrefs, writeTraderPrefs } from "../../hooks/useTraderPreferences.ts";
import { useAuthStore } from "../../services/store.tsx";
import type { DrawingLine } from "./constants.ts";

// Per-user, persisted drawing style defaults (new drawings inherit the default
// for their type) and named style templates (apply a saved look to a drawing).

export type StylePatch = Partial<
  Pick<
    DrawingLine,
    | "color"
    | "opacity"
    | "width"
    | "lineStyle"
    | "extendLeft"
    | "extendRight"
    | "fillColor"
    | "fillOpacity"
    | "arrowStart"
    | "arrowEnd"
    | "textColor"
    | "fontSize"
    | "bold"
    | "italic"
    | "textAlignH"
    | "textAlignV"
    | "showMidpoint"
    | "showPriceLabels"
    | "showDateLabel"
    | "fibLevels"
    | "showStats"
    | "alwaysShowStats"
    | "statsPosition"
    | "textBg"
    | "textBgColor"
    | "textBorder"
    | "textBorderColor"
    // Position calculator + stats look. contractSize is deliberately
    // excluded: it is per-symbol metadata, not a style.
    | "accountSize"
    | "riskMode"
    | "riskPct"
    | "riskAmount"
    | "leverage"
    | "qtyPrecision"
    | "compactStats"
    | "posStatsMode"
    | "profitColor"
    | "lossColor"
    | "posEntryColor"
    | "posShowPrice"
    | "posShowPct"
    | "posShowMoney"
  >
>;

export interface DrawingTemplate {
  name: string;
  /** Optional drawing type scope (e.g. "trendline", "rectangle"). Undefined = applies to any tool. */
  toolType?: string;
  style: StylePatch;
}

export const DRAWING_STYLES_EVENT = "drawing-styles-updated";
const DEFAULTS_KEY = "drawingDefaults";
const TEMPLATES_KEY = "drawingTemplates";

function userId(): string | undefined {
  return useAuthStore.getState().user?.id;
}

function parse<T>(raw: string | undefined, fallback: T): T {
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function persist(key: string, value: unknown): void {
  const id = userId();
  writeTraderPrefs({ ...readTraderPrefs(id), [key]: JSON.stringify(value) }, id);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(DRAWING_STYLES_EVENT));
}

/** Style-only fields of a drawing (drops anchors/visibility/alert state). */
export function pickStyle(d: DrawingLine): StylePatch {
  return {
    color: d.color,
    opacity: d.opacity,
    width: d.width,
    lineStyle: d.lineStyle,
    extendLeft: d.extendLeft,
    extendRight: d.extendRight,
    fillColor: d.fillColor,
    fillOpacity: d.fillOpacity,
    arrowStart: d.arrowStart,
    arrowEnd: d.arrowEnd,
    textColor: d.textColor,
    fontSize: d.fontSize,
    bold: d.bold,
    italic: d.italic,
    textAlignH: d.textAlignH,
    textAlignV: d.textAlignV,
    showMidpoint: d.showMidpoint,
    showPriceLabels: d.showPriceLabels,
    showDateLabel: d.showDateLabel,
    fibLevels: d.fibLevels,
    showStats: d.showStats,
    alwaysShowStats: d.alwaysShowStats,
    statsPosition: d.statsPosition,
    textBg: d.textBg,
    textBgColor: d.textBgColor,
    textBorder: d.textBorder,
    textBorderColor: d.textBorderColor,
    accountSize: d.accountSize,
    riskMode: d.riskMode,
    riskPct: d.riskPct,
    riskAmount: d.riskAmount,
    leverage: d.leverage,
    qtyPrecision: d.qtyPrecision,
    compactStats: d.compactStats,
    posStatsMode: d.posStatsMode,
    profitColor: d.profitColor,
    lossColor: d.lossColor,
    posEntryColor: d.posEntryColor,
    posShowPrice: d.posShowPrice,
    posShowPct: d.posShowPct,
    posShowMoney: d.posShowMoney,
  };
}

export function getStyleDefaults(): Record<string, StylePatch> {
  return parse(readTraderPrefs(userId())[DEFAULTS_KEY], {});
}

export function setTypeDefault(type: string, d: DrawingLine): void {
  persist(DEFAULTS_KEY, { ...getStyleDefaults(), [type]: pickStyle(d) });
}

export function getTemplates(toolType?: string): DrawingTemplate[] {
  const all = parse<DrawingTemplate[]>(readTraderPrefs(userId())[TEMPLATES_KEY], []);
  if (!toolType) return all;
  return all.filter((t) => !t.toolType || t.toolType === toolType);
}

export function saveTemplate(name: string, d: DrawingLine): void {
  const all = getTemplates().filter((t) => !(t.name === name && t.toolType === d.type));
  all.push({ name, toolType: d.type, style: pickStyle(d) });
  persist(TEMPLATES_KEY, all);
}

export function deleteTemplate(name: string, toolType?: string): void {
  persist(
    TEMPLATES_KEY,
    getTemplates().filter((t) =>
      toolType ? !(t.name === name && (!t.toolType || t.toolType === toolType)) : t.name !== name,
    ),
  );
}
