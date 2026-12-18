import { useEffect, useState } from "react";
import type { MagnetMode } from "../pages/trading/constants.ts";
import { useAuthStore } from "../services/store.tsx";
import { readTraderPrefs as readLegacyTraderPrefs } from "./useTraderPreferences.ts";
import {
  activeLayoutScopeId,
  markSyncDirty,
  readSectionScoped,
  writeSectionScoped,
} from "../sync/userSync.ts";

export type ChartStyle =
  | "candles"
  | "hollow"
  | "heikin-ashi"
  | "bars"
  | "line"
  | "area"
  | "baseline"
  | "step-line"
  | "high-low"
  | "volume-candles";
export type LinePatternStyle = "dotted" | "dashed" | "solid";
export type CrosshairModePref = "normal" | "magnet";
export type PriceScaleModePref = "normal" | "log" | "percentage";
export type TimeFormatPref = "24h" | "12h";
export type DateFormatPref = "dd MMM yy" | "yyyy-MM-dd" | "MM/dd/yyyy" | "dd/MM/yyyy";
export type StatusTitleMode = "ticker" | "description" | "both";
export type VisibilityMode = "hover" | "always" | "never";
export type ScalesPlacement = "right" | "left" | "auto";
export type BackgroundType = "solid" | "gradient";
export type PositionPnlMode = "money" | "pips" | "percent";
export type AlertSoundType = "chime" | "ping" | "bell" | "digital" | "radar" | "siren" | "none";

