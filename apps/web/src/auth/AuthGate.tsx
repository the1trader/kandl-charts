/* eslint-disable react-refresh/only-export-components -- provider + hook + event helper are one gate API */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AuthDialog } from "./AuthDialog.tsx";
import type { AuthUser } from "./authClient.ts";
import { isAuthedStatus, useKandlAuthStore, type AuthStatus } from "./authStore.ts";
import type { AuthMode } from "./validation.ts";

/**
 * Sign-up gating: watching is free, doing requires an account.
 *
 * Wrap the app once in <AuthGateProvider>, then gate any customization
 * action with requireAuth(label, action):
 *
 *   const { requireAuth } = useAuthGate();
 *   onClick={() => requireAuth("Sign up to draw on the chart", () => setTool(t))}
 *
 * Authed (account or owner access token): the action runs immediately.
 * Anonymous: the sign-up dialog opens with the label as its reason, and
 * the action resumes automatically after sign-up/login — no reload, the
 * tool the user reached for is simply active. Cancelling drops it.
 *
 * Non-React call sites can dispatch REQUIRE_AUTH_EVENT with { label } to
 * open the dialog (no pending-action resume on that path).
 */

export const REQUIRE_AUTH_EVENT = "kandl:require-auth";

export interface AuthGate {
  status: AuthStatus;
  isAuthed: boolean;
  user: AuthUser | null;
  hubAvailable: boolean | null;
  /** Run `onAllowed` now if authed; otherwise open sign-up and resume it
   *  after auth. Returns true when the action ran immediately. */
  requireAuth: (label: string, onAllowed: () => void) => boolean;
  /** Open the dialog directly (header "Sign up" / "Log in" buttons). */
  openAuth: (mode?: AuthMode, reason?: string) => void;
  logout: () => Promise<void>;
}

const AuthGateContext = createContext<AuthGate | null>(null);

interface DialogState {
  mode: AuthMode;
  reason?: string;
}

export function AuthGateProvider({
  children,
  enabled = true,
}: {
  children: ReactNode;
  /** False in demo-fallback (no hub, accounts impossible): gated actions run
   *  free as a local playground instead of dead-ending at sign-up. */
  enabled?: boolean;
}) {
  const status = useKandlAuthStore((s) => s.status);
  const user = useKandlAuthStore((s) => s.user);
  const hubAvailable = useKandlAuthStore((s) => s.hubAvailable);
  const restore = useKandlAuthStore((s) => s.restore);
  const logout = useKandlAuthStore((s) => s.logout);
  // Landing CTA deep link: /chart?auth=signup (or login) opens the dialog.
  const [dialog, setDialog] = useState<DialogState | null>(() => {
    if (typeof window === "undefined") return null;
    const auth = new URLSearchParams(window.location.search).get("auth");
    if (auth !== "signup" && auth !== "login") return null;
    if (isAuthedStatus(useKandlAuthStore.getState().status)) return null;
    return { mode: auth };
  });
  const pendingRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    void restore();
  }, [restore]);

  const openAuth = useCallback((mode: AuthMode = "signup", reason?: string) => {
    setDialog({ mode, reason });
  }, []);

  const requireAuth = useCallback(
    (label: string, onAllowed: () => void): boolean => {
      if (!enabled) {
        onAllowed();
        return true;
      }
      const current = useKandlAuthStore.getState();
      if (isAuthedStatus(current.status)) {
        onAllowed();
        return true;
      }
      if (current.status === "unknown") {
        // Restore probe still in flight (first paint): wait for it rather
        // than flashing sign-up at a signed-in user.
        void current.restore().then(() => {
          if (isAuthedStatus(useKandlAuthStore.getState().status)) {
            onAllowed();
          } else {
            pendingRef.current = onAllowed;
            setDialog({ mode: "signup", reason: label });
          }
        });
        return false;
      }
      pendingRef.current = onAllowed;
      setDialog({ mode: "signup", reason: label });
      return false;
    },
    [enabled],
  );

  // Strip ?auth= from the URL once consumed (dialog state seeded above).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has("auth")) return;
    params.delete("auth");
    const qs = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`,
    );
  }, []);

  useEffect(() => {
    const onRequireAuth = (e: Event) => {
      const detail = (e as CustomEvent<{ label?: string; mode?: AuthMode }>).detail;
      if (isAuthedStatus(useKandlAuthStore.getState().status)) return;
      setDialog({ mode: detail?.mode ?? "signup", reason: detail?.label });
    };
    window.addEventListener(REQUIRE_AUTH_EVENT, onRequireAuth);
    return () => window.removeEventListener(REQUIRE_AUTH_EVENT, onRequireAuth);
  }, []);

  const handleAuthenticated = useCallback(() => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    pending?.();
  }, []);

  const handleClose = useCallback(() => {
    pendingRef.current = null;
    setDialog(null);
  }, []);

  const value = useMemo<AuthGate>(
    () => ({
      status,
      isAuthed: isAuthedStatus(status),
      user,
      hubAvailable,
      requireAuth,
      openAuth,
      logout,
    }),
    [status, user, hubAvailable, requireAuth, openAuth, logout],
  );

  return (
    <AuthGateContext.Provider value={value}>
      {children}
      <AuthDialog
        open={dialog !== null}
        initialMode={dialog?.mode ?? "signup"}
        reason={dialog?.reason}
        onClose={handleClose}
        onAuthenticated={handleAuthenticated}
      />
    </AuthGateContext.Provider>
  );
}

export function useAuthGate(): AuthGate {
  const ctx = useContext(AuthGateContext);
  if (!ctx) {
    throw new Error("useAuthGate must be used inside <AuthGateProvider>");
  }
  return ctx;
}

/** Dispatch helper for non-React call sites (opens dialog, no resume). */
export function dispatchRequireAuth(label: string, mode: AuthMode = "signup"): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(REQUIRE_AUTH_EVENT, { detail: { label, mode } }));
  }
}
