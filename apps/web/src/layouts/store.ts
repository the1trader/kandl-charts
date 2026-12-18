import {
  applyChartPrefsSyncValue,
  readChartPrefsSyncValue,
} from "../hooks/useChartPreferences.ts";
import { isChartPath, parseLayoutId } from "../landing/route.ts";
import { safeStorage } from "../lib/safe-storage.ts";
import {
  applyIndicatorSnapshot,
  readIndicatorSnapshot,
} from "../pages/trading/indicatorSettingsStore.ts";
import {
  applyLayoutSyncValue,
  readLayoutSyncValue,
  serializeLayout,
  singleLayout,
} from "../pages/trading/multiChartLayout.ts";
import { toast } from "../services/toast.ts";
import {
  bootstrapUserSync,
  currentSyncScope,
  setLayoutSyncScope,
  wipeLayoutCache,
} from "../sync/userSync.ts";
import {
  LayoutApiError,
  layoutsApi,
  type LayoutMeta,
  type LayoutState,
  type LayoutWithState,
} from "./api.ts";

/**
 * Layout store — Phase 1 layout IDs.
 *
 * One open layout per tab. Its document ({v:1, multi, prefs,
 * indicators}) owns the three blobs that used to be singleton sync
 * entities; while status is "ready" their caches are scoped per
 * user+layout and edits autosave (800ms debounce) via PUT with the
 * layout rev. Everything else (watchlist, timeframe favorites,
 * workspace recents, drawings, alerts) stays account-global.
 *
 * Degradation is deliberate:
 * - anonymous           -> status "anon", local-only singleton, bare /chart
 * - hub without layouts -> status "fallback", singleton sync exactly as
 *   (404 / network / demo)  before, bare /chart, no ID
 * - 409 on save         -> refetch + re-apply server copy + toast
 * - 404 on save         -> layout deleted elsewhere: open last-opened
 *                          remaining (or recreate a default) + toast
 */

export type LayoutsStatus = "loading" | "ready" | "fallback" | "anon";

export interface LayoutsSnapshot {
  status: LayoutsStatus;
  layouts: LayoutMeta[];
  currentId: string | null;
  limit: number | null;
  used: number;
  tier: string | null;
}

const SAVE_DEBOUNCE_MS = 800;
const SAVE_RETRY_MS = 10_000;
const DEFAULT_LAYOUT_NAME = "My layout";

let snapshot: LayoutsSnapshot = {
  status: "loading",
  layouts: [],
  currentId: null,
  limit: null,
  used: 0,
  tier: null,
};
const listeners = new Set<() => void>();

let currentRev = 0;
/** Canonical JSON of the last state the server is known to hold. */
let lastSavedJson: string | null = null;
let dirty = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saving: Promise<void> | null = null;
let saveQueued = false;
/** Bumped on every (re)init so stale async completions are ignored. */
let generation = 0;
let listenersInstalled = false;
/** Scope the ready/fallback state belongs to (auth events re-fire for
 *  token refresh / profile updates with the same user). */
let readyScope: string | null = null;
let initInFlight: { scope: string; promise: Promise<void> } | null = null;

function setSnapshot(patch: Partial<LayoutsSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const fn of [...listeners]) fn();
}

