import { getAdapter, hasAdapter } from "../adapter/registry.ts";
import { safeStorage } from "../lib/safe-storage.ts";

/**
 * User-sync engine core (Phase 1, docs/USER-SYNC.md).
 *
 * Principle: account is the source of truth, device is a cache. Every
 * local cache key is namespaced by sync scope (`kandl:u:<scope>:…`) so
 * one user's cached prefs/drawings can never leak into another user's
 * session on the same browser. Writes land in the scoped cache
 * immediately (local-first) and upload debounced through the adapter's
 * storage driver, which the hub keys by the authenticated user id.
 *
 * Scope transitions: on "kandl-auth-changed", if the new scope is
 * "anon" (logout) the previous scope's cache is wiped — private data
 * does not linger on a shared device. Switching directly between two
 * signed-in scopes keeps both caches (each is namespaced, neither can
 * be read by the other); only logout wipes.
 */

const SESSION_USER_KEY = "kandl_session_user";
const ACCESS_TOKEN_KEY = "kandl_access_token";
const UPLOAD_DEBOUNCE_MS = 800;

/** Who the local cache currently belongs to. */
export function currentSyncScope(): string {
  const raw = safeStorage.getItem(SESSION_USER_KEY);
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        parsed != null &&
        typeof parsed === "object" &&
        "id" in parsed &&
        typeof (parsed as { id: unknown }).id === "string" &&
        (parsed as { id: string }).id.trim() !== ""
      ) {
        return (parsed as { id: string }).id;
      }
    } catch {
      /* corrupt session user: fall through to owner/anon */
    }
  }
  if (safeStorage.getItem(ACCESS_TOKEN_KEY)) return "owner";
  return "anon";
}

/** Namespace a base cache key under the current scope. */
export function scopedStorageKey(base: string): string {
  return `kandl:u:${currentSyncScope()}:${base}`;
}

/**
 * Read a scoped cache value. If the scoped key is absent but a legacy
 * unscoped value exists (pre-sync builds), migrate it into the scoped
 * key once (copy, legacy left in place) and return it.
 */
export function readScoped(base: string): string | null {
  const scoped = safeStorage.getItem(scopedStorageKey(base));
  if (scoped != null) return scoped;
  // Copy-on-first-login: work done anonymously (watchlist edits, prefs)
  // lives under the anon scope; when an account scope has nothing yet,
  // adopt the anon value instead of silently resetting to defaults.
  // (Favorites never hit this because their toggle is auth-gated, which
  // made the watchlist look half-broken: stars survived, edits didn't.)
  if (currentSyncScope() !== "anon") {
    const anon = safeStorage.getItem(`kandl:u:anon:${base}`);
    if (anon != null) {
      safeStorage.setItem(scopedStorageKey(base), anon);
      return anon;
    }
  }
  const legacy = safeStorage.getItem(base);
  if (legacy != null) {
    safeStorage.setItem(scopedStorageKey(base), legacy);
    return legacy;
  }
  return null;
}

export function writeScoped(base: string, value: string): void {
  safeStorage.setItem(scopedStorageKey(base), value);
}

// ── Layout-scoped sections ──────────────────────────────────────────────
// When a layout is open (layouts/ store, status "ready"), the three
// layout-owned blobs (split-screen panes, chart prefs, indicator
// overrides) stop being singleton sync entities: their local caches are
// scoped per user AND layout (`kandl:u:<scope>:layout:<id>:<base>`) so
// two tabs on different layouts never share a cache, and dirty marks
// route to the layout store's debounced PUT instead of the singleton
// upload. With no layout open (anonymous / fallback / still loading)
// every helper below degrades to exactly the pre-layout behaviour.
//
// The owner scope is part of the registration: during an account switch
// the previous user's layout registration must not capture the new
// user's reads/writes before the layout store re-initialises, so the
// layout cache is only used while the current scope still matches.

