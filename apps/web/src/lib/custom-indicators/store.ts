/**
 * Persistent store for Kandl Script custom indicators.
 *
 * Syncs across devices via `getAdapter().storage` (key `kandl_custom_scripts_v1`)
 * with synchronous `safeStorage` fallback and a React `useSyncExternalStore`
 * hook (`useCustomScripts`) that produces zero `set-state-in-effect` warnings.
 */

import { useSyncExternalStore } from "react";
import { getAdapter, hasAdapter } from "../../adapter/registry.ts";
import { toast } from "../../services/toast.ts";
import { getPlanState } from "../planLimits.ts";
import { safeStorage } from "../safe-storage.ts";
import { uid } from "../uid.ts";
import { createDefaultSeedScripts, getBuiltInTemplate, isOneClubScript } from "./templates.ts";
import type { ScriptDefinition, ScriptInputValue } from "./types.ts";

export const CUSTOM_SCRIPTS_STORAGE_KEY = "kandl_custom_scripts_v1";
/** Set once Sessions by ONE club has been seeded, so deleting it sticks. */
export const ONE_CLUB_SEEDED_KEY = "kandl_one_club_seeded_v1";

type Listener = () => void;

const listeners = new Set<Listener>();
let cache: ScriptDefinition[] | null = null;

function isValidInputValue(v: unknown): v is ScriptInputValue {
  return typeof v === "number" || typeof v === "boolean" || typeof v === "string";
}

function sanitizeScript(raw: unknown): ScriptDefinition | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== "string" || !obj.id.trim()) return null;
  if (typeof obj.name !== "string" || !obj.name.trim()) return null;
  if (typeof obj.code !== "string") return null;

  const inputs: Record<string, ScriptInputValue> = {};
  if (obj.inputs && typeof obj.inputs === "object") {
    for (const [k, v] of Object.entries(obj.inputs as Record<string, unknown>)) {
      if (isValidInputValue(v)) inputs[k] = v;
    }
  }

  return {
    id: obj.id,
    name: obj.name,
    description: typeof obj.description === "string" ? obj.description : undefined,
    code: obj.code,
    enabled: Boolean(obj.enabled),
    inputs,
    updatedAt: typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now(),
    builtInTemplateId:
      typeof obj.builtInTemplateId === "string" ? obj.builtInTemplateId : undefined,
  };
}

function migrateLegacySessionExtension(scripts: ScriptDefinition[]): ScriptDefinition[] {
  const OLD_SNIPPET = 'const extendActive = input.bool("extendActive", "Extend Active Box Right", true,';
  const NEW_SNIPPET = 'const extendActive = input.bool("extendActive", "Extend Active Box Right", false,';
  let changed = false;
  const out = scripts.map((s) => {
    if (s.builtInTemplateId !== "ict-sessions" && s.id !== "seed-ict-sessions") return s;
    if (!s.code.includes(OLD_SNIPPET)) return s;
    changed = true;
    return {
      ...s,
      code: s.code.replace(OLD_SNIPPET, NEW_SNIPPET),
      inputs: { ...s.inputs, extendActive: false },
    };
  });
  return changed ? out : scripts;
}

/**
 * Upgrade a stored Sessions by ONE club instance from the old 8-input
 * template (hardcoded session times/timezone) to the full 15-input port
 * of the thefreechart.com original, preserving enabled state and any
 * values the trader changed. Old default colours map to the originals.
 */
function migrateOneClubSessions(scripts: ScriptDefinition[]): ScriptDefinition[] {
  const tpl = getBuiltInTemplate("one-club-sessions");
  if (!tpl) return scripts;
  let changed = false;
  const out = scripts.map((s) => {
    if (s.builtInTemplateId !== "one-club-sessions" && s.id !== "seed-one-club-sessions") return s;
    if (s.code.includes('input.session("asianSess"')) return s;
    if (!s.code.includes('input.number("fillOpacity"')) return s;
    changed = true;
    const inputs: Record<string, ScriptInputValue> = { ...tpl.defaultInputs };
    for (const [k, v] of Object.entries(s.inputs)) {
      if (k === "fillOpacity") inputs.fillAlpha = v;
      else if (k in inputs) inputs[k] = v;
    }
    if (inputs.londonColor === "#1f8a8a") inputs.londonColor = "#4b8781";
    if (inputs.nyColor === "#b0534f") inputs.nyColor = "#8d6267";
    return { ...s, code: tpl.code, description: tpl.description, inputs };
  });
  return changed ? out : scripts;
}

