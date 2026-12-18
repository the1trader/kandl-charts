import { getHubBaseUrl } from "../adapter/kandl-hub.ts";
import { safeStorage } from "../lib/safe-storage.ts";
import { getAccessToken, getRefreshToken, refreshSessionTokens } from "./sessionTokens.ts";

/**
 * Client for the hub account API (apps/hub/src/services/auth.ts).
 *
 * Accounts live on the Kandl hub. When no hub is reachable (e.g. the
 * static Vercel preview running on demo data) every call fails with
 * `hubUnavailable: true` so the UI can say so plainly — the client never
 * fabricates a local-only account.
 */

export interface AuthUser {
  id: string;
  email: string;
  username?: string | null;
  emailVerified?: boolean;
  name: string;
  firstName: string | null;
  lastName: string | null;
  roles: string[];
  status: string;
  createdAt: string;
}

export interface AuthSession {
  token: string;
  accessToken?: string;
  expiresAt: number;
  accessExpiresAt?: number;
  refreshToken?: string;
  refreshExpiresAt?: number;
  user: AuthUser;
  emailVerificationRequired?: boolean;
}

/** Register may or may not sign the user in: with email confirmation
 *  required (hub flag on) the hub withholds the session — and the user
 *  record, enumeration-safe — until the link is clicked. Flag off
 *  (default): auto-verified, session + user returned immediately. */
export interface RegisterResult {
  user?: AuthUser;
  token?: string;
  sessionToken?: string;
  accessToken?: string;
  refreshToken?: string;
  refreshExpiresAt?: number;
  accessExpiresAt?: number;
  expiresAt?: number;
  emailVerificationRequired?: boolean;
  mailerConfigured?: boolean;
}

export interface OkResult {
  ok?: boolean;
  user?: AuthUser;
  /** Verify-email only: link was already redeemed and email is confirmed. */
  alreadyVerified?: boolean;
  emailVerificationRequired?: boolean;
  mailerConfigured?: boolean;
  [key: string]: unknown;
}

export interface MeResponse {
  user: AuthUser | null;
  identity: string;
  via: "access-token" | "session" | "loopback" | "open-access";
  isAdmin?: boolean;
  expiresAt?: number;
  emailVerificationRequired?: boolean;
}

export interface CreatedInvite {
  id: string;
  code: string;
  link: string;
  email: string | null;
  note: string;
  expiresAt: number;
}

export interface InviteMetadata {
  id: string;
  email: string | null;
  note: string;
  createdBy: string;
  createdAt: number;
  expiresAt: number;
  usedAt: number | null;
  usedBy: string | null;
  revokedAt: number | null;
  status: "active" | "used" | "revoked" | "expired";
}

export interface AllowlistEntry {
  email: string;
  note: string;
  addedBy: string;
  createdAt: number;
}

export const HUB_UNAVAILABLE_MESSAGE =
  "Accounts need a connection to the Kandl hub, which isn't reachable right now. " +
  "You can keep watching the chart for free — sign-up will work once the hub is connected.";

export class AuthApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public hubUnavailable = false,
  ) {
    super(message);
    this.name = "AuthApiError";
  }
}

const REQUEST_TIMEOUT_MS = 10_000;

async function authFetch<T>(path: string, init?: RequestInit, retried = false): Promise<T> {
  const base = getHubBaseUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { ...init, signal: controller.signal });
  } catch {
    // Network failure / timeout / CORS: no hub answered at all.
    throw new AuthApiError(0, "HUB_UNAVAILABLE", HUB_UNAVAILABLE_MESSAGE, true);
  } finally {
    clearTimeout(timer);
  }

  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    // Access token expired mid-flight: silent refresh, retry exactly once.
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const sentAuth = headers.Authorization ?? "";
    if (
      res.status === 401 &&
      !retried &&
      sentAuth.startsWith("Bearer ") &&
      path !== "/api/auth/refresh" &&
      path !== "/api/auth/logout" &&
      getRefreshToken()
    ) {
      const stale = sentAuth.slice(7).trim();
      if (await refreshSessionTokens(stale)) {
        return authFetch<T>(
          path,
          { ...init, headers: { ...headers, Authorization: `Bearer ${getAccessToken()}` } },
          true,
        );
      }
    }
    const err = (body ?? {}) as { error?: string; code?: string };
    // Static hosting (Vercel preview) answers /api/auth/* with an HTML
    // 404/405 — that is "no hub here", not a credentials problem.
    if (!err.code && (res.status === 404 || res.status === 405 || res.status === 501)) {
      throw new AuthApiError(res.status, "HUB_UNAVAILABLE", HUB_UNAVAILABLE_MESSAGE, true);
    }
    throw new AuthApiError(
      res.status,
      err.code || "AUTH_FAILED",
      err.error || "Something went wrong. Please try again.",
    );
  }
  if (body == null || typeof body !== "object") {
    throw new AuthApiError(res.status, "HUB_UNAVAILABLE", HUB_UNAVAILABLE_MESSAGE, true);
  }
  return body as T;
}