export interface ChartPreferences {
  showBidLine: boolean;
  showAskLine: boolean;
  overlayPositionsOnChart: boolean;
  /** Snap drawing anchors to nearby candle O/H/L/C values. */
  drawingMagnet: boolean;
  /** Magnet mode: off / weak (snap near) / strong (always snap to OHLC). */
  magnetMode: MagnetMode;
  /** Keep the drawing tool armed after each placement. */
  stayInDrawingMode: boolean;
  /** Global drawing locks & visibility (TradingView left-rail controls). */
  lockAllDrawings: boolean;
  hideAllDrawings: boolean;
  /** Plugin IDs that are currently active (persisted across page loads). */
  activePlugins: string[];
  // ── Chart style & candle customization ──
  chartStyle: ChartStyle;
  /** Hex override for up candles; empty string = theme default. */
  candleUpColor: string;
  /** Hex override for down candles; empty string = theme default. */
  candleDownColor: string;
  candleBorderUpColor: string;
  candleBorderDownColor: string;
  candleWickUpColor: string;
  candleWickDownColor: string;
  colorBarsByPrevClose: boolean;
  candleOpacity: number;
  lineSeriesColor: string;
  /** -1 = Auto, 0..8 = fixed decimal places. */
  pricePrecision: number;
  showCountdownOnScale: boolean;
  showHighLowLines: boolean;
  showPrevDayCloseLine: boolean;
  colorPrevDayCloseLine: string;
  // ── Status line granularity ──
  showStatusOhlc: boolean;
  showStatusChange: boolean;
  showStatusVolume: boolean;
  showStatusBidAsk: boolean;
  showStatusIndicators: boolean;
  // ── Color overrides & scales/lines (empty = theme default) ──
  colorBackground: string;
  colorBackgroundBottom: string;
  colorGrid: string;
  gridStyle: LinePatternStyle;
  colorScaleText: string;
  colorCrosshair: string;
  crosshairMode: CrosshairModePref;
  crosshairStyle: LinePatternStyle;
  /** Cursor line width in px (1..4). */
  crosshairWidth: number;
  /** Cursor line opacity 0..100, applied over the cursor color's alpha. */
  crosshairOpacity: number;
  priceScaleMode: PriceScaleModePref;
  priceScaleInverted: boolean;
  timezone: string;
  colorBidLine: string;
  colorAskLine: string;
  colorPositionLong: string;
  colorPositionShort: string;
  colorOrderLine: string;
  colorTpLine: string;
  colorSlLine: string;
  showAlertLines: boolean;
  colorAlertLine: string;
  alertLineStyle: LinePatternStyle;
  priceScaleMarginTop: number;
  priceScaleMarginBottom: number;
  /** 0 = Auto, 1..50 = explicit bar offset. */
  rightOffsetBars: number;
  timeFormat: TimeFormatPref;
  dateFormat: DateFormatPref;
  // ── Canvas customization ──
  showVertGrid: boolean;
  showHorzGrid: boolean;
  watermarkText: string;
  colorWatermark: string;
  watermarkOpacity: number;
  watermarkFontSize: number;
  scaleFontSize: number;
  showDrawingRail: boolean;
  showCrosshairLabels: boolean;
  // ── Chart templates ──
  /** Name of the template the chart currently tracks ("" = none). */
  activeChartTemplate: string;
  /** Auto-save settings changes back to the active template. */
  chartTemplateAutosave: boolean;
  showWicks: boolean;
  showCandleBorders: boolean;
  showVolume: boolean;
  showGrid: boolean;
  showWatermark: boolean;
  showCountdown: boolean;
  showOhlcLegend: boolean;
  // ── Challenge-aware overlays ──
  /** Master switch for rule-derived price lines (daily loss / max DD / target). */
  challengeOverlay: boolean;
  challengeDailyLossLine: boolean;
  challengeMaxDrawdownLine: boolean;
  challengeProfitTargetLine: boolean;
  // ── TradingView-parity status line (right-click on symbol / indicator titles) ──
  /** Symbol + timeframe title on the status line. */
  showStatusTitle: boolean;
  /** Indicator names (e.g. "EMA") on the indicator legend rows. */
  showStatusIndicatorTitles: boolean;
  /** Indicator inputs (e.g. "20 close") next to the title. */
  showStatusIndicatorArgs: boolean;
  /** Live indicator values on the legend rows. */
  showStatusIndicatorValues: boolean;
  /** Collapse the indicator legend list to a single chevron. */
  statusIndicatorsCollapsed: boolean;
  /** Translucent background plate behind the status line text. */
  showStatusBackground: boolean;
  /** Hide every indicator plot without removing it (TV "Hide all indicators"). */
  hideAllIndicators: boolean;
  // ── Price scale ──
  /** TradingView "+" button on the price scale (alerts / horizontal line / orders). */
  showPlusButton: boolean;
  // ── Drawing favorites ──
  /** Drawing tools starred from the rail flyouts. */
  favoriteDrawingTools: string[];
  /** Floating, draggable favorites drawing toolbar. */
  showFavoritesToolbar: boolean;
  /** Saved favorites-toolbar position in chart-relative px (-1 = default). */
  favoritesToolbarX: number;
  favoritesToolbarY: number;
  // ── TradingView 7-tab Settings parity ──
  showStatusLogo: boolean;
  statusTitleMode: StatusTitleMode;
  showOpenMarketStatus: boolean;
  showLastDayChange: boolean;
  showBuySellButtons: boolean;
  statusBackgroundOpacity: number;
  scaleModesVisibility: VisibilityMode;
  scalesPlacement: ScalesPlacement;
  noOverlappingLabels: boolean;
  lockPriceToBarRatio: boolean;
  showSymbolLastPriceLine: boolean;
  showSymbolLastPriceLabel: boolean;
  showIndicatorPriceLabels: boolean;
  backgroundType: BackgroundType;
  colorScaleLines: string;
  navButtonsVisibility: VisibilityMode;
  showExecutionsOnChart: boolean;
  showPendingOrdersOnChart: boolean;
  enableSlTpDrag: boolean;
  positionPnlMode: PositionPnlMode;
  alertOnlyActiveLines: boolean;
  alertPlaySound: boolean;
  alertSoundType: AlertSoundType;
  alertShowToast: boolean;
  showMarketClosedBanner: boolean;
}

type TraderPrefs = Record<string, string>;

const CHART_PREFS_UPDATED_EVENT = "chart-preferences-updated";