export function subscribeLayouts(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function getLayoutsSnapshot(): LayoutsSnapshot {
  return snapshot;
}

export function getCurrentLayoutId(): string | null {
  return snapshot.currentId;
}

// ── Sections: reuse the entities' existing read/apply functions ────────

function parseSection(raw: string | null): Record<string, unknown> | null {
  if (raw == null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed != null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Current local sections (layout cache when a layout is open, else singleton). */
export function readLayoutSections(): LayoutState {
  return {
    v: 1,
    multi: parseSection(readLayoutSyncValue()),
    prefs: parseSection(readChartPrefsSyncValue()),
    indicators: parseSection(readIndicatorSnapshot()),
  };
}

function applyLayoutSections(state: LayoutState): void {
  applyChartPrefsSyncValue(JSON.stringify(state.prefs ?? {}));
  applyIndicatorSnapshot(JSON.stringify(state.indicators ?? {}));
  // Null multi (blank layout): default single pane, same seed the
  // singleton apply uses for a corrupt blob.
  applyLayoutSyncValue(
    state.multi != null
      ? JSON.stringify(state.multi)
      : serializeLayout(singleLayout({ symbol: "XAUUSD", timeframe: "15m" })),
  );
  // Canonical form after apply-side normalization (prefs string-filter,
  // layout parse/serialize): re-persisting the applied state (the
  // TradingPage effect does this on every layout event) must not look
  // like an edit, or every switch would bump the rev.
  lastSavedJson = JSON.stringify(readLayoutSections());
  dirty = false;
}

// ── URL ─────────────────────────────────────────────────────────────────

function chartUrl(id: string | null): string {
  const { search, hash } = window.location;
  return `${id != null ? `/chart/${id}` : "/chart"}${search}${hash}`;
}

function setUrl(id: string | null, mode: "replace" | "push" | "none"): void {
  if (mode === "none" || typeof window === "undefined") return;
  if (!isChartPath(window.location.pathname)) return;
  const url = chartUrl(id);
  if (`${window.location.pathname}${window.location.search}${window.location.hash}` === url) {
    return;
  }
  if (mode === "push") window.history.pushState(null, "", url);
  else window.history.replaceState(null, "", url);
}

function hintKey(scope: string): string {
  return `kandl:u:${scope}:last-layout`;
}

function readHint(scope: string): string | null {
  return safeStorage.getItem(hintKey(scope));
}

// ── Opening / switching ─────────────────────────────────────────────────

function openLayout(
  layout: LayoutWithState,
  urlMode: "replace" | "push" | "none",
): void {
  const scope = currentSyncScope();
  // Scope first: apply writes into this layout's cache, and dirty
  // marks from here on route to this layout's autosave.
  setLayoutSyncScope(layout.id, markLayoutDirty);
  currentRev = layout.rev;
  applyLayoutSections(layout.state);
  safeStorage.setItem(hintKey(scope), layout.id);
  const now = Date.now();
  const layouts = snapshot.layouts.map((meta) =>
    meta.id === layout.id ? { ...meta, rev: layout.rev, lastOpenedAt: now } : meta,
  );
  if (!layouts.some((meta) => meta.id === layout.id)) {
    layouts.push({ ...layout, lastOpenedAt: now });
  }
  readyScope = scope;
  setSnapshot({ status: "ready", layouts, currentId: layout.id });
  setUrl(layout.id, urlMode);
}

function pickLastOpened(layouts: LayoutMeta[], scope: string): LayoutMeta | null {
  if (layouts.length === 0) return null;
  const hint = readHint(scope);
  const hinted = hint != null ? layouts.find((meta) => meta.id === hint) : undefined;
  if (hinted) return hinted;
  return [...layouts].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0] ?? null;
}

export async function switchLayout(id: string): Promise<void> {
  return switchLayoutInternal(id, "push");
}

async function switchLayoutInternal(
  id: string,
  urlMode: "push" | "none",
): Promise<void> {
  if (snapshot.status !== "ready" || id === snapshot.currentId) return;
  const gen = generation;
  await flushSave();
  if (gen !== generation || id === snapshot.currentId) return;
  try {
    const { layout } = await layoutsApi.get(id);
    if (gen !== generation) return;
    openLayout(layout, urlMode);
  } catch (err) {
    if (err instanceof LayoutApiError && err.status === 404) {
      setSnapshot({ layouts: snapshot.layouts.filter((meta) => meta.id !== id) });
      toast.info("Layout not found", "That layout no longer exists.");
    }
    // Other failures: stay on the current layout, edits keep autosaving.
    setUrl(snapshot.currentId, "replace");
  }
}

// ── Autosave ────────────────────────────────────────────────────────────

function markLayoutDirty(): void {
  if (snapshot.status !== "ready" || snapshot.currentId == null) return;
  dirty = true;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void saveNow();
  }, SAVE_DEBOUNCE_MS);
}

async function flushSave(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (dirty || saving) await saveNow();
}