function jsonPost(body: unknown, token?: string): RequestInit {
  return {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  };
}

/** Stored owner access token (`?token=` link), if this device has one.
 *  Read-only peek: the adapter owns writing/stripping it. */
export function getStoredAccessToken(): string {
  return safeStorage.getItem("kandl_access_token")?.trim() ?? "";
}

function jsonPatch(body: unknown, token?: string): RequestInit {
  return {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  };
}

export const authClient = {
  register(input: {
    email: string;
    password: string;
    username?: string;
    name?: string;
    inviteCode?: string;
  }): Promise<RegisterResult> {
    return authFetch<RegisterResult>("/api/auth/register", jsonPost(input));
  },

  verifyEmail(token: string): Promise<OkResult> {
    return authFetch<OkResult>("/api/auth/verify-email", jsonPost({ token }));
  },

  resendConfirmation(email: string): Promise<OkResult> {
    return authFetch<OkResult>("/api/auth/resend-confirmation", jsonPost({ email }));
  },

  forgotPassword(email: string): Promise<OkResult> {
    return authFetch<OkResult>("/api/auth/forgot-password", jsonPost({ email }));
  },

  resetPassword(token: string, newPassword: string): Promise<OkResult> {
    return authFetch<OkResult>("/api/auth/reset-password", jsonPost({ token, newPassword }));
  },

  changePassword(token: string, currentPassword: string, newPassword: string): Promise<OkResult> {
    return authFetch<OkResult>(
      "/api/auth/change-password",
      jsonPost({ currentPassword, newPassword }, token),
    );
  },

  changeEmail(token: string, newEmail: string, password: string): Promise<OkResult> {
    return authFetch<OkResult>("/api/auth/change-email", jsonPost({ newEmail, password }, token));
  },

  getProfile(token: string): Promise<{ user: AuthUser }> {
    return authFetch<{ user: AuthUser }>("/api/auth/profile", {
      headers: { Authorization: `Bearer ${token}` },
    });
  },

  updateProfile(
    token: string,
    input: { username?: string; name?: string },
  ): Promise<{ user: AuthUser }> {
    return authFetch<{ user: AuthUser }>("/api/auth/profile", jsonPatch(input, token));
  },

  login(input: { email: string; password: string }): Promise<AuthSession> {
    return authFetch<AuthSession>("/api/auth/login", jsonPost(input));
  },

  /** Who am I? Works with a session token, an owner access token, or
   *  loopback-owner trust (no token). 401 = anonymous. */
  me(token?: string): Promise<MeResponse> {
    const bearer = token || getStoredAccessToken();
    return authFetch<MeResponse>("/api/auth/me", {
      headers: bearer ? { Authorization: `Bearer ${bearer}` } : {},
    });
  },

  // ── Admin invites (session must be an ADMIN_USERS account) ──

  createInvite(
    token: string,
    input: { email?: string; note?: string; expiresDays?: number },
  ): Promise<CreatedInvite> {
    return authFetch<CreatedInvite>("/api/admin/invites", jsonPost(input, token));
  },

  listInvites(token: string): Promise<{ invites: InviteMetadata[] }> {
    return authFetch<{ invites: InviteMetadata[] }>("/api/admin/invites", {
      headers: { Authorization: `Bearer ${token}` },
    });
  },

  revokeInvite(token: string, id: string): Promise<OkResult> {
    return authFetch<OkResult>(`/api/admin/invites/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
  },

  addAllowlist(
    token: string,
    input: { email: string; note?: string },
  ): Promise<{ ok: boolean; entry: AllowlistEntry }> {
    return authFetch<{ ok: boolean; entry: AllowlistEntry }>(
      "/api/admin/allowlist",
      jsonPost(input, token),
    );
  },

  listAllowlist(token: string): Promise<{ allowlist: AllowlistEntry[] }> {
    return authFetch<{ allowlist: AllowlistEntry[] }>("/api/admin/allowlist", {
      headers: { Authorization: `Bearer ${token}` },
    });
  },

  removeAllowlist(token: string, email: string): Promise<OkResult> {
    return authFetch<OkResult>(`/api/admin/allowlist/${encodeURIComponent(email)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
  },

  refresh(refreshToken: string): Promise<AuthSession> {
    return authFetch<AuthSession>("/api/auth/refresh", jsonPost({ refreshToken }));
  },

  async logout(token: string, refreshToken?: string): Promise<void> {
    await authFetch<{ ok: boolean }>(
      "/api/auth/logout",
      jsonPost(refreshToken ? { refreshToken } : {}, token),
    );
  },
};