export const DEFAULT_CHART_PREFS: ChartPreferences = {
  showBidLine: false,
  showAskLine: false,
  overlayPositionsOnChart: true,
  drawingMagnet: false,
  magnetMode: "none",
  stayInDrawingMode: false,
  lockAllDrawings: false,
  hideAllDrawings: false,
  activePlugins: [],
  chartStyle: "candles",
  candleUpColor: "",
  candleDownColor: "",
  candleBorderUpColor: "",
  candleBorderDownColor: "",
  candleWickUpColor: "",
  candleWickDownColor: "",
  colorBarsByPrevClose: false,
  candleOpacity: 100,
  lineSeriesColor: "",
  pricePrecision: -1,
  showCountdownOnScale: true,
  showHighLowLines: false,
  showPrevDayCloseLine: false,
  colorPrevDayCloseLine: "",
  showStatusOhlc: false,
  showStatusChange: false,
  showStatusVolume: false,
  showStatusBidAsk: false,
  showStatusIndicators: true,
  colorBackground: "",
  colorBackgroundBottom: "",
  colorGrid: "",
  gridStyle: "dotted",
  colorScaleText: "",
  colorCrosshair: "",
  crosshairMode: "normal",
  crosshairStyle: "dashed",
  crosshairWidth: 1,
  crosshairOpacity: 100,
  priceScaleMode: "normal",
  priceScaleInverted: false,
  timezone: "local",
  colorBidLine: "",
  colorAskLine: "",
  colorPositionLong: "",
  colorPositionShort: "",
  colorOrderLine: "",
  colorTpLine: "",
  colorSlLine: "",
  showAlertLines: true,
  colorAlertLine: "",
  alertLineStyle: "dashed",
  priceScaleMarginTop: 8,
  priceScaleMarginBottom: 10,
  rightOffsetBars: 0,
  timeFormat: "24h",
  dateFormat: "dd MMM yy",
  showVertGrid: true,
  showHorzGrid: true,
  watermarkText: "",
  colorWatermark: "",
  watermarkOpacity: 4,
  watermarkFontSize: 56,
  scaleFontSize: 11,
  showDrawingRail: true,
  showCrosshairLabels: true,
  activeChartTemplate: "",
  chartTemplateAutosave: false,
  showWicks: true,
  showCandleBorders: true,
  showVolume: false,
  showGrid: true,
  showWatermark: true,
  showCountdown: false,
  showOhlcLegend: true,
  challengeOverlay: false,
  challengeDailyLossLine: false,
  challengeMaxDrawdownLine: false,
  challengeProfitTargetLine: false,
  showStatusTitle: true,
  showStatusIndicatorTitles: true,
  showStatusIndicatorArgs: false,
  showStatusIndicatorValues: false,
  statusIndicatorsCollapsed: false,
  showStatusBackground: false,
  hideAllIndicators: false,
  showPlusButton: true,
  favoriteDrawingTools: [],
  showFavoritesToolbar: true,
  favoritesToolbarX: -1,
  favoritesToolbarY: -1,
  showStatusLogo: true,
  statusTitleMode: "description",
  showOpenMarketStatus: true,
  showLastDayChange: false,
  showBuySellButtons: false,
  statusBackgroundOpacity: 60,
  scaleModesVisibility: "hover",
  scalesPlacement: "right",
  noOverlappingLabels: true,
  lockPriceToBarRatio: false,
  showSymbolLastPriceLine: true,
  showSymbolLastPriceLabel: true,
  showIndicatorPriceLabels: true,
  backgroundType: "solid",
  colorScaleLines: "",
  navButtonsVisibility: "hover",
  showExecutionsOnChart: true,
  showPendingOrdersOnChart: true,
  enableSlTpDrag: true,
  positionPnlMode: "money",
  alertOnlyActiveLines: true,
  alertPlaySound: true,
  alertSoundType: "chime",
  alertShowToast: true,
  showMarketClosedBanner: true,
};