async function saveNow(): Promise<void> {
  if (saving) {
    saveQueued = true;
    await saving;
    if (saveQueued) {
      saveQueued = false;
      await saveNow();
    }
    return;
  }
  const id = snapshot.currentId;
  if (snapshot.status !== "ready" || id == null || !dirty) return;
  const state = readLayoutSections();
  const json = JSON.stringify(state);
  if (json === lastSavedJson) {
    dirty = false;
    return;
  }
  const gen = generation;
  saving = (async () => {
    try {
      const res = await layoutsApi.put(id, state, currentRev);
      if (gen !== generation || snapshot.currentId !== id) return;
      currentRev = res.rev;
      lastSavedJson = json;
      dirty = false;
      setSnapshot({
        layouts: snapshot.layouts.map((meta) =>
          meta.id === id ? { ...meta, rev: res.rev, updatedAt: res.updatedAt } : meta,
        ),
      });
    } catch (err) {
      if (gen !== generation || snapshot.currentId !== id) return;
      if (err instanceof LayoutApiError && err.status === 409) {
        await handleRevConflict(id, gen);
      } else if (err instanceof LayoutApiError && err.status === 404) {
        await handleDeletedElsewhere(id, gen);
      } else {
        // Network/hub hiccup: cache holds the edit; retry once later
        // (and any further edit re-arms the normal debounce).
        dirty = true;
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
          saveTimer = null;
          void saveNow();
        }, SAVE_RETRY_MS);
      }
    } finally {
      saving = null;
    }
  })();
  await saving;
  if (saveQueued) {
    saveQueued = false;
    await saveNow();
  }
}

async function handleRevConflict(id: string, gen: number): Promise<void> {
  try {
    const { layout } = await layoutsApi.get(id);
    if (gen !== generation || snapshot.currentId !== id) return;
    currentRev = layout.rev;
    applyLayoutSections(layout.state);
    setSnapshot({
      layouts: snapshot.layouts.map((meta) =>
        meta.id === id
          ? { ...meta, rev: layout.rev, updatedAt: layout.updatedAt, name: layout.name }
          : meta,
      ),
    });
    toast.info(
      "Layout updated in another tab",
      "This layout changed elsewhere, so the latest version was loaded.",
    );
  } catch (err) {
    if (err instanceof LayoutApiError && err.status === 404) {
      await handleDeletedElsewhere(id, gen);
    }
  }
}

async function handleDeletedElsewhere(id: string, gen: number): Promise<void> {
  const scope = currentSyncScope();
  const remaining = snapshot.layouts.filter((meta) => meta.id !== id);
  wipeLayoutCache(scope, id);
  toast.warning(
    "Layout deleted",
    "That layout was deleted in another tab. Opening another layout.",
  );
  const next = pickLastOpened(remaining, scope);
  setSnapshot({ layouts: remaining, used: remaining.length });
  if (next) {
    try {
      const { layout } = await layoutsApi.get(next.id);
      if (gen !== generation) return;
      openLayout(layout, "replace");
      return;
    } catch {
      /* fall through to recreate */
    }
  }
  // Nothing left: recreate a default from what's on screen so the
  // chart keeps a home (never a crash/retry loop against the dead ID).
  try {
    const { layout } = await layoutsApi.create({
      name: DEFAULT_LAYOUT_NAME,
      state: readLayoutSections(),
    });
    if (gen !== generation) return;
    setSnapshot({ layouts: [layout], used: 1 });
    openLayout(layout, "replace");
  } catch {
    if (gen === generation) enterFallback();
  }
}

// ── Create / duplicate / rename / delete / copy link ───────────────────

function limitError(err: unknown): { ok: false; error: string } | null {
  if (!(err instanceof LayoutApiError) || err.status !== 403) return null;
  setSnapshot({
    limit: err.limit ?? snapshot.limit,
    used: err.used ?? snapshot.used,
    tier: err.tier ?? snapshot.tier,
  });
  const limit = err.limit ?? snapshot.limit;
  return {
    ok: false,
    error:
      limit != null
        ? `Your plan allows ${limit} layouts. Delete one or upgrade to add more.`
        : err.message,
  };
}

export async function createLayout(
  name?: string,
): Promise<{ ok: boolean; error?: string }> {
  if (snapshot.status !== "ready") {
    return { ok: false, error: "Layouts are not available right now." };
  }
  const gen = generation;
  await flushSave();
  try {
    // New layout starts from what's on screen (TV behaviour), then
    // diverges independently.
    const { layout } = await layoutsApi.create({
      name: name?.trim() || "New layout",
      state: readLayoutSections(),
    });
    if (gen !== generation) return { ok: true };
    setSnapshot({
      layouts: [...snapshot.layouts, layout],
      used: snapshot.layouts.length + 1,
    });
    openLayout(layout, "push");
    return { ok: true };
  } catch (err) {
    return limitError(err) ?? { ok: false, error: "Could not create the layout." };
  }
}

