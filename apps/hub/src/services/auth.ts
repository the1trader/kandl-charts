import crypto from "node:crypto";
import type { AuthTokenPurpose, SqliteStore, StoredUser } from "../store/sqliteStore.ts";
import {
  accountExistsEmail,
  confirmationEmail,
  emailChangeConfirmationEmail,
  passwordResetEmail,
  ResendMailer,
  type Mailer,
} from "./mailer.ts";
import { hashInviteCode } from "./invites.ts";
import { BusyError, ConcurrencySemaphore } from "./security.ts";

/**
 * Real user accounts for Kandl Charts sign-up gating.
 *
 * Watching the chart is free; drawing / favorites / customization require
 * an account. Accounts live on the hub (SQLite `users` + `auth_sessions`):
 * passwords are scrypt-hashed with a per-user salt, access tokens
 * (45 min) and rotating refresh tokens (30-day family) are random and
 * stored only as SHA-256 hashes. Legacy 30-day session rows (family_id
 * null) keep working until expiry or migrate on first refresh call.
 *
 * This complements — never replaces — the ACCESS_TOKENS fan-out hardening:
 * a named access token still resolves to its owner identity first, and
 * anonymous requests still fail closed on market-data routes. A session
 * token is just another credential `resolveUserId` can resolve.
 *
 * Email ownership is config-gated (EMAIL_VERIFICATION_REQUIRED, default
 * OFF — owner decision 2026-12-18 while the mailer is unconfigured):
 * - OFF: register auto-verifies and returns a session immediately; an
 *   existing unverified account auto-verifies on first correct-password
 *   login (self-healing, no DB surgery); no confirmation mail is sent.
 * - ON: a new account is UNVERIFIED and inert — login is blocked until
 *   the confirmation link is clicked, so an unconfirmed address can
 *   never operate an account and receives nothing beyond the
 *   confirmation email (reset mail only to verified addresses).
 *   Register / resend / forgot responses are generic and identical
 *   whether or not the email exists (no enumeration); the owner of an
 *   already-verified address gets an "account exists" email instead.
 * All verification flows stay intact either way. Accounts created
 * before confirmation shipped are grandfathered verified by migration.
 */

export const SESSION_TOKEN_PREFIX = "ks1_";
export const REFRESH_TOKEN_PREFIX = "kr1_";
/** Legacy single-token session lifetime; also the refresh-family lifetime. */
export const DEFAULT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
/**
 * Access-token lifetime: 45 minutes. Short enough that a leaked access
 * token (logs, screenshot, XSS exfil) is near-useless within the hour,
 * long enough that silent refresh is rare (~once per trading session
 * segment), survives hub restarts/deploys and laptop sleep without a
 * refresh storm, and WS tickets (30s, minted from access) never race it.
 */
export const DEFAULT_ACCESS_TTL_MS = 45 * 60 * 1000;
/** Refresh family lifetime: absolute 30 days from login, never extended
 *  by rotation — same outer bound the legacy 30-day session had. */
export const DEFAULT_REFRESH_TTL_MS = DEFAULT_SESSION_TTL_MS;
/**
 * Multi-tab race grace: a just-rotated refresh token presented again
 * within this window is treated as a second tab that refreshed
 * concurrently (both tabs held the same token; one won), NOT theft.
 * It receives its own successor in the same family. After the window,
 * reuse of a rotated token revokes the whole family.
 */
export const DEFAULT_REFRESH_REUSE_GRACE_MS = 30 * 1000;

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

export const CONFIRM_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24h
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1h
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 20;
const USERNAME_RE = /^[a-z0-9_]+$/;
/** Names that must never be claimable by a public sign-up. */
export const RESERVED_USERNAMES = new Set([
  "admin", "administrator", "kandl", "kandlcharts", "support", "owner",
  "thomas", "root", "system", "moderator", "mod", "staff", "team",
  "official", "help", "info", "contact", "security", "billing",
  "api", "www", "mail", "null", "undefined", "anonymous", "guest",
  "user", "users", "login", "signup", "register", "chart", "charts",
]);

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const EMAIL_MAX_LENGTH = 254;
export const NAME_MAX_LENGTH = 80;

// Deliberately permissive shape check (one @, dotted domain, no spaces);
// deliverability is not verified — email verification is out of scope.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface PublicUser {
  id: string;
  email: string;
  username: string | null;
  emailVerified: boolean;
  /** New email awaiting confirmation, if a change is in flight. */
  pendingEmail: string | null;
  name: string;
  firstName: string | null;
  lastName: string | null;
  roles: string[];
  status: string;
  createdAt: string; // ISO 8601
}

/**
 * Generic, enumeration-safe response for register / resend-confirmation /
 * forgot-password. Identical shape and values whether or not the email
 * has an account. `confirmationEmailSent` reflects whether the mailer is
 * configured and accepted the send path — when no provider is configured
 * it is false and `message` says so plainly (never fake success).
 */
export interface GenericEmailResult {
  ok: true;
  emailVerificationRequired: boolean;
  confirmationEmailSent: boolean;
  mailerConfigured: boolean;
  message: string;
}

/** Register with verification OFF: account auto-verified, session issued. */
export interface RegisterSuccess extends AuthSuccess {
  ok: true;
  emailVerificationRequired: false;
  confirmationEmailSent: false;
  mailerConfigured: boolean;
  message: string;
}

export type RegisterResult = GenericEmailResult | RegisterSuccess;

export interface AuthSuccess {
  /** Access token (45 min) — `token` kept for backward compatibility. */
  token: string;
  accessToken: string;
  /** Access expiry, epoch ms. `expiresAt` kept for backward compatibility. */
  expiresAt: number;
  accessExpiresAt: number;
  /** Rotating refresh token — returned once, stored only as a hash. */
  refreshToken: string;
  refreshExpiresAt: number;
  user: PublicUser;
  /**
   * Concurrent-session policy, stated plainly so clients can message it:
   * at most `maxSessionsPerUser` device sessions (token families) per
   * account; signing in beyond that revokes the OLDEST session whole.
   * Live chart tabs are capped separately per plan (maxActiveTabs,
   * enforced at WS upgrade with a user-facing message).
   */
  sessionPolicy: { maxSessionsPerUser: number; overflow: "oldest_revoked" };
}

