import { ArrowRight, BadgeCheck, Loader2, MailWarning } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { KandlMark } from "../components/KandlLogo.tsx";
import { AuthApiError, HUB_UNAVAILABLE_MESSAGE, authClient } from "./authClient.ts";
import { getSessionToken } from "./authStore.ts";
import { useResendCooldown } from "./ConfirmationSent.tsx";
import { Notice, authInputClass, errorMessage } from "./fields.tsx";

type VerifyState =
  | { kind: "verifying" }
  | { kind: "confirmed"; email?: string; alreadyVerified: boolean }
  | { kind: "invalid" }
  | { kind: "missing-token" }
  | { kind: "hub-unavailable" };

/**
 * Confirmation-link landing page ("/verify-email?token=…", linked from the
 * hub's confirmation email). Verifies on mount, strips the token from the
 * URL so it never lingers in the address bar, and lands the user on
 * "Email confirmed — start your analysis". Expired / already-used /
 * invalid links get a resend form; a link clicked twice (or pre-fetched
 * by a mail scanner) resolves as already-verified from the hub.
 *
 * Rendered inside Root's light `.opencharts` wrapper, matching the
 * landing page's quiet light language.
 */
export function VerifyEmailPage({
  token,
  onNavigate,
}: {
  token: string | null;
  onNavigate?: (href: string) => void;
}) {
  const [state, setState] = useState<VerifyState>(() =>
    token ? { kind: "verifying" } : { kind: "missing-token" },
  );
  const startedRef = useRef(false);

  useEffect(() => {
    if (!token || startedRef.current) return;
    startedRef.current = true;
    // Strip the token from the URL before anything else can copy it.
    window.history.replaceState(null, "", "/verify-email");
    authClient
      .verifyEmail(token)
      .then((res) => {
        setState({
          kind: "confirmed",
          email: res.user?.email,
          alreadyVerified: Boolean(res.alreadyVerified),
        });
      })
      .catch((err: unknown) => {
        if (err instanceof AuthApiError && err.hubUnavailable) {
          setState({ kind: "hub-unavailable" });
        } else {
          setState({ kind: "invalid" });
        }
      });
  }, [token]);

  const signedIn = Boolean(getSessionToken());
  const chartHref = signedIn ? "/chart" : "/chart?auth=login";

  return (
    <div className="h-full overflow-y-auto bg-[#f7f8fa] text-[#131722]">
      <div className="mx-auto flex min-h-full w-full max-w-md flex-col items-center justify-center px-4 py-12">
        <a
          href="/"
          onClick={(e) => {
            if (!onNavigate) return;
            e.preventDefault();
            onNavigate("/");
          }}
          className="mb-6 flex items-center gap-2 text-sm font-semibold tracking-tight"
        >
          <KandlMark className="h-6 w-6" />
          Kandl Charts
        </a>
        <div className="w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          {state.kind === "verifying" && (
            <div className="space-y-4 text-center" role="status">
              <Loader2 className="mx-auto h-8 w-8 animate-spin text-[#089981]" />
              <h1 className="text-xl font-semibold leading-tight">Confirming your email…</h1>
              <p className="text-sm text-slate-500">One moment while we activate your account.</p>
            </div>
          )}

          {state.kind === "confirmed" && (
            <div className="space-y-5 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#089981]/15 text-[#089981]">
                <BadgeCheck className="h-7 w-7" />
              </div>
              <div className="space-y-2">
                <h1 className="text-xl font-semibold leading-tight">Email confirmed</h1>
                <p className="text-sm leading-relaxed text-slate-500">
                  {state.alreadyVerified
                    ? "This email was already confirmed — your account is active."
                    : state.email
                      ? `${state.email} is confirmed and your account is active.`
                      : "Your account is active."}{" "}
                  Draw, save favorites and customize your chart — it's all yours now.
                </p>
              </div>
              <a
                href={chartHref}
                onClick={(e) => {
                  if (!onNavigate) return;
                  e.preventDefault();
                  onNavigate(chartHref);
                }}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#089981] px-6 text-[15px] font-semibold text-white shadow-sm transition-colors hover:bg-[#067a68]"
              >
                Start your analysis
                <ArrowRight className="h-4 w-4" />
              </a>
              {!signedIn && (
                <p className="text-xs text-slate-500">
                  You'll log in first, then the chart is yours.
                </p>
              )}
            </div>
          )}

          {(state.kind === "invalid" || state.kind === "missing-token") && (
            <ResendForm
              heading={
                state.kind === "missing-token"
                  ? "This link is missing its token"
                  : "This confirmation link didn't work"
              }
              body="It may have expired (links last 24 hours) or already been used. Enter your account email and we'll send a fresh confirmation link."
            />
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
                  {HUB_UNAVAILABLE_MESSAGE} Your confirmation link stays valid — open it
                  again in a few minutes.
                </p>
              </div>
              <a
                href="/chart"
                onClick={(e) => {
                  if (!onNavigate) return;
                  e.preventDefault();
                  onNavigate("/chart");
                }}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-6 text-[15px] font-semibold text-slate-900 transition-colors hover:bg-slate-50"
              >
                Watch the chart meanwhile
              </a>
            </div>
          )}
        </div>
        <p className="mt-6 text-center text-xs text-slate-400">
          Watching the chart is always free — no account needed.
        </p>
      </div>
    </div>
  );
}

function ResendForm({ heading, body }: { heading: string; body: string }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const { cooldown, startCooldown } = useResendCooldown();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || cooldown > 0 || !email.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await authClient.resendConfirmation(email.trim());
      if (res.mailerConfigured === false) {
        setMsg({
          tone: "info",
          text: "Email sending isn't configured on the hub yet, so no link can be sent. Your account is saved and stays inactive until confirmation is possible.",
        });
      } else {
        // Enumeration-safe: same copy whether or not the account exists.
        setMsg({
          tone: "info",
          text: "If an unconfirmed account exists for that email, a fresh confirmation link is on its way. Check your inbox and spam folder.",
        });
        startCooldown();
      }
    } catch (err) {
      setMsg({ tone: "error", text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="space-y-2 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-500/15 text-amber-600">
          <MailWarning className="h-7 w-7" />
        </div>
        <h1 className="text-xl font-semibold leading-tight">{heading}</h1>
        <p className="text-sm leading-relaxed text-slate-500">{body}</p>
      </div>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <form onSubmit={submit} noValidate className="space-y-3">
        <div>
          <label htmlFor="verify-resend-email" className="mb-1.5 block text-sm font-medium">
            Account email
          </label>
          <input
            id="verify-resend-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className={authInputClass()}
          />
        </div>
        <button
          type="submit"
          disabled={busy || cooldown > 0 || !email.trim()}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#089981] px-6 text-[15px] font-semibold text-white shadow-sm transition-colors hover:bg-[#067a68] disabled:opacity-50"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {cooldown > 0
            ? `Resend confirmation email (${cooldown}s)`
            : "Resend confirmation email"}
        </button>
      </form>
    </div>
  );
}