function hasOneClub(scripts: ScriptDefinition[]): boolean {
  return scripts.some(isOneClubScript);
}

/**
 * Seed Sessions by ONE club (enabled) into a stored list that predates it,
 * exactly once per device: the flag is set whenever the indicator is
 * present, so deleting it later does not bring it back on reload.
 */
function ensureOneClubSeed(
  scripts: ScriptDefinition[],
  forceInsert = false,
): { scripts: ScriptDefinition[]; changed: boolean } {
  if (hasOneClub(scripts)) {
    safeStorage.setItem(ONE_CLUB_SEEDED_KEY, "1");
    return { scripts, changed: false };
  }
  if (!forceInsert && safeStorage.getItem(ONE_CLUB_SEEDED_KEY) === "1") {
    return { scripts, changed: false };
  }
  const seed = createDefaultSeedScripts().find((s) => s.builtInTemplateId === "one-club-sessions");
  if (!seed) return { scripts, changed: false };
  safeStorage.setItem(ONE_CLUB_SEEDED_KEY, "1");
  return { scripts: [seed, ...scripts], changed: true };
}

function parseScriptsJson(raw: string | null): ScriptDefinition[] | null {
  if (raw == null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const valid: ScriptDefinition[] = [];
    for (const item of parsed) {
      const s = sanitizeScript(item);
      if (s) valid.push(s);
    }
    return migrateOneClubSessions(migrateLegacySessionExtension(valid));
  } catch {
    return null;
  }
}

function emit(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // Never let one broken subscriber stall updates to others.
    }
  }
}

function persist(next: ScriptDefinition[]): void {
  cache = next;
  const serialized = JSON.stringify(next);
  safeStorage.setItem(CUSTOM_SCRIPTS_STORAGE_KEY, serialized);

  if (hasAdapter()) {
    const storage = getAdapter().storage;
    if (storage) {
      Promise.resolve(storage.set(CUSTOM_SCRIPTS_STORAGE_KEY, serialized)).catch(() => {
        // Non-fatal: local safeStorage already holds the latest snapshot.
      });
    }
  }

  emit();
}

function ensureLoaded(): ScriptDefinition[] {
  if (cache !== null) return cache;
  const fromLocal = parseScriptsJson(safeStorage.getItem(CUSTOM_SCRIPTS_STORAGE_KEY));
  if (fromLocal !== null) {
    const ensured = ensureOneClubSeed(fromLocal);
    cache = ensured.scripts;
    if (ensured.changed) {
      safeStorage.setItem(CUSTOM_SCRIPTS_STORAGE_KEY, JSON.stringify(cache));
    }
    return cache;
  }
  const seeded = createDefaultSeedScripts();
  safeStorage.setItem(ONE_CLUB_SEEDED_KEY, "1");
  cache = seeded;
  safeStorage.setItem(CUSTOM_SCRIPTS_STORAGE_KEY, JSON.stringify(seeded));
  return cache;
}

/** Return the current immutable snapshot of saved custom scripts. */
export function getCustomScripts(): ScriptDefinition[] {
  return ensureLoaded();
}

