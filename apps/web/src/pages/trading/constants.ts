// ── Trading Page Constants ────────────────────────────────────────────────────

import { CATALOGUE_INTERVALS, intervalMs } from "./intervals.ts";

export {
  CATALOGUE_INTERVALS,
  DEFAULT_FAVORITE_INTERVALS,
  INTERVAL_CATALOGUE,
  TIMEFRAMES,
  compareIntervals,
  customInterval,
  customIntervalError,
  intervalLabel,
  intervalLongLabel,
  intervalMs,
  isDailyOrHigher,
  isTimeframe,
  normalizeFavorites,
  parseInterval,
  resolveQuickInterval,
  sortIntervals,
  toggleFavorite,
  toolbarIntervals,
  type IntervalGroup,
  type IntervalUnit,
  type ParsedInterval,
  type Timeframe,
} from "./intervals.ts";

/**
 * Master switch for session replay (HUD + scrubber). Backed by the demo replay
 * provider in services/demo/replay.ts: the buffer is the bundled 1m history for
 * the charted symbol and the transport state is broadcast on the same channel
 * the real backend used.
 */
export const REPLAY_ENABLED = true;

export const CHART_COLORS = {
  dark: {
    background: "#0b0e14",
    text: "#9298a5",
    grid: "#151923",
    crosshair: "#555c68",
    up: "#089981",
    down: "#f23645",
    volumeUp: "rgba(8, 153, 129, 0.18)",
    volumeDown: "rgba(242, 54, 69, 0.18)",
    bidLine: "#089981",
    askLine: "#f23645",
    bidLabelBg: "#089981",
    askLabelBg: "#f23645",
    watermark: "rgba(255, 255, 255, 0.03)",
    lastPriceUp: "#089981",
    lastPriceDown: "#f23645",
    orderLine: "#f0b90b",
    positionLong: "#089981",
    positionShort: "#f23645",
    tpLine: "#089981",
    slLine: "#f23645",
  },
  light: {
    background: "#ffffff",
    text: "#5d6068",
    grid: "#f0f2f5",
    crosshair: "#999",
    up: "#089981",
    down: "#f23645",
    volumeUp: "rgba(8, 153, 129, 0.25)",
    volumeDown: "rgba(242, 54, 69, 0.25)",
    bidLine: "#089981",
    askLine: "#f23645",
    bidLabelBg: "#089981",
    askLabelBg: "#f23645",
    watermark: "rgba(0, 0, 0, 0.03)",
    lastPriceUp: "#089981",
    lastPriceDown: "#f23645",
    orderLine: "#f0b90b",
    positionLong: "#089981",
    positionShort: "#f23645",
    tpLine: "#089981",
    slLine: "#f23645",
  },
};

export type ChartColors = (typeof CHART_COLORS)["dark"];

/**
 * Per-user color overrides (Chart Settings → Colors). Empty string = use the
 * theme default. Keys map 1:1 onto `ChartColors` fields via COLOR_OVERRIDE_MAP.
 */
export interface ChartColorOverrides {
  colorBackground: string;
  colorGrid: string;
  colorScaleText: string;
  colorCrosshair: string;
  colorBidLine: string;
  colorAskLine: string;
  colorPositionLong: string;
  colorPositionShort: string;
  colorOrderLine: string;
  colorTpLine: string;
  colorSlLine: string;
  /** Candle body colors (also drive wicks/borders unless overridden). */
  candleUpColor: string;
  candleDownColor: string;
}

const COLOR_OVERRIDE_MAP: ReadonlyArray<[keyof ChartColorOverrides, keyof ChartColors]> = [
  ["colorBackground", "background"],
  ["colorGrid", "grid"],
  ["colorScaleText", "text"],
  ["colorCrosshair", "crosshair"],
  ["colorBidLine", "bidLine"],
  ["colorAskLine", "askLine"],
  ["colorPositionLong", "positionLong"],
  ["colorPositionShort", "positionShort"],
  ["colorOrderLine", "orderLine"],
  ["colorTpLine", "tpLine"],
  ["colorSlLine", "slLine"],
  ["candleUpColor", "up"],
  ["candleDownColor", "down"],
];

