/* eslint-disable react-refresh/only-export-components -- dialog + open-event helper are one API */
import { BadgeCheck, Loader2, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { KandlMark } from "../components/KandlLogo.tsx";
import { authClient } from "./authClient.ts";
import { getSessionToken, useKandlAuthStore } from "./authStore.ts";
import {
  Field,
  Notice,
  PasswordInput,
  PrimaryButton,
  authInputClass,
  errorMessage,
} from "./fields.tsx";
import { validateUsername } from "./validation.ts";
import { InvitesSection } from "./InvitesSection.tsx";

/**
 * Account profile: username, email (+ verification), password.
 * Opened via the "kandl:open-profile" window event from the toolbar
 * account cluster, so the toolbar stays untouched by this module.
 */
export const OPEN_PROFILE_EVENT = "kandl:open-profile";

export function dispatchOpenProfile(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_PROFILE_EVENT));
  }
}

export function ProfileDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return <ProfileDialogInner onClose={onClose} />;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-border pt-4 first:border-t-0 first:pt-0">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
        {title}
      </h3>
      {children}
    </section>
  );
}

function ProfileDialogInner({ onClose }: { onClose: () => void }) {
  const user = useKandlAuthStore((s) => s.user);
  const applyUser = useKandlAuthStore((s) => s.applyUser);
  const refreshProfile = useKandlAuthStore((s) => s.refreshProfile);
  const logout = useKandlAuthStore((s) => s.logout);
  const emailVerificationRequired = useKandlAuthStore((s) => s.emailVerificationRequired);
  const formId = useId();

  const [username, setUsername] = useState(user?.username ?? "");
  const [name, setName] = useState(user?.name ?? "");
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ tone: "error" | "success"; text: string } | null>(
    null,
  );

  const [newEmail, setNewEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMsg, setEmailMsg] = useState<{ tone: "error" | "success" | "info"; text: string } | null>(
    null,
  );
  const [resendBusy, setResendBusy] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{
    tone: "error" | "success";
    text: string;
  } | null>(null);

  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  const refreshedRef = useRef(false);
  useEffect(() => {
    if (!refreshedRef.current) {
      refreshedRef.current = true;
      void refreshProfile();
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [refreshProfile]);

  // Adopt fresh profile values until the user starts editing.
  const [profileTouched, setProfileTouched] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    let cancelled = false;
    authClient
      .me(getSessionToken() || undefined)
      .then((me) => {
        if (!cancelled) setIsAdmin(Boolean(me.isAdmin));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  const syncedUsername = profileTouched ? username : (user?.username ?? "");
  const syncedName = profileTouched ? name : (user?.name ?? "");

  if (!user) return null;
  // With the hub gate off, unverified is not a state to nag about.
  const verified = user.emailVerified !== false || !emailVerificationRequired;
  const usernameError = validateUsername(syncedUsername);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (profileBusy || usernameError) return;
    setProfileBusy(true);
    setProfileMsg(null);
    try {
      const { user: updated } = await authClient.updateProfile(getSessionToken(), {
        username: syncedUsername.trim().toLowerCase() || undefined,
        name: syncedName.trim() || undefined,
      });
      applyUser(updated);
      setProfileMsg({ tone: "success", text: "Profile saved." });
    } catch (err) {
      setProfileMsg({ tone: "error", text: errorMessage(err) });
    } finally {
      setProfileBusy(false);
    }
  };

  const resend = async () => {
    if (resendBusy) return;
    setResendBusy(true);
    setEmailMsg(null);
    try {
      const res = await authClient.resendConfirmation(user.email);
      setEmailMsg({
        tone: res.mailerConfigured === false ? "info" : "success",
        text:
          res.mailerConfigured === false
            ? "Confirmation is pending, but email sending isn't configured on the hub yet. Your account works — verification will complete once mail is set up."
            : `Confirmation email sent to ${user.email}. Check your inbox.`,
      });
    } catch (err) {
      setEmailMsg({ tone: "error", text: errorMessage(err) });
    } finally {
      setResendBusy(false);
    }
  };

  const changeEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (emailBusy) return;
    setEmailBusy(true);
    setEmailMsg(null);
    try {
      const res = await authClient.changeEmail(
        getSessionToken(),
        newEmail.trim(),
        emailPassword,
      );
      if (res.user) applyUser(res.user);
      else await refreshProfile();
      setNewEmail("");
      setEmailPassword("");
      setEmailMsg({
        tone: res.mailerConfigured === false ? "info" : "success",
        text:
          res.mailerConfigured === false
            ? "Email updated. Confirmation is pending — email sending isn't configured on the hub yet."
            : "Email updated. Confirm the new address from the link we sent.",
      });
    } catch (err) {
      setEmailMsg({ tone: "error", text: errorMessage(err) });
    } finally {
      setEmailBusy(false);
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passwordBusy) return;
    if (newPassword.length < 8) {
      setPasswordMsg({ tone: "error", text: "New password must be at least 8 characters." });
      return;
    }
    setPasswordBusy(true);
    setPasswordMsg(null);
    try {
      await authClient.changePassword(getSessionToken(), currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setPasswordMsg({ tone: "success", text: "Password changed." });
    } catch (err) {
      setPasswordMsg({ tone: "error", text: errorMessage(err) });
    } finally {
      setPasswordBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${formId}-title`}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border border-border bg-card p-6 text-card-foreground shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
              <KandlMark className="h-4 w-4" />
              Kandl Charts
            </div>
            <h2 id={`${formId}-title`} className="mt-1 text-lg font-semibold leading-tight">
              Your profile
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {user.username ? `@${user.username} · ` : ""}
              {user.email}
            </p>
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

        <div className="space-y-5">
          <Section title="Profile">
            <form onSubmit={saveProfile} noValidate className="space-y-3.5">
              {profileMsg && <Notice tone={profileMsg.tone}>{profileMsg.text}</Notice>}
              <Field
                id={`${formId}-username`}
                label="Username"
                error={syncedUsername ? usernameError : undefined}
                hint="3–20 characters: lowercase letters, numbers, underscores."
              >
                <input
                  id={`${formId}-username`}
                  type="text"
                  autoComplete="username"
                  value={syncedUsername}
                  onChange={(e) => {
                    setProfileTouched(true);
                    setUsername(e.target.value.toLowerCase());
                    setName(syncedName);
                  }}
                  placeholder="your_username"
                  aria-invalid={Boolean(syncedUsername && usernameError)}
                  className={authInputClass(Boolean(syncedUsername && usernameError))}
                />
              </Field>
              <Field id={`${formId}-name`} label={<>Name <span className="font-normal">(optional)</span></>}>
                <input
                  id={`${formId}-name`}
                  type="text"
                  autoComplete="name"
                  value={syncedName}
                  onChange={(e) => {
                    setProfileTouched(true);
                    setName(e.target.value);
                    setUsername(syncedUsername);
                  }}
                  placeholder="Your name"
                  className={authInputClass()}
                />
              </Field>
              <PrimaryButton busy={profileBusy} disabled={Boolean(usernameError)}>
                Save profile
              </PrimaryButton>
            </form>
          </Section>

          <Section title="Email">
            <div className="mb-3 flex items-center gap-2 text-sm">
              <span className="font-medium">{user.email}</span>
              {verified ? (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  <BadgeCheck className="h-3.5 w-3.5" /> Verified
                </span>
              ) : (
                <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                  Not verified
                </span>
              )}
            </div>
            {!verified && (
              <div className="mb-3.5">
                <Notice tone="info">
                  Confirm your email to secure your account and enable password reset.{" "}
                  <button
                    type="button"
                    onClick={() => void resend()}
                    disabled={resendBusy}
                    className="font-medium underline underline-offset-2 hover:no-underline disabled:opacity-50"
                  >
                    {resendBusy ? "Sending…" : "Resend confirmation"}
                  </button>
                </Notice>
              </div>
            )}
            <form onSubmit={changeEmail} noValidate className="space-y-3.5">
              {emailMsg && <Notice tone={emailMsg.tone}>{emailMsg.text}</Notice>}
              <Field id={`${formId}-new-email`} label="New email">
                <input
                  id={`${formId}-new-email`}
                  type="email"
                  autoComplete="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="you@example.com"
                  className={authInputClass()}
                />
              </Field>
              <Field id={`${formId}-email-password`} label="Current password">
                <PasswordInput
                  id={`${formId}-email-password`}
                  value={emailPassword}
                  onChange={setEmailPassword}
                  autoComplete="current-password"
                  placeholder="Your password"
                />
              </Field>
              <PrimaryButton busy={emailBusy} disabled={!newEmail.trim() || !emailPassword}>
                Change email
              </PrimaryButton>
            </form>
          </Section>

          <Section title="Password">
            <form onSubmit={changePassword} noValidate className="space-y-3.5">
              {passwordMsg && <Notice tone={passwordMsg.tone}>{passwordMsg.text}</Notice>}
              <Field id={`${formId}-current-password`} label="Current password">
                <PasswordInput
                  id={`${formId}-current-password`}
                  value={currentPassword}
                  onChange={setCurrentPassword}
                  autoComplete="current-password"
                  placeholder="Your password"
                />
              </Field>
              <Field id={`${formId}-new-password`} label="New password">
                <PasswordInput
                  id={`${formId}-new-password`}
                  value={newPassword}
                  onChange={setNewPassword}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                />
              </Field>
              <PrimaryButton busy={passwordBusy} disabled={!currentPassword || !newPassword}>
                Change password
              </PrimaryButton>
            </form>
          </Section>

          {isAdmin && (
            <Section title="Club invites">
              <InvitesSection />
            </Section>
          )}

          <div className="border-t border-border pt-4">
            <button
              type="button"
              onClick={() => {
                void logout();
                onClose();
              }}
              className="flex w-full items-center justify-center gap-2 rounded-md border border-border px-4 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-secondary"
            >
              {profileBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              Log out
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