/** Subscribe to changes in the custom scripts list. */
export function subscribeCustomScripts(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React hook backed by `useSyncExternalStore` (concurrent-safe, zero effect loops). */
export function useCustomScripts(): ScriptDefinition[] {
  return useSyncExternalStore(subscribeCustomScripts, getCustomScripts, getCustomScripts);
}

/**
 * Hydrate scripts from `getAdapter().storage` (e.g. Kandl Hub `/api/storage/`).
 * Falls back cleanly to local storage / defaults when no adapter storage exists.
 */
export async function hydrateCustomScriptsFromAdapter(): Promise<ScriptDefinition[]> {
  if (!hasAdapter()) return ensureLoaded();
  const storage = getAdapter().storage;
  if (!storage) return ensureLoaded();

  try {
    const raw = await storage.get(CUSTOM_SCRIPTS_STORAGE_KEY);
    const parsed = parseScriptsJson(raw);
    if (parsed !== null) {
      // Keep a locally seeded Sessions by ONE club the adapter copy
      // predates, instead of dropping it on hydrate.
      const localHasOneClub = cache !== null && hasOneClub(cache);
      const ensured = ensureOneClubSeed(parsed, localHasOneClub);
      cache = ensured.scripts;
      safeStorage.setItem(CUSTOM_SCRIPTS_STORAGE_KEY, JSON.stringify(cache));
      if (ensured.changed) {
        Promise.resolve(storage.set(CUSTOM_SCRIPTS_STORAGE_KEY, JSON.stringify(cache))).catch(
          () => {
            // Non-fatal: local safeStorage already holds the latest snapshot.
          },
        );
      }
      emit();
      return cache;
    }
  } catch {
    // Keep local state if remote storage is temporarily unavailable.
  }

  return ensureLoaded();
}

/** Create or update a custom indicator script. */
export function saveCustomScript(script: ScriptDefinition): ScriptDefinition {
  const current = ensureLoaded();
  const clean: ScriptDefinition = {
    ...script,
    id: script.id.trim() || uid(),
    name: script.name.trim() || "Untitled Script",
    inputs: { ...script.inputs },
    updatedAt: Date.now(),
  };

  const idx = current.findIndex((s) => s.id === clean.id);
  const next =
    idx >= 0
      ? current.map((s, i) => (i === idx ? clean : s))
      : [...current, clean];

  persist(next);
  return clean;
}

/** Delete a saved custom indicator script by id. */
export function deleteCustomScript(id: string): void {
  const current = ensureLoaded();
  const next = current.filter((s) => s.id !== id);
  if (next.length === current.length) return;
  persist(next);
}

/** Toggle a script's `enabled` state (or set it explicitly). */
export function toggleCustomScript(id: string, enabled?: boolean): ScriptDefinition | null {
  const current = ensureLoaded();
  const target = current.find((s) => s.id === id);
  if (!target) return null;
  const targetEnabled = enabled ?? !target.enabled;
  if (targetEnabled && !target.enabled && !isOneClubScript(target)) {
    const { limits } = getPlanState();
    const enabledCount = current.filter((s) => s.enabled && !isOneClubScript(s)).length;
    if (limits.maxCustomIndicators != null && enabledCount >= limits.maxCustomIndicators) {
      toast.warning(
        "Custom indicator limit reached",
        `${limits.label} allows up to ${limits.maxCustomIndicators} custom indicator per chart. Upgrade to Pro or Premium for more.`,
      );
      return null;
    }
  }

  let updated: ScriptDefinition | null = null;
  const next = current.map((s) => {
    if (s.id !== id) return s;
    updated = {
      ...s,
      enabled: targetEnabled,
      updatedAt: Date.now(),
    };
    return updated;
  });
  if (!updated) return null;
  persist(next);
  return updated;
}

/** Update a single input value on a saved script. */
export function updateScriptInput(
  id: string,
  inputId: string,
  value: ScriptInputValue,
): ScriptDefinition | null {
  const current = ensureLoaded();
  let updated: ScriptDefinition | null = null;
  const next = current.map((s) => {
    if (s.id !== id) return s;
    updated = {
      ...s,
      inputs: {
        ...s.inputs,
        [inputId]: value,
      },
      updatedAt: Date.now(),
    };
    return updated;
  });
  if (!updated) return null;
  persist(next);
  return updated;
}

/**
 * Instantiate and persist a new script from a built-in template id.
 * If `templateId` is unknown, falls back to a clean blank script scaffold.
 */
export function createScriptFromTemplate(
  templateId: string,
  overrides: Partial<ScriptDefinition> = {},
): ScriptDefinition {
  const tpl = getBuiltInTemplate(templateId);
  const base: ScriptDefinition = tpl
    ? {
        id: overrides.id ?? uid(),
        name: overrides.name ?? tpl.name,
        description: overrides.description ?? tpl.description,
        code: overrides.code ?? tpl.code,
        enabled: overrides.enabled ?? true,
        inputs: { ...tpl.defaultInputs, ...overrides.inputs },
        updatedAt: Date.now(),
        builtInTemplateId: tpl.id,
      }
    : {
        id: overrides.id ?? uid(),
        name: overrides.name ?? "My Custom Indicator",
        description: overrides.description ?? "Custom Kandl Script indicator",
        code:
          overrides.code ??
          `// Custom Kandl Script\nconst len = input.number("len", "EMA Length", 20, { min: 2, max: 500 });\nconst col = input.color("col", "Color", "#38bdf8");\nplot(ta.ema(close, len), { id: "ema", title: "EMA " + len, color: col, pane: "main" });\n`,
        enabled: overrides.enabled ?? true,
        inputs: { ...overrides.inputs },
        updatedAt: Date.now(),
      };

  return saveCustomScript(base);
}

/** Test seam to reset in-memory store cache between isolated unit tests. */
export function __resetCustomScriptsStoreForTests(): void {
  cache = null;
  listeners.clear();
}
