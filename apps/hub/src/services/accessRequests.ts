import crypto from "node:crypto";
import type { SqliteStore, StoredAccessRequest } from "../store/sqliteStore.ts";
import { normalizeEmail, validateEmail } from "./auth.ts";

// Shared account-mail daily budgets (same bucket names AuthService uses).
// Defined locally because auth.ts on main lost these exports in the
// security-batch merge (restore pending); values must stay 80/60.
const AUTH_EMAIL_DAILY_BUDGET = 80;
const AUTH_EMAIL_NONCONFIRM_DAILY_BUDGET = 60;
import { INVITE_DEFAULT_EXPIRES_DAYS, type InviteService } from "./invites.ts";
import { inviteEmail, type Mailer } from "./mailer.ts";

/**
 * Request-access queue for the invite-only club gate + internal admin
 * stats. Public submission is enumeration-safe: new, duplicate-pending,
 * already-member/allowlisted, and honeypot submissions all return the
 * identical success body and only a genuinely new pending request writes
 * a row (and notifies the owner).
 *
 * Anti-spam counters reuse the persisted auth_rate_events table with the
 * same hashed-bucket scheme as AuthService, so limits survive restarts
 * and no raw email/IP sits in the DB. Invite email on approval draws on
 * the SAME shared daily budget buckets as account mail
 * (`auth-email:all` 80/day, `auth-email:other` 60/day non-confirmation),
 * so approvals can never starve confirmation mail or blow the Resend
 * free-tier ceiling.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Persisted public-submission caps. */
export const ACCESS_REQUEST_IP_LIMIT = 5; // per IP per hour
export const ACCESS_REQUEST_EMAIL_LIMIT = 3; // per email per day

export const ACCESS_REQUEST_NAME_MAX = 80;
export const ACCESS_REQUEST_TELEGRAM_MAX = 64;
export const ACCESS_REQUEST_NOTE_MAX = 500;

const TELEGRAM_HANDLE_RE = /^[A-Za-z0-9_]+$/;

/**
 * Start (epoch ms) of the Asia/Bangkok calendar day containing `nowMs`.
 * Bangkok is fixed UTC+7 with no DST, so plain offset arithmetic is exact.
 */
export function startOfBangkokDayMs(nowMs: number): number {
  const BANGKOK_OFFSET_MS = 7 * HOUR_MS;
  return Math.floor((nowMs + BANGKOK_OFFSET_MS) / DAY_MS) * DAY_MS - BANGKOK_OFFSET_MS;
}

export class AccessRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfterSec?: number,
  ) {
    super(message);
    this.name = "AccessRequestError";
  }
}

export interface AccessRequestInput {
  name: string;
  email: string;
  telegram: string | null;
  note: string | null;
}

export interface PublicAccessRequest {
  id: string;
  name: string;
  email: string;
  telegram: string | null;
  note: string | null;
  status: StoredAccessRequest["status"];
  createdAt: number;
  decidedAt: number | null;
}

export function toPublicAccessRequest(rec: StoredAccessRequest): PublicAccessRequest {
  return {
    id: rec.id,
    name: rec.name,
    email: rec.email,
    telegram: rec.telegram,
    note: rec.note,
    status: rec.status,
    createdAt: rec.createdAt,
    decidedAt: rec.decidedAt,
  };
}

/** Validate + normalize a public submission. Throws AccessRequestError(400). */
export function parseAccessRequestInput(body: unknown): AccessRequestInput {
  const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;

  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > ACCESS_REQUEST_NAME_MAX) {
    throw new AccessRequestError(
      400,
      "INVALID_NAME",
      `Enter your name (1-${ACCESS_REQUEST_NAME_MAX} characters).`,
    );
  }

  const email = normalizeEmail(input.email);
  const emailError = validateEmail(email);
  if (emailError) throw new AccessRequestError(400, "INVALID_EMAIL", emailError);

  let telegram: string | null = null;
  if (input.telegram != null && input.telegram !== "") {
    if (typeof input.telegram !== "string") {
      throw new AccessRequestError(400, "INVALID_TELEGRAM", "Enter a valid Telegram handle.");
    }
    const handle = input.telegram.trim().replace(/^@/, "");
    if (handle) {
      if (handle.length > ACCESS_REQUEST_TELEGRAM_MAX || !TELEGRAM_HANDLE_RE.test(handle)) {
        throw new AccessRequestError(
          400,
          "INVALID_TELEGRAM",
          "Enter a valid Telegram handle (letters, numbers, underscores).",
        );
      }
      telegram = handle;
    }
  }

  let note: string | null = null;
  if (input.note != null && input.note !== "") {
    if (typeof input.note !== "string") {
      throw new AccessRequestError(400, "INVALID_NOTE", "Note must be text.");
    }
    // Capped, not rejected: a long note should never lose the request.
    note = input.note.trim().slice(0, ACCESS_REQUEST_NOTE_MAX) || null;
  }

  return { name, email, telegram, note };
}

