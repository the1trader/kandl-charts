import crypto from "node:crypto";
import type { SqliteStore, StoredUser } from "../store/sqliteStore.ts";
import { BusyError, ConcurrencySemaphore } from "./security.ts";

/**
 * Real user accounts for Kandl Charts sign-up gating.
 *
 * Watching the chart is free; drawing / favorites / customization require
 * an account. Accounts live on the hub (SQLite `users` + `auth_sessions`):
 * passwords are scrypt-hashed with a per-user salt, session bearer tokens
 * are random and stored only as SHA-256 hashes, and sessions expire.
 *
 * This complements — never replaces — the ACCESS_TOKENS fan-out hardening:
 * a named access token still resolves to its owner identity first, and
 * anonymous requests still fail closed on market-data routes. A session
 * token is just another credential `resolveUserId` can resolve.
 */

export const SESSION_TOKEN_PREFIX = "ks1_";
export const DEFAULT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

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
  name: string;
  firstName: string | null;
  lastName: string | null;
  roles: string[];
  status: string;
  createdAt: string; // ISO 8601
}

export interface AuthSuccess {
  /** Raw bearer token — returned once, stored only as a hash. */
  token: string;
  expiresAt: number;
  user: PublicUser;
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

export function toPublicUser(user: StoredUser): PublicUser {
  const parts = user.name.trim().split(/\s+/).filter(Boolean);
  return {
    id: user.id,
    email: user.email,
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
    if (this.buckets.size > 4096) {
      for (const [k, b] of this.buckets) {
        if (now - b.windowStart >= this.windowMs) this.buckets.delete(k);
      }
    }
  }

  clear(key: string): void {
    this.buckets.delete(key);
  }
}

export interface AuthServiceOptions {
  sessionTtlMs?: number;
  /** Failed logins per ip+email before lockout (default 10 / 15 min). */
  loginFailureLimit?: number;
  loginFailureWindowMs?: number;
  /** Total login attempts per IP across all emails (default 25 / 15 min). */
  loginIpLimit?: number;
  /** Registrations per ip before lockout (default 20 / hour). */
  registerLimit?: number;
  registerWindowMs?: number;
  /** Max concurrent scrypt operations to prevent 256MB VM OOM (default 2). */
  maxConcurrentScrypt?: number;
  /** Max queued scrypt waiters before 503 backpressure (default 6). */
  maxQueuedScrypt?: number;
  /** Max persisted sessions per user (default 10). */
  maxSessionsPerUser?: number;
  now?: () => number;
}

export class AuthService {
  private readonly sessionTtlMs: number;
  private readonly loginFailures: AttemptLimiter;
  private readonly loginIpLimiter: AttemptLimiter;
  private readonly registerAttempts: AttemptLimiter;
  private readonly scryptGate: ConcurrencySemaphore;
  private readonly maxSessionsPerUser: number;
  private readonly now: () => number;
  private dummyHashPromise: Promise<string> | null = null;