/** Sync keys that become sections of the open layout's state. */
export const LAYOUT_SECTION_KEYS: ReadonlySet<string> = new Set([
  "layout:multi",
  "prefs:chart",
  "indicators:active",
]);

let activeLayout: { id: string; scope: string; onDirty: () => void } | null = null;

/** Register (or clear, with null) the open layout for section scoping. */
export function setLayoutSyncScope(
  layoutId: string | null,
  onDirty?: () => void,
): void {
  activeLayout =
    layoutId != null && onDirty
      ? { id: layoutId, scope: currentSyncScope(), onDirty }
      : null;
}

/** Open layout ID, only while it still belongs to the current scope. */
export function activeLayoutScopeId(): string | null {
  if (activeLayout == null) return null;
  return activeLayout.scope === currentSyncScope() ? activeLayout.id : null;
}

function layoutModeActive(): boolean {
  return activeLayoutScopeId() != null;
}

/** Cache key for one layout-owned blob: `kandl:u:<scope>:layout:<id>:<base>`. */
export function layoutCacheKey(scope: string, layoutId: string, base: string): string {
  return `kandl:u:${scope}:layout:${layoutId}:${base}`;
}

/**
 * Read a layout-owned blob. Layout open: that layout's cache only (no
 * legacy/singleton fallback — another layout's or the pre-migration
 * singleton value must never leak into this layout). Otherwise the
 * normal scoped read, legacy migration included.
 */
export function readSectionScoped(base: string): string | null {
  const layoutId = activeLayoutScopeId();
  if (layoutId != null) {
    return safeStorage.getItem(layoutCacheKey(currentSyncScope(), layoutId, base));
  }
  return readScoped(base);
}

export function writeSectionScoped(base: string, value: string): void {
  const layoutId = activeLayoutScopeId();
  if (layoutId != null) {
    safeStorage.setItem(layoutCacheKey(currentSyncScope(), layoutId, base), value);
    return;
  }
  writeScoped(base, value);
}

/** Drop every cached blob of one layout (after delete). */
export function wipeLayoutCache(scope: string, layoutId: string): void {
  const prefix = `kandl:u:${scope}:layout:${layoutId}:`;
  try {
    const store = window.localStorage;
    const doomed: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key != null && key.startsWith(prefix)) doomed.push(key);
    }
    for (const key of doomed) safeStorage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
}

/** Remove every cached key belonging to a scope. */
export function wipeScopedCache(scope: string): void {
  const prefix = `kandl:u:${scope}:`;
  try {
    const store = window.localStorage;
    const doomed: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key != null && key.startsWith(prefix)) doomed.push(key);
    }
    for (const key of doomed) safeStorage.removeItem(key);
  } catch {
    /* storage unavailable: nothing cached, nothing to wipe */
  }
}

export interface SyncEntity {
  /** Key in the hub's per-user KV store, e.g. "prefs:chart". */
  serverKey: string;
  /** Current local (scoped-cache) serialized value, or null if unset. */
  readLocal: () => string | null;
  /** Apply a downloaded server value to local state/cache. */
  applyRemote: (value: string) => void;
}

const entities = new Map<string, SyncEntity>();
const uploadTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function registerSyncEntity(entity: SyncEntity): void {
  entities.set(entity.serverKey, entity);
}

function adapterStorage() {
  if (!hasAdapter()) return null;
  return getAdapter().storage ?? null;
}

/**
 * Mark an entity changed locally; uploads after 800ms of quiet.
 * Anonymous scope is local-only — nothing uploads until sign-in,
 * when bootstrap's copy-on-first-login picks the local value up.
 */
/** Entities with a local change not yet confirmed uploaded. Bootstrap
 *  must not let the server snapshot overwrite these (server-wins race:
 *  edit → reload/auth event before the debounced upload lands → revert). */
const pendingDirty = new Set<string>();