/** Theme colors with the user's non-empty overrides applied on top. */
export function mergeChartColors(theme: ChartColors, overrides: ChartColorOverrides): ChartColors {
  const merged = { ...theme };
  for (const [overrideKey, themeKey] of COLOR_OVERRIDE_MAP) {
    const value = overrides[overrideKey];
    if (value) merged[themeKey] = value;
  }
  return merged;
}

/**
 * Armable tools. Some are placement-only aliases that commit a different stored
 * `type`: "ray"/"extended" store a "trendline" with extend flags;
 * "long-position"/"short-position" store a "position" with `side`; "measure" is
 * a transient gesture that never commits.
 */
export type DrawingTool =
  | "none"
  | "trendline"
  | "horizontal"
  | "horizontal-ray"
  | "path"
  | "brush"
  | "highlighter"
  | "callout"
  | "price-label"
  | "date-range"
  | "price-range"
  | "cross-line"
  | "info-line"
  | "trend-angle"
  | "flat-channel"
  | "arc"
  | "pitchfork"
  | "fibonacci"
  | "rectangle"
  | "vertical"
  | "ray"
  | "extended"
  | "channel"
  | "text"
  | "fibextension"
  | "ellipse"
  | "arrow"
  | "triangle"
  | "position"
  | "long-position"
  | "short-position"
  | "measure";

/** Stored drawing kinds (excludes placement-only aliases). */
export type DrawingType = Exclude<
  DrawingTool,
  "none" | "ray" | "extended" | "long-position" | "short-position" | "measure"
>;

export type DrawingLineStyle = "solid" | "dashed" | "dotted";

/** Horizontal placement of a drawing's text label (TradingView-style). */
export type DrawingTextAlignH = "left" | "center" | "right";
/** Vertical placement of a drawing's text label (TradingView-style). */
export type DrawingTextAlignV = "top" | "middle" | "bottom";

/** Magnet snapping mode: off, weak (snap within a few px), or strong (always). */
export type MagnetMode = "none" | "weak" | "strong";