  constructor(
    private readonly store: SqliteStore,
    opts: AuthServiceOptions = {},
  ) {
    this.sessionTtlMs = opts.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    this.now = opts.now ?? Date.now;
    this.loginFailures = new AttemptLimiter(
      opts.loginFailureLimit ?? 10,
      opts.loginFailureWindowMs ?? 15 * 60 * 1000,
      this.now,
    );
    this.loginIpLimiter = new AttemptLimiter(
      opts.loginIpLimit ?? 25,
      opts.loginFailureWindowMs ?? 15 * 60 * 1000,
      this.now,
    );
    this.registerAttempts = new AttemptLimiter(
      opts.registerLimit ?? 20,
      opts.registerWindowMs ?? 60 * 60 * 1000,
      this.now,
    );
    this.scryptGate = new ConcurrencySemaphore(
      opts.maxConcurrentScrypt ?? 2,
      opts.maxQueuedScrypt ?? 6,
    );
    this.maxSessionsPerUser = opts.maxSessionsPerUser ?? 10;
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

  async register(input: {
    email?: unknown;
    password?: unknown;
    name?: unknown;
    firstName?: unknown;
    lastName?: unknown;
    ip?: string;
  }): Promise<AuthSuccess> {
    const ip = input.ip || "unknown";
    const retry = this.registerAttempts.retryAfterSec(`register:${ip}`);
    if (retry > 0) {
      throw new AuthError(429, "RATE_LIMITED", "Too many sign-up attempts. Please try again later.", retry);
    }

    const email = normalizeEmail(input.email);
    const emailError = validateEmail(email);
    if (emailError) throw new AuthError(400, "INVALID_EMAIL", emailError);
    const passwordError = validatePassword(input.password);
    if (passwordError) throw new AuthError(400, "INVALID_PASSWORD", passwordError);

    const name = resolveDisplayName(input);
    if (name.length > NAME_MAX_LENGTH) {
      throw new AuthError(400, "INVALID_NAME", `Name must be at most ${NAME_MAX_LENGTH} characters.`);
    }

    // Count only attempts that reached account creation, so a typo'd
    // email doesn't burn the quota but account-farming does.
    this.registerAttempts.record(`register:${ip}`);

    if (this.store.getUserByEmail(email)) {
      // Standard sign-up UX (TradingView does the same): tell the user to
      // log in instead. Rate limiting above bounds enumeration scanning.
      throw new AuthError(409, "EMAIL_TAKEN", "An account with this email already exists. Try logging in.");
    }

    const user: StoredUser = {
      id: `usr_${crypto.randomUUID()}`,
      email,
      name,
      passwordHash: await this.runScrypt(() => hashPassword(input.password as string)),
      createdAt: this.now(),
    };
    try {
      this.store.createUser(user);
    } catch {
      // Unique-email race between the check above and the insert.
      throw new AuthError(409, "EMAIL_TAKEN", "An account with this email already exists. Try logging in.");
    }
    return this.issueSession(user);
  }

  async login(input: { email?: unknown; password?: unknown; ip?: string }): Promise<AuthSuccess> {
    const email = normalizeEmail(input.email);
    const ip = input.ip || "unknown";
    const ipKey = `login-ip:${ip}`;
    const ipRetry = this.loginIpLimiter.retryAfterSec(ipKey);
    if (ipRetry > 0) {
      throw new AuthError(429, "RATE_LIMITED", "Too many login attempts from this network. Please try again later.", ipRetry);
    }
    const failKey = `login:${ip}:${email}`;
    const retry = this.loginFailures.retryAfterSec(failKey);
    if (retry > 0) {
      throw new AuthError(429, "RATE_LIMITED", "Too many failed login attempts. Please try again later.", retry);
    }
    if (typeof input.password !== "string" || input.password.length === 0 || input.password.length > PASSWORD_MAX_LENGTH) {
      this.loginIpLimiter.record(ipKey);
      throw new AuthError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
    }

    const user = email ? this.store.getUserByEmail(email) : null;
    // Verify against a dummy hash for unknown emails so response timing
    // doesn't reveal whether the account exists. The error is identical
    // either way — no user-enumeration leak.
    const hashToCheck = user?.passwordHash ?? (await this.dummyHash());
    const ok = await this.runScrypt(() => verifyPassword(input.password as string, hashToCheck));
    if (!user || !ok) {
      this.loginFailures.record(failKey);
      this.loginIpLimiter.record(ipKey);
      throw new AuthError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
    }
    this.loginFailures.clear(failKey);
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
    if (!user) {
      this.store.deleteSession(tokenHash);
      return null;
    }
    if (now - session.lastSeenAt > 60 * 60 * 1000) {
      this.store.touchSession(tokenHash, now);
    }
    return { user: toPublicUser(user), expiresAt: session.expiresAt };
  }

  /** Revoke a session. Idempotent: unknown tokens are a no-op so logout
   *  never leaks whether a token was valid. */
  logout(token: string): void {
    if (!token) return;
    this.store.deleteSession(hashSessionToken(token));
  }

  private issueSession(user: StoredUser): AuthSuccess {
    const now = this.now();
    this.store.deleteExpiredSessions(now);
    const token = SESSION_TOKEN_PREFIX + crypto.randomBytes(32).toString("base64url");
    const expiresAt = now + this.sessionTtlMs;
    this.store.createSession({
      tokenHash: hashSessionToken(token),
      userId: user.id,
      createdAt: now,
      expiresAt,
      lastSeenAt: now,
    });
    this.store.pruneExcessUserSessions(user.id, this.maxSessionsPerUser);
    return { token, expiresAt, user: toPublicUser(user) };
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
