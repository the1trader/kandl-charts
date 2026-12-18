import { create } from "zustand";
import { safeStorage } from "../lib/safe-storage.ts";
import {
  AuthApiError,
  authClient,
  getStoredAccessToken,
  type AuthSession,
  type AuthUser,
} from "./authClient.ts";
import {
  clearSessionTokens,
  getAccessToken,
  getRefreshToken,
  getSessionExpiry,
  refreshSessionTokens,
  storeSessionTokens,
} from "./sessionTokens.ts";

export { REFRESH_TOKEN_KEY, SESSION_TOKEN_KEY } from "./sessionTokens.ts";

/**
 * Account state for sign-up gating.
 *
 * - `authenticated`: signed-up account session (hub-issued token).
 * - `owner`: existing ACCESS_TOKENS / loopback-owner path — never gated.
 * - `anonymous`: free watching only; gated actions open the dialog.
 * - `unknown`: restore probe still in flight (only before first settle).
 *
 * The session token persists in localStorage (`kandl_session_token`),
 * separate from the owner access token (`kandl_access_token`) so logging
 * out of an account can never clobber the owner's device link.
 */

export const SESSION_USER_KEY = "kandl_session_user";
export const AUTH_CHANGED_EVENT = "kandl-auth-changed";

export type AuthStatus = "unknown" | "anonymous" | "authenticated" | "owner";

export interface RegisterOutcome {
  user: AuthUser | null;
  signedIn: boolean;
  emailVerificationRequired: boolean;
  mailerConfigured: boolean;
}

export interface AuthStoreState {
  status: AuthStatus;
  user: AuthUser | null;
  /** Hub identity for owner/access-token sessions (e.g. "owner"). */
  identity: string | null;
  /** null = not probed yet; false = no hub reachable (demo fallback). */
  hubAvailable: boolean | null;
  /** Hub EMAIL_VERIFICATION_REQUIRED. Defaults true (pre-flag hubs);
   *  false hides confirm-email UI (banner, profile resend). */
  emailVerificationRequired: boolean;
  restore: () => Promise<void>;
  /** Silent refresh (scheduled / 401 / tab wake). No status flicker. */
  refreshSession: () => Promise<boolean>;
  register: (input: {
    email: string;
    inviteCode?: string;
    password: string;
    username?: string;
    name?: string;
  }) => Promise<RegisterOutcome>;
  login: (input: { email: string; password: string }) => Promise<AuthUser>;
  logout: () => Promise<void>;
  /** Merge a fresh user record (profile edit, email change, verify). */
  applyUser: (user: AuthUser) => void;
  refreshProfile: () => Promise<void>;
}

export function getSessionToken(): string {
  return getAccessToken();
}

export function isAuthedStatus(status: AuthStatus): boolean {
  return status === "authenticated" || status === "owner";
}

function emitAuthChanged(status: AuthStatus, user: AuthUser | null): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AUTH_CHANGED_EVENT, { detail: { status, user } }));
  }
}

function initialState(): Pick<
  AuthStoreState,
  "status" | "user" | "identity" | "hubAvailable" | "emailVerificationRequired"
> {
  // Always start "unknown" until /api/auth/me verifies credentials with the Hub.
  // Never trust localStorage tokens optimistically — prevents Chrome DevTools
  // localStorage tampering from bypassing AuthGate before server verification.
  return { status: "unknown", user: null, identity: null, hubAvailable: null, emailVerificationRequired: true };
}

let restoreInFlight: Promise<void> | null = null;
/** Bumped on every local user update so a slow profile refresh cannot
 *  overwrite a fresher edit (e.g. username just saved). */
let userGeneration = 0;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
/** Refresh this long before access expiry. */
const REFRESH_LEAD_MS = 5 * 60 * 1000;

