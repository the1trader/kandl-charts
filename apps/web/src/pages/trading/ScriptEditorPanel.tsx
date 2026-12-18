import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  Eye,
  EyeOff,
  FileCode2,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type JSX, type KeyboardEvent } from "react";
import { useChartPreferences } from "../../hooks/useChartPreferences.ts";
import {
  BUILT_IN_TEMPLATES,
  createScriptFromTemplate,
  deleteCustomScript,
  executeCustomScript,
  getBuiltInTemplate,
  saveCustomScript,
  toggleCustomScript,
  updateScriptInput,
  useCustomScripts,
  type BuiltInScriptTemplate,
  type CandleOHLCV,
  type ExecutionResult,
  type ScriptDefinition,
  type ScriptInputDef,
  type ScriptInputValue,
} from "../../lib/custom-indicators/index.ts";
import { uid } from "../../lib/uid.ts";
import { cn } from "../../lib/utils.ts";
import type { Candle } from "../../services/schemas.ts";
import { toast } from "../../services/toast.ts";
import { intervalLabel, type Timeframe } from "./intervals.ts";
import { Switch } from "./settings/SettingsControls.tsx";
import { toUnixSeconds } from "./utils.ts";

export interface ScriptEditorPanelProps {
  candles: Candle[];
  symbol: string;
  timeframe: Timeframe;
}

type RightTab = "inputs" | "docs";

interface ScriptDraft {
  name: string;
  code: string;
}

const SESSION_SNIPPET = `// NY AM Killzone Session Box
const nyWin = input.session("nyWin", "NY AM Session", "07:30-11:00", { group: "Session" });
const nyCol = input.color("nyCol", "Session Color", "#10b981", { group: "Session" });
const ranges = sessions.sessionRanges(candles, nyWin, "America/New_York");
for (const r of ranges) {
  box({
    startTime: r.startTime,
    endTime: r.endTime,
    high: r.high,
    low: r.low,
    fillColor: nyCol + "22",
    borderColor: nyCol + "b3",
    midlineColor: nyCol + "88",
    label: "NY AM",
    labelColor: nyCol,
    extendRight: r.isActive,
  });
}
`;

const CATEGORY_BADGE_CLASS: Record<BuiltInScriptTemplate["category"], string> = {
  sessions: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  overlay: "bg-sky-500/15 text-sky-400 border-sky-500/30",
  oscillator: "bg-violet-500/15 text-violet-400 border-violet-500/30",
};

interface ApiDocEntry {
  sig: string;
  desc: string;
}

interface ApiDocSection {
  title: string;
  items: readonly ApiDocEntry[];
}

const API_DOC_SECTIONS: readonly ApiDocSection[] = [
  {
    title: "Sessions & Daily Levels",
    items: [
      {
        sig: 'sessions.sessionRanges(candles, "07:30-11:00", "America/New_York")',
        desc: "Groups bars per session occurrence ({ startTime, endTime, open, high, low, close, mid, isActive }). Handles midnight wrap.",
      },
      {
        sig: "sessions.dailyLevels(candles, tz)",
        desc: "Daily OHLC buckets with prevHigh / prevLow / prevClose carried forward.",
      },
      {
        sig: "sessions.inSession(unixSec, spec, tz)",
        desc: "Returns true when timestamp falls inside the HH:MM-HH:MM window.",
      },
    ],
  },
  {
    title: "Drawing Primitives",
    items: [
      {
        sig: "box({ startTime, endTime, high, low, fillColor, borderColor, midlineColor, label, extendRight })",
        desc: "Shaded range box behind candles with optional 50% equilibrium midline.",
      },
      {
        sig: "bgcolor(startTime, endTime, color, { label, labelColor })",
        desc: "Full-height vertical session highlight band behind candles.",
      },
      {
        sig: "line({ startTime, endTime, startPrice, endPrice, color, lineWidth, lineStyle, label })",
        desc: "Segment between two time/price points (solid, dashed, dotted).",
      },
      {
        sig: 'hline(price, { color, lineWidth, lineStyle, title, axisLabel, pane: "main" | "osc" })',
        desc: "Horizontal price level with optional price-axis pill.",
      },
      {
        sig: 'marker({ time, position: "aboveBar" | "belowBar", shape, color, text })',
        desc: "Signal marker (arrowUp, arrowDown, circle, square, diamond).",
      },
      {
        sig: "label({ time, price, text, color, bgColor, align })",
        desc: "Anchored text annotation on the price chart.",
      },
    ],
  },
  {
    title: "Plots & Oscillators",
    items: [
      {
        sig: 'plot(values, { id, title, color, lineWidth, lineStyle, pane: "main" | "osc" })',
        desc: 'Plots a numeric array aligned with candles on main chart or dedicated "osc" sub-pane.',
      },
      {
        sig: 'histogram(values, { id, title, upColor, downColor, pane: "osc" })',
        desc: "Plots a color-coded histogram series.",
      },
      {
        sig: "setOscRange(min, max)",
        desc: "Locks the oscillator sub-pane vertical scale (e.g. 0 to 100 for RSI).",
      },
    ],
  },
  {
    title: "Technical Analysis (ta.*)",
    items: [
      {
        sig: "ta.sma(src, len) / ta.ema(src, len) / ta.rma(src, len) / ta.wma(src, len)",
        desc: "Moving averages aligned 1:1 with candles (null during warmup).",
      },
      {
        sig: "ta.rsi(src, len) / ta.atr(candles, len) / ta.stdev(src, len)",
        desc: "Wilder RSI, Average True Range, and rolling population StdDev.",
      },
      {
        sig: "ta.vwap(candles, tz) / ta.highest(src, len) / ta.lowest(src, len)",
        desc: "Daily timezone-anchored VWAP and rolling extremes.",
      },
      {
        sig: "ta.crossover(a, b) / ta.crossunder(a, b)",
        desc: "Boolean arrays marking strict upward or downward crosses.",
      },
    ],
  },
  {
    title: "Typed Inputs (input.*)",
    items: [
      {
        sig: 'input.number(id, label, def, { min, max, step, group })',
        desc: "Numeric parameter exposed in the live Inputs inspector.",
      },
      {
        sig: 'input.bool / input.color / input.session / input.string / input.select',
        desc: "Interactive toggles, color pickers, HH:MM-HH:MM session windows, and dropdowns.",
      },
    ],
  },
];

