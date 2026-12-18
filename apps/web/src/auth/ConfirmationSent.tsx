/* eslint-disable react-refresh/only-export-components -- sent screen + resend cooldown hook are one module */
import { Loader2, MailCheck, MailWarning } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { KandlMark } from "../components/KandlLogo.tsx";
import { authClient } from "./authClient.ts";
import { Notice, errorMessage } from "./fields.tsx";

/** Seconds the resend button stays disabled after a send (hub also caps
 *  account mail per address; this just stops click-spam in the UI). */
export const RESEND_COOLDOWN_SEC = 30;

export function useResendCooldown(initialSec = 0) {
  const [cooldown, setCooldown] = useState(initialSec);
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);
  return { cooldown, startCooldown: () => setCooldown(RESEND_COOLDOWN_SEC) };
}

/**
 * Dedicated post-sign-up screen: "Email confirmation sent — check your
 * inbox". Rendered full-screen by AuthDialog after register (and after a
 * login attempt on an unconfirmed account). The account is inert until
 * the link is clicked — copy says so plainly, including the honest
 * mailer-not-configured state where no link has actually been sent.
 */
export function ConfirmationSentView({
  email,
  mailerConfigured,
  signedIn,
  onWrongEmail,
  onPrimary,
  primaryLabel,
}: {
  email: string;
  mailerConfigured: boolean;
  signedIn: boolean;
  /** "Wrong email? Sign up again" — back to the sign-up form. */
  onWrongEmail: () => void;
  onPrimary: () => void;
  primaryLabel: string;
}) {
  const [resendBusy, setResendBusy] = useState(false);
  const [resendMsg, setResendMsg] = useState<string | null>(null);
  const [mailerOff, setMailerOff] = useState(!mailerConfigured);
  const { cooldown, startCooldown } = useResendCooldown(
    mailerConfigured ? RESEND_COOLDOWN_SEC : 0,
  );
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const resend = async () => {
    if (resendBusy || cooldown > 0) return;
    setResendBusy(true);
    setResendMsg(null);
    try {
      const res = await authClient.resendConfirmation(email);
      if (res.mailerConfigured === false) {
        setMailerOff(true);
        setResendMsg(
          "Email sending isn't configured on the hub yet, so no link can be sent. Your account is saved and stays inactive until confirmation is possible.",
        );
      } else {
        setMailerOff(false);
        setResendMsg("Confirmation email sent again. Check your inbox and spam folder.");
        startCooldown();
      }
    } catch (err) {
      setResendMsg(errorMessage(err));
    } finally {
      setResendBusy(false);
    }
  };

  return (
    <div className="space-y-5 text-center">
      <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
        <KandlMark className="h-4 w-4" />
        Kandl Charts
      </div>
      <div
        className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full ${
          mailerOff ? "bg-amber-500/15 text-amber-600" : "bg-[#089981]/15 text-[#089981]"
        }`}
      >
        {mailerOff ? <MailWarning className="h-7 w-7" /> : <MailCheck className="h-7 w-7" />}
      </div>
      <div className="space-y-2">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-xl font-semibold leading-tight outline-none"
        >
          {mailerOff ? "Email confirmation pending" : "Email confirmation sent"}
        </h2>
        {mailerOff ? (
          <p className="text-sm leading-relaxed text-muted-foreground">
            Your account is created for{" "}
            <span className="font-medium text-foreground">{email}</span>, but email sending
            isn't configured on the hub yet, so no confirmation link has been sent. The
            account can't be used until the email is confirmed — resend once mail is set up.
          </p>
        ) : (
          <p className="text-sm leading-relaxed text-muted-foreground">
            Check your inbox — we sent a confirmation link to{" "}
            <span className="font-medium text-foreground">{email}</span>. Click it to
            activate your account. The link expires in 24 hours, and the account can't be
            used until it's confirmed.
            {signedIn ? " You're signed in on this device." : ""}
          </p>
        )}
        {!mailerOff && (
          <p className="text-xs text-muted-foreground">
            Nothing there? Check spam / promotions, then resend.
          </p>
        )}
      </div>

      {resendMsg && <Notice tone="info">{resendMsg}</Notice>}

      <div className="space-y-2.5">
        <button
          type="button"
          onClick={onPrimary}
          className="w-full rounded-md bg-[#089981] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#067a68]"
        >
          {primaryLabel}
        </button>
        <button
          type="button"
          onClick={() => void resend()}
          disabled={resendBusy || cooldown > 0}
          className="flex w-full items-center justify-center gap-2 rounded-md border border-border px-4 py-2.5 text-sm font-medium transition-colors hover:bg-secondary disabled:opacity-50"
        >
          {resendBusy && <Loader2 className="h-4 w-4 animate-spin" />}
          {cooldown > 0
            ? `Resend confirmation email (${cooldown}s)`
            : "Resend confirmation email"}
        </button>
        <button
          type="button"
          onClick={onWrongEmail}
          className="text-sm font-medium text-muted-foreground underline underline-offset-2 transition-colors hover:text-foreground"
        >
          Wrong email? Sign up again
        </button>
      </div>
    </div>
  );
}
