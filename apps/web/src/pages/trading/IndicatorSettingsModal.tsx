import { RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { LinePatternStyle } from "../../hooks/useChartPreferences.ts";
import { useDragOffset } from "../../hooks/useDragOffset.ts";
import {
  getBuiltInTemplate,
  saveCustomScript,
  updateScriptInput,
  type ScriptDefinition,
  type ScriptInputDef,
  type ScriptInputValue,
} from "../../lib/custom-indicators/index.ts";
import { INDICATOR_REGISTRY, type IndicatorType } from "../../lib/indicators.ts";
import { cn } from "../../lib/utils.ts";
import {
  getDefaultIndicatorSettings,
  getEffectiveIndicatorSettings,
  resetIndicatorOverride,
  saveIndicatorOverride,
  useIndicatorOverrides,
  type BuiltInIndicatorOverride,
} from "./indicatorSettingsStore.ts";
import {
  SectionTitle,
  TvCheckbox,
  TvColorBox,
  TvRow,
  TvSelect,
} from "./settings/SettingsControls.tsx";
import { TRADINGVIEW_TIMEZONES } from "./timezones.ts";

export type IndicatorSettingsTarget =
  | { kind: "builtin"; type: IndicatorType }
  | { kind: "custom"; script: ScriptDefinition; declaredInputs: readonly ScriptInputDef[] };

export interface IndicatorSettingsModalProps {
  target: IndicatorSettingsTarget | null;
  onClose: () => void;
}

const PARAM_LABELS: Record<string, { label: string; min: number; max: number }> = {
  period: { label: "Length", min: 1, max: 500 },
  fast: { label: "Fast length", min: 1, max: 200 },
  slow: { label: "Slow length", min: 2, max: 300 },
  signal: { label: "Signal smoothing", min: 1, max: 100 },
  stdDev: { label: "StdDev multiplier", min: 0.5, max: 6 },
  kPeriod: { label: "%K length", min: 1, max: 200 },
  dPeriod: { label: "%D smoothing", min: 1, max: 100 },
};

const LINE_STYLE_OPTIONS: ReadonlyArray<{ value: LinePatternStyle; label: string }> = [
  { value: "solid", label: "Line" },
  { value: "dashed", label: "Dashed" },
  { value: "dotted", label: "Dotted" },
];

const WIDTH_OPTIONS = [
  { value: "1", label: "1px" },
  { value: "2", label: "2px" },
  { value: "3", label: "3px" },
  { value: "4", label: "4px" },
];

export function IndicatorSettingsModal({ target, onClose }: IndicatorSettingsModalProps) {
  if (!target) return null;
  if (target.kind === "builtin") {
    return <BuiltInIndicatorDialog key={target.type} type={target.type} onClose={onClose} />;
  }
  return (
    <CustomScriptIndicatorDialog
      key={target.script.id}
      script={target.script}
      declaredInputs={target.declaredInputs}
      onClose={onClose}
    />
  );
}

function BuiltInIndicatorDialog({ type, onClose }: { type: IndicatorType; onClose: () => void }) {
  const overrides = useIndicatorOverrides();
  const current = getEffectiveIndicatorSettings(type, overrides);
  const [snapshot] = useState<BuiltInIndicatorOverride>(() => ({
    ...current,
    params: { ...current.params },
  }));
  const [tab, setTab] = useState<"inputs" | "style">("inputs");
  const drag = useDragOffset("kandl_pos_indicator_settings", "[data-drag-panel='indicator-settings']");
  const cfg = INDICATOR_REGISTRY.find((r) => r.type === type);
  const paramKeys = Object.keys(current.params);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        saveIndicatorOverride(type, snapshot);
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [type, snapshot, onClose]);

  const handleCancel = () => {
    saveIndicatorOverride(type, snapshot);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[1px]"
      onClick={handleCancel}
    >
      <div
        role="dialog"
        aria-label={`${cfg?.label ?? type} settings`}
        data-drag-panel="indicator-settings"
        style={drag.style}
        onClick={(e) => e.stopPropagation()}
        className="w-[400px] max-w-[94vw] rounded-xl border border-border/90 bg-card shadow-2xl overflow-hidden"
      >
        <div
          onPointerDown={drag.onPointerDown}
          className="flex cursor-grab select-none items-center justify-between px-5 pt-4 pb-2 active:cursor-grabbing"
        >
          <h2 className="text-[15px] font-semibold tracking-tight text-foreground">
            {cfg?.label ?? type}
          </h2>
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Close"
            className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-5 border-b border-border/80 px-5">
          {(
            [
              ["inputs", "Inputs"],
              ["style", "Style"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={cn(
                "relative pb-2.5 pt-1 text-[12.5px] font-medium transition-colors",
                tab === id
                  ? "text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="px-5 py-4 min-h-[190px] space-y-1">
          {tab === "inputs" ? (
            paramKeys.length > 0 ? (
              paramKeys.map((key) => {
                const meta = PARAM_LABELS[key] ?? { label: key, min: 1, max: 500 };
                return (
                  <TvRow key={key} label={meta.label}>
                    <input
                      type="number"
                      min={meta.min}
                      max={meta.max}
                      step={key === "stdDev" ? 0.5 : 1}
                      value={current.params[key] ?? ""}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val) && val >= meta.min && val <= meta.max) {
                          saveIndicatorOverride(type, {
                            params: { ...current.params, [key]: val },
                          });
                        }
                      }}
                      className="h-7 w-24 rounded-md border border-border/90 bg-background/80 px-2.5 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                    />
                  </TvRow>
                );
              })
            ) : (
              <div className="py-6 text-center text-xs text-muted-foreground">
                This indicator has no numeric length inputs. Customize its appearance in the Style tab.
              </div>
            )
          ) : (
            <>
              <TvRow label="Plot color">
                <TvColorBox
                  title="Indicator color"
                  value={current.color}
                  fallback={getDefaultIndicatorSettings(type).color}
                  onChange={(color) => saveIndicatorOverride(type, { color })}
                />
              </TvRow>
              <TvRow label="Line width">
                <TvSelect
                  value={String(current.lineWidth)}
                  options={WIDTH_OPTIONS}
                  onChange={(v) => saveIndicatorOverride(type, { lineWidth: Number(v) })}
                  className="w-28"
                />
              </TvRow>
              <TvRow label="Line style">
                <TvSelect
                  value={current.lineStyle}
                  options={LINE_STYLE_OPTIONS}
                  onChange={(lineStyle) => saveIndicatorOverride(type, { lineStyle })}
                  className="w-36"
                />
              </TvRow>
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border/80 px-5 py-3">
          <button
            type="button"
            onClick={() => resetIndicatorOverride(type)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Defaults
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCancel}
              className="h-8 rounded-md border border-border px-4 text-xs font-medium text-foreground hover:bg-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-md bg-foreground px-5 text-xs font-semibold text-background hover:opacity-90"
            >
              Ok
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function CustomScriptIndicatorDialog({
  script,
  declaredInputs,
  onClose,
}: {
  script: ScriptDefinition;
  declaredInputs: readonly ScriptInputDef[];
  onClose: () => void;
}) {
  const [snapshot] = useState<Record<string, ScriptInputValue>>(() => ({ ...script.inputs }));
  const [localInputs, setLocalInputs] = useState<Record<string, ScriptInputValue>>(() => ({
    ...script.inputs,
  }));
  const drag = useDragOffset("kandl_pos_custom_indicator_settings", "[data-drag-panel='custom-indicator-settings']");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        saveCustomScript({ ...script, inputs: snapshot });
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [script, snapshot, onClose]);

  const setInput = (id: string, val: ScriptInputValue) => {
    setLocalInputs((prev) => ({ ...prev, [id]: val }));
    updateScriptInput(script.id, id, val);
  };

  const handleResetDefaults = () => {
    const tpl = script.builtInTemplateId ? getBuiltInTemplate(script.builtInTemplateId) : null;
    const defaults: Record<string, ScriptInputValue> = {};
    for (const def of declaredInputs) {
      defaults[def.id] = tpl?.defaultInputs[def.id] ?? def.defaultValue;
    }
    setLocalInputs(defaults);
    saveCustomScript({ ...script, inputs: defaults });
  };

  const handleCancel = () => {
    saveCustomScript({ ...script, inputs: snapshot });
    onClose();
  };

  // Group declared inputs cleanly by their `group` label.
  const groups = new Map<string, ScriptInputDef[]>();
  for (const def of declaredInputs) {
    const g = def.group || "Inputs";
    const list = groups.get(g) ?? [];
    list.push(def);
    groups.set(g, list);
  }

  const isTimezoneInput = (def: ScriptInputDef) =>
    /tz|timezone/i.test(def.id) || /timezone/i.test(def.label);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[1px]"
      onClick={handleCancel}
    >
      <div
        role="dialog"
        aria-label={`${script.name} settings`}
        data-drag-panel="custom-indicator-settings"
        style={drag.style}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[84vh] w-[440px] max-w-[94vw] flex-col rounded-xl border border-border/90 bg-card shadow-2xl overflow-hidden"
      >
        <div
          onPointerDown={drag.onPointerDown}
          className="flex cursor-grab select-none items-center justify-between border-b border-border/80 px-5 py-3.5 active:cursor-grabbing"
        >
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold tracking-tight text-foreground">
              {script.name}
            </h2>
            {script.description && (
              <p className="truncate text-[11px] text-muted-foreground">{script.description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Close"
            className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-1">
          {declaredInputs.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground">
              This script has no configurable inputs. Edit it in Kandl Script Studio.
            </div>
          ) : (
            Array.from(groups.entries()).map(([groupName, defs]) => (
              <div key={groupName}>
                <SectionTitle>{groupName}</SectionTitle>
                {defs.map((def) => {
                  const val = localInputs[def.id] ?? def.defaultValue;
                  if (def.type === "bool") {
                    return (
                      <TvCheckbox
                        key={def.id}
                        label={def.label}
                        checked={Boolean(val)}
                        onChange={(v) => setInput(def.id, v)}
                      />
                    );
                  }
                  if (def.type === "color") {
                    return (
                      <TvRow key={def.id} label={def.label}>
                        <TvColorBox
                          title={def.label}
                          value={String(val)}
                          fallback={String(def.defaultValue)}
                          onChange={(c) => setInput(def.id, c)}
                        />
                      </TvRow>
                    );
                  }
                  if (isTimezoneInput(def)) {
                    const tzOptions = TRADINGVIEW_TIMEZONES.map((z) => ({
                      value: z.value,
                      label: z.label,
                    }));
                    const strVal = String(val);
                    const hasVal = tzOptions.some((o) => o.value === strVal);
                    return (
                      <TvRow key={def.id} label={def.label}>
                        <TvSelect
                          value={strVal}
                          options={
                            hasVal ? tzOptions : [{ value: strVal, label: strVal }, ...tzOptions]
                          }
                          onChange={(v) => setInput(def.id, v)}
                          className="w-48"
                        />
                      </TvRow>
                    );
                  }
                  if (def.type === "select" && def.options && def.options.length > 0) {
                    return (
                      <TvRow key={def.id} label={def.label}>
                        <TvSelect
                          value={String(val)}
                          options={def.options.map((o) => ({ value: o, label: o }))}
                          onChange={(v) => setInput(def.id, v)}
                          className="w-44"
                        />
                      </TvRow>
                    );
                  }
                  if (def.type === "number") {
                    return (
                      <TvRow key={def.id} label={def.label}>
                        <input
                          type="number"
                          min={def.min}
                          max={def.max}
                          step={def.step ?? "any"}
                          value={typeof val === "number" ? val : Number(val) || 0}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            if (Number.isFinite(n)) setInput(def.id, n);
                          }}
                          className="h-7 w-28 rounded-md border border-border/90 bg-background/80 px-2.5 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                        />
                      </TvRow>
                    );
                  }
                  return (
                    <TvRow key={def.id} label={def.label}>
                      <input
                        type="text"
                        value={String(val)}
                        onChange={(e) => setInput(def.id, e.target.value)}
                        className="h-7 w-44 rounded-md border border-border/90 bg-background/80 px-2.5 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                      />
                    </TvRow>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border/80 px-5 py-3">
          <button
            type="button"
            onClick={handleResetDefaults}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Defaults
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCancel}
              className="h-8 rounded-md border border-border px-4 text-xs font-medium text-foreground hover:bg-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-md bg-foreground px-5 text-xs font-semibold text-background hover:opacity-90"
            >
              Ok
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