export async function duplicateLayout(
  id: string,
): Promise<{ ok: boolean; error?: string }> {
  if (snapshot.status !== "ready") {
    return { ok: false, error: "Layouts are not available right now." };
  }
  const gen = generation;
  await flushSave();
  try {
    const { layout } = await layoutsApi.create({ fromId: id });
    if (gen !== generation) return { ok: true };
    setSnapshot({
      layouts: [...snapshot.layouts, layout],
      used: snapshot.layouts.length + 1,
    });
    openLayout(layout, "push");
    return { ok: true };
  } catch (err) {
    return limitError(err) ?? { ok: false, error: "Could not duplicate the layout." };
  }
}

export async function renameLayout(id: string, name: string): Promise<void> {
  const clean = name.trim();
  if (!clean) return;
  try {
    const { layout } = await layoutsApi.rename(id, clean);
    setSnapshot({
      layouts: snapshot.layouts.map((meta) => (meta.id === id ? layout : meta)),
    });
  } catch {
    toast.error("Rename failed", "The layout name could not be saved.");
  }
}

export async function deleteLayout(id: string): Promise<void> {
  if (snapshot.status !== "ready") return;
  const gen = generation;
  const wasCurrent = id === snapshot.currentId;
  try {
    await layoutsApi.remove(id);
  } catch (err) {
    if (!(err instanceof LayoutApiError && err.status === 404)) {
      toast.error("Delete failed", "The layout could not be deleted.");
      return;
    }
    // Already gone server-side: treat as deleted.
  }
  if (gen !== generation) return;
  const scope = currentSyncScope();
  wipeLayoutCache(scope, id);
  const remaining = snapshot.layouts.filter((meta) => meta.id !== id);
  setSnapshot({ layouts: remaining, used: remaining.length });
  if (!wasCurrent) return;
  // Deleted the open layout: move to last-opened remaining, or
  // recreate a default from the current screen if none remain.
  dirty = false;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const next = pickLastOpened(remaining, scope);
  if (next) {
    try {
      const { layout } = await layoutsApi.get(next.id);
      if (gen !== generation) return;
      openLayout(layout, "replace");
      return;
    } catch {
      /* fall through to recreate */
    }
  }
  try {
    const { layout } = await layoutsApi.create({
      name: DEFAULT_LAYOUT_NAME,
      state: readLayoutSections(),
    });
    if (gen !== generation) return;
    setSnapshot({ layouts: [layout], used: 1 });
    openLayout(layout, "replace");
  } catch {
    if (gen === generation) enterFallback();
  }
}

export async function copyLink(id: string): Promise<void> {
  const url = `${window.location.origin}/chart/${id}`;
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    toast.error("Copy failed", url);
  }
}

// ── Init / migration / fallback ─────────────────────────────────────────

function enterFallback(): void {
  readyScope = null;
  setLayoutSyncScope(null);
  dirty = false;
  setSnapshot({ status: "fallback", layouts: [], currentId: null, limit: null, used: 0, tier: null });
  // Singleton behaviour has no ID: /chart stays bare.
  setUrl(null, "replace");
}

function enterAnon(): void {
  readyScope = null;
  setLayoutSyncScope(null);
  dirty = false;
  setSnapshot({ status: "anon", layouts: [], currentId: null, limit: null, used: 0, tier: null });
  setUrl(null, "replace");
}

function isValidList(value: unknown): value is {
  layouts: LayoutMeta[];
  limit: number;
  used: number;
  tier: string;
} {
  if (value == null || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    Array.isArray(v.layouts) &&
    v.layouts.every(
      (meta) =>
        meta != null &&
        typeof meta === "object" &&
        typeof (meta as LayoutMeta).id === "string",
    )
  );
}

/**
 * Resolve the open layout for the current scope. Called from Root on
 * mount and again on every auth change. Awaits the singleton bootstrap
 * first so migration reads account-synced values (server copy first,
 * scoped cache, legacy — the precedence bootstrap already applied).
 */