export function markSyncDirty(serverKey: string): void {
  pendingDirty.add(serverKey);
  // Layout open: section changes dirty the layout document, not the
  // singleton entity (no dual-write after migration).
  if (LAYOUT_SECTION_KEYS.has(serverKey) && layoutModeActive()) {
    activeLayout?.onDirty();
    return;
  }
  const existing = uploadTimers.get(serverKey);
  if (existing) clearTimeout(existing);
  uploadTimers.set(
    serverKey,
    setTimeout(() => {
      uploadTimers.delete(serverKey);
      if (currentSyncScope() === "anon") return;
      // A layout opened while this upload was debouncing: the value now
      // lives in the layout document; never dual-write the singleton.
      if (LAYOUT_SECTION_KEYS.has(serverKey) && layoutModeActive()) return;
      const storage = adapterStorage();
      const entity = entities.get(serverKey);
      if (!storage || !entity) return;
      const value = entity.readLocal();
      if (value == null) return;
      try {
        void Promise.resolve(storage.set(serverKey, value))
          .then(() => pendingDirty.delete(serverKey))
          .catch(() => {
            /* hub unreachable: scoped cache still holds the value */
          });
      } catch {
        /* storage driver threw synchronously: cache still holds it */
      }
    }, UPLOAD_DEBOUNCE_MS),
  );
}

let lastScope: string | null = null;
let authListenerInstalled = false;

function installAuthListener(): void {
  if (authListenerInstalled || typeof window === "undefined") return;
  authListenerInstalled = true;
  lastScope = currentSyncScope();
  window.addEventListener("kandl-auth-changed", () => {
    const next = currentSyncScope();
    // Logout only: wipe the previous scope's private cache. Direct
    // account-to-account switches keep both namespaced caches.
    if (next === "anon" && lastScope != null && lastScope !== "anon") {
      wipeScopedCache(lastScope);
    }
    lastScope = next;
    void bootstrapUserSync();
  });
}

/**
 * Reconcile every registered entity with the account store.
 * Server value wins when present; when the server has nothing and a
 * local value exists, upload it (copy-on-first-login). Anonymous
 * scope does nothing. Safe to call repeatedly; also re-runs itself
 * on every "kandl-auth-changed" event.
 */
let bootstrapInFlight: { scope: string; promise: Promise<void> } | null = null;

export async function bootstrapUserSync(): Promise<void> {
  installAuthListener();
  lastScope = currentSyncScope();
  if (lastScope === "anon") return;
  // The layout store awaits bootstrap before migration; joining the
  // in-flight run (started by the auth listener) keeps ordering exact
  // instead of racing a second reconcile.
  if (bootstrapInFlight != null && bootstrapInFlight.scope === lastScope) {
    return bootstrapInFlight.promise;
  }
  const scope = lastScope;
  const promise = runBootstrap();
  bootstrapInFlight = { scope, promise };
  try {
    await promise;
  } finally {
    if (bootstrapInFlight?.promise === promise) bootstrapInFlight = null;
  }
}

async function runBootstrap(): Promise<void> {
  const storage = adapterStorage();
  if (!storage) return;
  await Promise.all(
    [...entities.values()]
      // Layout open: the three sections are owned by the layout
      // document; reconciling the old singletons would overwrite the
      // open layout's cache. Everything else syncs as before.
      .filter(
        (entity) => !(layoutModeActive() && LAYOUT_SECTION_KEYS.has(entity.serverKey)),
      )
      .map(async (entity) => {
        try {
          if (pendingDirty.has(entity.serverKey)) {
            // Local change not yet uploaded: local wins this round.
            const local = entity.readLocal();
            if (local != null) {
              await storage.set(entity.serverKey, local);
              pendingDirty.delete(entity.serverKey);
            }
            return;
          }
          const remote = await storage.get(entity.serverKey);
          if (remote != null) {
            entity.applyRemote(remote);
          } else {
            const local = entity.readLocal();
            if (local != null) await storage.set(entity.serverKey, local);
          }
        } catch {
          /* one entity failing must not block the rest */
        }
      }),
  );
}