/** Boolean preference keys read straight through `toBool` with their default. */
const BOOL_PREF_KEYS = [
  "showBidLine",
  "showAskLine",
  "overlayPositionsOnChart",
  "drawingMagnet",
  "stayInDrawingMode",
  "lockAllDrawings",
  "hideAllDrawings",
  "priceScaleInverted",
  "colorBarsByPrevClose",
  "showCountdownOnScale",
  "showHighLowLines",
  "showPrevDayCloseLine",
  "showStatusOhlc",
  "showStatusChange",
  "showStatusVolume",
  "showStatusBidAsk",
  "showStatusIndicators",
  "showAlertLines",
  "showDrawingRail",
  "showCrosshairLabels",
  "showWicks",
  "showCandleBorders",
  "showVolume",
  "showGrid",
  "showWatermark",
  "showCountdown",
  "showOhlcLegend",
  "challengeOverlay",
  "challengeDailyLossLine",
  "challengeMaxDrawdownLine",
  "challengeProfitTargetLine",
  "chartTemplateAutosave",
  "showStatusTitle",
  "showStatusIndicatorTitles",
  "showStatusIndicatorArgs",
  "showStatusIndicatorValues",
  "statusIndicatorsCollapsed",
  "showStatusBackground",
  "hideAllIndicators",
  "showPlusButton",
  "showFavoritesToolbar",
  "showStatusLogo",
  "showOpenMarketStatus",
  "showLastDayChange",
  "showBuySellButtons",
  "noOverlappingLabels",
  "lockPriceToBarRatio",
  "showSymbolLastPriceLine",
  "showSymbolLastPriceLabel",
  "showIndicatorPriceLabels",
  "showExecutionsOnChart",
  "showPendingOrdersOnChart",
  "enableSlTpDrag",
  "alertOnlyActiveLines",
  "alertPlaySound",
  "alertShowToast",
  "showMarketClosedBanner",
] as const;

/** String preference keys stored raw (empty string allowed). */
const STRING_PREF_KEYS = [
  "candleUpColor",
  "candleDownColor",
  "candleBorderUpColor",
  "candleBorderDownColor",
  "candleWickUpColor",
  "candleWickDownColor",
  "lineSeriesColor",
  "colorPrevDayCloseLine",
  "colorBackground",
  "colorBackgroundBottom",
  "colorGrid",
  "colorScaleText",
  "colorCrosshair",
  "timezone",
  "colorBidLine",
  "colorAskLine",
  "colorPositionLong",
  "colorPositionShort",
  "colorOrderLine",
  "colorTpLine",
  "colorSlLine",
  "colorAlertLine",
  "watermarkText",
  "colorWatermark",
  "colorScaleLines",
  "activeChartTemplate",
] as const;

type NumberPrefKey =
  | "candleOpacity"
  | "pricePrecision"
  | "priceScaleMarginTop"
  | "priceScaleMarginBottom"
  | "rightOffsetBars"
  | "watermarkOpacity"
  | "watermarkFontSize"
  | "scaleFontSize"
  | "favoritesToolbarX"
  | "favoritesToolbarY"
  | "statusBackgroundOpacity"
  | "crosshairWidth"
  | "crosshairOpacity";

/** Numeric preference keys with inclusive [min, max] clamping bounds. */
const NUMBER_PREF_KEYS: ReadonlyArray<readonly [NumberPrefKey, number, number]> = [
  ["candleOpacity", 20, 100],
  ["pricePrecision", -1, 8],
  ["priceScaleMarginTop", 0, 35],
  ["priceScaleMarginBottom", 0, 40],
  ["rightOffsetBars", 0, 50],
  ["watermarkOpacity", 1, 25],
  ["watermarkFontSize", 20, 120],
  ["scaleFontSize", 9, 16],
  ["favoritesToolbarX", -1, 20000],
  ["favoritesToolbarY", -1, 20000],
  ["statusBackgroundOpacity", 0, 100],
  ["crosshairWidth", 1, 4],
  ["crosshairOpacity", 0, 100],
];

const NUMBER_PREF_BOUNDS = new Map<string, readonly [number, number]>(
  NUMBER_PREF_KEYS.map(([key, min, max]) => [key, [min, max] as const]),
);

/**
 * Preference keys captured in a chart template snapshot — appearance, colors
 * and overlay choices. Deliberately excludes input behavior (magnet, stay-in-
 * drawing-mode) and the template bookkeeping keys themselves.
 */
