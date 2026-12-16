/**
 * Kandl Script — Safe CSP-compliant sandboxed execution runtime.
 *
 * Evaluates user indicator scripts via the zero-eval / zero-`new Function`
 * Kandl Script interpreter with a static forbidden-token pre-check, whitelisted
 * root bindings, typed TradingView-like `input.*` declarations, an execution
 * step limit, and hard output caps so runaway scripts can never freeze the UI.
 */

import { evaluateScript, MAX_STEPS, ScriptError } from "./interpreter.ts";
import {
  atr,
  crossover,
  crossunder,
  dailyLevels,
  ema,
  highest,
  inSession,
  lowest,
  parseSessionWindow,
  rma,
  rsi,
  sessionRanges,
  sma,
  stdev,
  toTzParts,
  vwap,
  wma,
} from "./ta-helpers.ts";
import {
  createEmptyScene,
  type CandleOHLCV,
  type ExecutionResult,
  type OutputScene,
  type SceneBgZone,
  type SceneBox,
  type SceneHistogramPoint,
  type SceneLabel,
  type SceneLine,
  type SceneLineStyle,
  type SceneMarker,
  type ScenePlotPoint,
  type ScriptExecutionMeta,
  type ScriptInputDef,
  type ScriptInputValue,
} from "./types.ts";

// ── Output Caps ──────────────────────────────────────────────────────────────

export const MAX_BOXES = 800;
export const MAX_LINES = 1200;
export const MAX_BG_ZONES = 1500;
export const MAX_MARKERS = 600;
export const MAX_LABELS = 400;
export const MAX_PLOTS = 12;
export const MAX_HISTOGRAMS = 12;
export { MAX_STEPS };

// ── Sandbox Static Security Check ────────────────────────────────────────────

const FORBIDDEN_IDENTIFIERS = [
  "constructor",
  "__proto__",
  "prototype",
  "window",
  "document",
  "globalThis",
  "self",
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "importScripts",
  "Function",
  "eval",
  "process",
  "require",
] as const;

/** Tokens blocked everywhere outside comments (even inside strings) to stop prototype escapes. */
const ALWAYS_BLOCKED_TOKENS = ["constructor", "__proto__", "prototype"] as const;

interface SanitizedCode {
  /** Comments replaced with spaces (newlines preserved). Strings intact. */
  noComments: string;
  /** Both comments and string literal contents replaced with spaces (newlines preserved). */
  maskedStrings: string;
}

function sanitizeForStaticScan(source: string): SanitizedCode {
  const len = source.length;
  const noCommentsChars: string[] = [];
  const maskedChars: string[] = [];

  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;

  while (i < len) {
    const ch = source[i]!;
    const next = i + 1 < len ? source[i + 1]! : "";

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        noCommentsChars.push("\n");
        maskedChars.push("\n");
      } else {
        noCommentsChars.push(" ");
        maskedChars.push(" ");
      }
      i++;
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        noCommentsChars.push(" ", " ");
        maskedChars.push(" ", " ");
        i += 2;
      } else {
        const keep = ch === "\n" ? "\n" : " ";
        noCommentsChars.push(keep);
        maskedChars.push(keep);
        i++;
      }
      continue;
    }

    if (inSingle || inDouble || inTemplate) {
      if (ch === "\\" && i + 1 < len) {
        const esc = source[i + 1]!;
        noCommentsChars.push(ch, esc);
        maskedChars.push(" ", esc === "\n" ? "\n" : " ");
        i += 2;
        continue;
      }
      if ((inSingle && ch === "'") || (inDouble && ch === '"') || (inTemplate && ch === "`")) {
        inSingle = false;
        inDouble = false;
        inTemplate = false;
        noCommentsChars.push(ch);
        maskedChars.push(ch);
        i++;
        continue;
      }
      noCommentsChars.push(ch);
      maskedChars.push(ch === "\n" ? "\n" : " ");
      i++;
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      noCommentsChars.push(" ", " ");
      maskedChars.push(" ", " ");
      i += 2;
      continue;
    }

    if (ch === "/" && next === "*") {
      inBlockComment = true;
      noCommentsChars.push(" ", " ");
      maskedChars.push(" ", " ");
      i += 2;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      noCommentsChars.push(ch);
      maskedChars.push(ch);
      i++;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      noCommentsChars.push(ch);
      maskedChars.push(ch);
      i++;
      continue;
    }
    if (ch === "`") {
      inTemplate = true;
      noCommentsChars.push(ch);
      maskedChars.push(ch);
      i++;
      continue;
    }

    noCommentsChars.push(ch);
    maskedChars.push(ch);
    i++;
  }

  return {
    noComments: noCommentsChars.join(""),
    maskedStrings: maskedChars.join(""),
  };
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === "\n") line++;
  }
  return line;
}