function resolvePreviewTimezone(tz: string): string {
  if (!tz || tz === "local") {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }
  return tz;
}

function normalizeHexForPicker(raw: string, fallback: string): string {
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{8}$/.test(trimmed)) return trimmed.slice(0, 7);
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return /^#[0-9a-fA-F]{6}$/.test(fallback) ? fallback : "#38bdf8";
}

function formatSceneCounts(result: ExecutionResult): string {
  const { scene } = result;
  const parts: string[] = [];
  if (scene.boxes.length > 0) parts.push(`${scene.boxes.length} ${scene.boxes.length === 1 ? "box" : "boxes"}`);
  if (scene.bgZones.length > 0) parts.push(`${scene.bgZones.length} ${scene.bgZones.length === 1 ? "zone" : "zones"}`);
  if (scene.lines.length > 0) parts.push(`${scene.lines.length} ${scene.lines.length === 1 ? "line" : "lines"}`);
  if (scene.hlines.length > 0) parts.push(`${scene.hlines.length} ${scene.hlines.length === 1 ? "hline" : "hlines"}`);
  if (scene.plots.length > 0) parts.push(`${scene.plots.length} ${scene.plots.length === 1 ? "plot" : "plots"}`);
  if (scene.histograms.length > 0) parts.push(`${scene.histograms.length} hist`);
  if (scene.markers.length > 0) parts.push(`${scene.markers.length} ${scene.markers.length === 1 ? "marker" : "markers"}`);
  if (scene.labels.length > 0) parts.push(`${scene.labels.length} ${scene.labels.length === 1 ? "label" : "labels"}`);
  return parts.length > 0 ? parts.join(" · ") : "0 outputs";
}

// ── Left Sidebar: Script Library & Templates ─────────────────────────────────

interface ScriptSidebarProps {
  scripts: ScriptDefinition[];
  activeId: string | null;
  dirtyIds: ReadonlySet<string>;
  showTemplates: boolean;
  onToggleTemplates: (open: boolean) => void;
  onSelect: (id: string) => void;
  onCreateBlank: () => void;
  onCreateFromTemplate: (tpl: BuiltInScriptTemplate) => void;
  onToggleEnabled: (id: string) => void;
  onDuplicate: (script: ScriptDefinition) => void;
  onDelete: (script: ScriptDefinition) => void;
}