export const TEMPLATE_PREF_KEYS = [
  "chartStyle",
  "showBidLine",
  "showAskLine",
  "overlayPositionsOnChart",
  "showWicks",
  "showCandleBorders",
  "showVolume",
  "showGrid",
  "showVertGrid",
  "showHorzGrid",
  "showWatermark",
  "showCountdown",
  "showCountdownOnScale",
  "showOhlcLegend",
  "showStatusOhlc",
  "showStatusChange",
  "showStatusVolume",
  "showStatusBidAsk",
  "showStatusIndicators",
  "showStatusTitle",
  "showStatusIndicatorTitles",
  "showStatusIndicatorArgs",
  "showStatusIndicatorValues",
  "showStatusBackground",
  "statusBackgroundOpacity",
  "showStatusLogo",
  "statusTitleMode",
  "showOpenMarketStatus",
  "showLastDayChange",
  "showBuySellButtons",
  "showPlusButton",
  "scaleModesVisibility",
  "scalesPlacement",
  "noOverlappingLabels",
  "showSymbolLastPriceLine",
  "showSymbolLastPriceLabel",
  "backgroundType",
  "colorScaleLines",
  "navButtonsVisibility",
  "showHighLowLines",
  "showPrevDayCloseLine",
  "colorPrevDayCloseLine",
  "showAlertLines",
  "colorAlertLine",
  "alertLineStyle",
  "colorBarsByPrevClose",
  "candleOpacity",
  "lineSeriesColor",
  "pricePrecision",
  "priceScaleMode",
  "priceScaleInverted",
  "priceScaleMarginTop",
  "priceScaleMarginBottom",
  "rightOffsetBars",
  "timeFormat",
  "dateFormat",
  "gridStyle",
  "crosshairMode",
  "crosshairStyle",
  "crosshairWidth",
  "crosshairOpacity",
  "showCrosshairLabels",
  "watermarkText",
  "colorWatermark",
  "watermarkOpacity",
  "watermarkFontSize",
  "scaleFontSize",
  "showDrawingRail",
  "challengeOverlay",
  "challengeDailyLossLine",
  "challengeMaxDrawdownLine",
  "challengeProfitTargetLine",
  "candleUpColor",
  "candleDownColor",
  "candleBorderUpColor",
  "candleBorderDownColor",
  "candleWickUpColor",
  "candleWickDownColor",
  "colorBackground",
  "colorBackgroundBottom",
  "colorGrid",
  "colorScaleText",
  "colorCrosshair",
  "timezone",
  "colorBidLine",
  "colorAskLine",
  "colorPositionLong",
  "colorPositionShort",
  "colorOrderLine",
  "colorTpLine",
  "colorSlLine",
] as const;

export type TemplatePrefKey = (typeof TEMPLATE_PREF_KEYS)[number];

const VALID_CHART_STYLES: ReadonlySet<string> = new Set<ChartStyle>([
  "candles",
  "hollow",
  "heikin-ashi",
  "bars",
  "line",
  "area",
  "baseline",
  "step-line",
  "high-low",
  "volume-candles",
]);

function toMagnetMode(input: string | undefined): MagnetMode | undefined {
  return input === "weak" || input === "strong" || input === "none" ? input : undefined;
}

function toChartStyle(input: string | undefined): ChartStyle {
  if (input && VALID_CHART_STYLES.has(input)) {
    return input as ChartStyle;
  }
  return "candles";
}

function toLinePattern(input: string | undefined, fallback: LinePatternStyle): LinePatternStyle {
  if (input === "dotted" || input === "dashed" || input === "solid") return input;
  return fallback;
}

function toCrosshairMode(input: string | undefined): CrosshairModePref {
  return input === "magnet" ? "magnet" : "normal";
}

function toPriceScaleMode(input: string | undefined): PriceScaleModePref {
  if (input === "log" || input === "percentage") return input;
  return "normal";
}

function toTimeFormat(input: string | undefined): TimeFormatPref {
  return input === "12h" ? "12h" : "24h";
}

function toDateFormat(input: string | undefined): DateFormatPref {
  if (
    input === "dd MMM yy" ||
    input === "yyyy-MM-dd" ||
    input === "MM/dd/yyyy" ||
    input === "dd/MM/yyyy"
  ) {
    return input;
  }
  return "dd MMM yy";
}

