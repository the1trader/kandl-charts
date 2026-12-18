import { MailCheck, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { KandlMark } from "../components/KandlLogo.tsx";
import { AuthApiError, HUB_UNAVAILABLE_MESSAGE, authClient } from "./authClient.ts";
import { ConfirmationSentView } from "./ConfirmationSent.tsx";
import { clearStoredInviteCode, getStoredInviteCode } from "./invite.ts";
import { useKandlAuthStore } from "./authStore.ts";
import {
  Field,
  Notice,
  PasswordInput,
  PrimaryButton,
  authInputClass,
  errorMessage,
} from "./fields.tsx";
import {
  hasAuthFormErrors,
  validateAuthForm,
  type AuthFormErrors,
  type AuthMode,
} from "./validation.ts";

export interface AuthDialogProps {
  open: boolean;
  initialMode?: AuthMode;
  /** Why sign-up is being asked, e.g. "Sign up to draw on the chart". */
  reason?: string;
  /** Password-reset token from a /chart?reset= deep link. */
  resetToken?: string;
  onClose: () => void;
  /** Fired after a successful sign-up/login (pending action resumes here). */
  onAuthenticated?: () => void;
}

type SentState =
  | { kind: "confirm"; email: string; mailerConfigured: boolean; signedIn: boolean }
  | { kind: "forgot"; email: string }
  | { kind: "reset-done" };

const TITLES: Record<AuthMode, string> = {
  signup: "Create your free account",
  login: "Welcome back",
  forgot: "Reset your password",
  reset: "Set a new password",
};

/**
 * Sign-up / login / forgot / reset dialog. Clean card on semantic theme
 * tokens (light/dark automatic). When no hub is reachable it says so
 * plainly instead of pretending to create an account locally.
 */
export function AuthDialog(props: AuthDialogProps) {
  if (!props.open) return null;
  return (
    <AuthDialogInner
      key={`${props.initialMode ?? "signup"}:${props.reason ?? ""}:${props.resetToken ?? ""}`}
      {...props}
    />
  );
}

function AuthDialogInner({
  initialMode = "signup",
  reason,
  resetToken,
  onClose,
  onAuthenticated,
}: AuthDialogProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState(() => getStoredInviteCode());
  const [fieldErrors, setFieldErrors] = useState<AuthFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [inviteRequired, setInviteRequired] = useState(false);
  const [sent, setSent] = useState<SentState | null>(null);
  const [busy, setBusy] = useState(false);
  const hubAvailable = useKandlAuthStore((s) => s.hubAvailable);
  const register = useKandlAuthStore((s) => s.register);
  const login = useKandlAuthStore((s) => s.login);
  const restore = useKandlAuthStore((s) => s.restore);
  const hubDown = hubAvailable === false;
  const formId = useId();
  const firstFieldRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    firstFieldRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setFieldErrors({});
    setFormError(null);
    setInviteRequired(false);
    setSent(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || hubDown) return;
    const errors = validateAuthForm(mode, { name, username, email, password });
    setFieldErrors(errors);
    if (hasAuthFormErrors(errors)) return;
    setBusy(true);
    setFormError(null);
    setInviteRequired(false);
    try {
      if (mode === "signup") {
        // inviteCode rides along to the hub register call. It is built as
        // a variable (not a fresh literal) because main's authStore
        // register input type does not declare inviteCode yet (invite
        // clobber in the security-batch merge; restore pending) — the
        // store forwards the object to authClient.register unchanged.
        const registerInput = {
          email: email.trim(),
          password,
          username: username.trim().toLowerCase() || undefined,
          name: name.trim() || undefined,
          inviteCode: inviteCode.trim() || undefined,
        };
        const outcome = await register(registerInput);
        clearStoredInviteCode();
        if (outcome.emailVerificationRequired) {
          // Account exists; confirmation pending. Only resume the gated
          // action when the hub also signed them in.
          if (outcome.signedIn) onAuthenticated?.();
          setSent({
            kind: "confirm",
            email: email.trim(),
            mailerConfigured: outcome.mailerConfigured,
            signedIn: outcome.signedIn,
          });
          return;
        }
        onAuthenticated?.();
        onClose();
      } else if (mode === "login") {
        await login({ email: email.trim(), password });
        onAuthenticated?.();
        onClose();
      } else if (mode === "forgot") {
        // Enumeration-safe: same copy whether or not the account exists.
        await authClient.forgotPassword(email.trim()).catch((err: unknown) => {
          if (err instanceof AuthApiError && err.hubUnavailable) throw err;
        });
        setSent({ kind: "forgot", email: email.trim() });
      } else if (mode === "reset") {
        if (!resetToken) throw new Error("This reset link is missing its token.");
        await authClient.resetPassword(resetToken, password);
        setSent({ kind: "reset-done" });
      }
    } catch (err) {
      if (err instanceof AuthApiError && err.code === "EMAIL_NOT_VERIFIED") {
        // Correct password, unconfirmed email: route to confirm + resend.
        setSent({
          kind: "confirm",
          email: email.trim(),
          mailerConfigured: true,
          signedIn: false,
        });
      } else if (err instanceof AuthApiError && err.code === "INVITE_REQUIRED") {
        setInviteRequired(true);
        setFormError(
          "Kandl is for club members — ask Thomas for an invite link, or sign up with the email he approved.",
        );
      } else if (err instanceof AuthApiError && err.code === "EMAIL_TAKEN") {
        setFormError(err.message);
        setMode("login");
      } else {
        setFormError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const subtitle =
    mode === "forgot"
      ? "Enter your account email and we'll send a reset link."
      : mode === "reset"
        ? "Choose a new password for your account."
        : (reason ??
          (mode === "signup"
            ? "Save your drawings, favorites and chart settings."
            : "Log in to pick up your drawings, favorites and settings.")) +
          " Watching the chart is always free — no account needed.";

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${formId}-title`}
        className="w-full max-w-sm rounded-xl border border-border bg-card p-6 text-card-foreground shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {sent?.kind === "confirm" ? (
          <div className="relative">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="absolute -right-2 -top-2 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
            <ConfirmationSentView
              email={sent.email}
              mailerConfigured={sent.mailerConfigured}
              signedIn={sent.signedIn}
              onWrongEmail={() => switchMode("signup")}
              onPrimary={() => (sent.signedIn ? onClose() : switchMode("login"))}
              primaryLabel={sent.signedIn ? "Done" : "I've confirmed — log in"}
            />
          </div>
        ) : (
          <>
            <div className="mb-1 flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
                  <KandlMark className="h-4 w-4" />
                  Kandl Charts
                </div>
                <h2 id={`${formId}-title`} className="mt-1 text-lg font-semibold leading-tight">
                  {sent?.kind === "forgot"
                    ? "Check your email"
                    : sent?.kind === "reset-done"
                      ? "Password updated"
                      : TITLES[mode]}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {sent ? (
              <div className="mt-3 space-y-4">
                <div className="flex items-start gap-3 text-sm text-muted-foreground">
                  <MailCheck className="mt-0.5 h-5 w-5 shrink-0 text-foreground" />
                  {sent.kind === "forgot" && (
                    <p>
                      If an account exists for{" "}
                      <span className="font-medium text-foreground">{sent.email}</span>, a reset
                      link is on its way.
                    </p>
                  )}
                  {sent.kind === "reset-done" && (
                    <p>Your password has been changed. Log in with your new password.</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => switchMode("login")}
                  className="w-full rounded-md bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  Log in
                </button>
              </div>
            ) : (
              <>
                <p className="mb-5 text-sm text-muted-foreground">{subtitle}</p>

                {hubDown && (
                  <div className="mb-4">
                    <Notice tone="info">
                      <p>{HUB_UNAVAILABLE_MESSAGE}</p>
                      <button
                        type="button"
                        onClick={() => void restore()}
                        className="mt-1.5 font-medium underline underline-offset-2 hover:no-underline"
                      >
                        Try connecting again
                      </button>
                    </Notice>
                  </div>
                )}

                {formError && !hubDown && (
                  <div className="mb-4">
                    <Notice tone="error">
                      {formError}
                      {inviteRequired && (
                        <>
                          {" "}
                          <a
                            href="/#request-access"
                            className="font-medium underline underline-offset-2 hover:no-underline"
                          >
                            Request access
                          </a>
                        </>
                      )}
                    </Notice>
                  </div>
                )}

                <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
                  {mode === "signup" && (
                    <>
                      <Field
                        id={`${formId}-username`}
                        label={
                          <>
                            Username <span className="font-normal">(optional)</span>
                          </>
                        }
                        error={fieldErrors.username}
                        hint="3–20 characters: lowercase letters, numbers, underscores."
                      >
                        <input
                          id={`${formId}-username`}
                          ref={firstFieldRef}
                          type="text"
                          autoComplete="username"
                          value={username}
                          onChange={(e) => setUsername(e.target.value.toLowerCase())}
                          placeholder="your_username"
                          aria-invalid={Boolean(fieldErrors.username)}
                          aria-describedby={
                            fieldErrors.username ? `${formId}-username-error` : undefined
                          }
                          className={authInputClass(Boolean(fieldErrors.username))}
                        />
                      </Field>
                      <Field
                        id={`${formId}-name`}
                        label={
                          <>
                            Name <span className="font-normal">(optional)</span>
                          </>
                        }
                        error={fieldErrors.name}
                      >
                        <input
                          id={`${formId}-name`}
                          type="text"
                          autoComplete="name"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Your name"
                          aria-invalid={Boolean(fieldErrors.name)}
                          className={authInputClass(Boolean(fieldErrors.name))}
                        />
                      </Field>
                    </>
                  )}

                  {mode !== "reset" && (
                    <Field id={`${formId}-email`} label="Email" error={fieldErrors.email}>
                      <input
                        id={`${formId}-email`}
                        ref={mode === "login" || mode === "forgot" ? firstFieldRef : undefined}
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        aria-invalid={Boolean(fieldErrors.email)}
                        aria-describedby={fieldErrors.email ? `${formId}-email-error` : undefined}
                        className={authInputClass(Boolean(fieldErrors.email))}
                      />
                    </Field>
                  )}

                  {mode !== "forgot" && (
                    <Field
                      id={`${formId}-password`}
                      label={mode === "reset" ? "New password" : "Password"}
                      error={fieldErrors.password}
                    >
                      <PasswordInput
                        id={`${formId}-password`}
                        value={password}
                        onChange={setPassword}
                        autoComplete={
                          mode === "signup" || mode === "reset"
                            ? "new-password"
                            : "current-password"
                        }
                        placeholder={
                          mode === "signup" || mode === "reset"
                            ? "At least 8 characters"
                            : "Your password"
                        }
                        invalid={Boolean(fieldErrors.password)}
                        describedBy={
                          fieldErrors.password ? `${formId}-password-error` : undefined
                        }
                      />
                    </Field>
                  )}

                  {mode === "signup" && (
                    <Field
                      id={`${formId}-invite`}
                      label="Invite code"
                      hint={
                        inviteCode ? (
                          "Club member invite applied."
                        ) : (
                          <>
                            Kandl is for club members — paste your invite code, or use the
                            email Thomas approved. No invite?{" "}
                            <a
                              href="/#request-access"
                              className="font-medium text-accent hover:underline"
                            >
                              Request access
                            </a>
                            .
                          </>
                        )
                      }
                    >
                      <input
                        id={`${formId}-invite`}
                        type="text"
                        autoComplete="off"
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value)}
                        placeholder="Invite code"
                        className={authInputClass()}
                      />
                    </Field>
                  )}

                  {mode === "login" && (
                    <div className="-mt-1 text-right">
                      <button
                        type="button"
                        onClick={() => switchMode("forgot")}
                        className="text-xs font-medium text-muted-foreground transition-colors hover:text-foreground hover:underline"
                      >
                        Forgot password?
                      </button>
                    </div>
                  )}

                  <PrimaryButton busy={busy} disabled={hubDown}>
                    {mode === "signup"
                      ? "Sign up free"
                      : mode === "login"
                        ? "Log in"
                        : mode === "forgot"
                          ? "Send reset link"
                          : "Set new password"}
                  </PrimaryButton>
                </form>

                <p className="mt-4 text-center text-sm text-muted-foreground">
                  {mode === "signup" && (
                    <>
                      Already have an account?{" "}
                      <button
                        type="button"
                        onClick={() => switchMode("login")}
                        className="font-medium text-accent hover:underline"
                      >
                        Log in
                      </button>
                    </>
                  )}
                  {mode === "login" && (
                    <>
                      New to Kandl Charts?{" "}
                      <button
                        type="button"
                        onClick={() => switchMode("signup")}
                        className="font-medium text-accent hover:underline"
                      >
                        Sign up free
                      </button>
                    </>
                  )}
                  {(mode === "forgot" || mode === "reset") && (
                    <>
                      Remember it?{" "}
                      <button
                        type="button"
                        onClick={() => switchMode("login")}
                        className="font-medium text-accent hover:underline"
                      >
                        Log in
                      </button>
                    </>
                  )}
                </p>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