interface SecurityViolation {
  message: string;
  line: number;
}

function validateScriptSecurity(code: string): SecurityViolation | null {
  const { noComments, maskedStrings } = sanitizeForStaticScan(code);

  // 1. Block unicode / hex escape sequences in code tokens (e.g. `\u0065val`).
  const escapeMatch = /\\u[0-9a-fA-F{]/.exec(maskedStrings);
  if (escapeMatch) {
    return {
      message: "Unicode escape sequences are not permitted in Kandl Script.",
      line: lineNumberAt(maskedStrings, escapeMatch.index),
    };
  }

  // 2. Block prototype-chain escape tokens everywhere outside comments.
  for (const token of ALWAYS_BLOCKED_TOKENS) {
    const re = new RegExp(`\\b${token}\\b`);
    const match = re.exec(noComments);
    if (match) {
      return {
        message: `Forbidden identifier "${token}" is not allowed in Kandl Script.`,
        line: lineNumberAt(noComments, match.index),
      };
    }
  }

  // 3. Block forbidden global identifiers in code tokens.
  for (const token of FORBIDDEN_IDENTIFIERS) {
    const re = new RegExp(`\\b${token}\\b`);
    const match = re.exec(maskedStrings);
    if (match) {
      return {
        message: `Forbidden identifier "${token}" is not allowed in Kandl Script.`,
        line: lineNumberAt(maskedStrings, match.index),
      };
    }
  }

  // 4. Block bracket string lookups of forbidden names (e.g. `obj["fetch"]`).
  const bracketRe = new RegExp(
    `\\[\\s*['"\`](${FORBIDDEN_IDENTIFIERS.join("|")})['"\`]\\s*\\]`,
  );
  const bracketMatch = bracketRe.exec(noComments);
  if (bracketMatch) {
    return {
      message: `Forbidden property access "${bracketMatch[1]}" is not allowed in Kandl Script.`,
      line: lineNumberAt(noComments, bracketMatch.index),
    };
  }

  // 5. Block dynamic `import(...)` expressions.
  const dynImport = /\bimport\s*\(/.exec(maskedStrings);
  if (dynImport) {
    return {
      message: `Dynamic "import()" is not allowed in Kandl Script.`,
      line: lineNumberAt(maskedStrings, dynImport.index),
    };
  }

  return null;
}

// ── Input & Emitter Helpers ──────────────────────────────────────────────────

interface InputCommonOpts {
  group?: string;
}

interface NumberInputOpts extends InputCommonOpts {
  min?: number;
  max?: number;
  step?: number;
}

interface PlotOptions {
  id?: string;
  title?: string;
  pane?: "main" | "osc";
  color?: string;
  lineWidth?: number;
  lineStyle?: SceneLineStyle;
}

interface HistogramOptions {
  id?: string;
  title?: string;
  pane?: "main" | "osc";
  color?: string;
  upColor?: string;
  downColor?: string;
}

interface HLineOptions {
  color?: string;
  lineWidth?: number;
  lineStyle?: SceneLineStyle;
  title?: string;
  axisLabel?: boolean;
  pane?: "main" | "osc";
}

interface BgColorOptions {
  label?: string;
  labelColor?: string;
}

function isLineStyle(v: unknown): v is SceneLineStyle {
  return v === "solid" || v === "dashed" || v === "dotted";
}

function isPane(v: unknown): v is "main" | "osc" {
  return v === "main" || v === "osc";
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

// ── Public Runtime Entry Point ───────────────────────────────────────────────

/**
 * Compile and execute a Kandl Script against `candles` with saved user input
 * overrides. Never throws — returns a structured `ExecutionResult`.
 */
export function executeCustomScript(
  code: string,
  candles: readonly CandleOHLCV[],
  savedInputs: Readonly<Record<string, ScriptInputValue>> = {},
  meta: ScriptExecutionMeta = {},
): ExecutionResult {
  const startMs = typeof performance !== "undefined" ? performance.now() : Date.now();
  const scene: OutputScene = createEmptyScene();
  const declaredInputs: ScriptInputDef[] = [];
  const declaredIds = new Set<string>();

  const finish = (ok: boolean, error?: string, errorLine?: number): ExecutionResult => {
    const endMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    return {
      ok,
      error,
      errorLine,
      scene,
      declaredInputs,
      durationMs: Math.round((endMs - startMs) * 100) / 100,
    };
  };

  if (typeof code !== "string") {
    return finish(false, "Script source must be a string.");
  }

  const violation = validateScriptSecurity(code);
  if (violation) {
    return finish(false, violation.message, violation.line);
  }

  // Pre-slice OHLCV columnar arrays so scripts get TradingView-like ergonomics.
  const n = candles.length;
  const open = new Array<number>(n);
  const high = new Array<number>(n);
  const low = new Array<number>(n);
  const close = new Array<number>(n);
  const volume = new Array<number>(n);
  const time = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    const c = candles[i]!;
    open[i] = c.open;
    high[i] = c.high;
    low[i] = c.low;
    close[i] = c.close;
    volume[i] = c.volume;
    time[i] = c.time;
  }

  const symbol = meta.symbol ?? "";
  const timeframe = meta.timeframe ?? "";
  const timezone = meta.timezone ?? "America/New_York";

  // ── Input API ──────────────────────────────────────────────────────────────

  const registerInput = (def: ScriptInputDef): void => {
    if (!declaredIds.has(def.id)) {
      declaredIds.add(def.id);
      declaredInputs.push(def);
    }
  };

  const input = {
    number(
      id: string,
      label: string,
      defaultValue: number,
      opts?: NumberInputOpts,
    ): number {
      const def: ScriptInputDef = {
        id,
        label,
        type: "number",
        defaultValue,
        min: opts?.min,
        max: opts?.max,
        step: opts?.step,
        group: opts?.group,
      };
      registerInput(def);
      const raw = savedInputs[id];
      let val = typeof raw === "number" && Number.isFinite(raw) ? raw : defaultValue;
      if (opts?.min !== undefined && val < opts.min) val = opts.min;
      if (opts?.max !== undefined && val > opts.max) val = opts.max;
      return val;
    },

    bool(id: string, label: string, defaultValue: boolean, opts?: InputCommonOpts): boolean {
      registerInput({
        id,
        label,
        type: "bool",
        defaultValue,
        group: opts?.group,
      });
      const raw = savedInputs[id];
      return typeof raw === "boolean" ? raw : defaultValue;
    },

    color(id: string, label: string, defaultValue: string, opts?: InputCommonOpts): string {
      registerInput({
        id,
        label,
        type: "color",
        defaultValue,
        group: opts?.group,
      });
      const raw = savedInputs[id];
      return typeof raw === "string" && raw.trim().length > 0 ? raw : defaultValue;
    },

    string(id: string, label: string, defaultValue: string, opts?: InputCommonOpts): string {
      registerInput({
        id,
        label,
        type: "string",
        defaultValue,
        group: opts?.group,
      });
      const raw = savedInputs[id];
      return typeof raw === "string" ? raw : defaultValue;
    },

    session(
      id: string,
      label: string,
      defaultHHMMRange: string,
      opts?: InputCommonOpts,
    ): string {
      registerInput({
        id,
        label,
        type: "session",
        defaultValue: defaultHHMMRange,
        group: opts?.group,
      });
      const raw = savedInputs[id];
      return typeof raw === "string" && raw.trim().length > 0 ? raw : defaultHHMMRange;
    },

    select(
      id: string,
      label: string,
      defaultValue: string,
      options: string[],
      opts?: InputCommonOpts,
    ): string {
      registerInput({
        id,
        label,
        type: "select",
        defaultValue,
        options: [...options],
        group: opts?.group,
      });
      const raw = savedInputs[id];
      if (typeof raw === "string" && options.includes(raw)) return raw;
      return defaultValue;
    },
  };

  // ── Visual Output Emitters ─────────────────────────────────────────────────

  let plotCounter = 0;
  let histoCounter = 0;

  const plot = (
    values: readonly (number | null | undefined)[] | readonly ScenePlotPoint[],
    opts?: string | PlotOptions,
  ): void => {
    if (scene.plots.length >= MAX_PLOTS || !Array.isArray(values)) return;
    const o: PlotOptions = typeof opts === "string" ? { color: opts } : (opts ?? {});
    plotCounter++;

    const data: ScenePlotPoint[] = [];
    for (let i = 0; i < values.length; i++) {
      const item = values[i];
      if (item == null) continue;
      if (typeof item === "number") {
        if (Number.isFinite(item) && i < n) {
          data.push({ time: candles[i]!.time, value: item });
        }
      } else if (
        typeof item === "object" &&
        isFiniteNumber(item.time) &&
        isFiniteNumber(item.value)
      ) {
        data.push({ time: item.time, value: item.value });
      }
    }

    const id = o.id && o.id.trim() ? o.id : `plot_${plotCounter}`;
    scene.plots.push({
      id,
      title: o.title ?? id,
      pane: isPane(o.pane) ? o.pane : "main",
      color: o.color ?? "#2962ff",
      lineWidth: isFiniteNumber(o.lineWidth) ? o.lineWidth : 1.5,
      lineStyle: isLineStyle(o.lineStyle) ? o.lineStyle : "solid",
      data,
    });
  };

  const histogram = (
    values:
      | readonly (number | null | undefined)[]
      | readonly { time: number; value: number; color?: string }[],
    opts?: HistogramOptions,
  ): void => {
    if (scene.histograms.length >= MAX_HISTOGRAMS || !Array.isArray(values)) return;
    const o = opts ?? {};
    histoCounter++;
    const upColor = o.upColor ?? o.color ?? "rgba(38, 166, 154, 0.7)";
    const downColor = o.downColor ?? o.color ?? "rgba(239, 83, 80, 0.7)";

    const data: SceneHistogramPoint[] = [];
    for (let i = 0; i < values.length; i++) {
      const item = values[i];
      if (item == null) continue;
      if (typeof item === "number") {
        if (Number.isFinite(item) && i < n) {
          data.push({
            time: candles[i]!.time,
            value: item,
            color: item >= 0 ? upColor : downColor,
          });
        }
      } else if (
        typeof item === "object" &&
        isFiniteNumber(item.time) &&
        isFiniteNumber(item.value)
      ) {
        data.push({
          time: item.time,
          value: item.value,
          color: item.color ?? (item.value >= 0 ? upColor : downColor),
        });
      }
    }

    const id = o.id && o.id.trim() ? o.id : `hist_${histoCounter}`;
    scene.histograms.push({
      id,
      title: o.title ?? id,
      pane: isPane(o.pane) ? o.pane : "osc",
      data,
    });
  };

  const hline = (price: number, opts?: HLineOptions): void => {
    if (scene.hlines.length >= MAX_LINES || !isFiniteNumber(price)) return;
    const o = opts ?? {};
    scene.hlines.push({
      price,
      color: o.color ?? "#787b86",
      lineWidth: isFiniteNumber(o.lineWidth) ? o.lineWidth : 1,
      lineStyle: isLineStyle(o.lineStyle) ? o.lineStyle : "dashed",
      title: o.title,
      axisLabel: o.axisLabel,
      pane: isPane(o.pane) ? o.pane : "main",
    });
  };

  const bgcolor = (
    first: number | SceneBgZone,
    endTime?: number,
    color?: string,
    opts?: BgColorOptions,
  ): void => {
    if (scene.bgZones.length >= MAX_BG_ZONES) return;
    if (typeof first === "object" && first !== null) {
      if (!isFiniteNumber(first.startTime) || !isFiniteNumber(first.endTime)) return;
      scene.bgZones.push({
        startTime: first.startTime,
        endTime: first.endTime,
        color: first.color || "rgba(41, 98, 255, 0.12)",
        label: first.label,
        labelColor: first.labelColor,
      });
      return;
    }
    if (!isFiniteNumber(first) || !isFiniteNumber(endTime)) return;
    scene.bgZones.push({
      startTime: first,
      endTime,
      color: color || "rgba(41, 98, 255, 0.12)",
      label: opts?.label,
      labelColor: opts?.labelColor,
    });
  };

  const box = (spec: SceneBox): void => {
    if (scene.boxes.length >= MAX_BOXES || !spec || typeof spec !== "object") return;
    if (
      !isFiniteNumber(spec.startTime) ||
      !isFiniteNumber(spec.endTime) ||
      !isFiniteNumber(spec.high) ||
      !isFiniteNumber(spec.low)
    ) {
      return;
    }
    scene.boxes.push({
      startTime: spec.startTime,
      endTime: spec.endTime,
      high: spec.high,
      low: spec.low,
      fillColor: spec.fillColor || "rgba(41, 98, 255, 0.14)",
      borderColor: spec.borderColor,
      borderWidth: isFiniteNumber(spec.borderWidth) ? spec.borderWidth : 1,
      borderStyle: isLineStyle(spec.borderStyle) ? spec.borderStyle : "solid",
      midlineColor: spec.midlineColor,
      label: spec.label,
      labelColor: spec.labelColor,
      labelPosition: spec.labelPosition ?? "top",
      extendRight: Boolean(spec.extendRight),
    });
  };

  const line = (spec: SceneLine): void => {
    if (scene.lines.length >= MAX_LINES || !spec || typeof spec !== "object") return;
    if (
      !isFiniteNumber(spec.startTime) ||
      !isFiniteNumber(spec.endTime) ||
      !isFiniteNumber(spec.startPrice) ||
      !isFiniteNumber(spec.endPrice)
    ) {
      return;
    }
    scene.lines.push({
      startTime: spec.startTime,
      endTime: spec.endTime,
      startPrice: spec.startPrice,
      endPrice: spec.endPrice,
      color: spec.color || "#2962ff",
      lineWidth: isFiniteNumber(spec.lineWidth) ? spec.lineWidth : 1,
      lineStyle: isLineStyle(spec.lineStyle) ? spec.lineStyle : "solid",
      label: spec.label,
      labelColor: spec.labelColor,
    });
  };

  const marker = (spec: SceneMarker): void => {
    if (scene.markers.length >= MAX_MARKERS || !spec || typeof spec !== "object") return;
    if (!isFiniteNumber(spec.time)) return;
    scene.markers.push({
      time: spec.time,
      price: isFiniteNumber(spec.price) ? spec.price : undefined,
      position: spec.position === "belowBar" ? "belowBar" : "aboveBar",
      shape: spec.shape ?? "circle",
      color: spec.color || "#2962ff",
      text: spec.text,
    });
  };

  const label = (spec: SceneLabel): void => {
    if (scene.labels.length >= MAX_LABELS || !spec || typeof spec !== "object") return;
    if (!isFiniteNumber(spec.time) || !isFiniteNumber(spec.price)) return;
    scene.labels.push({
      time: spec.time,
      price: spec.price,
      text: String(spec.text ?? ""),
      color: spec.color,
      bgColor: spec.bgColor,
      align: spec.align ?? "left",
    });
  };

  const setOscRange = (min: number, max: number): void => {
    if (isFiniteNumber(min) && isFiniteNumber(max) && max > min) {
      scene.oscScaleRange = [min, max];
    }
  };

  // ── Library Bags ───────────────────────────────────────────────────────────

  const ta = Object.freeze({
    sma,
    ema,
    rma,
    wma,
    rsi,
    atr,
    stdev,
    highest,
    lowest,
    vwap,
    crossover,
    crossunder,
  });

  const sessions = Object.freeze({
    toTzParts,
    parseSessionWindow,
    inSession,
    sessionRanges,
    dailyLevels,
  });

  const ctx = Object.freeze({
    candles,
    open,
    high,
    low,
    close,
    volume,
    time,
    symbol,
    timeframe,
    timezone,
    ta,
    sessions,
    input,
    plot,
    histogram,
    hline,
    bgcolor,
    box,
    line,
    marker,
    label,
    setOscRange,
  });

  // ── Execute in CSP-Safe Sandboxed Interpreter ─────────────────────────────

  const bindings: Record<string, unknown> = {
    ctx,
    candles,
    open,
    high,
    low,
    close,
    volume,
    time,
    symbol,
    timeframe,
    timezone,
    ta,
    sessions,
    input,
    plot,
    histogram,
    hline,
    bgcolor,
    box,
    line,
    marker,
    label,
    setOscRange,
  };

  try {
    evaluateScript(code, bindings);
  } catch (err) {
    if (err instanceof ScriptError) {
      const msg = err.kind === "syntax" ? `Syntax error: ${err.message}` : err.message;
      return finish(false, msg, err.line);
    }
    const msg = err instanceof Error ? err.message : String(err);
    return finish(false, msg);
  }

  return finish(true);
}
