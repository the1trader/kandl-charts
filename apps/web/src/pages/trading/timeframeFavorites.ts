import { useSyncExternalStore } from "react";
import { markSyncDirty, readScoped, writeScoped } from "../../sync/userSync.ts";
import {
  normalizeFavorites,
  toggleFavorite,
  type Timeframe,
} from "./intervals.ts";

/**
 * Favorite toolbar intervals — persistence + live store.
 *
 * Follows docs/USER-SYNC.md Phase 1 exactly like `layout:multi`:
 * scoped local cache (`kandl_tf_favorites_v1`, namespaced per user by
 * the sync engine) is the fast read path; hub KV entity
 * `prefs:timeframes` is the account copy. Anonymous = local only;
 * sign-in bootstrap uploads the local value when the account has none
 * (copy-on-first-login) or applies the account copy live via
 * {@link applyTimeframeFavoritesSyncValue} + a window event, so an
 * open toolbar re-renders without reload.
 *
 * Stored shape: JSON array of interval ids, ordered by interval size
 * (normalizeFavorites enforces it on every read/write).
 */

export const TF_FAVORITES_STORAGE_BASE = "kandl_tf_favorites_v1";
export const TF_FAVORITES_SYNC_KEY = "prefs:timeframes";
export const TF_FAVORITES_UPDATED_EVENT = "kandl-tf-favorites-updated";

function parseStored(raw: string | null): Timeframe[] | null {
  if (raw == null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return normalizeFavorites(parsed);
  } catch {
    return null;
  }
}

/** Current favorites (defaults when never customized). */
export function loadFavoriteIntervals(): Timeframe[] {
  return parseStored(readScoped(TF_FAVORITES_STORAGE_BASE)) ?? normalizeFavorites(null);
}

function notify(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(TF_FAVORITES_UPDATED_EVENT));
  }
}

/** Write-through: scoped cache immediately, account copy debounced. */
export function saveFavoriteIntervals(favorites: readonly string[]): Timeframe[] {
  const normalized = normalizeFavorites([...favorites]);
  writeScoped(TF_FAVORITES_STORAGE_BASE, JSON.stringify(normalized));
  markSyncDirty(TF_FAVORITES_SYNC_KEY);
  notify();
  return normalized;
}

/** Star toggle from the picker; returns the new ordered list. */
export function toggleFavoriteInterval(tf: string): Timeframe[] {
  return saveFavoriteIntervals(toggleFavorite(loadFavoriteIntervals(), tf));
}

/** Sync entity `prefs:timeframes` — local value for upload (null = never set). */
export function readTimeframeFavoritesSyncValue(): string | null {
  const raw = readScoped(TF_FAVORITES_STORAGE_BASE);
  const parsed = parseStored(raw);
  return parsed ? JSON.stringify(parsed) : null;
}

/**
 * Sync entity `prefs:timeframes` — apply the account copy: scoped
 * cache + window event so the toolbar updates live. Corrupt blobs are
 * ignored rather than wiping local favorites.
 */
export function applyTimeframeFavoritesSyncValue(value: string): void {
  const parsed = parseStored(value);
  if (!parsed) return;
  writeScoped(TF_FAVORITES_STORAGE_BASE, JSON.stringify(parsed));
  notify();
}

// ── React binding ────────────────────────────────────────────────────
// Cache the snapshot so useSyncExternalStore sees a stable reference
// between renders; invalidate on our own writes / sync applies /
// auth-scope changes (logout wipes the scoped cache).

let cachedSnapshot: Timeframe[] | null = null;
let cachedRaw: string | null | undefined;

function getSnapshot(): Timeframe[] {
  const raw = readScoped(TF_FAVORITES_STORAGE_BASE);
  if (cachedSnapshot && raw === cachedRaw) return cachedSnapshot;
  cachedRaw = raw;
  cachedSnapshot = parseStored(raw) ?? normalizeFavorites(null);
  return cachedSnapshot;
}

function subscribe(onChange: () => void): () => void {
  const handler = () => onChange();
  window.addEventListener(TF_FAVORITES_UPDATED_EVENT, handler);
  window.addEventListener("kandl-auth-changed", handler);
  return () => {
    window.removeEventListener(TF_FAVORITES_UPDATED_EVENT, handler);
    window.removeEventListener("kandl-auth-changed", handler);
  };
}

/** Live favorite intervals for the toolbar / picker. */
export function useFavoriteIntervals(): Timeframe[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
