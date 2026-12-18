import crypto from "node:crypto";
import type http from "node:http";
import type { PlanLimits } from "./entitlements.ts";

/**
 * Security, spike-protection, and billing-guardrail primitives for Kandl Hub.
 *
 * Designed specifically for a low-memory (256MB Fly.io or ARM VPS) single-node
 * fan-out server exposed to the public internet:
 *  - Trusted client IP extraction (Fly-Client-IP / CF-Connecting-IP, never blind XFF[0])
 *  - Memory-bounded sliding-window rate limiters
 *  - Scrypt concurrency semaphore (prevents OOM crashes under auth spikes)
 *  - Daily outbound bandwidth circuit breaker (caps variable Fly.io egress spend)
 *  - Single-use short-lived WebSocket auth tickets (keeps bearer tokens out of URLs/logs)
 *  - Per-user storage key validation & byte quotas (protects 1GB SQLite volume)
 */

export interface ClientIpOptions {
  /** Trust Fly.io's edge-verified `Fly-Client-IP` header (default true when FLY_APP_NAME is set). */
  trustFlyHeaders?: boolean;
  /** Trust Cloudflare's `CF-Connecting-IP` header (ONLY enable when origin firewall restricts to Cloudflare IPs). */
  trustCloudflareHeaders?: boolean;
}

export function isLoopbackAddress(remoteAddress: string | undefined): boolean {
  const remote = remoteAddress || "";
  return remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
}

export function hasForwardingHeaders(req: http.IncomingMessage): boolean {
  return Boolean(
    req.headers["x-forwarded-for"] ||
      req.headers["cf-connecting-ip"] ||
      req.headers["fly-client-ip"],
  );
}

/** Syntactic IPv4/IPv6 check so a garbage forwarded header can never mint buckets. */
export function isPlausibleIp(value: string): boolean {
  const v = value.trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v)) {
    return v.split(".").every((part) => Number(part) <= 255);
  }
  // IPv6 (incl. ::ffff:1.2.3.4): hex groups + colons, at least one colon.
  return v.length <= 45 && v.includes(":") && /^[0-9a-fA-F:.]+$/.test(v);
}

function forwardedIp(req: http.IncomingMessage, header: string): string | null {
  const raw = req.headers[header];
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!isPlausibleIp(value)) return null;
  return (value.startsWith("::ffff:") ? value.slice(7) : value).slice(0, 64);
}

/**
 * Extract the best unspoofable client IP for rate limiting and per-IP connection caps.
 *
 * Never trusts client-injectable `X-Forwarded-For[0]`. Deployment chain is
 * browser → Cloudflare (hub.kandl.online, proxied) → Fly.io → hub, so:
 *  - `CF-Connecting-IP` (overwritten by Cloudflare's edge) is the real client;
 *  - `Fly-Client-IP` (overwritten by Fly's edge) is only the Cloudflare edge
 *    node on that path — keying on it would bucket every user behind one
 *    edge IP together. Hence CF is preferred when TRUST_CLOUDFLARE=1.
 * Residual risk (pre-existing, owner decision): the Fly origin hostname is
 * also directly reachable, where a caller could spoof `CF-Connecting-IP` to
 * evade per-IP caps. Authenticated routes are therefore bucketed per user
 * (see apiRateBucketFor / server.ts), not per IP; closing the spoof fully
 * needs origin lockdown (Cloudflare authenticated origin pull / firewall).
 */
export function extractClientIp(req: http.IncomingMessage, opts: ClientIpOptions = {}): string {
  const trustCF = opts.trustCloudflareHeaders === true;
  const trustFly = opts.trustFlyHeaders ?? Boolean(process.env.FLY_APP_NAME);

  if (trustCF) {
    const cf = forwardedIp(req, "cf-connecting-ip");
    if (cf) return cf;
  }
  if (trustFly) {
    const fly = forwardedIp(req, "fly-client-ip");
    if (fly) return fly;
  }

  // Fallback to direct TCP socket address (unspoofable at L4).
  // Strip IPv4-mapped IPv6 prefix so ::ffff:1.2.3.4 and 1.2.3.4 share one bucket.
  const raw = (req.socket.remoteAddress || "unknown").trim();
  const normalized = raw.startsWith("::ffff:") ? raw.slice(7) : raw;
  return normalized.slice(0, 64) || "unknown";
}

/**
 * Which rate-limit bucket an /api request draws from.
 *
 * Reads (chart polling: health-adjacent queries, candles, alerts list, plan)
 * must never starve writes (alert create/delete, profile save) — the old
 * single 180/min per-IP bucket did exactly that: staying on the chart kept
 * re-exhausting the shared window, so ordinary writes 429'd for many
 * minutes and only leaving the page let it drain (2026-12-18 live E2E).
 * Per-user storage sync uploads are the noisiest legitimate writer, so they
 * get their own bucket too and cannot crowd out alert/profile writes.
 */
