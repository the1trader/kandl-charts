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
import { toast } from "../services/toast.ts";
import { AuthDialog } from "./AuthDialog.tsx";
import { authClient, type AuthUser } from "./authClient.ts";
import { OPEN_PROFILE_EVENT, ProfileDialog } from "./ProfileDialog.tsx";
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
  resetToken?: string;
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
  const emailVerificationRequired = useKandlAuthStore((s) => s.emailVerificationRequired);
  const restore = useKandlAuthStore((s) => s.restore);
  const logout = useKandlAuthStore((s) => s.logout);
  // Landing CTA deep link: /chart?auth=signup (or login) opens the dialog.
  const [dialog, setDialog] = useState<DialogState | null>(() => {
    if (typeof window === "undefined") return null;
    const params = new URLSearchParams(window.location.search);
    const reset = params.get("reset");
    if (reset) return { mode: "reset", resetToken: reset };
    const auth = params.get("auth");
    if (auth !== "signup" && auth !== "login") return null;
    if (isAuthedStatus(useKandlAuthStore.getState().status)) return null;
    return { mode: auth };
  });
  const [profileOpen, setProfileOpen] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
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

  // Consume ?auth= / ?reset= / ?verify= deep links, then strip them so
  // tokens never linger in the URL bar or get shared by copy-paste.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const verifyToken = params.get("verify");
    if (!params.has("auth") && !params.has("reset") && !verifyToken) return;
    params.delete("auth");
    params.delete("reset");
    params.delete("verify");
    const qs = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`,
    );
    if (verifyToken) {
      void authClient
        .verifyEmail(verifyToken)
        .then(async (res) => {
          if (res.user) useKandlAuthStore.getState().applyUser(res.user);
          else await useKandlAuthStore.getState().restore();
          toast.success("Email verified", "Your Kandl account email is confirmed.");
        })
        .catch(() => {
          toast.error(
            "Verification failed",
            "That confirmation link is invalid or expired. Resend it from your profile.",
          );
        });
    }
  }, []);

  useEffect(() => {
    const onOpenProfile = () => {
      if (useKandlAuthStore.getState().status === "authenticated") setProfileOpen(true);
    };
    window.addEventListener(OPEN_PROFILE_EVENT, onOpenProfile);
    return () => window.removeEventListener(OPEN_PROFILE_EVENT, onOpenProfile);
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
        resetToken={dialog?.resetToken}
        onClose={handleClose}
        onAuthenticated={handleAuthenticated}
      />
      <ProfileDialog open={profileOpen} onClose={() => setProfileOpen(false)} />
      {emailVerificationRequired && status === "authenticated" && user && user.emailVerified === false && !bannerDismissed && (
        <div
          role="status"
          className="fixed bottom-4 left-4 z-[100] flex max-w-sm items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5 text-sm text-card-foreground shadow-xl"
        >
          <p className="text-muted-foreground">
            Confirm your email to secure your account.{" "}
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="font-medium text-foreground underline underline-offset-2 hover:no-underline"
            >
              Open profile
            </button>
          </p>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setBannerDismissed(true)}
            className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            ×
          </button>
        </div>
      )}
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
