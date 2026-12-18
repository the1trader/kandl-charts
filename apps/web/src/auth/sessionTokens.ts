import { safeStorage } from "../lib/safe-storage.ts";

/**
 * Access + refresh token storage and silent refresh.
 *
 * Access token: 45 min, in `kandl_session_token` (same key as the legacy
 * 30-day session token, so every existing reader keeps working).
 * Refresh token: rotating, 30-day family, in `kandl_refresh_token`.
 *
 * Multi-tab safety, two layers:
 * 1. Web Locks (`navigator.locks`) serialize refresh across tabs where
 *    available; a tab that waited re-reads storage and adopts the
 *    winner's tokens instead of refreshing again.
 * 2. The hub grants a short grace window for a just-rotated token, so
 *    browsers without Web Locks still cannot false-trigger theft
 *    revocation when two tabs refresh concurrently.
 *
 * Legacy devices (30-day token, no refresh token) migrate on first
 * refresh call: the hub exchanges the legacy token for a family. If
 * that fails (old hub, network), the legacy token is kept untouched.
 */

export const SESSION_TOKEN_KEY = "kandl_session_token";
export const REFRESH_TOKEN_KEY = "kandl_refresh_token";
export const SESSION_EXPIRY_KEY = "kandl_session_expiry";

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  refreshExpiresAt: number;
}

interface StoredExpiry {
  accessExpiresAt?: number;
  refreshExpiresAt?: number;
}

export function getAccessToken(): string {
  return safeStorage.getItem(SESSION_TOKEN_KEY)?.trim() ?? "";
}

export function getRefreshToken(): string {
  return safeStorage.getItem(REFRESH_TOKEN_KEY)?.trim() ?? "";
}

export function getSessionExpiry(): Required<StoredExpiry> {
  const raw = safeStorage.getJSON<StoredExpiry>(SESSION_EXPIRY_KEY, {});
  return {
    accessExpiresAt: Number(raw.accessExpiresAt) || 0,
    refreshExpiresAt: Number(raw.refreshExpiresAt) || 0,
  };
}

export function storeSessionTokens(tokens: Partial<SessionTokens> & { accessToken: string }): void {
  safeStorage.setItem(SESSION_TOKEN_KEY, tokens.accessToken);
  if (tokens.refreshToken) safeStorage.setItem(REFRESH_TOKEN_KEY, tokens.refreshToken);
  const prev = getSessionExpiry();
  safeStorage.setJSON(SESSION_EXPIRY_KEY, {
    accessExpiresAt: tokens.accessExpiresAt ?? prev.accessExpiresAt,
    refreshExpiresAt: tokens.refreshExpiresAt ?? prev.refreshExpiresAt,
  });
}

export function clearSessionTokens(): void {
  safeStorage.removeItem(SESSION_TOKEN_KEY);
  safeStorage.removeItem(REFRESH_TOKEN_KEY);
  safeStorage.removeItem(SESSION_EXPIRY_KEY);
}

function hubBaseUrl(): string {
  // Mirrors adapter/kandl-hub getHubBaseUrl without importing it
  // (adapter imports this module for 401-retry; avoid the cycle).
  const stored = safeStorage.getItem("kandl_hub_url")?.trim();
  if (stored) return stored.replace(/\/+$/, "");
  const configured = import.meta.env.VITE_HUB_URL?.trim();
  return configured ? configured.replace(/\/+$/, "") : "";
}

let refreshInFlight: Promise<boolean> | null = null;

/**
 * Refresh once, deduped in-tab and lock-serialized across tabs.
 * `staleAccessToken`: the token that just got a 401 — if storage now
 * holds a different access token, another tab already refreshed.
 * Returns true when a usable access token is in storage afterwards.
 * Never throws; network failure keeps existing tokens for retry.
 */
export function refreshSessionTokens(staleAccessToken?: string): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
      if (locks?.request) {
        return await locks.request("kandl-auth-refresh", () => doRefresh(staleAccessToken));
      }
      return await doRefresh(staleAccessToken);
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

async function doRefresh(staleAccessToken?: string): Promise<boolean> {
  const currentAccess = getAccessToken();
  const refreshToken = getRefreshToken();
  // Another tab already rotated while we waited for the lock.
  if (staleAccessToken && currentAccess && currentAccess !== staleAccessToken) return true;
  const { accessExpiresAt } = getSessionExpiry();
  if (!staleAccessToken && refreshToken && accessExpiresAt > Date.now() + 120_000) {
    return true; // still fresh; scheduled refresh fired early / other tab won
  }
  // Legacy migration: no refresh token yet, exchange the legacy token.
  const credential = refreshToken || currentAccess;
  if (!credential) return false;

  let res: Response;
  try {
    res = await fetch(`${hubBaseUrl()}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: credential }),
    });
  } catch {
    return false; // hub unreachable: keep tokens, retry later
  }
  if (!res.ok) {
    if (res.status === 401 && refreshToken) {
      // Refresh token dead (expired / revoked / reuse): session over.
      // Legacy migration failure keeps the legacy token instead.
      clearSessionTokens();
    }
    return false;
  }
  const body = (await res.json().catch(() => null)) as {
    token?: string;
    accessToken?: string;
    refreshToken?: string;
    accessExpiresAt?: number;
    expiresAt?: number;
    refreshExpiresAt?: number;
    user?: unknown;
  } | null;
  const accessToken = body?.accessToken ?? body?.token;
  if (!body || !accessToken || !body.refreshToken) return false;
  storeSessionTokens({
    accessToken,
    refreshToken: body.refreshToken,
    accessExpiresAt: body.accessExpiresAt ?? body.expiresAt ?? 0,
    refreshExpiresAt: body.refreshExpiresAt ?? 0,
  });
  if (body.user) safeStorage.setJSON("kandl_session_user", body.user);
  return true;
}
