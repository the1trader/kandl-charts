/**
 * Transactional mail seam for account email (confirmation, email-change
 * confirmation, password reset).
 *
 * Provider: Resend (https://resend.com) via plain `fetch` — no SDK, no
 * new dependency. Configure with:
 *   RESEND_API_KEY  — Resend API key (secret, hub env only)
 *   MAIL_FROM       — verified sender, e.g. "Kandl <no-reply@kandl.one>"
 *                     (the domain must be verified in Resend: SPF/DKIM DNS)
 *   APP_BASE_URL    — link base, default https://kandl.one
 *
 * Anti-spam rule (owner): an address receives NOTHING beyond the
 * confirmation email itself until ownership is confirmed. Callers in
 * auth.ts enforce that (reset mail only goes to verified addresses);
 * this module just sends what it is told to send.
 *
 * When unconfigured, `send` returns { sent: false } and logs a clear
 * warning — it never pretends mail went out. Callers surface that to
 * the user ("confirmation email could not be sent") and /api/health
 * exposes `mailerConfigured: false`.
 */

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface MailSendResult {
  sent: boolean;
  /** Machine-readable reason when not sent: "not_configured" | "provider_error". */
  reason?: string;
}

export interface Mailer {
  readonly configured: boolean;
  send(message: MailMessage): Promise<MailSendResult>;
}

export interface MailerConfig {
  resendApiKey?: string;
  mailFrom?: string;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
  logger?: Pick<Console, "warn" | "error">;
}

const RESEND_ENDPOINT = "https://api.resend.com/emails";

export class ResendMailer implements Mailer {
  readonly configured: boolean;
  private readonly apiKey: string;
  private readonly from: string;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: Pick<Console, "warn" | "error">;
  private warnedUnconfigured = false;

  constructor(config: MailerConfig = {}) {
    this.apiKey = config.resendApiKey?.trim() || "";
    this.from = config.mailFrom?.trim() || "";
    this.configured = Boolean(this.apiKey && this.from);
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.logger = config.logger ?? console;
  }

  async send(message: MailMessage): Promise<MailSendResult> {
    if (!this.configured) {
      if (!this.warnedUnconfigured) {
        this.warnedUnconfigured = true;
        this.logger.warn(
          "[KandlHub] Mailer not configured: set RESEND_API_KEY and MAIL_FROM " +
            "to send account confirmation / password-reset email. " +
            "Sign-ups cannot confirm their email until then.",
        );
      }
      return { sent: false, reason: "not_configured" };
    }
    try {
      const res = await this.fetchImpl(RESEND_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: this.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        // Never log the message body — it contains a live token link.
        this.logger.error(`[KandlHub] Resend send failed: HTTP ${res.status}`);
        return { sent: false, reason: "provider_error" };
      }
      return { sent: true };
    } catch (err) {
      this.logger.error(
        `[KandlHub] Resend send failed: ${err instanceof Error ? err.message : "network error"}`,
      );
      return { sent: false, reason: "provider_error" };
    }
  }
}

/** Build the mailer from hub config values (env parsed in config.ts). */
export function createMailer(config: {
  resendApiKey?: string;
  mailFrom?: string;
}): Mailer {
  return new ResendMailer(config);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function shell(heading: string, body: string, ctaLabel: string, link: string, footer: string): string {
  return [
    `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111">`,
    `<h1 style="font-size:20px;margin:0 0 12px">${escapeHtml(heading)}</h1>`,
    `<p style="font-size:15px;line-height:1.5;margin:0 0 20px">${escapeHtml(body)}</p>`,
    `<p style="margin:0 0 20px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:15px">${escapeHtml(ctaLabel)}</a></p>`,
    `<p style="font-size:13px;color:#555;line-height:1.5;margin:0 0 20px">Button not working? Copy this link into your browser:<br><a href="${escapeHtml(link)}" style="color:#111;word-break:break-all">${escapeHtml(link)}</a></p>`,
    `<p style="font-size:13px;color:#555;line-height:1.5;margin:0">${escapeHtml(footer)}</p>`,
    `</div>`,
  ].join("");
}

export function confirmationEmail(to: string, link: string): MailMessage {
  const footer =
    "This link expires in 24 hours. If you didn't create a Kandl account, ignore this email — no account will be activated.";
  return {
    to,
    subject: "Confirm your Kandl account",
    text: `Confirm your Kandl account:\n\n${link}\n\n${footer}`,
    html: shell("Confirm your Kandl account", "Tap the button to confirm this email address and activate your account.", "Confirm email", link, footer),
  };
}

export function emailChangeConfirmationEmail(to: string, link: string): MailMessage {
  const footer =
    "This link expires in 24 hours. Your current email stays active until you confirm. If you didn't request this change, ignore this email.";
  return {
    to,
    subject: "Confirm your new Kandl email",
    text: `Confirm your new Kandl email address:\n\n${link}\n\n${footer}`,
    html: shell("Confirm your new email", "Tap the button to make this the email address for your Kandl account.", "Confirm new email", link, footer),
  };
}

export function passwordResetEmail(to: string, link: string): MailMessage {
  const footer =
    "This link expires in 1 hour and can be used once. If you didn't request a password reset, ignore this email — your password won't change.";
  return {
    to,
    subject: "Reset your Kandl password",
    text: `Reset your Kandl password:\n\n${link}\n\n${footer}`,
    html: shell("Reset your password", "Tap the button to choose a new password for your Kandl account.", "Reset password", link, footer),
  };
}

/**
 * Sent when an access request is approved: the one-time, email-bound
 * invite link. The recipient asked for access, so this is solicited mail;
 * it still draws on the shared daily email budget (see accessRequests.ts).
 */
export function inviteEmail(to: string, link: string, expiresDays = 14): MailMessage {
  const footer =
    `This invite link expires in ${expiresDays} days and can be used once. ` +
    `Sign up with this email address (${to}) — the invite is bound to it. ` +
    "If you didn't request access to Kandl, ignore this email.";
  return {
    to,
    subject: "You're invited to Kandl",
    text: `Your Kandl access request was approved.\n\nCreate your account:\n\n${link}\n\n${footer}`,
    html: shell(
      "You're invited to Kandl",
      "Your access request was approved. Tap the button to create your account.",
      "Create account",
      link,
      footer,
    ),
  };
}

/**
 * Sent when someone tries to register with an already-registered,
 * already-verified address. Only ever goes to a confirmed address, so it
 * doesn't break the anti-spam rule; it lets the owner know (and log in /
 * reset instead) without the register response revealing anything.
 */
export function accountExistsEmail(to: string, appBaseUrl: string): MailMessage {
  const link = `${appBaseUrl.replace(/\/+$/, "")}/chart?auth=login`;
  const footer = "If this wasn't you, ignore this email — nothing about your account changed.";
  return {
    to,
    subject: "You already have a Kandl account",
    text: `Someone (hopefully you) tried to sign up for Kandl with this email, but an account already exists.\n\nLog in: ${link}\nForgot your password? Use "Forgot password" on the login screen.\n\n${footer}`,
    html: shell(
      "You already have a Kandl account",
      "Someone (hopefully you) tried to sign up with this email, but an account already exists. Log in instead, or use “Forgot password” on the login screen.",
      "Log in",
      link,
      footer,
    ),
  };
}