function ScriptSidebar({
  scripts,
  activeId,
  dirtyIds,
  showTemplates,
  onToggleTemplates,
  onSelect,
  onCreateBlank,
  onCreateFromTemplate,
  onToggleEnabled,
  onDuplicate,
  onDelete,
}: ScriptSidebarProps): JSX.Element {
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showTemplates) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        onToggleTemplates(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [showTemplates, onToggleTemplates]);

  return (
    <aside className="flex w-44 xl:w-52 shrink-0 flex-col border-r border-border bg-card/30 min-h-0">
      <div className="border-b border-border px-2 py-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <Code2 className="h-3.5 w-3.5 shrink-0 text-primary" />
          <span className="truncate">Kandl Script</span>
        </div>
        <div className="mt-2 flex items-center gap-1" ref={dropdownRef}>
          <button
            type="button"
            onClick={onCreateBlank}
            className="inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary/70"
          >
            <Plus className="h-3 w-3 shrink-0" />
            <span>New</span>
          </button>
          <div className="relative min-w-0 flex-1">
            <button
              type="button"
              onClick={() => onToggleTemplates(!showTemplates)}
              className="inline-flex w-full items-center justify-center gap-1 whitespace-nowrap rounded border border-border bg-background px-1.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary/70"
            >
              <span className="truncate">Templates</span>
              <ChevronDown className={cn("h-3 w-3 shrink-0 transition-transform", showTemplates && "rotate-180")} />
            </button>
            {showTemplates && (
              <div className="absolute left-0 top-full z-40 mt-1 w-64 rounded-md border border-border bg-popover p-1 shadow-xl">
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Built-in Templates ({BUILT_IN_TEMPLATES.length})
                </div>
                <div className="max-h-64 overflow-y-auto">
                  {BUILT_IN_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => onCreateFromTemplate(tpl)}
                      className="flex w-full flex-col gap-0.5 rounded px-2 py-1.5 text-left transition-colors hover:bg-secondary/70"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[11px] font-medium text-foreground">
                          {tpl.name}
                        </span>
                        <span
                          className={cn(
                            "shrink-0 rounded border px-1 py-0.2 text-[9px] font-medium uppercase",
                            CATEGORY_BADGE_CLASS[tpl.category],
                          )}
                        >
                          {tpl.category}
                        </span>
                      </div>
                      <span className="line-clamp-2 text-[10px] leading-snug text-muted-foreground">
                        {tpl.description}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
        {scripts.length === 0 ? (
          <div className="px-2 py-6 text-center text-[11px] text-muted-foreground">
            No scripts yet. Click <span className="font-medium text-foreground">New</span> or pick a
            template.
          </div>
        ) : (
          scripts.map((script) => {
            const isSelected = script.id === activeId;
            const isDirty = dirtyIds.has(script.id);
            return (
              <div
                key={script.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelect(script.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(script.id);
                  }
                }}
                className={cn(
                  "group flex items-center gap-1.5 rounded px-1.5 py-1.5 text-[11px] cursor-pointer transition-colors",
                  isSelected
                    ? "bg-primary/15 text-foreground"
                    : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground",
                )}
              >
                <button
                  type="button"
                  title={script.enabled ? "Hide from chart" : "Show on chart"}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleEnabled(script.id);
                  }}
                  className={cn(
                    "shrink-0 rounded p-0.5 transition-colors hover:bg-background/60",
                    script.enabled ? "text-emerald-400" : "text-muted-foreground/60",
                  )}
                >
                  {script.enabled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                </button>

                <span className="min-w-0 flex-1 truncate font-medium">
                  {script.name}
                  {isDirty && <span className="ml-1 text-amber-400">*</span>}
                </span>

                {script.enabled && (
                  <span
                    title="Active on chart"
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"
                  />
                )}

                <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                  <button
                    type="button"
                    title="Duplicate script"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDuplicate(script);
                    }}
                    className="rounded p-0.5 text-muted-foreground hover:bg-background/70 hover:text-foreground"
                  >
                    <Copy className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    title="Delete script"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(script);
                    }}
                    className="rounded p-0.5 text-muted-foreground hover:bg-destructive/20 hover:text-destructive"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}

// ── Center Pane: Code Editor & Live Status Strip ─────────────────────────────

interface CodeEditorPaneProps {
  script: ScriptDefinition | null;
  draftName: string;
  draftCode: string;
  isDirty: boolean;
  preview: ExecutionResult;
  barCount: number;
  symbol: string;
  timeframe: Timeframe;
  showInspector: boolean;
  onToggleInspector: () => void;
  onChangeName: (name: string) => void;
  onChangeCode: (code: string) => void;
  onToggleOnChart: () => void;
  onSaveAndApply: () => void;
  onCreateBlank: () => void;
}

function CodeEditorPane({
  script,
  draftName,
  draftCode,
  isDirty,
  preview,
  barCount,
  symbol,
  timeframe,
  showInspector,
  onToggleInspector,
  onChangeName,
  onChangeCode,
  onToggleOnChart,
  onSaveAndApply,
  onCreateBlank,
}: CodeEditorPaneProps): JSX.Element {
  const gutterRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const lineCount = useMemo(() => Math.max(1, draftCode.split("\n").length), [draftCode]);
  const lineNumbers = useMemo(
    () => Array.from({ length: lineCount }, (_, idx) => idx + 1),
    [lineCount],
  );

  const handleScroll = useCallback(() => {
    const ta = textareaRef.current;
    const gutter = gutterRef.current;
    if (ta && gutter) {
      gutter.scrollTop = ta.scrollTop;
    }
  }, []);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === "s" || e.key === "Enter")) {
        e.preventDefault();
        onSaveAndApply();
        return;
      }

      if (e.key === "Tab") {
        e.preventDefault();
        const ta = e.currentTarget;
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        const nextCode = `${draftCode.slice(0, start)}  ${draftCode.slice(end)}`;
        onChangeCode(nextCode);
        const caret = start + 2;
        window.requestAnimationFrame(() => {
          ta.selectionStart = caret;
          ta.selectionEnd = caret;
        });
      }
    },
    [draftCode, onChangeCode, onSaveAndApply],
  );

  if (!script) {
    return (
      <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-2 overflow-hidden p-6 text-center text-xs text-muted-foreground">
        <FileCode2 className="h-8 w-8 text-muted-foreground/40" />
        <div className="font-medium text-foreground">No script selected</div>
        <p className="max-w-xs text-[11px]">
          Create a new Kandl Script or load a built-in template from the left sidebar.
        </p>
        <button
          type="button"
          onClick={onCreateBlank}
          className="mt-1 inline-flex items-center gap-1 rounded bg-primary px-3 py-1.5 text-[11px] font-medium text-primary-foreground hover:bg-primary/90"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Create Script</span>
        </button>
      </div>
    );
  }

  return (
    <section className="flex min-w-0 flex-1 flex-col min-h-0 overflow-hidden">
      {/* Top toolbar */}
      <div className="flex h-10 shrink-0 min-w-0 items-center justify-between gap-1.5 overflow-hidden border-b border-border bg-card/40 px-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          <input
            type="text"
            value={draftName}
            onChange={(e) => onChangeName(e.target.value)}
            placeholder="Script name..."
            aria-label="Script name"
            className="w-full min-w-0 flex-1 max-w-xs rounded border border-transparent bg-transparent px-1.5 py-0.5 text-xs font-semibold text-foreground outline-none transition-colors hover:border-border focus:border-primary focus:bg-background"
          />
          {isDirty && (
            <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-400">
              Unsaved
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onToggleOnChart}
            className={cn(
              "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 py-1 text-[11px] font-medium transition-colors",
              script.enabled
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25"
                : "border-border bg-background text-foreground hover:bg-secondary/70",
            )}
          >
            {script.enabled ? (
              <>
                <Check className="h-3 w-3 shrink-0" />
                <span>On Chart</span>
              </>
            ) : (
              <>
                <Plus className="h-3 w-3 shrink-0" />
                <span>Add to Chart</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onSaveAndApply}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            <Save className="h-3 w-3 shrink-0" />
            <span>Save &amp; Apply</span>
            <kbd className="rounded bg-black/20 px-1 py-0.2 font-mono text-[9px] opacity-85">
              ⌘S
            </kbd>
          </button>

          <button
            type="button"
            onClick={onToggleInspector}
            title={showInspector ? "Hide Inputs & API Docs" : "Show Inputs & API Docs"}
            aria-label={showInspector ? "Hide Inputs & API Docs" : "Show Inputs & API Docs"}
            aria-pressed={showInspector}
            className={cn(
              "inline-flex shrink-0 items-center justify-center rounded border p-1 transition-colors",
              showInspector
                ? "border-border bg-secondary/80 text-foreground hover:bg-secondary"
                : "border-border bg-background text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
            )}
          >
            {showInspector ? (
              <PanelRightClose className="h-3.5 w-3.5" />
            ) : (
              <PanelRightOpen className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Synchronized gutter + monospace editor */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#0b0f17]">
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="w-11 shrink-0 select-none overflow-hidden border-r border-border/50 bg-[#080c13] py-2.5 text-right font-mono text-[12px] leading-[1.55] text-slate-500"
        >
          {lineNumbers.map((num) => {
            const isErrLine = !preview.ok && preview.errorLine === num;
            return (
              <div
                key={num}
                className={cn(
                  "pr-2.5",
                  isErrLine && "bg-red-500/20 font-semibold text-red-400",
                )}
              >
                {num}
              </div>
            );
          })}
        </div>

        <textarea
          ref={textareaRef}
          value={draftCode}
          onChange={(e) => onChangeCode(e.target.value)}
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap="off"
          aria-label="Kandl Script source editor"
          className="h-full min-w-0 flex-1 resize-none overflow-auto bg-transparent px-3 py-2.5 font-mono text-[12px] leading-[1.55] text-slate-100 caret-sky-400 outline-none selection:bg-sky-500/30"
        />
      </div>

      {/* Bottom live validation strip */}
      {preview.ok ? (
        <div className="flex shrink-0 min-w-0 items-center justify-between gap-2 overflow-hidden border-t border-border bg-card/50 px-2.5 py-1.5 text-[11px]">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate font-mono">
              {preview.durationMs.toFixed(1)}ms · {formatSceneCounts(preview)}
            </span>
          </div>
          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
            {barCount} bars · {symbol} {intervalLabel(timeframe)}
          </span>
        </div>
      ) : (
        <div className="flex shrink-0 min-w-0 items-center gap-2 overflow-hidden border-t border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-400">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate font-mono">
            Error{preview.errorLine ? ` (line ${preview.errorLine})` : ""}: {preview.error ?? "Execution failed"}
          </span>
        </div>
      )}
    </section>
  );
}

// ── Right Panel: Live Inputs Inspector ───────────────────────────────────────

interface ScriptInputControlProps {
  def: ScriptInputDef;
  value: ScriptInputValue;
  onChange: (value: ScriptInputValue) => void;
}

function ScriptInputControl({ def, value, onChange }: ScriptInputControlProps): JSX.Element {
  if (def.type === "bool") {
    const checked = typeof value === "boolean" ? value : Boolean(def.defaultValue);
    return (
      <div className="flex items-center justify-between gap-2 py-1">
        <span className="min-w-0 truncate text-[11px] text-foreground">{def.label}</span>
        <Switch checked={checked} onChange={onChange} />
      </div>
    );
  }

  if (def.type === "color") {
    const strVal = typeof value === "string" ? value : String(def.defaultValue);
    const pickerVal = normalizeHexForPicker(strVal, String(def.defaultValue));
    return (
      <div className="flex items-center justify-between gap-2 py-1">
        <span className="min-w-0 truncate text-[11px] text-foreground">{def.label}</span>
        <div className="flex shrink-0 items-center gap-1.5">
          <input
            type="color"
            value={pickerVal}
            onChange={(e) => onChange(e.target.value)}
            aria-label={`${def.label} color picker`}
            className="h-5 w-6 cursor-pointer rounded border border-border bg-transparent p-0"
          />
          <input
            type="text"
            value={strVal}
            onChange={(e) => onChange(e.target.value)}
            aria-label={`${def.label} hex`}
            className="w-[68px] rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-foreground outline-none focus:border-primary"
          />
        </div>
      </div>
    );
  }

  if (def.type === "number") {
    const numVal = typeof value === "number" ? value : Number(def.defaultValue);
    return (
      <div className="flex items-center justify-between gap-2 py-1">
        <span className="min-w-0 truncate text-[11px] text-foreground">{def.label}</span>
        <input
          type="number"
          value={Number.isFinite(numVal) ? numVal : 0}
          min={def.min}
          max={def.max}
          step={def.step ?? 1}
          onChange={(e) => {
            const parsed = Number(e.target.value);
            if (Number.isFinite(parsed)) onChange(parsed);
          }}
          aria-label={def.label}
          className="w-[72px] shrink-0 rounded border border-border bg-background px-1.5 py-0.5 text-right font-mono text-[11px] text-foreground outline-none focus:border-primary"
        />
      </div>
    );
  }

  if (def.type === "select") {
    const strVal = typeof value === "string" ? value : String(def.defaultValue);
    const options = def.options ?? [strVal];
    return (
      <div className="flex flex-col gap-1 py-1">
        <span className="text-[11px] text-foreground">{def.label}</span>
        <select
          value={strVal}
          onChange={(e) => onChange(e.target.value)}
          aria-label={def.label}
          className="w-full rounded border border-border bg-background px-2 py-1 text-[11px] text-foreground outline-none focus:border-primary"
        >
          {options.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (def.type === "session") {
    const strVal = typeof value === "string" ? value : String(def.defaultValue);
    return (
      <div className="flex items-center justify-between gap-2 py-1">
        <span className="min-w-0 truncate text-[11px] text-foreground">{def.label}</span>
        <input
          type="text"
          value={strVal}
          placeholder="07:30-11:00"
          onChange={(e) => onChange(e.target.value)}
          aria-label={def.label}
          className="w-[88px] shrink-0 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] text-foreground outline-none focus:border-primary"
        />
      </div>
    );
  }

  const strVal = typeof value === "string" ? value : String(def.defaultValue);
  return (
    <div className="flex flex-col gap-1 py-1">
      <span className="text-[11px] text-foreground">{def.label}</span>
      <input
        type="text"
        value={strVal}
        onChange={(e) => onChange(e.target.value)}
        aria-label={def.label}
        className="w-full rounded border border-border bg-background px-2 py-1 text-[11px] text-foreground outline-none focus:border-primary"
      />
    </div>
  );
}

interface ScriptInputsPaneProps {
  script: ScriptDefinition | null;
  declaredInputs: readonly ScriptInputDef[];
  onResetInputs: () => void;
}

function ScriptInputsPane({
  script,
  declaredInputs,
  onResetInputs,
}: ScriptInputsPaneProps): JSX.Element {
  const groups = useMemo(() => {
    const ordered: Array<{ name: string; items: ScriptInputDef[] }> = [];
    const byName = new Map<string, ScriptInputDef[]>();
    for (const def of declaredInputs) {
      const groupName = def.group?.trim() || "Parameters";
      let list = byName.get(groupName);
      if (!list) {
        list = [];
        byName.set(groupName, list);
        ordered.push({ name: groupName, items: list });
      }
      list.push(def);
    }
    return ordered;
  }, [declaredInputs]);

  if (!script) {
    return (
      <div className="p-3 text-[11px] text-muted-foreground">
        Select a script to configure its live inputs.
      </div>
    );
  }

  if (declaredInputs.length === 0) {
    return (
      <div className="p-3 space-y-2 text-[11px] text-muted-foreground">
        <p>This script does not declare any inputs yet.</p>
        <p className="rounded border border-border/60 bg-background/60 p-2 font-mono text-[10px] text-slate-300">
          const len = input.number(&quot;len&quot;, &quot;Length&quot;, 20, {"{ min: 2, max: 500 }"});
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col min-h-0">
      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-3">
        {groups.map((grp) => (
          <div key={grp.name} className="space-y-1">
            <div className="border-b border-border/50 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              {grp.name}
            </div>
            <div className="space-y-0.5">
              {grp.items.map((def) => {
                const currentValue =
                  script.inputs[def.id] !== undefined ? script.inputs[def.id]! : def.defaultValue;
                return (
                  <ScriptInputControl
                    key={def.id}
                    def={def}
                    value={currentValue}
                    onChange={(val) => {
                      updateScriptInput(script.id, def.id, val);
                    }}
                  />
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="shrink-0 border-t border-border p-2">
        <button
          type="button"
          onClick={onResetInputs}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-border bg-background px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-secondary/70 hover:text-foreground"
        >
          <RotateCcw className="h-3 w-3" />
          <span>Reset Inputs</span>
        </button>
      </div>
    </div>
  );
}

// ── Right Panel: API Docs ────────────────────────────────────────────────────

interface ApiDocsPaneProps {
  onInsertSessionSnippet: () => void;
}

function ApiDocsPane({ onInsertSessionSnippet }: ApiDocsPaneProps): JSX.Element {
  return (
    <div className="flex flex-1 flex-col min-h-0">
      <div className="shrink-0 border-b border-border p-2">
        <button
          type="button"
          onClick={onInsertSessionSnippet}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-primary/40 bg-primary/10 px-2.5 py-1.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/20"
        >
          <Sparkles className="h-3 w-3" />
          <span>Insert Session Snippet</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-3">
        {API_DOC_SECTIONS.map((sec) => (
          <div key={sec.title} className="space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              {sec.title}
            </div>
            <div className="space-y-1.5">
              {sec.items.map((item) => (
                <div
                  key={item.sig}
                  className="rounded border border-border/60 bg-background/50 p-2 space-y-1"
                >
                  <code className="block break-all font-mono text-[10px] leading-snug text-sky-400">
                    {item.sig}
                  </code>
                  <p className="text-[10px] leading-snug text-muted-foreground">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Main Component: ScriptEditorPanel ────────────────────────────────────────

export function ScriptEditorPanel({
  candles,
  symbol,
  timeframe,
}: ScriptEditorPanelProps): JSX.Element {
  const scripts = useCustomScripts();
  const chartPrefs = useChartPreferences();

  const [selectedId, setSelectedId] = useState<string | null>(() => scripts[0]?.id ?? null);
  const [draftsById, setDraftsById] = useState<Record<string, ScriptDraft>>({});
  const [rightTab, setRightTab] = useState<RightTab>("inputs");
  const [showInspector, setShowInspector] = useState(true);
  const [showTemplates, setShowTemplates] = useState(false);

  const activeScript = useMemo<ScriptDefinition | null>(() => {
    if (selectedId) {
      const found = scripts.find((s) => s.id === selectedId);
      if (found) return found;
    }
    return scripts[0] ?? null;
  }, [scripts, selectedId]);

  const activeDraft = activeScript ? draftsById[activeScript.id] : undefined;
  const draftName = activeDraft?.name ?? activeScript?.name ?? "";
  const draftCode = activeDraft?.code ?? activeScript?.code ?? "";

  const isDirty = Boolean(
    activeScript &&
      activeDraft &&
      (activeDraft.name !== activeScript.name || activeDraft.code !== activeScript.code),
  );

  const dirtyIds = useMemo(() => {
    const set = new Set<string>();
    for (const s of scripts) {
      const d = draftsById[s.id];
      if (d && (d.name !== s.name || d.code !== s.code)) {
        set.add(s.id);
      }
    }
    return set;
  }, [scripts, draftsById]);

  const previewOhlcv = useMemo<CandleOHLCV[]>(() => {
    const out: CandleOHLCV[] = [];
    for (const c of candles) {
      const t = toUnixSeconds(c.time);
      if (!Number.isFinite(t) || t <= 0) continue;
      out.push({
        time: t,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: Number.isFinite(c.volume) ? c.volume : 0,
      });
    }
    return out;
  }, [candles]);

  const resolvedTz = useMemo(
    () => resolvePreviewTimezone(chartPrefs.timezone),
    [chartPrefs.timezone],
  );

  const preview = useMemo<ExecutionResult>(
    () =>
      executeCustomScript(draftCode, previewOhlcv, activeScript?.inputs ?? {}, {
        symbol,
        timeframe,
        timezone: resolvedTz,
      }),
    [draftCode, previewOhlcv, activeScript?.inputs, symbol, timeframe, resolvedTz],
  );

  const updateDraft = useCallback(
    (patch: Partial<ScriptDraft>) => {
      if (!activeScript) return;
      const scriptId = activeScript.id;
      const baseName = activeScript.name;
      const baseCode = activeScript.code;
      setDraftsById((prev) => {
        const curr = prev[scriptId] ?? { name: baseName, code: baseCode };
        return {
          ...prev,
          [scriptId]: {
            name: patch.name ?? curr.name,
            code: patch.code ?? curr.code,
          },
        };
      });
    },
    [activeScript],
  );

  const handleCreateBlank = useCallback(() => {
    const created = createScriptFromTemplate("__blank__", {
      name: `Custom Indicator ${scripts.length + 1}`,
      enabled: true,
    });
    setSelectedId(created.id);
    setShowTemplates(false);
    toast.success("Script Created", `"${created.name}" added to chart.`);
  }, [scripts.length]);

  const handleCreateFromTemplate = useCallback((tpl: BuiltInScriptTemplate) => {
    const created = createScriptFromTemplate(tpl.id, { enabled: true });
    setSelectedId(created.id);
    setShowTemplates(false);
    toast.success("Template Loaded", `"${created.name}" is now active on chart.`);
  }, []);

  const handleDuplicate = useCallback((script: ScriptDefinition) => {
    const copy = saveCustomScript({
      ...script,
      id: uid(),
      name: `${script.name} (Copy)`,
      enabled: false,
      updatedAt: Date.now(),
    });
    setSelectedId(copy.id);
    toast.info("Script Duplicated", `Created "${copy.name}".`);
  }, []);

  const handleDelete = useCallback(
    (script: ScriptDefinition) => {
      deleteCustomScript(script.id);
      setDraftsById((prev) => {
        if (!(script.id in prev)) return prev;
        const next = { ...prev };
        delete next[script.id];
        return next;
      });
      if (activeScript?.id === script.id) {
        const remaining = scripts.filter((s) => s.id !== script.id);
        setSelectedId(remaining[0]?.id ?? null);
      }
      toast.info("Script Deleted", `Removed "${script.name}".`);
    },
    [activeScript?.id, scripts],
  );

  const handleToggleEnabled = useCallback((id: string) => {
    toggleCustomScript(id);
  }, []);

  const handleSaveAndApply = useCallback(() => {
    if (!activeScript) return;
    const savedName = draftName.trim() || activeScript.name;
    saveCustomScript({
      ...activeScript,
      name: savedName,
      code: draftCode,
      enabled: true,
    });
    setDraftsById((prev) => {
      if (!(activeScript.id in prev)) return prev;
      const next = { ...prev };
      delete next[activeScript.id];
      return next;
    });
    if (preview.ok) {
      toast.success("Script Applied", `"${savedName}" saved and rendered on chart.`);
    } else {
      toast.warning("Saved with Errors", `"${savedName}" saved, but has a script error.`);
    }
  }, [activeScript, draftName, draftCode, preview.ok]);

  const handleResetInputs = useCallback(() => {
    if (!activeScript) return;
    const tpl = activeScript.builtInTemplateId
      ? getBuiltInTemplate(activeScript.builtInTemplateId)
      : undefined;
    const defaults: Record<string, ScriptInputValue> = { ...(tpl?.defaultInputs ?? {}) };
    for (const def of preview.declaredInputs) {
      defaults[def.id] = def.defaultValue;
    }
    saveCustomScript({
      ...activeScript,
      inputs: defaults,
    });
    toast.info("Inputs Reset", `Restored default inputs for "${activeScript.name}".`);
  }, [activeScript, preview.declaredInputs]);

  const handleInsertSessionSnippet = useCallback(() => {
    if (!activeScript) {
      const created = createScriptFromTemplate("__blank__", {
        name: "NY AM Session Box",
        code: SESSION_SNIPPET,
        enabled: true,
      });
      setSelectedId(created.id);
      toast.success("Snippet Inserted", "Created new script with NY AM session box.");
      return;
    }
    const separator = draftCode.trim().length > 0 ? "\n\n" : "";
    updateDraft({ code: `${draftCode}${separator}${SESSION_SNIPPET}` });
    toast.info("Snippet Inserted", "Appended NY AM Session snippet — press ⌘S to apply.");
  }, [activeScript, draftCode, updateDraft]);

  return (
    <div className="flex h-full w-full min-w-0 min-h-0 overflow-hidden bg-background text-foreground">
      <ScriptSidebar
        scripts={scripts}
        activeId={activeScript?.id ?? null}
        dirtyIds={dirtyIds}
        showTemplates={showTemplates}
        onToggleTemplates={setShowTemplates}
        onSelect={setSelectedId}
        onCreateBlank={handleCreateBlank}
        onCreateFromTemplate={handleCreateFromTemplate}
        onToggleEnabled={handleToggleEnabled}
        onDuplicate={handleDuplicate}
        onDelete={handleDelete}
      />

      <CodeEditorPane
        script={activeScript}
        draftName={draftName}
        draftCode={draftCode}
        isDirty={isDirty}
        preview={preview}
        barCount={previewOhlcv.length}
        symbol={symbol}
        timeframe={timeframe}
        showInspector={showInspector}
        onToggleInspector={() => setShowInspector((prev) => !prev)}
        onChangeName={(name) => updateDraft({ name })}
        onChangeCode={(code) => updateDraft({ code })}
        onToggleOnChart={() => {
          if (activeScript) toggleCustomScript(activeScript.id);
        }}
        onSaveAndApply={handleSaveAndApply}
        onCreateBlank={handleCreateBlank}
      />

      {showInspector && (
        <aside className="flex w-56 xl:w-64 shrink-0 min-w-0 flex-col overflow-hidden border-l border-border bg-card/20 min-h-0">
          <div className="flex h-10 shrink-0 items-center border-b border-border bg-card/40 px-1.5 gap-1">
            <button
              type="button"
              onClick={() => setRightTab("inputs")}
              className={cn(
                "inline-flex min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded px-1.5 py-1 text-[11px] font-medium transition-colors",
                rightTab === "inputs"
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <SlidersHorizontal className="h-3 w-3 shrink-0" />
              <span className="truncate">Inputs</span>
              {preview.declaredInputs.length > 0 && (
                <span className="shrink-0 rounded-full bg-primary/15 px-1.5 text-[9px] font-semibold text-primary">
                  {preview.declaredInputs.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setRightTab("docs")}
              className={cn(
                "inline-flex min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded px-1.5 py-1 text-[11px] font-medium transition-colors",
                rightTab === "docs"
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <BookOpen className="h-3 w-3 shrink-0" />
              <span className="truncate">API Docs</span>
            </button>
          </div>

          {rightTab === "inputs" ? (
            <ScriptInputsPane
              script={activeScript}
              declaredInputs={preview.declaredInputs}
              onResetInputs={handleResetInputs}
            />
          ) : (
            <ApiDocsPane onInsertSessionSnippet={handleInsertSessionSnippet} />
          )}
        </aside>
      )}
    </div>
  );
}