export class AuthError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfterSec?: number,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export function normalizeEmail(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

export function validateEmail(email: string): string | null {
  if (!email || email.length > EMAIL_MAX_LENGTH || !EMAIL_RE.test(email)) {
    return "Enter a valid email address.";
  }
  return null;
}

export function validatePassword(password: unknown): string | null {
  if (typeof password !== "string" || password.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`;
  }
  return null;
}

export function normalizeUsername(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

/** Returns an error message, or null when the (normalized) username is valid. */
export function validateUsername(username: string): string | null {
  if (
    username.length < USERNAME_MIN_LENGTH ||
    username.length > USERNAME_MAX_LENGTH ||
    !USERNAME_RE.test(username)
  ) {
    return `Username must be ${USERNAME_MIN_LENGTH}-${USERNAME_MAX_LENGTH} characters: lowercase letters, numbers, underscores.`;
  }
  if (RESERVED_USERNAMES.has(username)) return "That username is reserved.";
  return null;
}

export function toPublicUser(user: StoredUser): PublicUser {
  const parts = user.name.trim().split(/\s+/).filter(Boolean);
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    emailVerified: user.emailVerifiedAt != null,
    pendingEmail: user.pendingEmail,
    name: user.name,
    firstName: parts[0] ?? null,
    lastName: parts.length > 1 ? parts.slice(1).join(" ") : null,
    roles: ["user"],
    status: "active",
    createdAt: new Date(user.createdAt).toISOString(),
  };
}

function scryptAsync(password: string, salt: Buffer, keylen: number, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, { N: n, r, p, maxmem: SCRYPT_MAXMEM }, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(password, salt, SCRYPT_KEYLEN, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64")}$${derived.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  // Bound parameters from storage so a corrupt/hostile row can't turn
  // verification into a memory/CPU denial of service.
  if (n < 1024 || n > 2 ** 20 || r < 1 || r > 32 || p < 1 || p > 16) return false;
  const salt = Buffer.from(parts[4]!, "base64");
  const expected = Buffer.from(parts[5]!, "base64");
  if (salt.length === 0 || expected.length === 0 || expected.length > 256) return false;
  const derived = await scryptAsync(password, salt, expected.length, n, r, p);
  return crypto.timingSafeEqual(derived, expected);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

export function isSessionToken(token: string): boolean {
  return token.startsWith(SESSION_TOKEN_PREFIX) && token.length > SESSION_TOKEN_PREFIX.length + 16;
}

export function isRefreshToken(token: string): boolean {
  return token.startsWith(REFRESH_TOKEN_PREFIX) && token.length > REFRESH_TOKEN_PREFIX.length + 16;
}

/**
 * Fixed-window attempt limiter. Keys are caller-chosen (ip, ip+email).
 * In-memory only: a hub restart resets counters, which is acceptable for
 * the basic lockout this provides (credential stuffing still has to get
 * past scrypt cost + per-account caps while the hub is up).
 */
export class AttemptLimiter {
  private buckets = new Map<string, { count: number; windowStart: number }>();

  constructor(
    private readonly maxAttempts: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
    private readonly maxKeys = 8_192,
  ) {}

  /** Seconds until the caller may retry, or 0 when under the limit. */
  retryAfterSec(key: string): number {
    const bucket = this.buckets.get(key);
    if (!bucket) return 0;
    const elapsed = this.now() - bucket.windowStart;
    if (elapsed >= this.windowMs) {
      this.buckets.delete(key);
      return 0;
    }
    if (bucket.count < this.maxAttempts) return 0;
    return Math.max(1, Math.ceil((this.windowMs - elapsed) / 1000));
  }

  record(key: string): void {
    const now = this.now();
    const bucket = this.buckets.get(key);
    if (!bucket || now - bucket.windowStart >= this.windowMs) {
      this.buckets.set(key, { count: 1, windowStart: now });
    } else {
      bucket.count += 1;
    }
    // Hard memory bound: an attacker spraying unique keys (ip:email)
    // must not grow this map without limit inside one window.
    if (this.buckets.size > this.maxKeys) {
      for (const [k, b] of this.buckets) {
        if (now - b.windowStart >= this.windowMs) this.buckets.delete(k);
      }
      if (this.buckets.size > this.maxKeys) {
        const toDrop = Math.max(1, Math.floor(this.maxKeys / 4));
        let dropped = 0;
        for (const k of this.buckets.keys()) {
          this.buckets.delete(k);
          dropped += 1;
          if (dropped >= toDrop) break;
        }
      }
    }
  }

  clear(key: string): void {
    this.buckets.delete(key);
  }
}

export interface AuthServiceOptions {
  /** Transactional mailer; defaults to unconfigured (honest no-send). */
  mailer?: Mailer;
  /** Base for email links, default https://kandl.one. */
  appBaseUrl?: string;
  /** Require email confirmation before login. Default true (mandatory, main behavior); flag can disable. */
  emailVerificationRequired?: boolean;
  /** Legacy alias: sets refresh-family lifetime (and access if unset in tests). */
  sessionTtlMs?: number;
  accessTtlMs?: number;
  refreshTtlMs?: number;
  refreshReuseGraceMs?: number;
  /** Security event sink (reuse detection). Never receives secrets. */
  onSecurityEvent?: (event: { type: string; userId: string; familyId: string }) => void;
  /** Failed logins per ip+email before lockout (default 10 / 15 min). */
  loginFailureLimit?: number;
  loginFailureWindowMs?: number;
  /** Total login attempts per IP across all emails (default 25 / 15 min). */
  loginIpLimit?: number;
  /**
   * Failed logins per ACCOUNT (email) across ALL IPs before lockout
   * (default 15 / 15 min). Without this, credential stuffing with
   * rotating IPs faces only scrypt cost per guess. Keyed by the
   * supplied email whether or not the account exists, so the 429
   * confirms nothing. Trade-off: an attacker can lock a victim out
   * for one window — bounded, self-healing, and preferable to
   * unbounded guessing. Cleared on successful login.
   */
  loginAccountFailureLimit?: number;
  /** Registrations per ip before lockout (default 20 / hour). */
  registerLimit?: number;
  registerWindowMs?: number;
  /** Max concurrent scrypt operations to prevent 256MB VM OOM (default 2). */
  maxConcurrentScrypt?: number;
  /** Max queued scrypt waiters before 503 backpressure (default 6). */
  maxQueuedScrypt?: number;
  /** Max persisted sessions per user (default 10). */
  maxSessionsPerUser?: number;
  /**
   * Sign-up gate. Production config defaults to "invite" (club members
   * only: one-time invite code or allowlisted email); the service-level
   * default stays "open" so direct unit construction is unchanged.
   */
  signupMode?: "invite" | "open";
  /** Preset allowlist emails (env): may register in invite mode without
   *  an invite code, same as DB allowlist rows. Normalized lowercase. */
  presetAllowlistEmails?: Set<string>;
  now?: () => number;
}

export const INVITE_REQUIRED_MESSAGE =
  "Kandl is for club members — ask Thomas for an invite link, or sign up with the email he approved.";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Global auth-email budget vs Resend free 100/day: 80 total, of which
 *  non-confirmation mail (reset/exists/change) may use at most 60 —
 *  20/day stays reserved for legit invite-registration confirmations. */
export const AUTH_EMAIL_DAILY_BUDGET = 80;
export const AUTH_EMAIL_NONCONFIRM_DAILY_BUDGET = 60;

interface RateRule {
  bucket: string;
  limits: Array<{ max: number; windowMs: number }>;
  cooldownMs?: number;
}

export class AuthService {
  private readonly loginFailureLimit: number;
  private readonly loginFailureWindowMs: number;
  private readonly loginIpLimit: number;
  private readonly registerLimit: number;
  private readonly registerWindowMs: number;
  private readonly accessTtlMs: number;
  private readonly refreshTtlMs: number;
  private readonly refreshReuseGraceMs: number;
  private readonly onSecurityEvent: AuthServiceOptions["onSecurityEvent"];
  private readonly loginFailures: AttemptLimiter;
  private readonly loginAccountFailures: AttemptLimiter;
  private readonly loginIpLimiter: AttemptLimiter;
  private readonly registerAttempts: AttemptLimiter;
  /** Token redemption attempts (verify/reset) per ip — same shape as login lockout. */
  private readonly tokenAttempts: AttemptLimiter;
  /** Outbound account mail per purpose+address: a victim address must not be mail-bombed. */
  private readonly emailSends: AttemptLimiter;
  private readonly mailer: Mailer;
  private readonly appBaseUrl: string;
  private readonly verificationRequired: boolean;
  private readonly scryptGate: ConcurrencySemaphore;
  private readonly maxSessionsPerUser: number;
  private readonly signupMode: "invite" | "open";
  private readonly presetAllowlistEmails: Set<string>;
  private readonly now: () => number;
  private dummyHashPromise: Promise<string> | null = null;
  /** Monotonic session-issue clock: pruneExcessUserSessions orders by
   *  last_seen_at, and same-millisecond logins tie — the tie could evict
   *  the NEWEST session instead of the oldest. Stamping each new family
   *  strictly after the previous issue makes eviction order correct. */
  private lastSessionIssuedAt = 0;

  get mailerConfigured(): boolean {
    return this.mailer.configured;
  }

  get emailVerificationRequired(): boolean {
    return this.verificationRequired;
  }

  constructor(
    private readonly store: SqliteStore,
    opts: AuthServiceOptions = {},
  ) {
    // sessionTtlMs (legacy option) bounds the family; a short test TTL
    // also caps access so expiry tests keep their meaning.
    this.refreshTtlMs = opts.refreshTtlMs ?? opts.sessionTtlMs ?? DEFAULT_REFRESH_TTL_MS;
    this.accessTtlMs = Math.min(opts.accessTtlMs ?? DEFAULT_ACCESS_TTL_MS, this.refreshTtlMs);
    this.refreshReuseGraceMs = opts.refreshReuseGraceMs ?? DEFAULT_REFRESH_REUSE_GRACE_MS;
    this.onSecurityEvent = opts.onSecurityEvent;
    this.now = opts.now ?? Date.now;
    this.loginFailureLimit = opts.loginFailureLimit ?? 10;
    this.loginFailureWindowMs = opts.loginFailureWindowMs ?? 15 * 60 * 1000;
    this.loginIpLimit = opts.loginIpLimit ?? 25;
    // Persisted register cap per IP (was in-memory 20/hr): club sign-ups
    // are invite-gated, so a tight cap only bites farming/NAT abuse.
    this.registerLimit = opts.registerLimit ?? 5;
    this.registerWindowMs = opts.registerWindowMs ?? HOUR_MS;
    this.loginFailures = new AttemptLimiter(
      opts.loginFailureLimit ?? 10,
      opts.loginFailureWindowMs ?? 15 * 60 * 1000,
      this.now,
    );
    this.loginAccountFailures = new AttemptLimiter(
      opts.loginAccountFailureLimit ?? 15,
      opts.loginFailureWindowMs ?? 15 * 60 * 1000,
      this.now,
    );
    this.loginIpLimiter = new AttemptLimiter(
      opts.loginIpLimit ?? 25,
      opts.loginFailureWindowMs ?? 15 * 60 * 1000,
      this.now,
    );
    this.registerAttempts = new AttemptLimiter(
      opts.registerLimit ?? 5,
      opts.registerWindowMs ?? 60 * 60 * 1000,
      this.now,
    );
    this.tokenAttempts = new AttemptLimiter(10, 15 * 60 * 1000, this.now);
    this.emailSends = new AttemptLimiter(3, 60 * 60 * 1000, this.now);
    this.mailer = opts.mailer ?? new ResendMailer();
    this.appBaseUrl = (opts.appBaseUrl?.trim() || "https://kandl.one").replace(/\/+$/, "");
    this.verificationRequired = opts.emailVerificationRequired ?? true;
    this.scryptGate = new ConcurrencySemaphore(
      opts.maxConcurrentScrypt ?? 2,
      opts.maxQueuedScrypt ?? 6,
    );
    this.maxSessionsPerUser = opts.maxSessionsPerUser ?? 10;
    this.signupMode = opts.signupMode ?? "open";
    this.presetAllowlistEmails = new Set(
      [...(opts.presetAllowlistEmails ?? [])].map((e) => e.trim().toLowerCase()).filter(Boolean),
    );
  }

  // ── Persisted rate limiting (SQLite auth_rate_events) ──────
  // Buckets are SHA-256 hashed so raw emails/IPs never sit in the DB.
  // All checks+records are synchronous sqlite — no await between check
  // and record, so concurrent requests cannot race past a cap.

  private rateBucket(key: string): string {
    return crypto.createHash("sha256").update(key, "utf8").digest("hex").slice(0, 32);
  }

  /** Seconds until under the cap, or 0. Mirrors AttemptLimiter semantics. */
  private rateRetryAfterSec(key: string, max: number, windowMs: number): number {
    const bucket = this.rateBucket(key);
    const now = this.now();
    if (this.store.countRateEvents(bucket, now - windowMs) < max) return 0;
    const oldest = this.store.oldestRateEventAt(bucket, now - windowMs);
    if (oldest == null) return 0;
    return Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
  }

  private rateRecord(key: string): void {
    this.store.recordRateEvent(this.rateBucket(key), this.now());
  }

  private rateClear(key: string): void {
    this.store.clearRateEvents(this.rateBucket(key));
  }

  /**
   * Atomically check every rule (windows + cooldown) and, only if all
   * pass, record one event in each bucket. Returns false when capped —
   * nothing is recorded, so over-limit probing doesn't extend lockouts.
   */
  private tryConsumeRates(rules: RateRule[]): boolean {
    const now = this.now();
    for (const rule of rules) {
      const bucket = this.rateBucket(rule.bucket);
      if (rule.cooldownMs) {
        const last = this.store.lastRateEventAt(bucket);
        if (last != null && now - last < rule.cooldownMs) return false;
      }
      for (const limit of rule.limits) {
        if (this.store.countRateEvents(bucket, now - limit.windowMs) >= limit.max) return false;
      }
    }
    for (const rule of rules) this.store.recordRateEvent(this.rateBucket(rule.bucket), now);
    return true;
  }

  private async runScrypt<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await this.scryptGate.run(fn);
    } catch (err) {
      if (err instanceof BusyError) {
        throw new AuthError(503, "SERVER_BUSY", err.message, err.retryAfterSec);
      }
      throw err;
    }
  }

  /**
   * Verification ON: create an UNVERIFIED account, email a confirmation
   * link, issue no session; response generic/enumeration-safe (see file
   * header). Verification OFF (default): auto-verify, return a session
   * immediately, send no mail; an existing email is a plain EMAIL_TAKEN
   * (web routes to login, where an unverified account self-heals).
   * USERNAME_TAKEN is explicit either way: usernames are public.
   */
  async register(input: {
    email?: unknown;
    password?: unknown;
    username?: unknown;
    name?: unknown;
    firstName?: unknown;
    lastName?: unknown;
    /** One-time club invite code (invite mode; alternative: allowlisted email). */
    inviteCode?: unknown;
    ip?: string;
  }): Promise<RegisterResult> {
    const ip = input.ip || "unknown";
    const retry = this.rateRetryAfterSec(`register:${ip}`, this.registerLimit, this.registerWindowMs);
    if (retry > 0) {
      throw new AuthError(429, "RATE_LIMITED", "Too many sign-up attempts. Please try again later.", retry);
    }

    const email = normalizeEmail(input.email);
    const emailError = validateEmail(email);
    if (emailError) throw new AuthError(400, "INVALID_EMAIL", emailError);
    const passwordError = validatePassword(input.password);
    if (passwordError) throw new AuthError(400, "INVALID_PASSWORD", passwordError);

    const username = normalizeUsername(input.username);
    if (username) {
      const usernameError = validateUsername(username);
      if (usernameError) throw new AuthError(400, "INVALID_USERNAME", usernameError);
    }

    const name = resolveDisplayName(input);
    if (name.length > NAME_MAX_LENGTH) {
      throw new AuthError(400, "INVALID_NAME", `Name must be at most ${NAME_MAX_LENGTH} characters.`);
    }

    // Club-members gate (invite mode): allowlisted email OR a valid
    // one-time invite code. Checked before the existing-account lookup
    // so the response never enumerates registered emails; existing
    // members use login / resend-confirmation, which stay ungated.
    // The code is only *consumed* atomically with new-user creation
    // below — a re-register of an existing email never burns it.
    let inviteCodeHash: string | null = null;
    if (this.signupMode === "invite" && !this.store.isAllowlisted(email) && !this.presetAllowlistEmails.has(email)) {
      const code = typeof input.inviteCode === "string" ? input.inviteCode.trim() : "";
      const invite = code ? this.store.getInviteByCodeHash(hashInviteCode(code)) : null;
      const valid =
        invite != null &&
        invite.usedAt == null &&
        invite.revokedAt == null &&
        invite.expiresAt > this.now() &&
        (invite.email == null || invite.email === email);
      if (!valid) {
        // Failed invite attempts are rate-limited per IP (code guessing),
        // but never burn the email's confirmation quota.
        const failRetry = this.rateRetryAfterSec(`invite-fail:${ip}`, 10, HOUR_MS);
        if (failRetry > 0) {
          throw new AuthError(429, "RATE_LIMITED", "Too many sign-up attempts. Please try again later.", failRetry);
        }
        this.rateRecord(`invite-fail:${ip}`);
        throw new AuthError(403, "INVITE_REQUIRED", INVITE_REQUIRED_MESSAGE);
      }
      inviteCodeHash = invite.codeHash;
    }

    // Count only attempts that passed validation + invite gate, so a
    // typo'd email or missing invite doesn't burn the register quota.
    this.rateRecord(`register:${ip}`);

    const existing = this.store.getUserByEmail(email);
    if (username) {
      // Only a genuinely new account claims the username; a re-register
      // of an existing email ignores it, so it must not release a squat
      // it won't take.
      this.assertUsernameClaimable(username, existing?.id, !existing);
    }

    if (existing) {
      if (!this.verificationRequired) {
        throw new AuthError(409, "EMAIL_TAKEN", "An account with this email already exists. Log in instead.");
      }
      // Never modify the existing account from a public register call
      // (password/username in this request are ignored).
      if (existing.emailVerifiedAt != null) {
        await this.sendAccountMail(`exists:${email}`, () =>
          this.mailer.send(accountExistsEmail(email, this.appBaseUrl)),
        );
      } else {
        await this.sendConfirmation(existing);
      }
      return this.genericEmailResult();
    }

    const user: StoredUser = {
      id: `usr_${crypto.randomUUID()}`,
      email,
      name,
      passwordHash: await this.runScrypt(() => hashPassword(input.password as string)),
      createdAt: this.now(),
      username: username || null,
      emailVerifiedAt: this.verificationRequired ? null : this.now(),
      pendingEmail: null,
    };
    try {
      if (inviteCodeHash) {
        // Atomic consume: exactly one racer wins the one-time code.
        const consumed = this.store.createUserWithInvite(user, inviteCodeHash, this.now());
        if (!consumed) {
          throw new AuthError(403, "INVITE_REQUIRED", INVITE_REQUIRED_MESSAGE);
        }
      } else {
        this.store.createUser(user);
      }
    } catch (err) {
      if (err instanceof AuthError) throw err;
      if (!this.verificationRequired) {
        throw new AuthError(409, "EMAIL_TAKEN", "An account with this email already exists. Log in instead.");
      }
      // Unique email/username race. Stay generic for email; a username
      // race is indistinguishable here, and the retry will surface
      // USERNAME_TAKEN cleanly if that was the cause.
      return this.genericEmailResult();
    }
    if (!this.verificationRequired) {
      return {
        ok: true,
        emailVerificationRequired: false,
        confirmationEmailSent: false,
        mailerConfigured: this.mailer.configured,
        message: "Account created. You're signed in.",
        ...this.issueSession(user),
      };
    }
    await this.sendConfirmation(user);
    return this.genericEmailResult();
  }

  /**
   * Confirm an email (sign-up or email-change) from the mailed link token.
   * A link clicked twice — or pre-fetched by a mail scanner, then clicked
   * by the human — resolves as alreadyVerified instead of an error when
   * the account's email is in fact confirmed. Possession of the token is
   * the credential either way, so this leaks nothing new.
   */
  async verifyEmail(
    input: { token?: unknown; ip?: string },
  ): Promise<{ user: PublicUser; alreadyVerified?: boolean }> {
    const prior = this.peekVerifiedToken(input.token);
    if (prior) return { user: prior, alreadyVerified: true };
    const record = this.redeemToken(input.token, input.ip, ["email_verify", "email_change"]);
    const user = this.store.getUserById(record.userId);
    if (!user) throw invalidTokenError();

    if (record.purpose === "email_verify") {
      if (user.email !== record.email) throw invalidTokenError();
      if (user.emailVerifiedAt == null) this.store.markEmailVerified(user.id, this.now());
    } else {
      // email_change: promote pending -> active, unless someone else
      // claimed the address in the meantime.
      if (user.pendingEmail !== record.email) throw invalidTokenError();
      const holder = this.store.getUserByEmail(record.email);
      if (holder && holder.id !== user.id) {
        this.store.setPendingEmail(user.id, null);
        throw new AuthError(409, "EMAIL_UNAVAILABLE", "That email address can't be used. Pick another.");
      }
      this.store.applyEmailChange(user.id, record.email, this.now());
    }
    const fresh = this.store.getUserById(user.id)!;
    return { user: toPublicUser(fresh) };
  }

  /** Generic: re-sends confirmation only if an unverified account exists. */
  async resendConfirmation(input: { email?: unknown; ip?: string }): Promise<GenericEmailResult> {
    if (!this.verificationRequired) return this.genericEmailResult();
    const email = normalizeEmail(input.email);
    const ip = input.ip || "unknown";
    if (!validateEmail(email)) {
      // Persisted caps, recorded regardless of account existence so the
      // response/state never probes existence: 3/day/email + 60s
      // cooldown, 5/hour + 20/day per IP. Over-limit = silent drop.
      const allowed = this.tryConsumeRates([
        {
          bucket: `resend:${email}`,
          limits: [{ max: 3, windowMs: DAY_MS }],
          cooldownMs: 60_000,
        },
        {
          bucket: `resend-ip:${ip}`,
          limits: [
            { max: 5, windowMs: HOUR_MS },
            { max: 20, windowMs: DAY_MS },
          ],
        },
      ]);
      if (allowed) {
        const user = this.store.getUserByEmail(email);
        if (user && user.emailVerifiedAt == null) await this.sendConfirmation(user);
      }
    }
    return this.genericEmailResult();
  }

  /**
   * Generic: sends a reset link only to a VERIFIED address (anti-spam:
   * unconfirmed addresses get nothing beyond the confirmation email).
   */
  async forgotPassword(input: { email?: unknown; ip?: string }): Promise<GenericEmailResult> {
    const email = normalizeEmail(input.email);
    const ip = input.ip || "unknown";
    if (!validateEmail(email)) {
      // Persisted caps, recorded regardless of account existence:
      // per-email 3/hour + 5/day + 60s cooldown; per-IP 5/hour +
      // 20/day. Over-limit = same generic response, no email, no token.
      const allowed = this.tryConsumeRates([
        {
          bucket: `forgot:${email}`,
          limits: [
            { max: 3, windowMs: HOUR_MS },
            { max: 5, windowMs: DAY_MS },
          ],
          cooldownMs: 60_000,
        },
        {
          bucket: `forgot-ip:${ip}`,
          limits: [
            { max: 5, windowMs: HOUR_MS },
            { max: 20, windowMs: DAY_MS },
          ],
        },
      ]);
      const user = allowed ? this.store.getUserByEmail(email) : null;
      if (user && user.emailVerifiedAt != null) {
        await this.sendAccountMail(`reset:${email}`, async () => {
          const token = this.issueAuthToken(user.id, "password_reset", email, RESET_TOKEN_TTL_MS);
          return this.mailer.send(
            passwordResetEmail(email, `${this.appBaseUrl}/reset-password?token=${token}`),
          );
        });
      }
    }
    return this.genericEmailResult(false, "reset");
  }

  /** Reset via mailed token. Revokes ALL sessions + outstanding tokens. */
  async resetPassword(input: {
    token?: unknown;
    newPassword?: unknown;
    ip?: string;
  }): Promise<{ ok: true }> {
    const passwordError = validatePassword(input.newPassword);
    if (passwordError) throw new AuthError(400, "INVALID_PASSWORD", passwordError);
    const record = this.redeemToken(input.token, input.ip, ["password_reset"]);
    const user = this.store.getUserById(record.userId);
    if (!user || user.email !== record.email) throw invalidTokenError();
    this.store.updatePasswordHash(user.id, await this.runScrypt(() => hashPassword(input.newPassword as string)));
    this.store.deleteSessionsForUser(user.id);
    this.store.deleteAuthTokensForUser(user.id);
    return { ok: true };
  }

  /** Normal password change (session required). Revokes OTHER sessions. */
  async changePassword(input: {
    userId: string;
    currentSessionToken: string;
    currentPassword?: unknown;
    newPassword?: unknown;
  }): Promise<{ ok: true }> {
    const user = this.store.getUserById(input.userId);
    if (!user) throw new AuthError(401, "UNAUTHORIZED", "Unauthorized");
    const failKey = `change-password:${user.id}`;
    const retry = this.rateRetryAfterSec(failKey, this.loginFailureLimit, this.loginFailureWindowMs);
    if (retry > 0) {
      throw new AuthError(429, "RATE_LIMITED", "Too many attempts. Please try again later.", retry);
    }
    const passwordError = validatePassword(input.newPassword);
    if (passwordError) throw new AuthError(400, "INVALID_PASSWORD", passwordError);
    const ok =
      typeof input.currentPassword === "string" &&
      (await this.runScrypt(() => verifyPassword(input.currentPassword as string, user.passwordHash)));
    if (!ok) {
      this.rateRecord(failKey);
      throw new AuthError(401, "INVALID_CREDENTIALS", "Current password is incorrect.");
    }
    this.rateClear(failKey);
    this.store.updatePasswordHash(user.id, await this.runScrypt(() => hashPassword(input.newPassword as string)));
    this.store.deleteSessionsForUser(user.id, hashSessionToken(input.currentSessionToken));
    this.store.deleteAuthTokensForUser(user.id, "password_reset");
    return { ok: true };
  }

  /**
   * Start an email change: password re-auth, new address parked in
   * pending_email, confirmation mailed to the NEW address. The current
   * email stays active (and login-able) until the link is clicked.
   */
  async changeEmail(input: {
    userId: string;
    newEmail?: unknown;
    password?: unknown;
  }): Promise<GenericEmailResult & { pendingEmail: string }> {
    const user = this.store.getUserById(input.userId);
    if (!user) throw new AuthError(401, "UNAUTHORIZED", "Unauthorized");
    const failKey = `change-email:${user.id}`;
    const retry = this.rateRetryAfterSec(failKey, this.loginFailureLimit, this.loginFailureWindowMs);
    if (retry > 0) {
      throw new AuthError(429, "RATE_LIMITED", "Too many attempts. Please try again later.", retry);
    }
    const newEmail = normalizeEmail(input.newEmail);
    const emailError = validateEmail(newEmail);
    if (emailError) throw new AuthError(400, "INVALID_EMAIL", emailError);
    if (newEmail === user.email) {
      throw new AuthError(400, "EMAIL_UNCHANGED", "That's already your email address.");
    }
    const ok =
      typeof input.password === "string" &&
      (await this.runScrypt(() => verifyPassword(input.password as string, user.passwordHash)));
    if (!ok) {
      this.rateRecord(failKey);
      throw new AuthError(401, "INVALID_CREDENTIALS", "Password is incorrect.");
    }
    this.rateClear(failKey);
    const holder = this.store.getUserByEmail(newEmail);
    if (holder && holder.id !== user.id) {
      // Authenticated probe still gets no explicit "exists" signal.
      throw new AuthError(409, "EMAIL_UNAVAILABLE", "That email address can't be used. Pick another.");
    }
    this.store.setPendingEmail(user.id, newEmail);
    let sent = false;
    await this.sendAccountMail(`email-change:${newEmail}`, async () => {
      const token = this.issueAuthToken(user.id, "email_change", newEmail, CONFIRM_TOKEN_TTL_MS);
      const result = await this.mailer.send(
        emailChangeConfirmationEmail(newEmail, `${this.appBaseUrl}/verify-email?token=${token}`),
      );
      sent = result.sent;
      return result;
    });
    return {
      ok: true,
      emailVerificationRequired: true,
      confirmationEmailSent: sent,
      mailerConfigured: this.mailer.configured,
      message: sent
        ? "Confirmation email sent to your new address. Your current email stays active until you confirm."
        : "Confirmation email could not be sent (mail is not configured on the hub yet). Your current email stays active.",
      pendingEmail: newEmail,
    };
  }

  getProfile(userId: string): PublicUser {
    const user = this.store.getUserById(userId);
    if (!user) throw new AuthError(401, "UNAUTHORIZED", "Unauthorized");
    return toPublicUser(user);
  }

  updateProfile(
    userId: string,
    patch: { username?: unknown; name?: unknown },
  ): PublicUser {
    const user = this.store.getUserById(userId);
    if (!user) throw new AuthError(401, "UNAUTHORIZED", "Unauthorized");
    const update: { username?: string | null; name?: string } = {};
    if (patch.username !== undefined) {
      const username = normalizeUsername(patch.username);
      const usernameError = validateUsername(username);
      if (usernameError) throw new AuthError(400, "INVALID_USERNAME", usernameError);
      this.assertUsernameClaimable(username, user.id, true);
      update.username = username;
    }
    if (patch.name !== undefined) {
      const name = typeof patch.name === "string" ? patch.name.trim() : "";
      if (name.length > NAME_MAX_LENGTH) {
        throw new AuthError(400, "INVALID_NAME", `Name must be at most ${NAME_MAX_LENGTH} characters.`);
      }
      update.name = name;
    }
    try {
      this.store.updateUserProfile(user.id, update);
    } catch {
      throw new AuthError(409, "USERNAME_TAKEN", "That username is taken. Pick another.");
    }
    return toPublicUser(this.store.getUserById(user.id)!);
  }

  /**
   * Admin: rename an account's username by email (operator account
   * recovery — e.g. claiming @the1trader for the owner's email when the
   * account was created under another name). If another account holds
   * the name: a stale unverified squat is released as in profile claims;
   * a verified/recent holder blocks with 409 unless `releaseHolder` is
   * explicitly set, in which case the holder's username is nulled (the
   * account itself, its data and login survive — release, not delete).
   * Returns the renamed public user plus who was released, if anyone.
   */
  adminRenameUsername(input: {
    email?: unknown;
    username?: unknown;
    releaseHolder?: unknown;
  }): { user: PublicUser; releasedHolderEmail: string | null } {
    const email = normalizeEmail(input.email);
    if (!email) throw new AuthError(400, "INVALID_EMAIL", "Enter a valid email address.");
    const username = normalizeUsername(input.username);
    const usernameError = validateUsername(username);
    if (usernameError) throw new AuthError(400, "INVALID_USERNAME", usernameError);
    const target = this.store.getUserByEmail(email);
    if (!target) throw new AuthError(404, "USER_NOT_FOUND", "No account with that email.");
    let releasedHolderEmail: string | null = null;
    const holder = this.store.getUserByUsername(username);
    if (holder && holder.id !== target.id) {
      const staleSquat =
        holder.emailVerifiedAt == null &&
        this.now() - holder.createdAt > CONFIRM_TOKEN_TTL_MS;
      if (staleSquat || input.releaseHolder === true) {
        this.store.updateUserProfile(holder.id, { username: null });
        releasedHolderEmail = holder.email;
      } else {
        throw new AuthError(409, "USERNAME_TAKEN", "That username is taken. Pick another.");
      }
    }
    try {
      this.store.updateUserProfile(target.id, { username });
    } catch {
      throw new AuthError(409, "USERNAME_TAKEN", "That username is taken. Pick another.");
    }
    return { user: toPublicUser(this.store.getUserById(target.id)!), releasedHolderEmail };
  }

  async login(input: { email?: unknown; password?: unknown; ip?: string }): Promise<AuthSuccess> {
    const email = normalizeEmail(input.email);
    const ip = input.ip || "unknown";
    const ipKey = `login-ip:${ip}`;
    const ipRetry = this.rateRetryAfterSec(ipKey, this.loginIpLimit, this.loginFailureWindowMs);
    if (ipRetry > 0) {
      throw new AuthError(429, "RATE_LIMITED", "Too many login attempts from this network. Please try again later.", ipRetry);
    }
    const failKey = `login:${ip}:${email}`;
    const retry = this.rateRetryAfterSec(failKey, this.loginFailureLimit, this.loginFailureWindowMs);
    if (retry > 0) {
      throw new AuthError(429, "RATE_LIMITED", "Too many failed login attempts. Please try again later.", retry);
    }
    const accountKey = `login-account:${email}`;
    const accountRetry = email ? this.loginAccountFailures.retryAfterSec(accountKey) : 0;
    if (accountRetry > 0) {
      throw new AuthError(429, "RATE_LIMITED", "Too many failed login attempts. Please try again later.", accountRetry);
    }
    if (typeof input.password !== "string" || input.password.length === 0 || input.password.length > PASSWORD_MAX_LENGTH) {
      this.rateRecord(ipKey);
      throw new AuthError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
    }

    const user = email ? this.store.getUserByEmail(email) : null;
    // Verify against a dummy hash for unknown emails so response timing
    // doesn't reveal whether the account exists. The error is identical
    // either way — no user-enumeration leak.
    const hashToCheck = user?.passwordHash ?? (await this.dummyHash());
    const ok = await this.runScrypt(() => verifyPassword(input.password as string, hashToCheck));
    if (!user || !ok) {
      this.rateRecord(failKey);
      this.rateRecord(ipKey);
      if (email) this.loginAccountFailures.record(accountKey);
      throw new AuthError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
    }
    this.rateClear(failKey);
    this.loginAccountFailures.clear(accountKey);
    if (user.emailVerifiedAt == null) {
      if (!this.verificationRequired) {
        // Self-heal accounts registered while confirmation was required
        // (e.g. demo@kandl.one): correct password proves enough with the
        // gate off, so verify in place and sign in.
        const verifiedAt = this.now();
        this.store.markEmailVerified(user.id, verifiedAt);
        return this.issueSession({ ...user, emailVerifiedAt: verifiedAt });
      }
      // Password proven, so naming the state leaks nothing new. The
      // account stays inert until the confirmation link is clicked.
      throw new AuthError(
        403,
        "EMAIL_NOT_VERIFIED",
        "Confirm your email address before logging in. Check your inbox, or resend the confirmation email.",
      );
    }
    return this.issueSession(user);
  }

  /** Resolve a bearer session token to its user, or null. Sync: used by
   *  the server's per-request identity resolution. Expired sessions are
   *  deleted on sight. */
  resolveSession(token: string): { user: PublicUser; expiresAt: number } | null {
    if (!isSessionToken(token)) return null;
    const tokenHash = hashSessionToken(token);
    const session = this.store.getSessionByTokenHash(tokenHash);
    if (!session) return null;
    const now = this.now();
    if (session.expiresAt <= now) {
      this.store.deleteSession(tokenHash);
      return null;
    }
    const user = this.store.getUserById(session.userId);
    if (!user || user.emailVerifiedAt == null) {
      // No session may outlive (or precede) email confirmation: an
      // unconfirmed account is inert, whatever session rows exist.
      this.store.deleteSession(tokenHash);
      return null;
    }
    if (now - session.lastSeenAt > 60 * 60 * 1000) {
      this.store.touchSession(tokenHash, now);
    }
    return { user: toPublicUser(user), expiresAt: session.expiresAt };
  }

  /**
   * Exchange a refresh token for a new access+refresh pair (rotation).
   * Also accepts a LEGACY session token (family_id null) once, migrating
   * that device to a family and revoking the legacy token — nobody is
   * kicked, and old clients that never call this keep their 30 days.
   *
   * Reuse of a rotated-out refresh token after the multi-tab grace
   * window is treated as theft: the whole family is revoked and a
   * security event logged (ids only, never token material).
   */
  refresh(input: { refreshToken?: unknown; ip?: string }): AuthSuccess {
    const failKey = `refresh:${input.ip || "unknown"}`;
    const retry = this.tokenAttempts.retryAfterSec(failKey);
    if (retry > 0) {
      throw new AuthError(429, "RATE_LIMITED", "Too many attempts. Please try again later.", retry);
    }
    const raw = typeof input.refreshToken === "string" ? input.refreshToken.trim() : "";
    const fail = (): never => {
      this.tokenAttempts.record(failKey);
      throw new AuthError(401, "INVALID_REFRESH_TOKEN", "Session expired. Log in again.");
    };
    const now = this.now();

    if (isSessionToken(raw)) {
      // Legacy migration path.
      const session = this.store.getSessionByTokenHash(hashSessionToken(raw));
      if (!session || session.familyId != null || session.expiresAt <= now) fail();
      const user = this.store.getUserById(session!.userId);
      if (!user) fail();
      this.store.deleteSession(hashSessionToken(raw));
      return this.issueSession(user!, session!.expiresAt);
    }
    if (!isRefreshToken(raw)) fail();

    const record = this.store.getRefreshToken(hashSessionToken(raw));
    if (!record) fail();
    if (record!.expiresAt <= now) {
      this.store.deleteTokenFamily(record!.familyId);
      fail();
    }
    const user = this.store.getUserById(record!.userId);
    if (!user) {
      this.store.deleteTokenFamily(record!.familyId);
      fail();
    }
    if (record!.rotatedAt != null) {
      if (now - record!.rotatedAt <= this.refreshReuseGraceMs) {
        // Concurrent-tab race: second tab held the same token. Issue a
        // sibling successor; family stays alive. Web Locks make this
        // rare; the grace makes it harmless when locks are unavailable.
        return this.issueInFamily(user!, record!.familyId, record!.expiresAt);
      }
      // Theft: a rotated-out token resurfaced. Kill the whole family —
      // legitimate holder and thief alike must log in again.
      this.store.deleteTokenFamily(record!.familyId);
      const event = { type: "refresh_token_reuse", userId: record!.userId, familyId: record!.familyId };
      if (this.onSecurityEvent) this.onSecurityEvent(event);
      else console.warn("[KandlHub] security event", event);
      throw new AuthError(401, "REFRESH_TOKEN_REUSE", "Session revoked for security. Log in again.");
    }
    if (!this.store.markRefreshTokenRotated(record!.tokenHash, now)) {
      // Lost a same-instant race against another refresh of this token:
      // that is the multi-tab case again, not theft.
      return this.issueInFamily(user!, record!.familyId, record!.expiresAt);
    }
    return this.issueInFamily(user!, record!.familyId, record!.expiresAt);
  }

  /**
   * Revoke a session family. Accepts the access token, the refresh
   * token (access may already be expired), or a legacy token.
   * Idempotent: unknown tokens are a no-op so logout never leaks
   * whether a token was valid.
   */
  logout(token: string, refreshToken?: string): void {
    for (const raw of [token, refreshToken ?? ""]) {
      if (!raw) continue;
      const hash = hashSessionToken(raw);
      if (isRefreshToken(raw)) {
        const record = this.store.getRefreshToken(hash);
        if (record) this.store.deleteTokenFamily(record.familyId);
      } else {
        const session = this.store.getSessionByTokenHash(hash);
        if (session?.familyId) this.store.deleteTokenFamily(session.familyId);
        else this.store.deleteSession(hash);
      }
    }
  }

  /**
   * Username claim gate (register + profile). A verified holder always
   * blocks, and so does a recent unverified one — its confirmation link
   * is still live. But an unverified sign-up whose confirmation window
   * (24h) has passed must not squat the name forever: when the caller
   * will actually take the name (`releaseStaleSquat`), the stale
   * holder's username is nulled and the claim proceeds. The stale
   * account itself survives — it can still confirm via resend and pick
   * a username afterwards.
   */
  private assertUsernameClaimable(
    username: string,
    selfId: string | undefined,
    releaseStaleSquat: boolean,
  ): void {
    const holder = this.store.getUserByUsername(username);
    if (!holder || holder.id === selfId) return;
    const staleSquat =
      holder.emailVerifiedAt == null &&
      this.now() - holder.createdAt > CONFIRM_TOKEN_TTL_MS;
    if (staleSquat && releaseStaleSquat) {
      this.store.updateUserProfile(holder.id, { username: null });
      return;
    }
    throw new AuthError(409, "USERNAME_TAKEN", "That username is taken. Pick another.");
  }

  private genericEmailResult(
    verificationRequired = this.verificationRequired,
    kind: "confirm" | "reset" = "confirm",
  ): GenericEmailResult {
    const configured = this.mailer.configured;
    return {
      ok: true,
      emailVerificationRequired: verificationRequired,
      // With verification off no confirmation mail is attempted at all.
      confirmationEmailSent: kind === "confirm" && !verificationRequired ? false : configured,
      mailerConfigured: configured,
      message:
        kind === "confirm" && !verificationRequired
          ? "Email confirmation is not required. Log in with your account email and password."
          : configured
            ? kind === "confirm"
              ? "If this email can be registered, a confirmation email is on its way. Click the link to activate your account."
              : "If an account exists for this email, a password-reset email is on its way."
            : "Confirmation email could not be sent: mail is not configured on the hub yet. Your account is saved — use resend once mail is set up.",
    };
  }

  /**
   * Send account mail under persisted caps: per-address/purpose
   * (60s cooldown, 3/hour; confirmation 3/day, other 5/day) plus the
   * global daily budget (80/day total vs Resend free 100/day;
   * non-confirmation mail capped at 60/day so 20 stay reserved for
   * invite-registration confirmations). No owner bypass. When capped,
   * silently skip: responses stay generic and a victim address can't
   * be mail-bombed via register/resend/forgot. Unconfigured mailer
   * records nothing, so resend works once mail is set up.
   */
  private async sendAccountMail(
    key: string,
    send: () => Promise<{ sent: boolean }>,
  ): Promise<boolean> {
    if (!this.mailer.configured) return false;
    const isConfirmation = key.startsWith("verify:");
    const rules: RateRule[] = [
      {
        bucket: `mail:${key}`,
        limits: [
          { max: 3, windowMs: HOUR_MS },
          { max: isConfirmation ? 3 : 5, windowMs: DAY_MS },
        ],
        cooldownMs: 60_000,
      },
      {
        bucket: "auth-email:all",
        limits: [{ max: AUTH_EMAIL_DAILY_BUDGET, windowMs: DAY_MS }],
      },
    ];
    if (!isConfirmation) {
      rules.push({
        bucket: "auth-email:other",
        limits: [{ max: AUTH_EMAIL_NONCONFIRM_DAILY_BUDGET, windowMs: DAY_MS }],
      });
    }
    if (!this.tryConsumeRates(rules)) return false;
    try {
      const result = await send();
      return result.sent;
    } catch {
      return false;
    }
  }

  private async sendConfirmation(user: StoredUser): Promise<boolean> {
    return this.sendAccountMail(`verify:${user.email}`, async () => {
      const token = this.issueAuthToken(user.id, "email_verify", user.email, CONFIRM_TOKEN_TTL_MS);
      return this.mailer.send(
        confirmationEmail(user.email, `${this.appBaseUrl}/verify-email?token=${token}`),
      );
    });
  }

  /** Issue a single-use token; older outstanding tokens for the purpose die. */
  private issueAuthToken(
    userId: string,
    purpose: AuthTokenPurpose,
    email: string,
    ttlMs: number,
  ): string {
    const now = this.now();
    this.store.deleteExpiredAuthTokens(now);
    this.store.deleteAuthTokensForUser(userId, purpose);
    const token = "kat_" + crypto.randomBytes(32).toString("base64url");
    this.store.createAuthToken({
      tokenHash: hashSessionToken(token),
      userId,
      purpose,
      email,
      createdAt: now,
      expiresAt: now + ttlMs,
      usedAt: null,
    });
    return token;
  }

  /**
   * If this token was already redeemed (or expired) AND the account email
   * it was mailed to is confirmed, return that user — the confirmation
   * already happened, the page should say so instead of erroring.
   */
  private peekVerifiedToken(rawToken: unknown): PublicUser | null {
    if (typeof rawToken !== "string" || rawToken.length < 16 || rawToken.length > 256) {
      return null;
    }
    const record = this.store.getAuthToken(hashSessionToken(rawToken));
    if (!record || record.purpose !== "email_verify") return null;
    if (record.usedAt == null && record.expiresAt > this.now()) return null;
    const user = this.store.getUserById(record.userId);
    if (!user || user.email !== record.email || user.emailVerifiedAt == null) return null;
    return toPublicUser(user);
  }

  /**
   * Validate + consume a mailed token. Rate-limited per ip like login;
   * every failure (unknown / expired / used / wrong purpose) is the
   * same INVALID_TOKEN so the endpoint is not a token oracle.
   */
  private redeemToken(
    rawToken: unknown,
    ip: string | undefined,
    purposes: AuthTokenPurpose[],
  ): { userId: string; purpose: AuthTokenPurpose; email: string } {
    const failKey = `token:${ip || "unknown"}`;
    const retry = this.rateRetryAfterSec(failKey, 10, 15 * 60 * 1000);
    if (retry > 0) {
      throw new AuthError(429, "RATE_LIMITED", "Too many attempts. Please try again later.", retry);
    }
    const fail = (): never => {
      this.rateRecord(failKey);
      throw invalidTokenError();
    };
    if (typeof rawToken !== "string" || rawToken.length < 16 || rawToken.length > 256) fail();
    const tokenHash = hashSessionToken(rawToken as string);
    const record = this.store.getAuthToken(tokenHash);
    if (!record || !purposes.includes(record.purpose)) fail();
    if (record!.usedAt != null || record!.expiresAt <= this.now()) fail();
    if (!this.store.consumeAuthToken(tokenHash, this.now())) fail();
    return { userId: record!.userId, purpose: record!.purpose, email: record!.email };
  }

  private issueSession(user: StoredUser, familyExpiresAt?: number): AuthSuccess {
    const now = Math.max(this.now(), this.lastSessionIssuedAt + 1);
    this.lastSessionIssuedAt = now;
    this.store.deleteExpiredSessions(now);
    this.store.deleteExpiredRefreshTokens(now);
    const familyId = crypto.randomUUID();
    const result = this.issueInFamily(
      user,
      familyId,
      familyExpiresAt ?? now + this.refreshTtlMs,
      now,
    );
    this.store.pruneExcessUserSessions(user.id, this.maxSessionsPerUser);
    return result;
  }

  /** Mint an access+refresh pair inside an existing family. */
  private issueInFamily(
    user: StoredUser,
    familyId: string,
    familyExpiresAt: number,
    issuedAt?: number,
  ): AuthSuccess {
    const now = issuedAt ?? this.now();
    const accessToken = SESSION_TOKEN_PREFIX + crypto.randomBytes(32).toString("base64url");
    const refreshToken = REFRESH_TOKEN_PREFIX + crypto.randomBytes(32).toString("base64url");
    const accessExpiresAt = Math.min(now + this.accessTtlMs, familyExpiresAt);
    this.store.createSession({
      tokenHash: hashSessionToken(accessToken),
      userId: user.id,
      createdAt: now,
      expiresAt: accessExpiresAt,
      lastSeenAt: now,
      familyId,
    });
    this.store.createRefreshToken({
      tokenHash: hashSessionToken(refreshToken),
      familyId,
      userId: user.id,
      createdAt: now,
      expiresAt: familyExpiresAt,
      rotatedAt: null,
    });
    return {
      sessionPolicy: {
        maxSessionsPerUser: this.maxSessionsPerUser,
        overflow: "oldest_revoked",
      },
      token: accessToken,
      accessToken,
      expiresAt: accessExpiresAt,
      accessExpiresAt,
      refreshToken,
      refreshExpiresAt: familyExpiresAt,
      user: toPublicUser(user),
    };
  }

  private dummyHash(): Promise<string> {
    if (!this.dummyHashPromise) {
      this.dummyHashPromise = hashPassword(crypto.randomBytes(24).toString("base64url"));
    }
    return this.dummyHashPromise;
  }
}

function resolveDisplayName(input: { name?: unknown; firstName?: unknown; lastName?: unknown }): string {
  if (typeof input.name === "string" && input.name.trim()) return input.name.trim();
  const first = typeof input.firstName === "string" ? input.firstName.trim() : "";
  const last = typeof input.lastName === "string" ? input.lastName.trim() : "";
  return [first, last].filter(Boolean).join(" ");
}

function invalidTokenError(): AuthError {
  return new AuthError(
    400,
    "INVALID_TOKEN",
    "This link is invalid, expired, or already used. Request a new one.",
  );
}
