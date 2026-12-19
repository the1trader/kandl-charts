import { safeStorage } from "../../lib/safe-storage.ts";
import { markSyncDirty, readScoped, writeScoped } from "../../sync/userSync.ts";

/**
 * Light/dark theme preference — persistence + per-user sync.
 *
 * The device copy stays in the legacy unscoped `theme` key: the
 * terminal context reads it synchronously on first paint (before auth
 * resolves), so there is no flash of the wrong theme. The account
 * copy is the hub KV entity `prefs:theme` (registered in
 * sync/registerEntities.ts), mirrored in the scoped cache
 * `kandl_theme_v1` exactly like `prefs:timeframes`. Anonymous =
 * local only; sign-in bootstrap uploads the local value when the
 * account has none, or applies the account copy live (class +
 * `kandl:theme-changed`, which the terminal context already listens
 * to) so the chart re-themes without a reload.
 *
 * Stored shape (both copies): the plain string "dark" | "light".
 */

export const THEME_STORAGE_BASE = "kandl_theme_v1";
export const THEME_SYNC_KEY = "prefs:theme";
export const THEME_CHANGED_EVENT = "kandl:theme-changed";

export type ThemeName = "dark" | "light";

function parseTheme(raw: string | null): ThemeName | null {
  return raw === "dark" || raw === "light" ? raw : null;
}

/** Current theme from the device copy (dark is the default). */
export function loadTheme(): ThemeName {
  return parseTheme(safeStorage.getItem("theme")) ?? "dark";
}

function applyThemeToDocument(theme: ThemeName): void {
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("light", theme === "light");
  }
  safeStorage.setItem("theme", theme);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(THEME_CHANGED_EVENT, { detail: { isDark: theme === "dark" } }),
    );
  }
}

/**
 * Set the theme: instant apply (document class + event), device copy
 * for first paint, scoped cache + debounced account upload.
 */
export function setThemePreference(theme: ThemeName): void {
  applyThemeToDocument(theme);
  writeScoped(THEME_STORAGE_BASE, theme);
  markSyncDirty(THEME_SYNC_KEY);
}

/** Sync entity `prefs:theme` — local value for upload (null = never set). */
export function readThemeSyncValue(): string | null {
  return parseTheme(readScoped(THEME_STORAGE_BASE)) ?? parseTheme(safeStorage.getItem("theme"));
}

/**
 * Sync entity `prefs:theme` — apply the account copy live. Corrupt
 * blobs are ignored rather than flipping the user's theme. Does not
 * mark dirty: this value came from the account, re-uploading it
 * would loop.
 */
export function applyThemeSyncValue(value: string): void {
  const theme = parseTheme(value);
  if (!theme) return;
  writeScoped(THEME_STORAGE_BASE, theme);
  applyThemeToDocument(theme);
}