export interface DrawingLine {
  id: string;
  type: DrawingType;
  price: number;
  price2?: number;
  time?: number;
  time2?: number;
  /** Third anchor — parallel-channel offset line. */
  price3?: number;
  time3?: number;
  /** Path tool vertices in click order (price/time mirror the first,
   * price2/time2 mirror the last, for labels and legacy readers). */
  points?: Array<{ time: number; price: number }>;
  color: string;
  // v2 style/behavior fields — all optional so v1 drawings load unchanged
  /** Line width in px (default 2). */
  width?: number;
  lineStyle?: DrawingLineStyle;
  /** Locked drawings can be selected but not moved or resized. */
  locked?: boolean;
  /** Trendline only: extend the line to the pane edges. */
  extendLeft?: boolean;
  extendRight?: boolean;
  /** Hidden drawings stay in the object tree but don't render or hit-test. */
  hidden?: boolean;
  /** Render order — higher draws on top. Defaults to creation order. */
  zIndex?: number;
  /** Timeframe the drawing was created on (used by visibility "tf"). */
  createdTf?: string;
  /** "all" (default) shows on every timeframe; "tf" only on createdTf. */
  visibility?: "all" | "tf";
  /**
   * TradingView-style timeframe-class visibility (minutes/hours/days/weeks/
   * months). When set, it wins over the legacy `visibility` scope; an empty
   * array hides the drawing on every timeframe.
   */
  visibilityClasses?: Array<"minutes" | "hours" | "days" | "weeks" | "months">;
  // ── Styling depth (Tier 4) ──
  /** Fill colour for shapes / channel / fib bands (defaults to `color`). */
  fillColor?: string;
  /** Fill opacity 0–1 (defaults per drawing kind). */
  fillOpacity?: number;
  /** Arrowheads on line ends (trendline / arrow). */
  arrowStart?: boolean;
  arrowEnd?: boolean;
  /** Text content + size for text/callout drawings and attachable labels. */
  text?: string;
  /** Label text colour; undefined = follow the line `color` (legacy drawings). */
  textColor?: string;
  fontSize?: number;
  /** Bold / italic styling for text drawings. */
  bold?: boolean;
  italic?: boolean;
  /** Text label alignment; undefined = the tool's historical default
   *  (see defaultTextAlign in drawing-tools/text-align.ts). */
  textAlignH?: DrawingTextAlignH;
  textAlignV?: DrawingTextAlignV;
  /** Optional text-box background (text drawings). */
  textBg?: boolean;
  textBgColor?: string;
  /** Optional text-box border (text drawings). */
  textBorder?: boolean;
  textBorderColor?: string;
  /** Custom fibonacci levels (fractions); defaults applied when absent. */
  fibLevels?: number[];
  // ── Position tool (long/short risk-reward) ──
  side?: "long" | "short";
  /** Stop-loss price (position tool). */
  stopPrice?: number;
  /** Take-profit price (position tool). */
  targetPrice?: number;
  /** % of account equity risked — drives size/$ readout (default 1). */
  riskPct?: number;
  /** Account size for the position calculator; undefined = live equity. */
  accountSize?: number;
  /** Risk input mode: percent of account (default) or absolute money. */
  riskMode?: "pct" | "amount";
  /** Absolute money risked when riskMode is "amount". */
  riskAmount?: number;
  /**
   * Contract/lot size override (units per 1.0 lot). Undefined = the
   * symbol's contractSize metadata (XAUUSD 100, EURUSD 100000, crypto 1).
   * Deliberately NOT part of style defaults/templates — it is per-symbol.
   */
  contractSize?: number;
  /** Leverage cap for quantity (TV-style); 0/undefined = off. */
  leverage?: number;
  /** Decimals the quantity is rounded/shown to (default 2). */
  qtyPrecision?: number;
  /**
   * Compact stats pill. New positions default true; undefined on drawings
   * saved before compact mode keeps the full readout.
   */
  compactStats?: boolean;
  /** Profit-zone colour (default #089981). */
  profitColor?: string;
  /** Loss-zone colour (default #f23645). */
  lossColor?: string;
  /** Entry-line colour (default #d1d4dc); width/style reuse width/lineStyle. */
  posEntryColor?: string;
  /**
   * When position stats render. New positions default "hover" (hidden at
   * rest, revealed on hover or selection); undefined on older drawings
   * keeps stats always visible.
   */
  posStatsMode?: "always" | "hover" | "select";
  /** Position stats parts (all default true). */
  posShowPrice?: boolean;
  posShowPct?: boolean;
  posShowMoney?: boolean;
  // ── Price alerts on lines ──
  /** When set, the platform alerts when price crosses this line. */
  alertEnabled?: boolean;
  alertMessage?: string;
  // ── TradingView drawing appearance options ──
  /** Line/stroke opacity 0–100 (default 100). */
  opacity?: number;
  /** Legacy: midpoint handle removed 2026-12-19; stored value ignored. */
  showMidpoint?: boolean;
  /**
   * Show price labels on the price axis. Horizontal / horizontal-ray
   * default ON (undefined = shown, false hides); every other tool
   * defaults OFF and shows its anchor prices when true.
   */
  showPriceLabels?: boolean;
  /**
   * Show the date/time label on the time axis (vertical / cross-line).
   * Undefined = shown (TradingView default); false hides it.
   */
  showDateLabel?: boolean;
  /** Show price/bars/angle stats readout on trendlines (default false = Hidden). */
  showStats?: boolean;
  /** Position of stats readout along trendline. */
  statsPosition?: "left" | "center" | "right";
  /** Keep stats readout visible even when deselected. */
  alwaysShowStats?: boolean;
}

/** Swatch palette for the floating drawing toolbar (TradingView-style). */
export const DRAWING_COLORS = [
  "#2196F3",
  "#f0b90b",
  "#089981",
  "#f23645",
  "#9c27b0",
  "#ff9800",
  "#787b86",
  "#ffffff",
] as const;