/** Honeypot: a filled `website` field means a bot — fake success, no row. */
export function isHoneypotSubmission(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const website = (body as Record<string, unknown>).website;
  return typeof website === "string" && website.trim() !== "";
}

export interface AccessRequestServiceOptions {
  mailer?: Mailer;
  /** Owner notification for a NEW pending request; failures are swallowed. */
  notifyNewRequest?: (rec: StoredAccessRequest) => void | Promise<void>;
  now?: () => number;
}

export interface AdminStats {
  generatedAt: number;
  users: { total: number; verified: number; signupsToday: number };
  requests: { pending: number; today: number; total: number; approved: number; rejected: number };
  invites: { issued: number; used: number; unused: number; expired: number };
  online: { connections: number; users: number };
  alerts: { active: number };
  hub: { uptimeSec: number; memoryRssBytes: number; bridgeConnected?: boolean };
  recentSignups: Array<{
    username: string | null;
    email: string;
    createdAt: number;
    verified: boolean;
  }>;
  recentRequests: Array<{
    id: string;
    name: string;
    email: string;
    status: StoredAccessRequest["status"];
    createdAt: number;
  }>;
}

export class AccessRequestService {
  private readonly mailer?: Mailer;
  private readonly notifyNewRequest?: AccessRequestServiceOptions["notifyNewRequest"];
  private readonly now: () => number;

  constructor(
    private readonly store: SqliteStore,
    private readonly invites: InviteService,
    opts: AccessRequestServiceOptions = {},
  ) {
    this.mailer = opts.mailer;
    this.notifyNewRequest = opts.notifyNewRequest;
    this.now = opts.now ?? Date.now;
  }

  // Persisted rate limiting — identical hashed-bucket scheme to
  // AuthService (sha256(key) hex, first 32 chars) so buckets can be
  // shared with account mail below.
  private rateBucket(key: string): string {
    return crypto.createHash("sha256").update(key, "utf8").digest("hex").slice(0, 32);
  }

  /** Seconds until under the cap, or 0. */
  private rateRetryAfterSec(key: string, max: number, windowMs: number): number {
    const bucket = this.rateBucket(key);
    const now = this.now();
    if (this.store.countRateEvents(bucket, now - windowMs) < max) return 0;
    const oldest = this.store.oldestRateEventAt(bucket, now - windowMs);
    if (oldest == null) return 0;
    return Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
  }

  /**
   * Public submission. Returns whether a new pending row was created —
   * internal only; the route answers identically either way. Throws
   * AccessRequestError 400 (validation) / 429 (persisted caps; the
   * message is generic and the caps apply identically to member and
   * non-member emails, so nothing leaks).
   */
  submit(body: unknown, ip: string): { created: boolean } {
    if (isHoneypotSubmission(body)) return { created: false };
    const input = parseAccessRequestInput(body);

    const ipKey = `access-req:ip:${ip || "unknown"}`;
    const emailKey = `access-req:email:${input.email}`;
    const retryAfterSec = Math.max(
      this.rateRetryAfterSec(ipKey, ACCESS_REQUEST_IP_LIMIT, HOUR_MS),
      this.rateRetryAfterSec(emailKey, ACCESS_REQUEST_EMAIL_LIMIT, DAY_MS),
    );
    if (retryAfterSec > 0) {
      throw new AccessRequestError(
        429,
        "RATE_LIMITED",
        "Too many requests. Please try again later.",
        retryAfterSec,
      );
    }
    // Record before the membership checks: duplicate/member submissions
    // consume quota exactly like new ones (no probing oracle).
    const now = this.now();
    this.store.recordRateEvent(this.rateBucket(ipKey), now);
    this.store.recordRateEvent(this.rateBucket(emailKey), now);

    if (this.store.getUserByEmail(input.email) || this.store.isAllowlisted(input.email)) {
      return { created: false };
    }
    if (this.store.getPendingAccessRequestByEmail(input.email)) {
      return { created: false };
    }

    const rec: StoredAccessRequest = {
      id: `req_${crypto.randomUUID()}`,
      name: input.name,
      email: input.email,
      telegram: input.telegram,
      note: input.note,
      status: "pending",
      createdAt: now,
      decidedAt: null,
      inviteId: null,
    };
    this.store.createAccessRequest(rec);

    if (this.notifyNewRequest) {
      // Fire-and-forget: a Telegram outage must never fail the request.
      try {
        void Promise.resolve(this.notifyNewRequest(rec)).catch(() => {});
      } catch {
        /* swallowed by design */
      }
    }
    return { created: true };
  }