function toClampedNumber(
  input: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (input == null || input === "") return fallback;
  const parsed = Number(input);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

/** Base key for the chart-prefs blob; userSync scopes it per account. */
export const CHART_PREFS_STORAGE_BASE = "trader_prefs";

function parseTraderPrefs(raw: string | null): TraderPrefs {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as TraderPrefs;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function readTraderPrefs(): TraderPrefs {
  const scoped = parseTraderPrefs(readSectionScoped(CHART_PREFS_STORAGE_BASE));
  if (Object.keys(scoped).length > 0) return scoped;
  // Layout open: an empty section means defaults for THIS layout — the
  // legacy per-trader blob must not leak into it.
  if (activeLayoutScopeId() != null) return scoped;
  // Pre-sync data may live under the legacy per-trader key; keep reading it
  // until the first synced write lands in the scoped key.
  return readLegacyTraderPrefs(useAuthStore.getState().user?.id);
}

/** Sync entity `prefs:chart` — local value for upload (null = nothing yet). */
export function readChartPrefsSyncValue(): string | null {
  const prefs = readTraderPrefs();
  return Object.keys(prefs).length > 0 ? JSON.stringify(prefs) : null;
}

/**
 * Sync entity `prefs:chart` — apply the account copy. Only string values
 * are kept (the blob format); getChartPreferencesFromStorage merges the
 * result over DEFAULT_CHART_PREFS, and the updated event re-renders every
 * useChartPreferences subscriber live.
 */
export function applyChartPrefsSyncValue(value: string): void {
  const parsed = parseTraderPrefs(value);
  const clean: TraderPrefs = {};
  for (const [key, v] of Object.entries(parsed)) {
    if (typeof v === "string") clean[key] = v;
  }
  writeSectionScoped(CHART_PREFS_STORAGE_BASE, JSON.stringify(clean));
  dispatchChartPrefsUpdated();
}

function dispatchChartPrefsUpdated(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(CHART_PREFS_UPDATED_EVENT));
}

function toBool(input: string | undefined, fallback: boolean): boolean {
  if (input == null) return fallback;
  if (input === "true") return true;
  if (input === "false") return false;
  return fallback;
}

function toStringArray(input: string | undefined, fallback: string[]): string[] {
  if (input == null) return fallback;
  try {
    const parsed = JSON.parse(input);
    return Array.isArray(parsed) ? (parsed as string[]) : fallback;
  } catch {
    return fallback;
  }
}

export function getChartPreferencesFromStorage(): ChartPreferences {
  const prefs = readTraderPrefs();
  const result = { ...DEFAULT_CHART_PREFS };
  for (const key of BOOL_PREF_KEYS) {
    result[key] = toBool(prefs[key], DEFAULT_CHART_PREFS[key]);
  }
  for (const key of STRING_PREF_KEYS) {
    result[key] = prefs[key] ?? DEFAULT_CHART_PREFS[key];
  }
  for (const [key, min, max] of NUMBER_PREF_KEYS) {
    result[key] = toClampedNumber(prefs[key], DEFAULT_CHART_PREFS[key], min, max);
  }
  // Independent grid toggles fall back to legacy `showGrid` when unset.
  result.showVertGrid = toBool(prefs.showVertGrid, result.showGrid);
  result.showHorzGrid = toBool(prefs.showHorzGrid, result.showGrid);
  // Migrate the old boolean magnet flag to the tri-state when unset.
  result.magnetMode =
    toMagnetMode(prefs.magnetMode) ?? (toBool(prefs.drawingMagnet, false) ? "weak" : "none");
  result.chartStyle = toChartStyle(prefs.chartStyle);
  result.gridStyle = toLinePattern(prefs.gridStyle, "dotted");
  result.crosshairStyle = toLinePattern(prefs.crosshairStyle, "dashed");
  result.alertLineStyle = toLinePattern(prefs.alertLineStyle, "dashed");
  result.crosshairMode = toCrosshairMode(prefs.crosshairMode);
  result.priceScaleMode = toPriceScaleMode(prefs.priceScaleMode);
  result.timeFormat = toTimeFormat(prefs.timeFormat);
  result.dateFormat = toDateFormat(prefs.dateFormat);
  result.statusTitleMode =
    prefs.statusTitleMode === "description" || prefs.statusTitleMode === "both"
      ? prefs.statusTitleMode
      : "ticker";
  result.scaleModesVisibility =
    prefs.scaleModesVisibility === "always" || prefs.scaleModesVisibility === "never"
      ? prefs.scaleModesVisibility
      : "hover";
  result.scalesPlacement =
    prefs.scalesPlacement === "left" || prefs.scalesPlacement === "auto"
      ? prefs.scalesPlacement
      : "right";
  result.backgroundType = prefs.backgroundType === "gradient" ? "gradient" : "solid";
  result.navButtonsVisibility =
    prefs.navButtonsVisibility === "always" || prefs.navButtonsVisibility === "never"
      ? prefs.navButtonsVisibility
      : "hover";
  result.positionPnlMode =
    prefs.positionPnlMode === "pips" || prefs.positionPnlMode === "percent"
      ? prefs.positionPnlMode
      : "money";
  result.alertSoundType =
    prefs.alertSoundType === "ping" ||
    prefs.alertSoundType === "bell" ||
    prefs.alertSoundType === "digital" ||
    prefs.alertSoundType === "radar" ||
    prefs.alertSoundType === "siren" ||
    prefs.alertSoundType === "none"
      ? prefs.alertSoundType
      : "chime";
  result.activePlugins = toStringArray(prefs.activePlugins, DEFAULT_CHART_PREFS.activePlugins);
  result.favoriteDrawingTools = toStringArray(
    prefs.favoriteDrawingTools,
    DEFAULT_CHART_PREFS.favoriteDrawingTools,
  );
  return result;
}

export function updateChartPreferences(patch: Partial<ChartPreferences>): TraderPrefs {
  const next: TraderPrefs = { ...readTraderPrefs() };
  for (const [key, value] of Object.entries(patch)) {
    if (value == null) continue;
    if (typeof value === "number") {
      const bounds = NUMBER_PREF_BOUNDS.get(key);
      const clamped = bounds
        ? Math.min(bounds[1], Math.max(bounds[0], Math.round(value)))
        : value;
      next[key] = String(clamped);
    } else if (typeof value === "string") {
      next[key] = value;
    } else {
      // Booleans/arrays serialise to "true"/"false"/JSON —
      // the exact formats toBool/toStringArray parse back.
      next[key] = JSON.stringify(value);
    }
  }

  // Keep legacy `showGrid` and independent `showVertGrid` / `showHorzGrid` in sync.
  if (patch.showGrid !== undefined && patch.showVertGrid === undefined && patch.showHorzGrid === undefined) {
    next.showVertGrid = JSON.stringify(patch.showGrid);
    next.showHorzGrid = JSON.stringify(patch.showGrid);
  } else if (
    (patch.showVertGrid !== undefined || patch.showHorzGrid !== undefined) &&
    patch.showGrid === undefined
  ) {
    const vert = toBool(next.showVertGrid, DEFAULT_CHART_PREFS.showVertGrid);
    const horz = toBool(next.showHorzGrid, DEFAULT_CHART_PREFS.showHorzGrid);
    next.showGrid = JSON.stringify(vert || horz);
  }

  writeSectionScoped(CHART_PREFS_STORAGE_BASE, JSON.stringify(next));
  markSyncDirty("prefs:chart");
  dispatchChartPrefsUpdated();
  return next;
}

export function notifyChartPreferencesUpdated(): void {
  dispatchChartPrefsUpdated();
}

export function useChartPreferences(): ChartPreferences {
  const userId = useAuthStore((s) => s.user?.id);
  const [prefs, setPrefs] = useState<ChartPreferences>(() => getChartPreferencesFromStorage());

  useEffect(() => {
    const refresh = () => setPrefs(getChartPreferencesFromStorage());
    window.addEventListener("storage", refresh);
    window.addEventListener(CHART_PREFS_UPDATED_EVENT, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(CHART_PREFS_UPDATED_EVENT, refresh);
    };
  }, [userId]);

  return prefs;
}