export const DRAWING_WIDTHS = [1, 2, 3, 4] as const;

/**
 * Legacy lookup kept for compatibility: catalogue intervals only.
 * Prefer intervalMs(tf), which covers custom intervals too.
 */
export const TF_INTERVAL_MS: Record<string, number> = Object.fromEntries(
  CATALOGUE_INTERVALS.map((tf) => [tf, intervalMs(tf)]),
);

export const KNOWN_CURRENCIES = [
  "EUR",
  "USD",
  "GBP",
  "JPY",
  "AUD",
  "NZD",
  "CAD",
  "CHF",
  "CNY",
  "HKD",
  "SGD",
  "SEK",
  "NOK",
  "MXN",
  "ZAR",
  "TRY",
  "PLN",
  "CZK",
  "HUF",
  "DKK",
];

export interface NewsOverlayConfig {
  enabled: boolean;
  lineColor: string;
  showPast: boolean;
  showFuture: boolean;
  showHigh: boolean;
  showMedium: boolean;
  showLow: boolean;
}

export interface EconomicEvent {
  time: string;
  currency: string;
  impact: "low" | "medium" | "high";
  event: string;
  forecast?: string;
  previous?: string;
  actual?: string;
}

/**
 * Placeholder economic events for the fallback calendar view. The default
 * calendar is TradingView's live widget; this table is what the toggle shows
 * when that is turned off, and is labelled as sample data in the UI.
 */
export const MOCK_EVENTS: EconomicEvent[] = [
  {
    time: "08:30",
    currency: "USD",
    impact: "high",
    event: "Non-Farm Payrolls",
    forecast: "180K",
    previous: "175K",
  },
  {
    time: "10:00",
    currency: "USD",
    impact: "medium",
    event: "ISM Manufacturing PMI",
    forecast: "49.8",
    previous: "49.2",
  },
  {
    time: "14:00",
    currency: "EUR",
    impact: "high",
    event: "ECB Interest Rate Decision",
    forecast: "4.50%",
    previous: "4.50%",
  },
  {
    time: "08:00",
    currency: "GBP",
    impact: "medium",
    event: "GDP m/m",
    forecast: "0.2%",
    previous: "0.1%",
  },
  {
    time: "21:30",
    currency: "JPY",
    impact: "low",
    event: "Unemployment Rate",
    forecast: "2.5%",
    previous: "2.5%",
  },
  { time: "15:30", currency: "USD", impact: "high", event: "FOMC Statement" },
  {
    time: "02:00",
    currency: "CNY",
    impact: "medium",
    event: "CPI y/y",
    forecast: "0.3%",
    previous: "0.2%",
  },
];

export interface NewsItem {
  time: string;
  title: string;
  source: string;
  impact: "bullish" | "bearish" | "neutral";
}

/**
 * Placeholder headlines for the News tab. OpenCharts ships no news feed, so
 * these exist only to show the panel's shape — they carry a "Sample" source
 * rather than a real outlet's name, and the tab labels them as sample data.
 */
export const MOCK_NEWS: NewsItem[] = [
  {
    time: "2m ago",
    title: "Fed signals potential rate cut in September meeting",
    source: "Sample",
    impact: "bullish",
  },
  {
    time: "15m ago",
    title: "EUR/USD breaks above key resistance at 1.0950",
    source: "Sample",
    impact: "bullish",
  },
  {
    time: "32m ago",
    title: "Oil prices surge on OPEC+ production cut extension",
    source: "Sample",
    impact: "neutral",
  },
  {
    time: "1h ago",
    title: "Bank of Japan maintains ultra-loose monetary policy",
    source: "Sample",
    impact: "bearish",
  },
  {
    time: "2h ago",
    title: "US Treasury yields climb ahead of jobs data",
    source: "Sample",
    impact: "bearish",
  },
  {
    time: "3h ago",
    title: "Gold hits record high amid geopolitical tensions",
    source: "Sample",
    impact: "bullish",
  },
];
