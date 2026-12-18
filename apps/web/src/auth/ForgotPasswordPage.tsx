import { ArrowRight, Loader2, MailCheck } from "lucide-react";
import { useState } from "react";
import { AuthPageCta, AuthPageShell } from "./AuthPageShell.tsx";
import { authClient } from "./authClient.ts";
import { Notice, authInputClass, errorMessage } from "./fields.tsx";
import { hasAuthFormErrors, validateAuthForm } from "./validation.ts";

/**
 * Standalone forgot-password page ("/forgot-password"). Posts to the
 * hub's enumeration-safe forgot endpoint: the sent state is identical
 * whether or not the email has an account, and reset mail only ever
 * goes to a confirmed address. The login dialog keeps its in-chart
 * forgot mode; this page is the direct-link surface.
 *
 * Rendered inside Root's light `.opencharts` wrapper, matching
 * VerifyEmailPage.
 */
export function ForgotPasswordPage({
  onNavigate,
}: {
  onNavigate?: (href: string) => void;
}) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<{ email: string; mailerConfigured: boolean } | null>(null);
  const [emailError, setEmailError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const errors = validateAuthForm("forgot", { name: "", email, password: "" });
    setEmailError(errors.email);
    if (hasAuthFormErrors(errors)) return;
    setBusy(true);
    setFormError(null);
    try {
      const res = await authClient.forgotPassword(email.trim());
      setSent({ email: email.trim(), mailerConfigured: res.mailerConfigured !== false });
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthPageShell onNavigate={onNavigate}>
      {sent ? (
        <div className="space-y-5 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#089981]/15 text-[#089981]">
            <MailCheck className="h-7 w-7" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-semibold leading-tight">Check your email</h1>
            {sent.mailerConfigured ? (
              <p className="text-sm leading-relaxed text-slate-500">
                If an account exists for{" "}
                <span className="font-medium text-slate-900">{sent.email}</span>, a
                password-reset link is on its way. It lasts 1 hour — check your inbox and
                spam folder.
              </p>
            ) : (
              <p className="text-sm leading-relaxed text-slate-500">
                Email sending isn't configured on the hub yet, so no reset link can be sent
                right now. Your account is unchanged — try again once mail is set up.
              </p>
            )}
          </div>
          <AuthPageCta href="/chart?auth=login" onNavigate={onNavigate}>
            Back to log in
            <ArrowRight className="h-4 w-4" />
          </AuthPageCta>
          <p className="text-sm text-slate-500">
            Wrong email?{" "}
            <button
              type="button"
              onClick={() => setSent(null)}
              className="font-medium text-[#089981] hover:underline"
            >
              Try another address
            </button>
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="space-y-2 text-center">
            <h1 className="text-xl font-semibold leading-tight">Forgot your password?</h1>
            <p className="text-sm leading-relaxed text-slate-500">
              Enter your account email and we'll send you a link to set a new password.
            </p>
          </div>
          {formError && <Notice tone="error">{formError}</Notice>}
          <form onSubmit={submit} noValidate className="space-y-3">
            <div>
              <label htmlFor="forgot-email" className="mb-1.5 block text-sm font-medium">
                Account email
              </label>
              <input
                id="forgot-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                aria-invalid={Boolean(emailError)}
                aria-describedby={emailError ? "forgot-email-error" : undefined}
                className={authInputClass(Boolean(emailError))}
              />
              {emailError && (
                <p id="forgot-email-error" className="mt-1 text-xs text-destructive">
                  {emailError}
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={busy}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#089981] px-6 text-[15px] font-semibold text-white shadow-sm transition-colors hover:bg-[#067a68] disabled:opacity-50"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Send reset link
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
            </a>{" "}
            ·{" "}
            <a
              href="/chart"
              onClick={(e) => {
                if (!onNavigate) return;
                e.preventDefault();
                onNavigate("/chart");
              }}
              className="font-medium text-[#089981] hover:underline"
            >
              Watch the chart
            </a>
          </p>
        </div>
      )}
    </AuthPageShell>
  );
}
