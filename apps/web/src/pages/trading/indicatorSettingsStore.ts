import { useSyncExternalStore } from "react";
import { INDICATOR_REGISTRY, type IndicatorType } from "../../lib/indicators.ts";
import {
  markSyncDirty,
  readSectionScoped,
  writeSectionScoped,
} from "../../sync/userSync.ts";
import type { LinePatternStyle } from "../../hooks/useChartPreferences.ts";

export interface BuiltInIndicatorOverride {
  params: Record<string, number>;
  color: string;
  lineWidth: number;
  lineStyle: LinePatternStyle;
}

const STORAGE_KEY = "kandl_indicator_overrides_v1";
const listeners = new Set<() => void>();
let cache: Partial<Record<IndicatorType, BuiltInIndicatorOverride>> | null = null;

function readOverrides(): Partial<Record<IndicatorType, BuiltInIndicatorOverride>> {
  if (cache !== null) return cache;
  try {
    const raw = readSectionScoped(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        cache = parsed as Partial<Record<IndicatorType, BuiltInIndicatorOverride>>;
        return cache;
      }
    }
  } catch {
    // ignore storage errors
  }
  cache = {};
  return cache;
}

function writeOverrides(next: Partial<Record<IndicatorType, BuiltInIndicatorOverride>>): void {
  cache = next;
  try {
    writeSectionScoped(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  for (const fn of listeners) fn();
  markSyncDirty("indicators:active");
}

/**
 * User-sync entity snapshot ("indicators:active"): the overrides blob.
 * Returns null when nothing was ever stored on this device, so a fresh
 * device does not overwrite the account copy with an empty set.
 */
export function readIndicatorSnapshot(): string | null {
  if (cache === null && readSectionScoped(STORAGE_KEY) === null) return null;
  return JSON.stringify(readOverrides());
}

/**
 * Apply an account snapshot: replace cache + scoped storage, notify
 * listeners. Does not mark sync dirty (data came from the server).
 */
export function applyIndicatorSnapshot(value: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
  cache = parsed as Partial<Record<IndicatorType, BuiltInIndicatorOverride>>;
  try {
    writeSectionScoped(STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // ignore
  }
  for (const fn of listeners) fn();
}

export function getDefaultIndicatorSettings(type: IndicatorType): BuiltInIndicatorOverride {
  const cfg = INDICATOR_REGISTRY.find((r) => r.type === type);
  return {
    params: { ...(cfg?.defaultParams ?? {}) },
    color: cfg?.color ?? "#2962ff",
    lineWidth: type === "VWAP" ? 2 : 1,
    lineStyle: type === "VWAP" ? "dashed" : "solid",
  };
}

export function getEffectiveIndicatorSettings(
  type: IndicatorType,
  overrides: Partial<Record<IndicatorType, BuiltInIndicatorOverride>> = readOverrides(),
): BuiltInIndicatorOverride {
  const def = getDefaultIndicatorSettings(type);
  const ov = overrides[type];
  if (!ov) return def;
  return {
    params: { ...def.params, ...ov.params },
    color: ov.color || def.color,
    lineWidth: ov.lineWidth || def.lineWidth,
    lineStyle: ov.lineStyle || def.lineStyle,
  };
}

export function saveIndicatorOverride(
  type: IndicatorType,
  patch: Partial<BuiltInIndicatorOverride>,
): void {
  const current = readOverrides();
  const prev = getEffectiveIndicatorSettings(type, current);
  const next: Partial<Record<IndicatorType, BuiltInIndicatorOverride>> = {
    ...current,
    [type]: {
      params: { ...prev.params, ...(patch.params ?? {}) },
      color: patch.color ?? prev.color,
      lineWidth: patch.lineWidth ?? prev.lineWidth,
      lineStyle: patch.lineStyle ?? prev.lineStyle,
    },
  };
  writeOverrides(next);
}

export function resetIndicatorOverride(type: IndicatorType): void {
  const current = { ...readOverrides() };
  delete current[type];
  writeOverrides(current);
}

export function useIndicatorOverrides(): Partial<Record<IndicatorType, BuiltInIndicatorOverride>> {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    readOverrides,
    readOverrides,
  );
}