export async function initLayouts(): Promise<void> {
  installListeners();
  const scope = currentSyncScope();
  // Same user already resolved (token-refresh / profile auth events
  // re-fire): keep the open layout, do not re-run migration/list.
  if (snapshot.status === "ready" && readyScope === scope) return;
  // Root mount + session-restore auth event race: one init per scope,
  // so migration can never create two first layouts.
  if (initInFlight != null && initInFlight.scope === scope) {
    return initInFlight.promise;
  }
  const promise = runInit(scope);
  initInFlight = { scope, promise };
  try {
    await promise;
  } finally {
    if (initInFlight?.promise === promise) initInFlight = null;
  }
}

async function runInit(scope: string): Promise<void> {
  const gen = ++generation;
  if (scope === "anon") {
    enterAnon();
    return;
  }
  setSnapshot({ status: "loading", layouts: [], currentId: null });
  await bootstrapUserSync();
  if (gen !== generation || currentSyncScope() !== scope) return;

  let list;
  try {
    list = await layoutsApi.list();
  } catch {
    // Old hub (404), demo adapter, or network: singleton fallback.
    if (gen === generation) enterFallback();
    return;
  }
  if (gen !== generation) return;
  if (!isValidList(list)) {
    enterFallback();
    return;
  }
  setSnapshot({
    layouts: list.layouts,
    limit: typeof list.limit === "number" ? list.limit : null,
    used: typeof list.used === "number" ? list.used : list.layouts.length,
    tier: list.tier ?? null,
  });

  // Migration: first authenticated load with no layouts yet. Create
  // layout #1 from the current singleton state. The old singleton
  // keys are left untouched (rollback copy, no dual-write from here).
  if (list.layouts.length === 0) {
    try {
      const { layout } = await layoutsApi.create({
        name: DEFAULT_LAYOUT_NAME,
        state: readLayoutSections(),
      });
      if (gen !== generation) return;
      setSnapshot({ layouts: [layout], used: 1 });
      openLayout(layout, "replace");
    } catch {
      if (gen === generation) enterFallback();
    }
    return;
  }

  const urlId =
    typeof window !== "undefined" ? parseLayoutId(window.location.pathname) : null;
  const urlMeta = urlId != null ? list.layouts.find((meta) => meta.id === urlId) : undefined;
  const target = urlMeta ?? pickLastOpened(list.layouts, scope);
  if (!target) {
    enterFallback();
    return;
  }
  try {
    const { layout } = await layoutsApi.get(target.id);
    if (gen !== generation) return;
    openLayout(layout, "replace");
    if (urlId != null && urlMeta == null) {
      // Unknown or someone else's ID: same quiet path either way.
      toast.info("Layout not found", "Opened your last layout instead.");
    }
  } catch (err) {
    if (gen !== generation) return;
    if (err instanceof LayoutApiError && err.status === 404) {
      // Vanished between list and get: drop it and open the next best.
      const remaining = list.layouts.filter((meta) => meta.id !== target.id);
      setSnapshot({ layouts: remaining, used: remaining.length });
      const next = pickLastOpened(remaining, scope);
      if (next) {
        try {
          const { layout } = await layoutsApi.get(next.id);
          if (gen !== generation) return;
          openLayout(layout, "replace");
          toast.info("Layout not found", "Opened your last layout instead.");
          return;
        } catch {
          /* fall through */
        }
      }
    }
    enterFallback();
  }
}

function installListeners(): void {
  if (listenersInstalled || typeof window === "undefined") return;
  listenersInstalled = true;
  window.addEventListener("kandl-auth-changed", () => {
    void initLayouts();
  });
  window.addEventListener("popstate", () => {
    if (snapshot.status !== "ready") return;
    if (!isChartPath(window.location.pathname)) return;
    const id = parseLayoutId(window.location.pathname);
    if (id == null) {
      // Bare /chart (or malformed): keep the open layout, correct URL.
      setUrl(snapshot.currentId, "replace");
      return;
    }
    if (id === snapshot.currentId) return;
    if (snapshot.layouts.some((meta) => meta.id === id)) {
      // Back/Forward: URL already points at the target; no new entry.
      void switchLayoutInternal(id, "none");
    } else {
      toast.info("Layout not found", "Opened your last layout instead.");
      setUrl(snapshot.currentId, "replace");
    }
  });
}