export type ApiRateBucket = "read" | "write" | "storage-write";

export function apiRateBucketFor(method: string | undefined, pathname: string): ApiRateBucket {
  const m = (method || "GET").toUpperCase();
  if (m === "GET" || m === "HEAD") return "read";
  // Layout autosaves are storage-sync-class writes (debounced, frequent);
  // they share that bucket so they never starve alert/profile writes.
  if (pathname.startsWith("/api/storage/")) return "storage-write";
  if (pathname === "/api/layouts" || pathname.startsWith("/api/layouts/")) {
    return "storage-write";
  }
  return "write";
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

/**
 * Memory-bounded fixed-window rate limiter.
 * Evicts expired or oldest buckets whenever `maxKeys` is exceeded so an
 * attacker spraying spoofed/distributed keys cannot exhaust heap memory.
 */
export class BoundedRateLimiter {
  private readonly buckets = new Map<string, { count: number; windowStart: number }>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly maxKeys = 8_192,
    private readonly now: () => number = Date.now,
  ) {}

  consume(key: string, cost = 1): RateLimitResult {
    const now = this.now();
    const existing = this.buckets.get(key);

    if (!existing || now - existing.windowStart >= this.windowMs) {
      if (this.buckets.size >= this.maxKeys) {
        this.evict(now);
      }
      this.buckets.set(key, { count: cost, windowStart: now });
      return {
        allowed: cost <= this.maxRequests,
        remaining: Math.max(0, this.maxRequests - cost),
        retryAfterSec: cost <= this.maxRequests ? 0 : Math.max(1, Math.ceil(this.windowMs / 1000)),
      };
    }

    if (existing.count + cost > this.maxRequests) {
      const elapsed = now - existing.windowStart;
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil((this.windowMs - elapsed) / 1000)),
      };
    }

    existing.count += cost;
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - existing.count),
      retryAfterSec: 0,
    };
  }

  private evict(now: number): void {
    for (const [k, b] of this.buckets) {
      if (now - b.windowStart >= this.windowMs) {
        this.buckets.delete(k);
      }
    }
    // If still full (active flood), drop oldest 25% of keys in Map insertion order.
    if (this.buckets.size >= this.maxKeys) {
      const toDrop = Math.max(1, Math.floor(this.maxKeys / 4));
      let dropped = 0;
      for (const k of this.buckets.keys()) {
        this.buckets.delete(k);
        dropped += 1;
        if (dropped >= toDrop) break;
      }
    }
  }

  size(): number {
    return this.buckets.size;
  }
}

export class BusyError extends Error {
  constructor(
    public readonly retryAfterSec = 5,
    message = "Server is busy. Please try again in a few seconds.",
  ) {
    super(message);
    this.name = "BusyError";
  }
}

/**
 * Concurrency semaphore with bounded wait queue.
 * Used to cap simultaneous `scrypt` password derivations (~16 MB each) so an
 * auth flood can never OOM-crash a 256 MB Fly.io machine.
 */
export class ConcurrencySemaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(
    private readonly maxConcurrent: number,
    private readonly maxQueue: number,
  ) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      if (this.waiters.length >= this.maxQueue) {
        throw new BusyError(5, "Too many concurrent requests. Please retry in a few seconds.");
      }
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.active += 1;
    try {
      return await fn();
    } finally {
      this.active -= 1;
      const next = this.waiters.shift();
      if (next) next();
    }
  }

  stats(): { active: number; queued: number } {
    return { active: this.active, queued: this.waiters.length };
  }
}

/**
 * Tracks approximate daily outbound bytes (HTTP responses + WebSocket broadcasts)
 * against a hard UTC-day ceiling to bound Fly.io outbound bandwidth charges.
 */
export class DailyEgressTracker {
  private dayKey = "";
  private bytesSent = 0;

  constructor(
    private readonly maxBytesPerDay: number,
    private readonly now: () => number = Date.now,
  ) {
    this.dayKey = this.currentDayKey();
  }

  private currentDayKey(): string {
    const d = new Date(this.now());
    return `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`;
  }

  private maybeRoll(): void {
    const k = this.currentDayKey();
    if (k !== this.dayKey) {
      this.dayKey = k;
      this.bytesSent = 0;
    }
  }

  record(bytes: number): void {
    if (!Number.isFinite(bytes) || bytes <= 0) return;
    this.maybeRoll();
    this.bytesSent += bytes;
  }

  isOverBudget(): boolean {
    if (this.maxBytesPerDay <= 0) return false;
    this.maybeRoll();
    return this.bytesSent >= this.maxBytesPerDay;
  }

