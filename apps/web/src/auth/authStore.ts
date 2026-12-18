import { create } from "zustand";
import { safeStorage } from "../lib/safe-storage.ts";
import {
  AuthApiError,
  authClient,
  getStoredAccessToken,
  type AuthUser,
} from "./authClient.ts";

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

export const SESSION_TOKEN_KEY = "kandl_session_token";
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
  register: (input: {
    email: string;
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
  return safeStorage.getItem(SESSION_TOKEN_KEY)?.trim() ?? "";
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

export const useKandlAuthStore = create<AuthStoreState>((set, get) => {
  const applyAnonymous = (hubAvailable: boolean) => {
    set({ status: "anonymous", user: null, identity: null, hubAvailable });
    emitAuthChanged("anonymous", null);
  };

  const applySession = (token: string, user: AuthUser) => {
    safeStorage.setItem(SESSION_TOKEN_KEY, token);
    safeStorage.setJSON(SESSION_USER_KEY, user);
    set({ status: "authenticated", user, identity: user.id, hubAvailable: true });
    emitAuthChanged("authenticated", user);
  };

  return {
    ...initialState(),

    restore: () => {
      if (restoreInFlight) return restoreInFlight;
      const generation = userGeneration;
      restoreInFlight = (async () => {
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
              safeStorage.removeItem(SESSION_TOKEN_KEY);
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
        applySession(token, result.user);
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
      applySession(session.token, session.user);
      return session.user;
    },

    logout: async () => {
      const token = getSessionToken();
      safeStorage.removeItem(SESSION_TOKEN_KEY);
      safeStorage.removeItem(SESSION_USER_KEY);
      if (token) {
        // Best effort: local sign-out must not hang on a dead hub.
        await authClient.logout(token).catch(() => undefined);
      }
      applyAnonymous(get().hubAvailable ?? true);
    },
  };
});

/** Non-hook accessor for event handlers outside React. */
export function getAuthState(): AuthStoreState {
  return useKandlAuthStore.getState();
}
