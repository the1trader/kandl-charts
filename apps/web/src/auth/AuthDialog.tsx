import { Eye, EyeOff, Loader2, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "../lib/utils.ts";
import { AuthApiError, HUB_UNAVAILABLE_MESSAGE } from "./authClient.ts";
import { useKandlAuthStore } from "./authStore.ts";
import { KandlMark } from "../components/KandlLogo.tsx";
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
  onClose: () => void;
  /** Fired after a successful sign-up/login (pending action resumes here). */
  onAuthenticated?: () => void;
}

/**
 * Sign-up / login dialog. Clean TV-grade card on the app's semantic theme
 * tokens, so it follows light/dark automatically. When no hub is
 * reachable it says so plainly instead of pretending to create an
 * account locally.
 */
export function AuthDialog(props: AuthDialogProps) {
  if (!props.open) return null;
  return <AuthDialogInner key={`${props.initialMode ?? "signup"}:${props.reason ?? ""}`} {...props} />;
}

function AuthDialogInner({ initialMode = "signup", reason, onClose, onAuthenticated }: AuthDialogProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<AuthFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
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
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || hubDown) return;
    const errors = validateAuthForm(mode, { name, email, password });
    setFieldErrors(errors);
    if (hasAuthFormErrors(errors)) return;
    setBusy(true);
    setFormError(null);
    try {
      if (mode === "signup") {
        await register({ email: email.trim(), password, name: name.trim() || undefined });
      } else {
        await login({ email: email.trim(), password });
      }
      onAuthenticated?.();
      onClose();
    } catch (err) {
      if (err instanceof AuthApiError && err.code === "EMAIL_TAKEN") {
        setFormError(err.message);
        setMode("login");
      } else if (err instanceof AuthApiError) {
        setFormError(err.message);
      } else {
        setFormError("Something went wrong. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  const inputClass = (invalid: boolean) =>
    cn(
      "w-full rounded-md border bg-input px-3 py-2 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground/60",
      invalid
        ? "border-destructive/70 focus:border-destructive focus:ring-1 focus:ring-destructive/30"
        : "border-border focus:border-accent/60 focus:ring-1 focus:ring-accent/30",
    );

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
        <div className="mb-1 flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
              <KandlMark className="h-4 w-4" />
              Kandl Charts
            </div>
            <h2 id={`${formId}-title`} className="mt-1 text-lg font-semibold leading-tight">
              {mode === "signup" ? "Create your free account" : "Welcome back"}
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

        <p className="mb-5 text-sm text-muted-foreground">
          {reason ??
            (mode === "signup"
              ? "Save your drawings, favorites and chart settings."
              : "Log in to pick up your drawings, favorites and settings.")}
          {" Watching the chart is always free — no account needed."}
        </p>

        {hubDown && (
          <div
            role="alert"
            className="mb-4 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-600 dark:text-amber-400"
          >
            <p>{HUB_UNAVAILABLE_MESSAGE}</p>
            <button
              type="button"
              onClick={() => void restore()}
              className="mt-1.5 font-medium underline underline-offset-2 hover:no-underline"
            >
              Try connecting again
            </button>
          </div>
        )}

        {formError && !hubDown && (
          <div
            role="alert"
            className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
          >
            {formError}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
          {mode === "signup" && (
            <div>
              <label htmlFor={`${formId}-name`} className="mb-1.5 block text-xs font-medium text-muted-foreground">
                Name <span className="font-normal">(optional)</span>
              </label>
              <input
                id={`${formId}-name`}
                ref={firstFieldRef}
                type="text"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                aria-invalid={Boolean(fieldErrors.name)}
                aria-describedby={fieldErrors.name ? `${formId}-name-error` : undefined}
                className={inputClass(Boolean(fieldErrors.name))}
              />
              {fieldErrors.name && (
                <p id={`${formId}-name-error`} className="mt-1 text-xs text-destructive">
                  {fieldErrors.name}
                </p>
              )}
            </div>
          )}

          <div>
            <label htmlFor={`${formId}-email`} className="mb-1.5 block text-xs font-medium text-muted-foreground">
              Email
            </label>
            <input
              id={`${formId}-email`}
              ref={mode === "login" ? firstFieldRef : undefined}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? `${formId}-email-error` : undefined}
              className={inputClass(Boolean(fieldErrors.email))}
            />
            {fieldErrors.email && (
              <p id={`${formId}-email-error`} className="mt-1 text-xs text-destructive">
                {fieldErrors.email}
              </p>
            )}
          </div>

          <div>
            <label htmlFor={`${formId}-password`} className="mb-1.5 block text-xs font-medium text-muted-foreground">
              Password
            </label>
            <div className="relative">
              <input
                id={`${formId}-password`}
                type={showPassword ? "text" : "password"}
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "signup" ? "At least 8 characters" : "Your password"}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? `${formId}-password-error` : undefined}
                className={cn(inputClass(Boolean(fieldErrors.password)), "pr-10")}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted-foreground transition-colors hover:text-foreground"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {fieldErrors.password && (
              <p id={`${formId}-password-error`} className="mt-1 text-xs text-destructive">
                {fieldErrors.password}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={busy || hubDown}
            className="flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {mode === "signup" ? "Sign up free" : "Log in"}
          </button>
        </form>

        <p className="mt-4 text-center text-sm text-muted-foreground">
          {mode === "signup" ? (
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
          ) : (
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
        </p>
      </div>
    </div>
  );
}