function scheduleSilentRefresh(run: () => void): void {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;
  if (!getRefreshToken()) return;
  const { accessExpiresAt, refreshExpiresAt } = getSessionExpiry();
  if (!accessExpiresAt) return;
  const delay = accessExpiresAt - REFRESH_LEAD_MS - Date.now();
  if (refreshExpiresAt && refreshExpiresAt <= Date.now()) return;
  // Clamp: overdue -> soon (not instantly, avoids a hot loop on failure);
  // setTimeout ceiling ~24.8 days, access TTL is 45 min so never near it.
  refreshTimer = setTimeout(run, Math.min(Math.max(delay, 5_000), 60 * 60 * 1000));
}

export const useKandlAuthStore = create<AuthStoreState>((set, get) => {
  const applyAnonymous = (hubAvailable: boolean) => {
    set({ status: "anonymous", user: null, identity: null, hubAvailable });
    emitAuthChanged("anonymous", null);
  };

  const applySession = (session: AuthSession | { token: string; user: AuthUser }) => {
    storeSessionTokens({
      accessToken: session.token,
      refreshToken: "refreshToken" in session ? session.refreshToken : undefined,
      accessExpiresAt:
        "accessExpiresAt" in session ? session.accessExpiresAt ?? session.expiresAt : undefined,
      refreshExpiresAt: "refreshExpiresAt" in session ? session.refreshExpiresAt : undefined,
    });
    safeStorage.setJSON(SESSION_USER_KEY, session.user);
    set({ status: "authenticated", user: session.user, identity: session.user.id, hubAvailable: true });
    emitAuthChanged("authenticated", session.user);
    scheduleSilentRefresh(() => void get().refreshSession());
  };

  return {
    ...initialState(),

    restore: () => {
      if (restoreInFlight) return restoreInFlight;
      const generation = userGeneration;
      restoreInFlight = (async () => {
        // Expired access + live refresh: rotate silently first so the
        // probe below never flashes anonymous. Legacy token (no refresh
        // token stored) migrates to a family the same way; failure keeps
        // the legacy token and the probe decides.
        const { accessExpiresAt } = getSessionExpiry();
        if (getRefreshToken() && accessExpiresAt && accessExpiresAt <= Date.now() + 60_000) {
          await refreshSessionTokens();
        } else if (!getRefreshToken() && getSessionToken()) {
          await refreshSessionTokens();
        }
        const token = getSessionToken();
        try {
          const me = await authClient.me(token || undefined);
          if (typeof me.emailVerificationRequired === "boolean") {
            set({ emailVerificationRequired: me.emailVerificationRequired });
          }
          if (me.user) {
            if (generation === userGeneration) {
              safeStorage.setJSON(SESSION_USER_KEY, me.user);
              set({ user: me.user });
            }
            set({ status: "authenticated", identity: me.identity, hubAvailable: true });
            emitAuthChanged("authenticated", get().user);
            scheduleSilentRefresh(() => void get().refreshSession());
          } else {
            // Access-token / loopback owner: full access, no account.
            set({ status: "owner", user: null, identity: me.identity, hubAvailable: true });
            emitAuthChanged("owner", null);
          }
        } catch (err) {
          if (err instanceof AuthApiError && err.hubUnavailable) {
            // No hub (demo fallback): keep an optimistic cached session
            // visible, but record that accounts can't be created/verified.
            if (get().status === "authenticated" && get().user) {
              set({ hubAvailable: false });
            } else {
              applyAnonymous(false);
            }
          } else {
            // 401: session/access token expired, revoked, or tampered — clear and stay anonymous.
            if (token) {
              clearSessionTokens();
              safeStorage.removeItem(SESSION_USER_KEY);
            }
            if (getStoredAccessToken()) {
              safeStorage.removeItem("kandl_access_token");
            }
            applyAnonymous(true);
          }
        } finally {
          restoreInFlight = null;
        }
      })();
      return restoreInFlight;
    },

    register: async (input) => {
      const result = await authClient.register(input);
      const token = result.sessionToken ?? result.token ?? result.accessToken;
      const emailVerificationRequired = Boolean(result.emailVerificationRequired);
      set({ emailVerificationRequired });
      if (token && result.user) {
        applySession({
          token,
          user: result.user,
          expiresAt: result.expiresAt ?? 0,
          accessExpiresAt: result.accessExpiresAt ?? result.expiresAt,
          refreshToken: result.refreshToken,
          refreshExpiresAt: result.refreshExpiresAt,
        });
      }
      return {
        user: result.user ?? null,
        signedIn: Boolean(token && result.user),
        emailVerificationRequired,
        // Unknown counts as configured: only an explicit false means the
        // hub cannot send mail, and the UI must not claim "email sent".
        mailerConfigured: result.mailerConfigured !== false,
      };
    },

    applyUser: (user) => {
      userGeneration += 1;
      safeStorage.setJSON(SESSION_USER_KEY, user);
      set({ user, identity: user.id });
      emitAuthChanged(get().status, user);
    },

    refreshProfile: async () => {
      const token = getSessionToken();
      if (!token) return;
      const generation = userGeneration;
      try {
        const { user } = await authClient.getProfile(token);
        if (user && generation === userGeneration) get().applyUser(user);
      } catch {
        // Profile endpoint optional during rollout; /me already covers us.
      }
    },

    login: async (input) => {
      const session = await authClient.login(input);
      if (typeof session.emailVerificationRequired === "boolean") {
        set({ emailVerificationRequired: session.emailVerificationRequired });
      }
      applySession(session);
      return session.user;
    },

    refreshSession: async () => {
      const ok = await refreshSessionTokens();
      if (ok) {
        scheduleSilentRefresh(() => void get().refreshSession());
      } else if (!getRefreshToken() && get().status === "authenticated") {
        // Refresh token dead and cleared: session is over. One clean
        // transition to anonymous, no flicker loop.
        safeStorage.removeItem(SESSION_USER_KEY);
        applyAnonymous(true);
      }
      return ok;
    },

    logout: async () => {
      const token = getSessionToken();
      const refreshToken = getRefreshToken();
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = null;
      clearSessionTokens();
      safeStorage.removeItem(SESSION_USER_KEY);
      if (token || refreshToken) {
        // Revokes the whole family hub-side. Best effort: local
        // sign-out must not hang on a dead hub.
        await authClient.logout(token, refreshToken || undefined).catch(() => undefined);
      }
      applyAnonymous(get().hubAvailable ?? true);
    },
  };
});

