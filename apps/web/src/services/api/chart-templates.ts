import { markSyncDirty, readScoped, writeScoped } from "../../sync/userSync.ts";

/**
 * Chart templates — named snapshots of chart appearance + indicators.
 *
 * Local-first: the scoped cache (`oc_chart_templates`, namespaced per
 * signed-in user by the sync engine, legacy unscoped value migrated on
 * first read) is the fast read path; every save/remove marks the
 * `chart_templates` user-sync entity dirty so the list uploads to the
 * hub per-user store and follows the account across devices. The hub
 * enforces the per-tier template limit (free 2, pro 5, premium 7) on
 * that storage key server-side; the menu checks the same limit in the
 * UI before saving. Anonymous/demo mode stays local-only.
 */

export interface ChartTemplateContent {
  version: 1;
  /** Snapshot of the TEMPLATE_PREF_KEYS subset of ChartPreferences. */
  prefs: Record<string, string | boolean | number>;
  indicators: string[];
  plugins: string[];
}

export interface ChartTemplate {
  id: string;
  name: string;
  layoutType: string;
  isDefault: boolean;
  panels: ChartTemplateContent[];
  updatedAt: string;
}

/** Scoped-cache base key (legacy unscoped localStorage key, migrated). */
export const CHART_TEMPLATES_STORAGE_BASE = "oc_chart_templates";
/** Hub per-user storage / user-sync entity key. */
export const CHART_TEMPLATES_SYNC_KEY = "chart_templates";
export const CHART_TEMPLATES_UPDATED_EVENT = "kandl-chart-templates-updated";

function parseTemplates(raw: string | null): ChartTemplate[] | null {
  if (raw == null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter(
      (t): t is ChartTemplate =>
        t != null &&
        typeof t === "object" &&
        typeof (t as ChartTemplate).id === "string" &&
        typeof (t as ChartTemplate).name === "string" &&
        Array.isArray((t as ChartTemplate).panels),
    );
  } catch {
    return null;
  }
}

function readAll(): ChartTemplate[] {
  return parseTemplates(readScoped(CHART_TEMPLATES_STORAGE_BASE)) ?? [];
}

function writeAll(list: ChartTemplate[]): void {
  writeScoped(CHART_TEMPLATES_STORAGE_BASE, JSON.stringify(list));
  markSyncDirty(CHART_TEMPLATES_SYNC_KEY);
}

function notifyUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CHART_TEMPLATES_UPDATED_EVENT));
  }
}

/** Sync entity `chart_templates` — local value for upload (null = never set). */
export function readChartTemplatesSyncValue(): string | null {
  const raw = readScoped(CHART_TEMPLATES_STORAGE_BASE);
  const parsed = parseTemplates(raw);
  return parsed ? JSON.stringify(parsed) : null;
}

/**
 * Sync entity `chart_templates` — apply the account copy: scoped cache +
 * window event so an open templates menu re-reads. Corrupt blobs are
 * ignored rather than wiping local templates.
 */
export function applyChartTemplatesSyncValue(value: string): void {
  const parsed = parseTemplates(value);
  if (!parsed) return;
  writeScoped(CHART_TEMPLATES_STORAGE_BASE, JSON.stringify(parsed));
  notifyUpdated();
}

export const chartTemplatesApi = {
  list: () => Promise.resolve(readAll()),

  /** Upserts by name (unique per user). */
  save: (name: string, content: ChartTemplateContent, isDefault = false) => {
    const list = readAll().filter((t) => t.name !== name);
    const template: ChartTemplate = {
      id: crypto.randomUUID(),
      name,
      layoutType: "SINGLE",
      isDefault,
      panels: [content],
      updatedAt: new Date().toISOString(),
    };
    list.push(template);
    writeAll(list);
    return Promise.resolve(template);
  },

  remove: (id: string) => {
    writeAll(readAll().filter((t) => t.id !== id));
    return Promise.resolve({ deleted: true });
  },
};