  list(): PublicAccessRequest[] {
    return this.store.listAccessRequests().map(toPublicAccessRequest);
  }

  /**
   * Approve: issue a one-time email-bound invite (14d, existing
   * InviteService) atomically with the status flip, then email the link
   * if the mailer is configured and the shared daily budget allows.
   * `emailSent: false` still returns the invite URL for manual delivery.
   */
  async approve(
    id: string,
    actor: string,
  ): Promise<{
    invite: { id: string; url: string; email: string; expiresAt: number };
    emailSent: boolean;
  }> {
    const existing = this.store.getAccessRequest(id);
    if (!existing) {
      throw new AccessRequestError(404, "NOT_FOUND", "Access request not found.");
    }
    if (existing.status !== "pending") {
      throw new AccessRequestError(409, "ALREADY_DECIDED", "Access request already decided.");
    }
    const { invite, created } = this.invites.buildInvite({
      email: existing.email,
      note: `Access request ${existing.id}`,
      createdBy: actor,
    });
    const result = this.store.approveAccessRequestWithInvite(id, invite, this.now());
    if (result === "not-found") {
      throw new AccessRequestError(404, "NOT_FOUND", "Access request not found.");
    }
    if (result === "not-pending") {
      throw new AccessRequestError(409, "ALREADY_DECIDED", "Access request already decided.");
    }
    const emailSent = await this.sendInviteEmail(existing.email, created.link);
    return {
      invite: {
        id: created.id,
        url: created.link,
        email: existing.email,
        expiresAt: created.expiresAt,
      },
      emailSent,
    };
  }

  reject(id: string): void {
    const result = this.store.rejectAccessRequest(id, this.now());
    if (result === "not-found") {
      throw new AccessRequestError(404, "NOT_FOUND", "Access request not found.");
    }
    if (result === "not-pending") {
      throw new AccessRequestError(409, "ALREADY_DECIDED", "Access request already decided.");
    }
  }

  /**
   * Invite email under the shared account-mail budget: counts against
   * both `auth-email:all` (80/day) and `auth-email:other` (60/day
   * non-confirmation reserve rule). Records before sending, mirroring
   * AuthService.sendAccountMail. Unconfigured mailer records nothing.
   */
  private async sendInviteEmail(email: string, link: string): Promise<boolean> {
    if (!this.mailer?.configured) return false;
    if (
      this.rateRetryAfterSec("auth-email:all", AUTH_EMAIL_DAILY_BUDGET, DAY_MS) > 0 ||
      this.rateRetryAfterSec("auth-email:other", AUTH_EMAIL_NONCONFIRM_DAILY_BUDGET, DAY_MS) > 0
    ) {
      return false;
    }
    const now = this.now();
    this.store.recordRateEvent(this.rateBucket("auth-email:all"), now);
    this.store.recordRateEvent(this.rateBucket("auth-email:other"), now);
    try {
      const result = await this.mailer.send(
        inviteEmail(email, link, INVITE_DEFAULT_EXPIRES_DAYS),
      );
      return result.sent;
    } catch {
      return false;
    }
  }

  /** Internal live stats. `today` = Asia/Bangkok calendar day. */
  stats(snapshot: {
    online: { connections: number; users: number };
    hub: { uptimeSec: number; memoryRssBytes: number; bridgeConnected?: boolean };
  }): AdminStats {
    const now = this.now();
    const bangkokStart = startOfBangkokDayMs(now);
    const users = this.store.countUsers();
    const requests = this.store.countAccessRequests();
    return {
      generatedAt: now,
      users: {
        total: users.total,
        verified: users.verified,
        signupsToday: this.store.countUsersCreatedSince(bangkokStart),
      },
      requests: {
        pending: requests.pending,
        today: this.store.countAccessRequestsSince(bangkokStart),
        total: requests.total,
        approved: requests.approved,
        rejected: requests.rejected,
      },
      invites: this.store.countInvites(now),
      online: snapshot.online,
      alerts: { active: this.store.countAllActiveAlerts() },
      hub: snapshot.hub,
      recentSignups: this.store.listRecentUsers(10),
      recentRequests: this.store.listRecentAccessRequests(10).map((r) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        status: r.status,
        createdAt: r.createdAt,
      })),
    };
  }
}