// Cross-tab sync: another tab refreshed (adopt silently, reschedule),
// logged in, or logged out (follow it). Storage events only fire in
// OTHER tabs, so this cannot loop with our own writes.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== "kandl_session_token" && event.key !== "kandl_refresh_token") return;
    const state = useKandlAuthStore.getState();
    if (!getAccessToken() && !getRefreshToken()) {
      if (state.status === "authenticated") {
        safeStorage.removeItem(SESSION_USER_KEY);
        useKandlAuthStore.setState({ status: "anonymous", user: null, identity: null });
        emitAuthChanged("anonymous", null);
      }
      return;
    }
    if (state.status === "authenticated") {
      scheduleSilentRefresh(() => void state.refreshSession());
    } else if (state.status === "anonymous") {
      void state.restore();
    }
  });
  // Tab wake after sleep: access may have expired while timers slept.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    const state = useKandlAuthStore.getState();
    if (state.status !== "authenticated" || !getRefreshToken()) return;
    const { accessExpiresAt } = getSessionExpiry();
    if (accessExpiresAt && accessExpiresAt <= Date.now() + REFRESH_LEAD_MS) {
      void state.refreshSession();
    }
  });
}

/** Non-hook accessor for event handlers outside React. */
export function getAuthState(): AuthStoreState {
  return useKandlAuthStore.getState();
}
