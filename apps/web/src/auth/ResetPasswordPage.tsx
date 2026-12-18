import { ArrowRight, BadgeCheck, Loader2, MailWarning } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AuthPageCta, AuthPageSecondaryCta, AuthPageShell } from "./AuthPageShell.tsx";
import { AuthApiError, HUB_UNAVAILABLE_MESSAGE, authClient } from "./authClient.ts";
import { Notice, PasswordInput, errorMessage } from "./fields.tsx";
import { hasAuthFormErrors, validateAuthForm } from "./validation.ts";

type ResetState =
  | { kind: "form" }
  | { kind: "missing-token" }
  | { kind: "invalid" }
  | { kind: "hub-unavailable" }
  | { kind: "done" };

/**
 * Password-reset landing page ("/reset-password?token=…", linked from
 * the hub's reset email). Reads the token once, strips it from the URL
 * so it never lingers in the address bar, and sets the new password
 * through the hub's single-use-token endpoint (reset revokes every
 * session, so success lands on log in). Old "/chart?reset=" links keep
 * working through the auth dialog's reset mode.
 *
 * Rendered inside Root's light `.opencharts` wrapper, matching
 * VerifyEmailPage.
 */
export function ResetPasswordPage({
  token,
  onNavigate,
}: {
  token: string | null;
  onNavigate?: (href: string) => void;
}) {
  const [state, setState] = useState<ResetState>(() =>
    token ? { kind: "form" } : { kind: "missing-token" },
  );
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ password?: string; confirm?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tokenRef = useRef(token);

  useEffect(() => {
    if (!token) return;
    // Strip the token from the URL before anything else can copy it.
    window.history.replaceState(null, "", "/reset-password");
  }, [token]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !tokenRef.current) return;
    const errors = validateAuthForm("reset", {
      name: "",
      email: "",
      password,
    });
    const next: { password?: string; confirm?: string } = { password: errors.password };
    if (!confirm) {
      next.confirm = "Enter your new password again.";
    } else if (confirm !== password) {
      next.confirm = "Passwords don't match.";
    }
    setFieldErrors(next);
    if (hasAuthFormErrors(errors) || next.confirm) return;
    setBusy(true);
    setFormError(null);
    try {
      await authClient.resetPassword(tokenRef.current, password);
      setState({ kind: "done" });
    } catch (err) {
      if (err instanceof AuthApiError && err.hubUnavailable) {
        setState({ kind: "hub-unavailable" });
      } else if (err instanceof AuthApiError && err.code === "INVALID_TOKEN") {
        setState({ kind: "invalid" });
      } else {
        setFormError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthPageShell onNavigate={onNavigate}>
      {state.kind === "form" && (
        <div className="space-y-5">
          <div className="space-y-2 text-center">
            <h1 className="text-xl font-semibold leading-tight">Set a new password</h1>
            <p className="text-sm leading-relaxed text-slate-500">
              Choose a new password for your Kandl account. You'll log in with it right
              after — resetting signs out every device.
            </p>
          </div>
          {formError && <Notice tone="error">{formError}</Notice>}
          <form onSubmit={submit} noValidate className="space-y-3">
            <div>
              <label htmlFor="reset-new-password" className="mb-1.5 block text-sm font-medium">
                New password
              </label>
              <PasswordInput
                id="reset-new-password"
                value={password}
                onChange={setPassword}
                autoComplete="new-password"
                placeholder="At least 8 characters"
                invalid={Boolean(fieldErrors.password)}
                describedBy={fieldErrors.password ? "reset-new-password-error" : undefined}
              />
              {fieldErrors.password && (
                <p id="reset-new-password-error" className="mt-1 text-xs text-destructive">
                  {fieldErrors.password}
                </p>
              )}
            </div>
            <div>
              <label
                htmlFor="reset-confirm-password"
                className="mb-1.5 block text-sm font-medium"
              >
                Confirm new password
              </label>
              <PasswordInput
                id="reset-confirm-password"
                value={confirm}
                onChange={setConfirm}
                autoComplete="new-password"
                placeholder="Enter it again"
                invalid={Boolean(fieldErrors.confirm)}
                describedBy={fieldErrors.confirm ? "reset-confirm-password-error" : undefined}
              />
              {fieldErrors.confirm && (
                <p id="reset-confirm-password-error" className="mt-1 text-xs text-destructive">
                  {fieldErrors.confirm}
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={busy}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#089981] px-6 text-[15px] font-semibold text-white shadow-sm transition-colors hover:bg-[#067a68] disabled:opacity-50"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Set new password
            </button>
          </form>
          <p className="text-center text-sm text-slate-500">
            Remember it?{" "}
            <a
              href="/chart?auth=login"
              onClick={(e) => {
                if (!onNavigate) return;
                e.preventDefault();
                onNavigate("/chart?auth=login");
              }}
              className="font-medium text-[#089981] hover:underline"
            >
              Log in
            </a>
          </p>
        </div>
      )}

      {state.kind === "done" && (
        <div className="space-y-5 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#089981]/15 text-[#089981]">
            <BadgeCheck className="h-7 w-7" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-semibold leading-tight">Password updated</h1>
            <p className="text-sm leading-relaxed text-slate-500">
              Your password has been changed and every device was signed out. Log in with
              your new password, then the chart is yours.
            </p>
          </div>
          <AuthPageCta href="/chart?auth=login" onNavigate={onNavigate}>
            Log in — start your analysis
            <ArrowRight className="h-4 w-4" />
          </AuthPageCta>
        </div>
      )}

      {(state.kind === "invalid" || state.kind === "missing-token") && (
        <div className="space-y-5 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-500/15 text-amber-600">
            <MailWarning className="h-7 w-7" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-semibold leading-tight">
              {state.kind === "missing-token"
                ? "This link is missing its token"
                : "This reset link didn't work"}
            </h1>
            <p className="text-sm leading-relaxed text-slate-500">
              It may have expired (reset links last 1 hour) or already been used. Request a
              fresh one and we'll email it to you.
            </p>
          </div>
          <AuthPageCta href="/forgot-password" onNavigate={onNavigate}>
            Request a new reset link
            <ArrowRight className="h-4 w-4" />
          </AuthPageCta>
          <p className="text-sm text-slate-500">
            Remember it?{" "}
            <a
              href="/chart?auth=login"
              onClick={(e) => {
                if (!onNavigate) return;
                e.preventDefault();
                onNavigate("/chart?auth=login");
              }}
              className="font-medium text-[#089981] hover:underline"
            >
              Log in
            </a>
          </p>
        </div>
      )}

      {state.kind === "hub-unavailable" && (
        <div className="space-y-5 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-500/15 text-amber-600">
            <MailWarning className="h-7 w-7" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-semibold leading-tight">
              Couldn't reach the Kandl hub
            </h1>
            <p className="text-sm leading-relaxed text-slate-500">
              {HUB_UNAVAILABLE_MESSAGE} Your reset link hasn't been used — try again in a
              few minutes.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setState({ kind: "form" })}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#089981] px-6 text-[15px] font-semibold text-white shadow-sm transition-colors hover:bg-[#067a68]"
          >
            Try again
          </button>
          <AuthPageSecondaryCta href="/chart" onNavigate={onNavigate}>
            Watch the chart meanwhile
          </AuthPageSecondaryCta>
        </div>
      )}
    </AuthPageShell>
  );
}