  getStats(): { day: string; bytesSent: number; maxBytesPerDay: number; overBudget: boolean } {
    this.maybeRoll();
    return {
      day: this.dayKey,
      bytesSent: this.bytesSent,
      maxBytesPerDay: this.maxBytesPerDay,
      overBudget: this.maxBytesPerDay > 0 && this.bytesSent >= this.maxBytesPerDay,
    };
  }
}

/**
 * Single-use, short-lived WebSocket ticket store (`wst_...`).
 * Clients exchange their Authorization Bearer token via `POST /api/auth/ws-ticket`
 * and pass the 30-second one-time ticket to `/ws/market?ticket=...` so long-lived
 * session/owner credentials never appear in WebSocket URLs or proxy logs.
 */
export interface WsTicketRecord {
  userId: string;
  via: "access-token" | "session" | "loopback" | "open-access";
  ip: string;
  expiresAt: number;
}

export class WsTicketStore {
  private readonly tickets = new Map<string, WsTicketRecord>();

  constructor(
    private readonly ttlMs = 30_000,
    private readonly maxTickets = 2_048,
    private readonly now: () => number = Date.now,
  ) {}

  issue(userId: string, via: WsTicketRecord["via"], ip: string): { ticket: string; expiresAt: number } {
    const now = this.now();
    this.prune(now);
    if (this.tickets.size >= this.maxTickets) {
      const oldest = this.tickets.keys().next().value;
      if (oldest) this.tickets.delete(oldest);
    }
    const ticket = `wst_${crypto.randomBytes(24).toString("base64url")}`;
    const expiresAt = now + this.ttlMs;
    this.tickets.set(ticket, { userId, via, ip, expiresAt });
    return { ticket, expiresAt };
  }

  consume(ticket: string, ip?: string): WsTicketRecord | null {
    if (!ticket || !ticket.startsWith("wst_")) return null;
    const rec = this.tickets.get(ticket);
    if (!rec) return null;
    // Always delete on first touch (single-use)
    this.tickets.delete(ticket);
    if (rec.expiresAt <= this.now()) return null;
    if (ip && rec.ip && rec.ip !== ip) return null;
    return rec;
  }

  private prune(now: number): void {
    for (const [k, v] of this.tickets) {
      if (v.expiresAt <= now) this.tickets.delete(k);
    }
  }
}

// ── Per-user storage validation & quotas ─────────────────────────────────────

export const MAX_STORAGE_VALUE_BYTES = 128 * 1024; // 128 KB per key
export const MAX_STORAGE_KEYS_FREE = 64;
export const MAX_STORAGE_KEYS_PAID = 200;
export const MAX_STORAGE_BYTES_FREE = 512 * 1024; // 512 KB total per free user
export const MAX_STORAGE_BYTES_PAID = 4 * 1024 * 1024; // 4 MB total per pro/premium user

const ALLOWED_STORAGE_KEY_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

export function isValidStorageKey(key: string): boolean {
  if (!key || key.length > 128) return false;
  if (key.startsWith("__system__")) return false;
  return ALLOWED_STORAGE_KEY_RE.test(key);
}

/** Standard hardening headers for Hub HTTP responses. */
export function applyHubSecurityHeaders(res: http.ServerResponse, isAuthOrPrivateApi: boolean): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=()",
  );
  if (isAuthOrPrivateApi) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    res.setHeader("Pragma", "no-cache");
  }
}

// ── Entitlement enforcement helpers (server-side, plan-aware) ────────────────
// Client-side plan checks are UX only; these are the authoritative checks
// the storage/subscribe routes must run. Pure functions + one bounded
// tracker so they unit-test without a server.


export interface EntitlementVerdict {
  allowed: boolean;
  status: number;
  code?: string;
  error?: string;
  limit?: number;
  used?: number;
}

const ALLOW: EntitlementVerdict = { allowed: true, status: 200 };

/** Count layout/template entries in the shapes clients actually store:
 *  a bare array, or wrapped {templates|layouts|items: [...]}. Returns
 *  null for non-JSON / unrecognised shapes (quota-bytes still applies). */
export function countLayoutEntries(value: string): number | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (Array.isArray(parsed)) return parsed.length;
  if (parsed && typeof parsed === "object") {
    for (const field of ["templates", "layouts", "items"] as const) {
      const v = (parsed as Record<string, unknown>)[field];
      if (Array.isArray(v)) return v.length;
    }
  }
  return null;
}

/** True for every key clients use for synced chart templates/layouts,
 *  incl. the legacy `oc_chart_templates` (the old route check for
 *  `chart_templates` / `:chart_templates` missed it — quota bypass). */
export function isLayoutStorageKey(key: string): boolean {
  return /(^|[:_])chart_templates$/.test(key) || key === "layout:multi";
}

export interface StorageWriteContext {
  limits: PlanLimits;
  key: string;
  /** Raw value being written (for layout-entry counting). */
  value: string;
  usage: { keyCount: number; totalBytes: number };
  /** Bytes of the existing value under this key, null if new key. */
  existingBytes: number | null;
}

