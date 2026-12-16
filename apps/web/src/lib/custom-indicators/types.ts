/**
 * Kandl Script — Custom Indicator Engine types.
 *
 * Shared contracts for indicator scripts, typed user inputs, visual output
 * primitives rendered on Lightweight Charts v4.2.3, and session/TA helpers.
 */

export interface CandleOHLCV {
  /** Bar open timestamp in Unix seconds (UTC). */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type ScriptInputType = "number" | "bool" | "color" | "string" | "session" | "select";

export type ScriptInputValue = number | boolean | string;

export interface ScriptInputDef {
  id: string;
  label: string;
  type: ScriptInputType;
  defaultValue: ScriptInputValue;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  group?: string;
}

export interface ScriptDefinition {
  id: string;
  name: string;
  description?: string;
  code: string;
  enabled: boolean;
  inputs: Record<string, ScriptInputValue>;
  updatedAt: number;
  builtInTemplateId?: string;
}

export type SceneLineStyle = "solid" | "dashed" | "dotted";

export interface SceneBox {
  startTime: number;
  endTime: number;
  high: number;
  low: number;
  fillColor: string;
  borderColor?: string;
  borderWidth?: number;
  borderStyle?: SceneLineStyle;
  midlineColor?: string;
  label?: string;
  labelColor?: string;
  labelPosition?: "top" | "bottom" | "center";
  extendRight?: boolean;
}

export interface SceneBgZone {
  startTime: number;
  endTime: number;
  color: string;
  label?: string;
  labelColor?: string;
}

export interface SceneLine {
  startTime: number;
  endTime: number;
  startPrice: number;
  endPrice: number;
  color: string;
  lineWidth?: number;
  lineStyle?: SceneLineStyle;
  label?: string;
  labelColor?: string;
}

export interface SceneHLine {
  price: number;
  color: string;
  lineWidth?: number;
  lineStyle?: SceneLineStyle;
  title?: string;
  axisLabel?: boolean;
  pane?: "main" | "osc";
}

export type SceneMarkerShape = "arrowUp" | "arrowDown" | "circle" | "square" | "diamond";

export interface SceneMarker {
  time: number;
  price?: number;
  position: "aboveBar" | "belowBar";
  shape: SceneMarkerShape;
  color: string;
  text?: string;
}

export interface SceneLabel {
  time: number;
  price: number;
  text: string;
  color?: string;
  bgColor?: string;
  align?: "left" | "center" | "right";
}

export interface ScenePlotPoint {
  time: number;
  value: number;
}

export interface ScenePlot {
  id: string;
  title: string;
  pane: "main" | "osc";
  color: string;
  lineWidth?: number;
  lineStyle?: SceneLineStyle;
  data: ScenePlotPoint[];
}

export interface SceneHistogramPoint {
  time: number;
  value: number;
  color: string;
}

export interface SceneHistogram {
  id: string;
  title: string;
  pane: "main" | "osc";
  data: SceneHistogramPoint[];
}

export interface OutputScene {
  boxes: SceneBox[];
  bgZones: SceneBgZone[];
  lines: SceneLine[];
  hlines: SceneHLine[];
  markers: SceneMarker[];
  labels: SceneLabel[];
  plots: ScenePlot[];
  histograms: SceneHistogram[];
  oscScaleRange?: [number, number];
}

export interface ScriptExecutionMeta {
  symbol?: string;
  timeframe?: string;
  timezone?: string;
}

export interface ExecutionResult {
  ok: boolean;
  error?: string;
  errorLine?: number;
  scene: OutputScene;
  declaredInputs: ScriptInputDef[];
  durationMs: number;
}

export interface TzParts {
  year: number;
  month: number;
  day: number;
  /** Day of week: 0 = Sunday .. 6 = Saturday. */
  weekday: number;
  hour: number;
  minute: number;
  /** Zero-padded 24h clock string, e.g. `"07:30"`. */
  hhmm: string;
  /** ISO calendar date in the requested timezone, e.g. `"2026-05-14"`. */
  dateKey: string;
}

export interface SessionWindow {
  /** Minutes since 00:00 (0..1439). */
  startMin: number;
  /** Minutes since 00:00 (0..1440). */
  endMin: number;
  /** True when the session crosses midnight (e.g. `"20:00-00:00"` or `"19:00-02:00"`). */
  wrapsMidnight: boolean;
}

export interface SessionRange {
  startTime: number;
  endTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  mid: number;
  startIndex: number;
  endIndex: number;
  dateKey: string;
  isActive: boolean;
}

export interface DailyLevel {
  dateKey: string;
  startTime: number;
  endTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  prevHigh: number | null;
  prevLow: number | null;
  prevClose: number | null;
}

export interface BuiltInScriptTemplate {
  id: string;
  name: string;
  description: string;
  category: "sessions" | "overlay" | "oscillator";
  code: string;
  defaultInputs: Record<string, ScriptInputValue>;
}

export function createEmptyScene(): OutputScene {
  return {
    boxes: [],
    bgZones: [],
    lines: [],
    hlines: [],
    markers: [],
    labels: [],
    plots: [],
    histograms: [],
  };
}
