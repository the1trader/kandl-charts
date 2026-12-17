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
export function markSyncDirty(serverKey: string): void {
  const existing = uploadTimers.get(serverKey);
  if (existing) clearTimeout(existing);
  uploadTimers.set(
    serverKey,
    setTimeout(() => {
      uploadTimers.delete(serverKey);
      if (currentSyncScope() === "anon") return;
      const storage = adapterStorage();
      const entity = entities.get(serverKey);
      if (!storage || !entity) return;
      const value = entity.readLocal();
      if (value == null) return;
      try {
        void Promise.resolve(storage.set(serverKey, value)).catch(() => {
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
export async function bootstrapUserSync(): Promise<void> {
  installAuthListener();
  lastScope = currentSyncScope();
  if (lastScope === "anon") return;
  const storage = adapterStorage();
  if (!storage) return;
  await Promise.all(
    [...entities.values()].map(async (entity) => {
      try {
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