/**
 * Authoritative storage-write entitlement: per-value cap, per-tier
 * key/byte quotas, and the saved-template count cap. Identity scoping
 * (IDOR) is structural — routes key every read/write by the resolved
 * userId, never a client-supplied owner — this guards plan limits.
 */
export function checkStorageWriteEntitlement(ctx: StorageWriteContext): EntitlementVerdict {
  const valueBytes = Buffer.byteLength(ctx.value, "utf8");
  if (valueBytes > MAX_STORAGE_VALUE_BYTES) {
    return {
      allowed: false,
      status: 413,
      code: "STORAGE_VALUE_TOO_LARGE",
      error: `Storage value exceeds ${Math.floor(MAX_STORAGE_VALUE_BYTES / 1024)} KB limit.`,
      limit: MAX_STORAGE_VALUE_BYTES,
      used: valueBytes,
    };
  }
  const paid = ctx.limits.tier !== "free";
  const maxKeys = paid ? MAX_STORAGE_KEYS_PAID : MAX_STORAGE_KEYS_FREE;
  const maxBytes = paid ? MAX_STORAGE_BYTES_PAID : MAX_STORAGE_BYTES_FREE;
  const nextKeyCount = ctx.existingBytes === null ? ctx.usage.keyCount + 1 : ctx.usage.keyCount;
  const nextTotalBytes = ctx.usage.totalBytes - (ctx.existingBytes ?? 0) + valueBytes;
  if (nextKeyCount > maxKeys || nextTotalBytes > maxBytes) {
    return {
      allowed: false,
      status: 403,
      code: "STORAGE_QUOTA_EXCEEDED",
      error: "Account storage quota reached. Remove old drawings or upgrade your plan.",
      limit: nextKeyCount > maxKeys ? maxKeys : maxBytes,
      used: nextKeyCount > maxKeys ? nextKeyCount : nextTotalBytes,
    };
  }
  // layout:multi is ONE synced split-screen layout by construction; the
  // count cap applies to template collections (maxTemplates — this quota
  // always counted templates; saved layouts have their own maxLayouts).
  // Error code stays LAYOUT_SYNC_LIMIT for one release: shipped web may
  // match on it; only the copy now says templates.
  if (isLayoutStorageKey(ctx.key) && ctx.key !== "layout:multi") {
    const count = countLayoutEntries(ctx.value);
    if (count !== null && count > ctx.limits.maxTemplates) {
      return {
        allowed: false,
        status: 403,
        code: "LAYOUT_SYNC_LIMIT",
        error: `Template limit reached (${ctx.limits.maxTemplates} on ${ctx.limits.label}). Upgrade for more saved templates.`,
        limit: ctx.limits.maxTemplates,
        used: count,
      };
    }
  }
  return ALLOW;
}

/**
 * Per-user daily budget for NEW-symbol subscriptions. Subscribing an
 * already-registered symbol is free (shared fan-out); registering a new
 * symbol consumes scarce upstream slots (bridge caps), so one free
 * account must not be able to fill the catalog. Distinct symbols count
 * once per UTC day per user; memory-bounded.
 */
export class SubscribeBudget {
  private readonly days = new Map<string, { day: string; symbols: Set<string> }>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxUsers = 4_096,
  ) {}

  /** Verdict for registering `symbol` as new for `userId` under `dailyLimit`.
   *  Records the symbol only when allowed. */
  consumeNewSymbol(userId: string, symbol: string, dailyLimit: number): EntitlementVerdict {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    let entry = this.days.get(userId);
    if (!entry || entry.day !== day) {
      if (this.days.size >= this.maxUsers) {
        for (const [k, v] of this.days) if (v.day !== day) this.days.delete(k);
        if (this.days.size >= this.maxUsers) {
          const oldest = this.days.keys().next().value;
          if (oldest) this.days.delete(oldest);
        }
      }
      entry = { day, symbols: new Set() };
      this.days.set(userId, entry);
    }
    if (entry.symbols.has(symbol)) return ALLOW;
    if (entry.symbols.size >= dailyLimit) {
      return {
        allowed: false,
        status: 403,
        code: "SUBSCRIBE_LIMIT",
        error: `Daily new-symbol limit reached (${dailyLimit}). Symbols already on the feed stay available; try again tomorrow or upgrade.`,
        limit: dailyLimit,
        used: entry.symbols.size,
      };
    }
    entry.symbols.add(symbol);
    return ALLOW;
  }
}

/** Recommended new-symbol budgets by tier (product call for the lead;
 *  enforcement mechanism above is tier-agnostic). */
export const SUBSCRIBE_NEW_SYMBOL_DAILY_LIMIT = { free: 5, pro: 20, premium: 50 } as const;
