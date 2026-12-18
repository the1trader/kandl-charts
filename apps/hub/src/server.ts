import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { WebSocketServer } from "ws";
import type { CatalogSymbolItem, SubscribedSymbolMeta } from "./bridge/ctraderBridge.ts";
import type { HubConfig } from "./config.ts";
import {
  matchesSymbolSearch,
  rankSymbolSearch,
  type InstrumentRegistry,
} from "./instruments.ts";
import type { AlertEngine } from "./services/alertEngine.ts";
import {
  AuthError,
  AuthService,
  isRefreshToken,
  isSessionToken,
  normalizeEmail,
  validateEmail,
  type AuthSuccess,
  type PublicUser,
} from "./services/auth.ts";
import { InviteService } from "./services/invites.ts";
import {
  AccessRequestError,
  AccessRequestService,
} from "./services/accessRequests.ts";
import { BarAggregator, type Timeframe } from "./services/barAggregator.ts";
import {
  intervalApproxSeconds,
  parseInterval,
  upstreamTimeframeFor,
} from "./services/intervals.ts";
import {
  getPlanLimits,
  resolveAlertTier,
  startOfUtcDayMs,
  type PlanTier,
} from "./services/entitlements.ts";
import {
  CAPACITY_CLOSE_CODE,
  CAPACITY_CLOSE_REASON,
  HARD_BUFFERED_MULTIPLE,
  toPublicFeedStatus,
  type FanoutBus,
  type FeedSource,
} from "./services/fanoutBus.ts";
import { createMailer, type Mailer } from "./services/mailer.ts";
import {
  apiRateBucketFor,
  applyHubSecurityHeaders,
  BoundedRateLimiter,
  checkStorageWriteEntitlement,
  DailyEgressTracker,
  extractClientIp,
  hasForwardingHeaders,
  isLoopbackAddress,
  isValidStorageKey,
  SUBSCRIBE_NEW_SYMBOL_DAILY_LIMIT,
  SubscribeBudget,
  WsTicketStore,
} from "./services/security.ts";
import {
  escapeHtml,
  TelegramBotService,
  type BroadcastTargetTier,
} from "./services/telegramBot.ts";
import type { LayoutMeta, SqliteStore } from "./store/sqliteStore.ts";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

export interface FeedStatusProvider {
  getStatus(): {
    connected: boolean;
    server?: string;
    account?: number;
    company?: string;
    lastTickAt: number | null;
    lastHeartbeatAt: number | null;
  };
  /** Ask MT5/cTrader for more history. No-op for transports without a request channel. */
  requestHistory(symbol: string, tf: Timeframe, count?: number, toSec?: number): boolean;
  /** Optional broker catalog search (implemented by cTrader adapter). */
  searchCatalog?(query: string, limit?: number): CatalogSymbolItem[];
  /** Optional on-demand symbol subscription (implemented by cTrader adapter). */
  subscribeSymbol?(symbol: string, priorityTf?: Timeframe): Promise<SubscribedSymbolMeta | null>;
}

export interface HubServerDeps {
  config: HubConfig;
  registry: InstrumentRegistry;
  store: SqliteStore;
  aggregator: BarAggregator;
  bus: FanoutBus;
  alerts: AlertEngine;
  telegramBot?: TelegramBotService;
  /** Account mailer override (tests); defaults to Resend from config env. */
  mailer?: Mailer;
  bridge: FeedStatusProvider;
  getFeedSource: () => FeedSource;
  onRemoteIngest?: (payload: RemoteIngestPayload) => void;
}

export interface RemoteIngestPayload {
  status?: {
    account?: number;
    server?: string;
    company?: string;
    serverOffsetSec?: number;
    symbols?: Array<{
      symbol: string;
      brokerSymbol?: string;
      digits?: number;
      tickSize?: number;
      contractSize?: number;
    }>;
  };
  ticks?: Array<{ symbol: string; bid: number; ask: number; timestamp?: number }>;
  bars?: Array<{
    symbol: string;
    timeframe: Timeframe;
    bars: Array<{ time: number; open: number; high: number; low: number; close: number; volume?: number }>;
  }>;
}

function safeTokenEqual(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface ResolvedIdentity {
  userId: string;
  via: "access-token" | "session" | "loopback" | "open-access";
  /** Set only for session identities (signed-up accounts). */
  user?: PublicUser;
  sessionExpiresAt?: number;
}

/**
 * Check whether an Origin header matches the configured allowlist.
 * Supports exact origins AND safe single-label host wildcards such as
 * `https://kandl-charts-*-thomas108s-projects.vercel.app` where `*` only
 * matches `[A-Za-z0-9-]+` (never dots, slashes, or scheme changes).
 */
export function isOriginAllowed(origin: string, allowedOrigins: readonly string[]): boolean {
  if (!origin) return false;
  for (const pattern of allowedOrigins) {
    if (pattern === origin) return true;
    if (!pattern.includes("*")) continue;
    const escaped = pattern
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, "[A-Za-z0-9-]+");
    if (new RegExp(`^${escaped}$`).test(origin)) return true;
  }
  return false;
}

/** Per-minute /api rate caps (fixed window). Exported for tests. */
/**
 * HTTP server timeouts (ms). Exported for tests.
 *
 * Production path is Cloudflare -> Fly proxy -> this server, and both
 * proxies pool/reuse origin connections. The old values
 * (headers 10s < keepAlive 30s, request 15s) broke that chain:
 * Node advertised `Keep-Alive: timeout=30` while the headers timer
 * could reap a reused socket far sooner, and requestTimeout destroyed
 * sockets whose handler (scrypt / sync SQLite on a 256MB shared-cpu
 * machine) stalled past 15s — clients on the Cloudflare path saw
 * mid-response resets (IncompleteRead after partial/full body, writes
 * landing server-side despite the client error), while direct
 * fly.dev requests mostly survived. Keep the ordering
 * keepAlive < headers < request, keepAlive above the proxies' 60s
 * idle-reuse window, and request below Cloudflare's ~100s origin
 * timeout so a genuinely stuck handler still dies here first.
 */
export const HUB_HTTP_TIMEOUTS = {
  keepAliveTimeoutMs: 65_000,
  headersTimeoutMs: 70_000,
  requestTimeoutMs: 90_000,
} as const;

export const HUB_RATE_LIMITS = {
  /** Authenticated reads (polling/candles/alerts list): generous, per user. */
  userReadPerMin: 600,
  /** Anonymous reads (public watch): per client IP. */
  anonReadPerMin: 300,
  /** Authenticated writes (alerts/profile/telegram): per user. */
  userWritePerMin: 180,
  /** Anonymous writes (auth endpoints also carry stricter caps): per IP. */
  anonWritePerMin: 120,
  /** Per-user storage-sync uploads: own bucket, never starves alert writes. */
  storageWritePerMin: 240,
  /**
   * Boot-critical symbol list: own bucket, exempt from the general read
   * bucket. Adapter boot is exactly one GET /api/symbols; when the general
   * bucket was exhausted by a reconnect/reload burst (2026-12-19, hub
   * restart + multi-tab reload), boot 429'd into a dead screen even though
   * the hub was healthy. Cheap cached list — generous but still bounded.
   */
  symbolsPerMin: 600,
  /** Candle reads: own bucket (also exempt from general reads). Split
   * panes × timeframe switches × reconnect refetch is legitimate burst. */
  candlesAnonPerMin: 90,
  candlesUserPerMin: 240,
} as const;

export function createHubServer(deps: HubServerDeps) {
  const { config, registry, store, aggregator, bus, alerts, bridge, getFeedSource, onRemoteIngest } = deps;
  const mailer = deps.mailer ?? createMailer(config);
  // Fail closed in production: empty ALLOWED_ORIGINS would otherwise mean
  // CORS "*" + no WS origin check (cross-site leeching). fly.toml sets
  // ALLOWED_ORIGINS, so this cannot break the current deploy; local dev
  // (NODE_ENV unset) keeps the permissive default.
  if (process.env.NODE_ENV === "production" && config.allowedOrigins.length === 0) {
    throw new Error(
      "ALLOWED_ORIGINS must be set in production (refusing to serve with CORS * / unchecked WS origins)",
    );
  }
  const auth = new AuthService(store, {
    mailer,
    appBaseUrl: config.appBaseUrl,
    signupMode: config.signupMode,
    presetAllowlistEmails: config.signupAllowlistEmails,
    emailVerificationRequired: config.emailVerificationRequired ?? true,
  });
  const invites = new InviteService(store, config.appBaseUrl);
  const telegramBot = deps.telegramBot ?? new TelegramBotService(store, config);
  const accessRequests = new AccessRequestService(store, invites, {
    mailer,
    notifyNewRequest: async (rec) => {
      const lines = [
        "🙋 <b>New Kandl access request</b>",
        `Name: ${escapeHtml(rec.name)}`,
        `Email: ${escapeHtml(rec.email)}`,
      ];
      if (rec.telegram) lines.push(`Telegram: @${escapeHtml(rec.telegram)}`);
      if (rec.note) lines.push(`Note: ${escapeHtml(rec.note)}`);
      await telegramBot.notifyOwner(lines.join("\n"));
    },
  });
  const ipOpts = {
    trustFlyHeaders: config.trustFlyHeaders,
    trustCloudflareHeaders: config.trustCloudflareHeaders,
  };

  // Spike & billing protection: split HTTP/WS rate limiters + daily egress
  // breaker. Authenticated traffic is bucketed PER USER and split
  // read/write/storage (see apiRateBucketFor) so chart polling or sync
  // uploads can never lock out alert/profile writes, and users sharing an
  // IP (NAT, Cloudflare edge) never share a bucket. Anonymous traffic
  // stays per-IP and tighter; strict auth caps and alert caps unchanged.
  const userReadLimiter = new BoundedRateLimiter(HUB_RATE_LIMITS.userReadPerMin, 60_000);
  const anonReadLimiter = new BoundedRateLimiter(HUB_RATE_LIMITS.anonReadPerMin, 60_000);
  const userWriteLimiter = new BoundedRateLimiter(HUB_RATE_LIMITS.userWritePerMin, 60_000);
  const anonWriteLimiter = new BoundedRateLimiter(HUB_RATE_LIMITS.anonWritePerMin, 60_000);
  const storageWriteLimiter = new BoundedRateLimiter(HUB_RATE_LIMITS.storageWritePerMin, 60_000);
  const candlesLimiter = new BoundedRateLimiter(HUB_RATE_LIMITS.candlesAnonPerMin, 60_000);
  const userCandlesLimiter = new BoundedRateLimiter(HUB_RATE_LIMITS.candlesUserPerMin, 60_000);
  const symbolsLimiter = new BoundedRateLimiter(HUB_RATE_LIMITS.symbolsPerMin, 60_000);
  const authIpLimiter = new BoundedRateLimiter(30, 15 * 60_000);
  const subscribeLimiter = new BoundedRateLimiter(12, 60_000);
  const subscribeBudget = new SubscribeBudget();
  const telegramActionLimiter = new BoundedRateLimiter(5, 60_000);
  const adminLimiter = new BoundedRateLimiter(30, 60_000);
  const wsUpgradeLimiter = new BoundedRateLimiter(25, 60_000);
  const wsTickets = new WsTicketStore(30_000);
  const egress = new DailyEgressTracker(
    config.maxDailyEgressMb && config.maxDailyEgressMb > 0
      ? config.maxDailyEgressMb * 1024 * 1024
      : 0,
  );
  bus.setBytesSentObserver((bytes) => {
    egress.record(bytes);
    if (egress.isOverBudget()) {
      bus.shedAnonymous();
    }
  });

  const sendJsonTracked = (res: http.ServerResponse, status: number, body: unknown): void => {
    const serialized = JSON.stringify(body);
    const byteLength = Buffer.byteLength(serialized, "utf8");
    egress.record(byteLength);
    // Explicit Content-Length (never chunked): through the
    // Cloudflare -> Fly proxy chain a chunked response whose final
    // 0-chunk is lost to a socket reset reads as a truncated body
    // even when every payload byte arrived.
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": String(byteLength),
    });
    res.end(serialized);
  };

  const sendAccessRequestError = (res: http.ServerResponse, err: unknown): void => {
    if (err instanceof AccessRequestError) {
      if (err.retryAfterSec) res.setHeader("Retry-After", String(err.retryAfterSec));
      sendJsonTracked(res, err.status, {
        error: err.message,
        code: err.code,
        ...(err.retryAfterSec ? { retryAfterSec: err.retryAfterSec } : {}),
      });
      return;
    }
    console.error("[KandlHub] access-request error", err);
    sendJsonTracked(res, 500, { error: "Something went wrong. Please try again.", code: "INTERNAL" });
  };

  // Memoized per request: the rate limiter resolves identity up front to
  // pick a per-user bucket, and routes resolve again — one session lookup.
  const identityCache = new WeakMap<http.IncomingMessage, ResolvedIdentity | null>();
  const resolveIdentity = (req: http.IncomingMessage, url: URL): ResolvedIdentity | null => {
    const cached = identityCache.get(req);
    if (cached !== undefined) return cached;
    const resolved = resolveIdentityUncached(req, url);
    identityCache.set(req, resolved);
    return resolved;
  };

  const resolveIdentityUncached = (req: http.IncomingMessage, url: URL): ResolvedIdentity | null => {
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const queryToken = url.searchParams.get("token")?.trim() || "";
    const token = bearer || queryToken;

    // Named access tokens (owner / fan-out hardening) resolve first using
    // constant-time comparison so the owner path can never be shadowed.
    if (token && config.accessTokens.size > 0) {
      for (const [expectedToken, named] of config.accessTokens) {
        if (safeTokenEqual(token, expectedToken)) {
          const userId =
            named || `tok_${crypto.createHash("sha256").update(token).digest("hex").slice(0, 12)}`;
          if (userId === "__system__") return null;
          return { userId, via: "access-token" };
        }
      }
    }

    // Signed-up account session token. A session-shaped token that does
    // not resolve (expired/revoked/forged) fails closed — it must never
    // fall through to the loopback-owner trust below.
    // A refresh token is not a credential for API routes; fail closed
    // rather than falling through to loopback-owner trust.
    if (token && isRefreshToken(token)) return null;
    if (token && isSessionToken(token)) {
      const session = auth.resolveSession(token);
      if (!session || session.user.id === "__system__") return null;
      return {
        userId: session.user.id,
        via: "session",
        user: session.user,
        sessionExpiresAt: session.expiresAt,
      };
    }

    if (config.accessTokens.size > 0) return null;
    // No tokens configured: fail closed. Only a direct loopback request
    // (no proxy/tunnel forwarding headers) is trusted as the owner, unless
    // open access was explicitly opted into for local development.
    const isLoopback = isLoopbackAddress(req.socket.remoteAddress);
    const forwarded = hasForwardingHeaders(req);
    if (config.allowOpenAccess || (isLoopback && !forwarded)) {
      const reqUser = req.headers["x-kandl-user"];
      if (config.allowOpenAccess && typeof reqUser === "string" && reqUser.trim()) {
        const cleaned = reqUser.trim().slice(0, 64);
        if (cleaned !== "__system__") {
          return { userId: cleaned, via: "open-access" };
        }
      }
      return { userId: "owner", via: config.allowOpenAccess ? "open-access" : "loopback" };
    }
    return null;
  };

  const clientIp = (req: http.IncomingMessage): string => extractClientIp(req, ipOpts);

  /**
   * Admin = ADMIN_USERS match by userId/username OR ADMIN_EMAILS match by
   * account email (owner included). Email match survives username changes,
   * so the operator never locks himself out of Club invites by renaming.
   */
  const isAdminAccount = (account: { username?: string | null; email?: string | null } | null | undefined): boolean =>
    Boolean(
      account &&
        ((account.username && config.adminUsers.has(account.username)) ||
          (account.email && config.adminEmails?.has(account.email.trim().toLowerCase()))),
    );
  const isAdminIdentity = (identity: ResolvedIdentity | null): boolean => {
    if (!identity) return false;
    if (identity.userId === "owner" || config.adminUsers.has(identity.userId)) return true;
    return isAdminAccount(identity.user ?? store.getUserById(identity.userId));
  };

  // History backfill single-flight: many devices scrolling back over the
  // same range collapse into ONE upstream request, with a day-bucketed
  // cooldown + per-symbol rate cap so callers cannot flood the upstream queue.
  const HISTORY_COOLDOWN_MS = 30_000;
  const historyRequestedAt = new Map<string, number>();
  const historySymbolLimiter = new BoundedRateLimiter(4, 60_000);
  const requestHistoryOnce = (sym: string, tf: Timeframe, count: number, toSec: number): void => {
    const key = `${sym}:${tf}:${toSec > 0 ? Math.floor(toSec / 86_400) : 0}`;
    const now = Date.now();
    const last = historyRequestedAt.get(key) || 0;
    if (now - last < HISTORY_COOLDOWN_MS) return;
    if (!historySymbolLimiter.consume(`${sym}:${tf}`).allowed) return;
    historyRequestedAt.set(key, now);
    if (historyRequestedAt.size > 512) {
      for (const [k, at] of historyRequestedAt) {
        if (now - at >= HISTORY_COOLDOWN_MS) historyRequestedAt.delete(k);
      }
    }
    bridge.requestHistory(sym, tf, count, toSec);
  };

  // Cached connect snapshot JSON (rebuilt at most once per 1s) so reconnect
  // bursts / news spikes share one serialized payload instead of re-encoding per socket.
  let cachedSnapshotJson = "";
  let cachedSnapshotAt = 0;
  let cachedSnapshotSymbolCount = 0;
  let cachedSnapshotTfCount = 0;
  const getCachedSnapshotJson = (): string => {
    const now = Date.now();
    const symbolNames = registry.list().map((entry) => entry.name);
    const liveTimeframes = aggregator.getLiveTimeframes();
    if (
      cachedSnapshotJson &&
      now - cachedSnapshotAt < 1_000 &&
      cachedSnapshotSymbolCount === symbolNames.length &&
      cachedSnapshotTfCount === liveTimeframes.length
    ) {
      return cachedSnapshotJson;
    }
    const bridgeStatus = bridge.getStatus();
    const activeCandles = [];
    for (const sym of symbolNames) {
      for (const tf of liveTimeframes) {
        const active = aggregator.getActiveCandle(sym, tf);
        if (active) activeCandles.push({ symbol: sym, timeframe: tf, ...active });
      }
    }
    cachedSnapshotJson = JSON.stringify({
      type: "snapshot",
      seq: bus.currentSeq(),
      bridgeConnected: bridgeStatus.connected,
      feedSource: toPublicFeedStatus(getFeedSource()),
      sessionAlignment: aggregator.getAlignment(),
      quotes: aggregator.getAllQuotes(),
      candles: activeCandles,
    });
    cachedSnapshotAt = now;
    cachedSnapshotSymbolCount = symbolNames.length;
    cachedSnapshotTfCount = liveTimeframes.length;
    return cachedSnapshotJson;
  };

  const resolveUserTier = (userId: string): PlanTier => {
    const account = store.getUserById(userId);
    // Admin identities (incl. ADMIN_EMAILS) are premium-equivalent, and
    // USER_TIERS may key by username as documented in fly.toml.
    if (isAdminAccount(account)) return "premium";
    const mapped =
      config.userTiers?.[userId] ??
      (account?.username ? config.userTiers?.[account.username] : undefined);
    if (mapped) return mapped;
    return config.defaultPlanTier ?? "free";
  };

  const getLimitsForUser = (userId: string) =>
    getPlanLimits(resolveUserTier(userId), config.maxActiveTabsPerUser);

  // Alert-abuse limits: owner/admin identities are premium-equivalent.
  const getAlertLimitsForUser = (userId: string) =>
    getPlanLimits(
      resolveAlertTier(userId, {
        userTiers: config.userTiers,
        defaultPlanTier: config.defaultPlanTier,
        adminUsers: config.adminUsers,
        username: store.getUserById(userId)?.username ?? null,
        adminEmails: config.adminEmails,
        email: store.getUserById(userId)?.email ?? null,
      }),
      config.maxActiveTabsPerUser,
    );

  const server = http.createServer(async (req, res) => {
    // Never honor `Connection: close` by closing our socket after the
    // response: on the Cloudflare -> Fly -> hub path a propagated close
    // truncates the tail of larger JSON responses (measured 2026-12-18).
    // The proxies own client-side close; our socket idles out at
    // keepAliveTimeout.
    res.shouldKeepAlive = true;
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = reqUrl.pathname;
    const ip = clientIp(req);
    const isPrivateApi =
      pathname.startsWith("/api/auth/") ||
      pathname.startsWith("/api/storage/") ||
      pathname === "/api/layouts" ||
      pathname.startsWith("/api/layouts/") ||
      pathname.startsWith("/api/alerts") ||
      pathname.startsWith("/api/telegram/") ||
      pathname.startsWith("/api/admin/") ||
      pathname === "/api/access-requests" ||
      pathname === "/api/plan";
    applyHubSecurityHeaders(res, isPrivateApi);

    const originHeader = req.headers.origin;
    if (config.allowedOrigins.length > 0) {
      if (originHeader && isOriginAllowed(originHeader, config.allowedOrigins)) {
        res.setHeader("Access-Control-Allow-Origin", originHeader);
        res.setHeader("Vary", "Origin");
      }
    } else {
      res.setHeader("Access-Control-Allow-Origin", "*");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET,PUT,POST,PATCH,DELETE,OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type,Authorization,X-Kandl-User,X-Bridge-Token,X-Admin-Token,If-Match",
    );
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    // Public health endpoint (stripped of upstream vendor/broker identity)
    if (pathname === "/api/health" && req.method === "GET") {
      const bridgeStatus = bridge.getStatus();
      const rawFeedSource = getFeedSource();
      const publicFeedSource = toPublicFeedStatus(rawFeedSource);
      const symbolNames = registry.list().map((s) => s.name);
      const tickHealth = aggregator.getTickHealth(symbolNames);
      const adapterStatus = publicFeedSource !== "disconnected" ? "ok" : "unavailable";
      const maxTotalWs = config.maxTotalWs ?? 120;
      const maxAnonWs = config.maxAnonWs ?? 80;
      sendJsonTracked(res, 200, {
        ok: true,
        brand: config.brandName,
        feedSource: publicFeedSource,
        sessionAlignment: aggregator.getAlignment(),
        bridgeConnected: bridgeStatus.connected,
        lastTickAt: bridgeStatus.lastTickAt,
        lastHeartbeatAt: bridgeStatus.lastHeartbeatAt,
        publicWatchEnabled: Boolean(config.publicWatchEnabled),
        atCapacity: bus.count() >= maxTotalWs || bus.countAnonymous() >= maxAnonWs,
        egressProtected: egress.isOverBudget(),
        symbols: symbolNames,
        telegramConfigured: Boolean(config.telegramBotToken),
        mailerConfigured: auth.mailerConfigured,
        emailVerificationRequired: auth.emailVerificationRequired,
        telegramBotUsername: telegramBot.getBotUsername(),
        lastTickAgeMs: tickHealth.lastTickAgeMs,
        staleCount: tickHealth.staleCount,
        totalSymbols: tickHealth.totalSymbols,
        process: {
          rssMb: Math.round(process.memoryUsage().rss / 1048576),
          heapUsedMb: Math.round(process.memoryUsage().heapUsed / 1048576),
          uptimeSec: Math.round(process.uptime()),
          wsClients: bus.count(),
          wsAnonymous: bus.countAnonymous(),
        },
        adapter: {
          status: adapterStatus,
          reason: adapterStatus === "ok" ? undefined : "Market data stream temporarily unavailable",
        },
      });
      return;
    }

    // Remote Bridge Relay ingest endpoint (authenticated via BRIDGE_TOKEN)
    if (pathname === "/api/bridge/ingest" && req.method === "POST") {
      const headerToken =
        (typeof req.headers["x-bridge-token"] === "string" ? req.headers["x-bridge-token"].trim() : "") ||
        (req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7).trim() : "");
      if (!config.bridgeToken || !safeTokenEqual(headerToken, config.bridgeToken)) {
        sendJsonTracked(res, 401, { error: "Invalid bridge token" });
        return;
      }
      const body = await readBodyJson<RemoteIngestPayload>(req, 2_000_000);
      if (!body) {
        sendJsonTracked(res, 400, { error: "Invalid JSON payload" });
        return;
      }
      onRemoteIngest?.(body);
      sendJsonTracked(res, 200, { ok: true });
      return;
    }

    // Split rate limit on /api/* (protects 256MB VM & billing without
    // locking out ordinary use): reads, writes, and storage-sync writes
    // draw from separate buckets; authenticated buckets are per user,
    // anonymous buckets per client IP. Health + bridge ingest above are
    // exempt (health is Fly/CF-polled; ingest is token-authenticated).
    if (pathname.startsWith("/api/")) {
      const identity = resolveIdentity(req, reqUrl);
      // A presented-but-unresolvable credential (stale owner token, expired
      // session awaiting refresh) must not dump the client into the shared
      // per-IP anonymous bucket: everyone behind the same NAT/Cloudflare
      // egress then locks each other out. Key those buckets by credential
      // hash instead — still bounded, no longer shared.
      const presented =
        (req.headers.authorization?.startsWith("Bearer ")
          ? req.headers.authorization.slice(7).trim()
          : "") ||
        reqUrl.searchParams.get("token")?.trim() ||
        "";
      const anonKey = presented
        ? `cred:${crypto.createHash("sha256").update(presented).digest("hex").slice(0, 16)}`
        : `ip:${ip}`;
      const actorKey = identity ? `user:${identity.userId}` : anonKey;
      const isGet = req.method === "GET" || req.method === "HEAD";
      // Boot-critical / cheap cached reads draw only from their own
      // buckets, never the general read bucket (see HUB_RATE_LIMITS):
      // /api/candles is limited at its route, /api/symbols just below.
      const ownBucket =
        isGet && pathname === "/api/candles"
          ? null
          : isGet && pathname === "/api/symbols"
            ? symbolsLimiter
            : undefined;
      const bucket = apiRateBucketFor(req.method, pathname);
      const limiter =
        ownBucket !== undefined
          ? ownBucket
          : identity
            ? bucket === "read"
              ? userReadLimiter
              : bucket === "storage-write"
                ? storageWriteLimiter
                : userWriteLimiter
            : bucket === "read"
              ? anonReadLimiter
              : anonWriteLimiter;
      const key = ownBucket !== undefined ? `symbols:${actorKey}` : `${bucket}:${actorKey}`;
      const check = limiter ? limiter.consume(key) : { allowed: true, retryAfterSec: 0 };
      if (!check.allowed) {
        res.setHeader("Retry-After", String(check.retryAfterSec));
        sendJsonTracked(res, 429, {
          error: `Too many requests. Please retry in ${check.retryAfterSec}s.`,
          code: "RATE_LIMITED",
          retryAfterSec: check.retryAfterSec,
        });
        return;
      }
    }

    // Public request-access submission (invite-only club gate). Sits
    // before the authenticated /api gate below; the split limiter above
    // already bucketed it as an anonymous write (per IP), and the
    // service adds persisted per-IP/per-email caps. The success body is
    // identical for new / duplicate-pending / already-member / honeypot
    // submissions — no membership enumeration.
    if (pathname === "/api/access-requests" && req.method === "POST") {
      const body = await readBodyJson<Record<string, unknown>>(req, 16_384);
      if (!body) {
        sendJsonTracked(res, 400, { error: "Invalid JSON payload", code: "INVALID_JSON" });
        return;
      }
      try {
        accessRequests.submit(body, ip);
        sendJsonTracked(res, 200, { ok: true, message: "Request received." });
      } catch (err) {
        sendAccessRequestError(res, err);
      }
      return;
    }

    // Account auth (sign-up gating). Register/login are public — a visitor
    // must be able to create an account without an ACCESS_TOKEN.
    if (pathname === "/api/auth/register" && req.method === "POST") {
      const authLimit = authIpLimiter.consume(`auth:register:${ip}`);
      if (!authLimit.allowed) {
        res.setHeader("Retry-After", String(authLimit.retryAfterSec));
        sendJsonTracked(res, 429, {
          error: "Too many authentication requests. Please try again later.",
          code: "RATE_LIMITED",
          retryAfterSec: authLimit.retryAfterSec,
        });
        return;
      }
      const body = await readBodyJson<Record<string, unknown>>(req, 16_384);
      if (!body) {
        sendJsonTracked(res, 400, { error: "Invalid JSON payload", code: "INVALID_JSON" });
        return;
      }
      try {
        // Verification on: generic, enumeration-safe, no session until
        // email confirmed. Off (default): auto-verified + session now.
        const result = await auth.register({ ...body, ip });
        sendJsonTracked(
          res,
          201,
          "token" in result
            ? {
                ...authSuccessBody(result),
                ok: true,
                emailVerificationRequired: false,
                confirmationEmailSent: false,
                mailerConfigured: result.mailerConfigured,
                message: result.message,
              }
            : result,
        );
      } catch (err) {
        sendAuthError(res, err);
      }
      return;
    }

    if (pathname === "/api/auth/login" && req.method === "POST") {
      const authLimit = authIpLimiter.consume(`auth:login:${ip}`);
      if (!authLimit.allowed) {
        res.setHeader("Retry-After", String(authLimit.retryAfterSec));
        sendJsonTracked(res, 429, {
          error: "Too many authentication requests. Please try again later.",
          code: "RATE_LIMITED",
          retryAfterSec: authLimit.retryAfterSec,
        });
        return;
      }
      const body = await readBodyJson<Record<string, unknown>>(req, 16_384);
      if (!body) {
        sendJsonTracked(res, 400, { error: "Invalid JSON payload", code: "INVALID_JSON" });
        return;
      }
      try {
        const result = await auth.login({ ...body, ip });
        sendJsonTracked(res, 200, {
          ...authSuccessBody(result),
          emailVerificationRequired: auth.emailVerificationRequired,
        });
      } catch (err) {
        sendAuthError(res, err);
      }
      return;
    }

    if (pathname === "/api/auth/refresh" && req.method === "POST") {
      const authLimit = authIpLimiter.consume(`auth:${ip}`);
      if (!authLimit.allowed) {
        res.setHeader("Retry-After", String(authLimit.retryAfterSec));
        sendJsonTracked(res, 429, {
          error: "Too many authentication requests. Please try again later.",
          code: "RATE_LIMITED",
          retryAfterSec: authLimit.retryAfterSec,
        });
        return;
      }
      const body = await readBodyJson<Record<string, unknown>>(req, 16_384);
      if (!body) {
        sendJsonTracked(res, 400, { error: "Invalid JSON payload", code: "INVALID_JSON" });
        return;
      }
      try {
        const result = auth.refresh({ refreshToken: body.refreshToken ?? body.token, ip });
        sendJsonTracked(res, 200, {
          ...authSuccessBody(result),
          emailVerificationRequired: auth.emailVerificationRequired,
        });
      } catch (err) {
        sendAuthError(res, err);
      }
      return;
    }

    if (pathname === "/api/auth/me" && req.method === "GET") {
      const identity = resolveIdentity(req, reqUrl);
      if (!identity) {
        sendJsonTracked(res, 401, { error: "Unauthorized", code: "UNAUTHORIZED" });
        return;
      }
      sendJsonTracked(res, 200, {
        user: identity.user ?? null,
        identity: identity.userId,
        via: identity.via,
        isAdmin: isAdminIdentity(identity),
        emailVerificationRequired: auth.emailVerificationRequired,
        ...(identity.sessionExpiresAt ? { expiresAt: identity.sessionExpiresAt } : {}),
      });
      return;
    }

    // Issue single-use 30s WebSocket upgrade ticket so bearer tokens never sit in WS URLs/logs
    if (pathname === "/api/auth/ws-ticket" && req.method === "POST") {
      const identity = resolveIdentity(req, reqUrl);
      if (!identity) {
        sendJsonTracked(res, 401, { error: "Unauthorized", code: "UNAUTHORIZED" });
        return;
      }
      const issued = wsTickets.issue(identity.userId, identity.via, ip);
      sendJsonTracked(res, 200, issued);
      return;
    }

    // ── Account email / password / profile ─────────────────────
    // Public token endpoints (verify / resend / forgot / reset) are
    // enumeration-safe and rate-limited inside AuthService. Session
    // endpoints require a real account session — owner access tokens
    // and loopback identity have no account profile to act on.
    const bearerToken = (): string => {
      const h = req.headers.authorization;
      return h?.startsWith("Bearer ") ? h.slice(7).trim() : "";
    };
    const requireSessionUser = (): { userId: string; token: string } | null => {
      const identity = resolveIdentity(req, reqUrl);
      if (!identity || identity.via !== "session") return null;
      return { userId: identity.userId, token: bearerToken() };
    };
    const authJsonRoute = async (
      run: (body: Record<string, unknown>) => Promise<unknown>,
      status = 200,
    ): Promise<void> => {
      const body = (await readBodyJson<Record<string, unknown>>(req, 16_384).catch(() => null)) ?? {};
      try {
        sendJsonTracked(res, status, await run(body));
      } catch (err) {
        sendAuthError(res, err);
      }
    };

    if (pathname === "/api/auth/verify-email" && req.method === "POST") {
      await authJsonRoute(async (body) => {
        const { user } = await auth.verifyEmail({ token: body.token, ip: ip });
        return { ok: true, emailVerified: true, user };
      });
      return;
    }

    if (pathname === "/api/auth/resend-confirmation" && req.method === "POST") {
      await authJsonRoute((body) => auth.resendConfirmation({ email: body.email, ip: ip }));
      return;
    }

    if (pathname === "/api/auth/forgot-password" && req.method === "POST") {
      await authJsonRoute((body) => auth.forgotPassword({ email: body.email, ip: ip }));
      return;
    }

    if (pathname === "/api/auth/reset-password" && req.method === "POST") {
      await authJsonRoute((body) =>
        auth.resetPassword({ token: body.token, newPassword: body.newPassword, ip: ip }),
      );
      return;
    }

    if (pathname === "/api/auth/change-password" && req.method === "POST") {
      const session = requireSessionUser();
      if (!session) {
        sendJsonTracked(res, 401, { error: "Unauthorized", code: "UNAUTHORIZED" });
        return;
      }
      await authJsonRoute((body) =>
        auth.changePassword({
          userId: session.userId,
          currentSessionToken: session.token,
          currentPassword: body.currentPassword,
          newPassword: body.newPassword,
        }),
      );
      return;
    }

    if (pathname === "/api/auth/change-email" && req.method === "POST") {
      const session = requireSessionUser();
      if (!session) {
        sendJsonTracked(res, 401, { error: "Unauthorized", code: "UNAUTHORIZED" });
        return;
      }
      await authJsonRoute((body) =>
        auth.changeEmail({ userId: session.userId, newEmail: body.newEmail, password: body.password }),
      );
      return;
    }

    if (pathname === "/api/auth/profile" && req.method === "GET") {
      const session = requireSessionUser();
      if (!session) {
        sendJsonTracked(res, 401, { error: "Unauthorized", code: "UNAUTHORIZED" });
        return;
      }
      try {
        sendJsonTracked(res, 200, { user: auth.getProfile(session.userId) });
      } catch (err) {
        sendAuthError(res, err);
      }
      return;
    }

    if (pathname === "/api/auth/profile" && req.method === "PATCH") {
      const session = requireSessionUser();
      if (!session) {
        sendJsonTracked(res, 401, { error: "Unauthorized", code: "UNAUTHORIZED" });
        return;
      }
      await authJsonRoute(async (body) => ({
        user: auth.updateProfile(session.userId, { username: body.username, name: body.name }),
      }));
      return;
    }

    if (pathname === "/api/auth/logout" && req.method === "POST") {
      const authHeader = req.headers.authorization;
      const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
      const body = await readBodyJson<{ token?: unknown; refreshToken?: unknown }>(req, 16_384).catch(() => null);
      const token = bearer || (typeof body?.token === "string" ? body.token : "");
      auth.logout(token, typeof body?.refreshToken === "string" ? body.refreshToken : undefined);
      sendJsonTracked(res, 200, { ok: true });
      return;
    }

    // ── Admin invites + allowlist + access requests + stats ──
    // Auth: admin account session (ADMIN_USERS by userId/username) OR
    // `x-admin-token` == INVITE_ADMIN_TOKEN (agent generation while
    // Thomas is away). Codes/tokens are never logged. Stats is internal
    // only — there is no public stats endpoint.
    if (
      pathname === "/api/admin/invites" ||
      pathname.startsWith("/api/admin/invites/") ||
      pathname === "/api/admin/allowlist" ||
      pathname.startsWith("/api/admin/allowlist/") ||
      pathname === "/api/admin/access-requests" ||
      pathname.startsWith("/api/admin/access-requests/") ||
      pathname === "/api/admin/users" ||
      pathname === "/api/admin/users/rename" ||
      pathname === "/api/admin/stats"
    ) {
      const adminIdentity = resolveIdentity(req, reqUrl);
      // The stats dashboard polls every 5s (12/min); exempting that one
      // read-only GET from adminLimiter keeps list/approve/reject from
      // self-locking against the poll. Authz below still applies, and
      // the split /api limiter above still bounds it per user/IP.
      const isStatsPoll = pathname === "/api/admin/stats" && req.method === "GET";
      const adminLimit = isStatsPoll
        ? { allowed: true, retryAfterSec: 0 }
        : adminLimiter.consume(adminIdentity ? `admin:user:${adminIdentity.userId}` : `admin:${ip}`);
      if (!adminLimit.allowed) {
        res.setHeader("Retry-After", String(adminLimit.retryAfterSec));
        sendJsonTracked(res, 429, {
          error: "Too many admin requests. Please slow down.",
          code: "RATE_LIMITED",
          retryAfterSec: adminLimit.retryAfterSec,
        });
        return;
      }
      const headerToken =
        typeof req.headers["x-admin-token"] === "string" ? req.headers["x-admin-token"].trim() : "";
      const viaToken = Boolean(
        config.inviteAdminToken && headerToken && safeTokenEqual(headerToken, config.inviteAdminToken),
      );
      const identity = viaToken ? null : resolveIdentity(req, reqUrl);
      if (!viaToken && !isAdminIdentity(identity)) {
        sendJsonTracked(res, 403, { error: "Admin permission required.", code: "ADMIN_REQUIRED" });
        return;
      }
      const actor = viaToken
        ? "agent-token"
        : (identity?.user?.username ?? identity?.userId ?? "admin");

      if (pathname === "/api/admin/invites" && req.method === "POST") {
        const body = (await readBodyJson<Record<string, unknown>>(req, 16_384).catch(() => null)) ?? {};
        const email = body.email != null && body.email !== "" ? normalizeEmail(body.email) : null;
        if (email && validateEmail(email)) {
          sendJsonTracked(res, 400, { error: "Enter a valid email address.", code: "INVALID_EMAIL" });
          return;
        }
        const created = invites.createInvite({
          email,
          note: typeof body.note === "string" ? body.note : "",
          expiresDays: typeof body.expiresDays === "number" ? body.expiresDays : undefined,
          createdBy: actor,
        });
        sendJsonTracked(res, 201, created);
        return;
      }
      if (pathname === "/api/admin/invites" && req.method === "GET") {
        sendJsonTracked(res, 200, { invites: invites.listInvites(), counts: invites.counts() });
        return;
      }
      if (pathname.startsWith("/api/admin/invites/") && req.method === "DELETE") {
        const id = decodeURIComponent(pathname.slice("/api/admin/invites/".length));
        const result = invites.revokeInvite(id);
        if (result === "not-found") {
          sendJsonTracked(res, 404, { error: "Invite not found.", code: "NOT_FOUND" });
        } else if (result === "used") {
          sendJsonTracked(res, 409, { error: "Invite already used.", code: "INVITE_USED" });
        } else {
          sendJsonTracked(res, 200, { ok: true, id, status: "revoked" });
        }
        return;
      }
      if (pathname === "/api/admin/allowlist" && req.method === "POST") {
        const body = (await readBodyJson<Record<string, unknown>>(req, 16_384).catch(() => null)) ?? {};
        const email = normalizeEmail(body.email);
        if (validateEmail(email)) {
          sendJsonTracked(res, 400, { error: "Enter a valid email address.", code: "INVALID_EMAIL" });
          return;
        }
        const entry = invites.addAllowlist(
          email,
          typeof body.note === "string" ? body.note : "",
          actor,
        );
        sendJsonTracked(res, 201, { ok: true, entry });
        return;
      }
      if (pathname === "/api/admin/allowlist" && req.method === "GET") {
        sendJsonTracked(res, 200, { allowlist: invites.listAllowlist() });
        return;
      }
      if (pathname.startsWith("/api/admin/allowlist/") && req.method === "DELETE") {
        const email = normalizeEmail(
          decodeURIComponent(pathname.slice("/api/admin/allowlist/".length)),
        );
        const removed = invites.removeAllowlist(email);
        sendJsonTracked(res, removed ? 200 : 404, {
          ok: removed,
          email,
          ...(removed ? {} : { error: "Email not on allowlist.", code: "NOT_FOUND" }),
        });
        return;
      }
      if (pathname === "/api/admin/access-requests" && req.method === "GET") {
        sendJsonTracked(res, 200, { requests: accessRequests.list() });
        return;
      }
      const accessRequestAction = pathname.match(
        /^\/api\/admin\/access-requests\/([^/]+)\/(approve|reject)$/,
      );
      if (accessRequestAction && req.method === "POST") {
        const id = decodeURIComponent(accessRequestAction[1]!);
        try {
          if (accessRequestAction[2] === "approve") {
            const result = await accessRequests.approve(id, actor);
            sendJsonTracked(res, 200, { ok: true, ...result });
          } else {
            accessRequests.reject(id);
            sendJsonTracked(res, 200, { ok: true });
          }
        } catch (err) {
          sendAccessRequestError(res, err);
        }
        return;
      }
      if (pathname === "/api/admin/users" && req.method === "GET") {
        sendJsonTracked(res, 200, {
          users: store.listRecentUsers(100).map((u) => ({ ...u, isAdmin: isAdminAccount(u) })),
          adminUsers: [...config.adminUsers],
          adminEmails: [...(config.adminEmails ?? [])],
        });
        return;
      }
      if (pathname === "/api/admin/users/rename" && req.method === "POST") {
        const body = (await readBodyJson<Record<string, unknown>>(req, 16_384).catch(() => null)) ?? {};
        try {
          const result = auth.adminRenameUsername({
            email: body.email,
            username: body.username,
            releaseHolder: body.releaseHolder,
          });
          sendJsonTracked(res, 200, { ok: true, ...result });
        } catch (err) {
          sendAuthError(res, err);
        }
        return;
      }
      if (pathname === "/api/admin/stats" && req.method === "GET") {
        sendJsonTracked(
          res,
          200,
          accessRequests.stats({
            online: { connections: bus.count(), users: bus.countOnlineUsers() },
            hub: {
              uptimeSec: Math.round(process.uptime()),
              memoryRssBytes: process.memoryUsage().rss,
              bridgeConnected: bridge.getStatus().connected,
            },
          }),
        );
        return;
      }
      sendJsonTracked(res, 404, { error: "Not found" });
      return;
    }

    // API routes: public read-only market routes allowed when PUBLIC_WATCH_ENABLED=1;
    // all personal/mutating/deep-history routes are strictly 401 hard-gated server-side.
    if (pathname.startsWith("/api/")) {
      const identity = resolveIdentity(req, reqUrl);
      const userId = identity?.userId ?? null;
      const isPublicReadRoute =
        Boolean(config.publicWatchEnabled) &&
        req.method === "GET" &&
        (pathname === "/api/symbols" ||
          pathname === "/api/symbols/search" ||
          pathname === "/api/quote" ||
          pathname === "/api/candles");

      if (!userId && !isPublicReadRoute) {
        sendJsonTracked(res, 401, { error: "Sign up required", code: "AUTH_REQUIRED" });
        return;
      }

      // Daily egress circuit breaker: shed anonymous traffic first to cap Fly.io bandwidth charges
      if (!userId && egress.isOverBudget()) {
        res.setHeader("Retry-After", "300");
        sendJsonTracked(res, 503, {
          error: "High traffic protection is active. Sign in for priority access or try again shortly.",
          code: "EGRESS_BUDGET_REACHED",
        });
        return;
      }

      if (pathname === "/api/symbols" && req.method === "GET") {
        sendJsonTracked(res, 200, registry.list());
        return;
      }

      if (pathname === "/api/symbols/search" && req.method === "GET") {
        const q = (reqUrl.searchParams.get("q") || "").trim();
        const limitRaw = Number(reqUrl.searchParams.get("limit") || 40);
        const limit = Math.min(100, Math.max(1, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 40));

        const merged = new Map<
          string,
          {
            id: string;
            name: string;
            displayName: string;
            category: string;
            description?: string;
            subscribed: boolean;
          }
        >();

        for (const s of registry.list()) {
          merged.set(s.name.toUpperCase(), {
            id: s.id,
            name: s.name,
            displayName: s.displayName,
            category: s.category,
            subscribed: true,
          });
        }

        // Only authenticated users search the full unsubscribed broker catalog
        if (userId) {
          const catalogMatches = bridge.searchCatalog?.(q, limit * 2) ?? [];
          for (const item of catalogMatches) {
            const key = item.name.toUpperCase();
            if (merged.has(key)) continue;
            merged.set(key, {
              id: key,
              name: key,
              displayName: item.displayName,
              category: item.category,
              description: item.description || undefined,
              subscribed: item.subscribed,
            });
          }
        }

        const results = Array.from(merged.values())
          .filter((item) => matchesSymbolSearch(item, q))
          .sort((a, b) => {
            const ra = rankSymbolSearch(a, q);
            const rb = rankSymbolSearch(b, q);
            if (ra !== rb) return ra - rb;
            return a.name.localeCompare(b.name);
          })
          .slice(0, limit);

        sendJsonTracked(res, 200, results);
        return;
      }

      if (pathname === "/api/quote" && req.method === "GET") {
        const sym = (reqUrl.searchParams.get("symbol") || "").toUpperCase();
        if (!sym || !registry.has(sym)) {
          sendJsonTracked(res, 404, { error: "Unknown symbol" });
          return;
        }
        const quote = aggregator.getQuote(sym);
        sendJsonTracked(res, 200, quote);
        return;
      }

      if (pathname === "/api/candles" && req.method === "GET") {
        const candleRate = userId
          ? userCandlesLimiter.consume(`candles:user:${userId}`)
          : candlesLimiter.consume(`candles:${ip}`);
        if (!candleRate.allowed) {
          res.setHeader("Retry-After", String(candleRate.retryAfterSec));
          sendJsonTracked(res, 429, {
            error: "Too many candle requests. Please slow down.",
            code: "RATE_LIMITED",
            retryAfterSec: candleRate.retryAfterSec,
          });
          return;
        }
        const sym = (reqUrl.searchParams.get("symbol") || "").toUpperCase();
        // Any valid interval id (base TF or custom, e.g. 2h/45m/1M);
        // derived intervals are resampled locally from stored base bars.
        const parsedTf = parseInterval(reqUrl.searchParams.get("timeframe") || "15m");
        if (!sym || !registry.has(sym)) {
          sendJsonTracked(res, 404, { error: "Unknown symbol" });
          return;
        }
        if (!parsedTf) {
          sendJsonTracked(res, 400, { error: "Invalid timeframe" });
          return;
        }
        const tf = parsedTf.id;
        const limitRaw = reqUrl.searchParams.get("limit");
        const fromRaw = reqUrl.searchParams.get("fromMs");
        const toRaw = reqUrl.searchParams.get("toMs");

        const fromMs = fromRaw != null && fromRaw !== "" ? Number(fromRaw) : undefined;
        const toMs = toRaw != null && toRaw !== "" ? Number(toRaw) : undefined;

        // Hard server gate: deep historical scrollback & bar replay require an account
        if (!userId && (fromMs != null || toMs != null)) {
          sendJsonTracked(res, 401, {
            error: "Sign up free to explore deep history and Bar Replay.",
            code: "AUTH_REQUIRED",
          });
          return;
        }

        const maxAllowedBars = userId ? 1000 : (config.anonMaxCandleBars ?? 300);
        const limit = Math.min(maxAllowedBars, Math.max(1, Math.floor(Number(limitRaw)) || Math.min(500, maxAllowedBars)));

        // Derived intervals register for live aggregation (seeded from
        // stored bars) so the forming bar streams over WS immediately.
        if (!parsedTf.isBase) {
          aggregator.registerTimeframe(tf);
        }
        const candles = parsedTf.isBase
          ? store.getCandles(sym, tf, { limit, fromMs, toMs })
          : aggregator.getDerivedCandles(sym, tf, { limit, fromMs, toMs });
        const active = aggregator.getActiveCandle(sym, tf);
        if (active) {
          const inFrom = fromMs == null || active.time >= Math.floor(fromMs / 1000);
          const inTo = toMs == null || active.time < Math.ceil(toMs / 1000);
          if (inFrom && inTo) {
            const last = candles[candles.length - 1];
            if (last && last.time === active.time) {
              // Derived: the resampled bar carries the healed open and
              // full-bucket high/low/volume; the live active bar carries
              // the freshest close. Merge instead of replacing.
              candles[candles.length - 1] = parsedTf.isBase
                ? active
                : {
                    ...last,
                    high: Math.max(last.high, active.high),
                    low: Math.min(last.low, active.low),
                    close: active.close,
                    volume: Math.max(last.volume, active.volume),
                  };
            } else if (!last || active.time > last.time) {
              candles.push(active);
            }
          }
        }
        // Only authenticated users can trigger upstream history backfills.
        // Derived intervals backfill their preferred source timeframe
        // (bridges only ever receive base TFs), scaled by bucket ratio.
        if (userId) {
          const sourceTf = upstreamTimeframeFor(tf) ?? "15m";
          const ratio = Math.max(
            1,
            Math.ceil(parsedTf.approxSeconds / intervalApproxSeconds(sourceTf)),
          );
          if (candles.length < Math.min(limit, 50) && toMs != null) {
            requestHistoryOnce(sym, sourceTf, Math.min(1000, limit * ratio), Math.floor(toMs / 1000));
          } else if (candles.length === 0) {
            requestHistoryOnce(sym, sourceTf, Math.min(1000, 500 * ratio), 0);
          }
        }

        // Edge / browser caching + O(1) weak ETag so Cloudflare absorbs public
        // base-TF spikes and unchanged polls return 304 without JSON serialization.
        const firstBar = candles[0];
        const lastBar = candles[candles.length - 1];
        const etag =
          firstBar && lastBar
            ? `W/"${sym}:${tf}:${candles.length}:${firstBar.time}:${lastBar.time}:${lastBar.close}:${lastBar.high}:${lastBar.low}:${lastBar.volume}"`
            : `W/"${sym}:${tf}:0"`;
        res.setHeader("ETag", etag);
        res.setHeader("Vary", "Origin, Authorization, Cookie");
        if (!userId && fromMs == null && toMs == null && parsedTf.isBase) {
          res.setHeader(
            "Cache-Control",
            "public, max-age=5, s-maxage=10, stale-while-revalidate=20",
          );
        } else {
          res.setHeader("Cache-Control", "private, max-age=5, stale-while-revalidate=15");
        }
        const ifNoneMatch = req.headers["if-none-match"];
        if (typeof ifNoneMatch === "string" && ifNoneMatch.split(",").map((s) => s.trim()).includes(etag)) {
          res.writeHead(304);
          res.end();
          return;
        }

        sendJsonTracked(res, 200, candles);
        return;
      }

      // Everything below strictly requires an authenticated userId
      if (!userId) {
        sendJsonTracked(res, 401, { error: "Sign up required", code: "AUTH_REQUIRED" });
        return;
      }

      if (pathname === "/api/plan" && req.method === "GET") {
        const limits = getAlertLimitsForUser(userId);
        const tier = limits.tier;
        const alertsToday = store.countAlertsCreatedSince(userId, startOfUtcDayMs());
        const activeAlerts = store.countActiveAlerts(userId);
        const telegramToday = store.countTelegramSendsSince(userId, startOfUtcDayMs());
        const activeTabs = bus.getUserConnectionCount(userId);
        sendJsonTracked(res, 200, {
          userId,
          tier,
          isAdmin: isAdminIdentity(identity),
          // maxLayoutSyncs alias (= maxTemplates) for one release: shipped
          // web reads that key for the template quota; new web reads
          // maxTemplates + maxLayouts. Drop the alias once old web is gone.
          limits: { ...limits, maxLayoutSyncs: limits.maxTemplates },
          usage: {
            alertsToday,
            activeAlerts,
            telegramToday,
            activeTabs,
          },
        });
        return;
      }

      if (pathname === "/api/symbols/subscribe" && req.method === "POST") {
        const subLimit = subscribeLimiter.consume(`sub:user:${userId}`);
        if (!subLimit.allowed) {
          res.setHeader("Retry-After", String(subLimit.retryAfterSec));
          sendJsonTracked(res, 429, {
            error: "Too many symbol subscription requests. Please wait a moment.",
            code: "RATE_LIMITED",
            retryAfterSec: subLimit.retryAfterSec,
          });
          return;
        }
        const body = await readBodyJson<{ symbol?: string; timeframe?: string }>(req, 16_384);
        const rawSym = (body?.symbol || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
        if (!rawSym || rawSym.length > 24) {
          sendJsonTracked(res, 400, { error: "Invalid symbol" });
          return;
        }
        const parsedTf = parseInterval(body?.timeframe ?? "");
        const existing = registry.get(rawSym);
        if (existing) {
          // Already on the shared feed: free. Custom intervals register
          // for live aggregation; bridges only see base source TFs.
          if (parsedTf && !parsedTf.isBase) {
            aggregator.registerTimeframe(parsedTf.id);
          }
          sendJsonTracked(res, 200, existing);
          return;
        }
        // New symbol consumes scarce upstream slots: per-user daily budget
        // by tier, checked before touching the bridge or registering TFs.
        const tier = resolveUserTier(userId);
        const budget = subscribeBudget.consumeNewSymbol(
          userId,
          rawSym,
          SUBSCRIBE_NEW_SYMBOL_DAILY_LIMIT[tier],
        );
        if (!budget.allowed) {
          sendJsonTracked(res, budget.status, {
            error: budget.error,
            code: budget.code,
            limit: budget.limit,
            used: budget.used,
            tier,
          });
          return;
        }
        if (parsedTf && !parsedTf.isBase) {
          aggregator.registerTimeframe(parsedTf.id);
        }
        const rawTf: Timeframe = (parsedTf && upstreamTimeframeFor(parsedTf.id)) || "15m";
        if (!bridge.subscribeSymbol) {
          sendJsonTracked(res, 404, { error: `Symbol ${rawSym} is not available on this feed` });
          return;
        }
        const meta = await bridge.subscribeSymbol(rawSym, rawTf);
        if (!meta) {
          sendJsonTracked(res, 404, { error: `Symbol ${rawSym} not found on live market feed` });
          return;
        }
        const spec = registry.addOrUpdate(meta);
        aggregator.seedFromStore([spec.name]);
        sendJsonTracked(res, 200, spec);
        return;
      }

      if (pathname.startsWith("/api/storage/")) {
        let key = "";
        try {
          key = decodeURIComponent(pathname.slice("/api/storage/".length));
        } catch {
          sendJsonTracked(res, 400, { error: "Invalid key encoding" });
          return;
        }
        if (!isValidStorageKey(key)) {
          sendJsonTracked(res, 400, { error: "Invalid storage key" });
          return;
        }
        if (req.method === "GET") {
          const value = store.getStorage(userId, key);
          sendJsonTracked(res, 200, { key, value });
          return;
        }
        if (req.method === "PUT") {
          const body = await readBodyJson<{ value?: unknown }>(req, 150_000);
          if (!body || typeof body.value !== "string") {
            sendJsonTracked(res, 400, { error: "Expected { value: string }" });
            return;
          }
          const limits = getLimitsForUser(userId);
          const verdict = checkStorageWriteEntitlement({
            limits,
            key,
            value: body.value,
            usage: store.getUserStorageUsage(userId),
            existingBytes: store.getStorageKeyBytes(userId, key),
          });
          if (!verdict.allowed) {
            sendJsonTracked(res, verdict.status, {
              error: verdict.error,
              code: verdict.code,
              ...(verdict.limit !== undefined ? { limit: verdict.limit } : {}),
              ...(verdict.used !== undefined ? { used: verdict.used } : {}),
              tier: limits.tier,
            });
            return;
          }
          store.setStorage(userId, key, body.value);
          sendJsonTracked(res, 200, { ok: true });
          return;
        }
        if (req.method === "DELETE") {
          store.removeStorage(userId, key);
          sendJsonTracked(res, 200, { ok: true });
          return;
        }
      }

      // Saved layouts (workspace documents addressed by /chart/<id>).
      // Owner-only in Phase 1: an unknown id and another user's id return
      // the identical 404 so existence never leaks. Writes draw from the
      // storage-sync rate bucket (apiRateBucketFor), reads from reads.
      // Limits come from getAlertLimitsForUser so they always match the
      // /api/plan payload web renders (owner/admin = premium-equivalent).
      if (pathname === "/api/layouts" || pathname.startsWith("/api/layouts/")) {
        const notFound = () =>
          sendJsonTracked(res, 404, { error: "Layout not found" });

        if (pathname === "/api/layouts" && req.method === "GET") {
          const limits = getAlertLimitsForUser(userId);
          const layouts = store.listLayouts(userId).map(layoutMetaJson);
          sendJsonTracked(res, 200, {
            layouts,
            limit: limits.maxLayouts,
            used: layouts.length,
            tier: limits.tier,
          });
          return;
        }

        if (pathname === "/api/layouts" && req.method === "POST") {
          const body = await readJsonBody(req, LAYOUT_BODY_MAX_BYTES);
          if (body.kind === "invalid" || body.kind === "too_large") {
            sendJsonTracked(res, 400, { error: "Invalid JSON payload", code: "INVALID_JSON" });
            return;
          }
          const input = (body.kind === "ok" ? body.value : {}) as Record<string, unknown>;
          if (!input || typeof input !== "object" || Array.isArray(input)) {
            sendJsonTracked(res, 400, { error: "Expected a JSON object" });
            return;
          }
          let name: string | undefined;
          if (input.name !== undefined) {
            const verdict = validateLayoutName(input.name);
            if (!verdict.ok) {
              sendJsonTracked(res, 400, { error: verdict.error });
              return;
            }
            name = verdict.name;
          }
          let stateJson: string | undefined;
          if (input.state !== undefined) {
            const verdict = validateLayoutState(input.state);
            if (!verdict.ok) {
              sendJsonTracked(res, 400, { error: verdict.error });
              return;
            }
            stateJson = verdict.stateJson;
          }
          if (input.fromId !== undefined) {
            if (typeof input.fromId !== "string" || !input.fromId) {
              sendJsonTracked(res, 400, { error: "Invalid fromId" });
              return;
            }
            const source = store.getLayout(input.fromId);
            if (!source || source.ownerId !== userId) {
              notFound();
              return;
            }
            // Explicit state wins over the duplicate source; the name
            // defaults to "<source> copy" when not given.
            stateJson ??= source.stateJson;
            name ??= `${source.name} copy`.slice(0, LAYOUT_NAME_MAX_CHARS).trimEnd();
          }
          const limits = getAlertLimitsForUser(userId);
          const used = store.countLayouts(userId);
          if (used >= limits.maxLayouts) {
            sendJsonTracked(res, 403, {
              error: `Layout limit reached (${used}/${limits.maxLayouts} on ${limits.label}). Delete a layout or upgrade your plan for more.`,
              code: "LAYOUT_LIMIT",
              limit: limits.maxLayouts,
              used,
              tier: limits.tier,
            });
            return;
          }
          const created = store.createLayout({
            ownerId: userId,
            name: name ?? "My layout",
            stateJson: stateJson ?? JSON.stringify(DEFAULT_LAYOUT_STATE),
          });
          sendJsonTracked(res, 201, {
            layout: { ...layoutMetaJson(created), state: JSON.parse(created.stateJson) },
          });
          return;
        }

        const idMatch = /^\/api\/layouts\/([^/]+)$/.exec(pathname);
        if (idMatch) {
          let layoutId = "";
          try {
            layoutId = decodeURIComponent(idMatch[1]!);
          } catch {
            notFound();
            return;
          }

          if (req.method === "GET") {
            const layout = store.getLayout(layoutId);
            if (!layout || layout.ownerId !== userId) {
              notFound();
              return;
            }
            const lastOpenedAt = store.touchLayoutOpened(layoutId, userId);
            let state: unknown;
            try {
              state = JSON.parse(layout.stateJson);
            } catch {
              sendJsonTracked(res, 500, { error: "Stored layout state is unreadable" });
              return;
            }
            sendJsonTracked(res, 200, {
              layout: {
                ...layoutMetaJson(layout),
                lastOpenedAt: lastOpenedAt ?? layout.lastOpenedAt,
                state,
              },
            });
            return;
          }

          if (req.method === "PUT") {
            const layout = store.getLayout(layoutId);
            if (!layout || layout.ownerId !== userId) {
              notFound();
              return;
            }
            const expectedRev = parseIfMatchRev(req.headers["if-match"]);
            if (expectedRev === null) {
              sendJsonTracked(res, 400, {
                error: "Missing or invalid If-Match revision",
                code: "IF_MATCH_REQUIRED",
              });
              return;
            }
            const body = await readJsonBody(req, LAYOUT_BODY_MAX_BYTES);
            if (body.kind !== "ok") {
              sendJsonTracked(res, 400, { error: "Invalid JSON payload", code: "INVALID_JSON" });
              return;
            }
            const input = body.value as Record<string, unknown>;
            const verdict = validateLayoutState(
              input && typeof input === "object" ? input.state : undefined,
            );
            if (!verdict.ok) {
              sendJsonTracked(res, 400, { error: verdict.error });
              return;
            }
            const result = store.updateLayoutState(
              layoutId,
              userId,
              verdict.stateJson,
              expectedRev,
            );
            if (!result.ok) {
              if (result.reason === "not_found") {
                notFound();
                return;
              }
              sendJsonTracked(res, 409, {
                error: "Layout was updated in another tab. Reload the latest copy before saving.",
                code: "REV_CONFLICT",
                rev: result.currentRev,
              });
              return;
            }
            sendJsonTracked(res, 200, { ok: true, rev: result.rev, updatedAt: result.updatedAt });
            return;
          }

          if (req.method === "PATCH") {
            const layout = store.getLayout(layoutId);
            if (!layout || layout.ownerId !== userId) {
              notFound();
              return;
            }
            const body = await readJsonBody(req, 16_384);
            if (body.kind !== "ok") {
              sendJsonTracked(res, 400, { error: "Invalid JSON payload", code: "INVALID_JSON" });
              return;
            }
            const input = body.value as Record<string, unknown>;
            const verdict = validateLayoutName(
              input && typeof input === "object" ? input.name : undefined,
            );
            if (!verdict.ok) {
              sendJsonTracked(res, 400, { error: verdict.error });
              return;
            }
            const renamed = store.renameLayout(layoutId, userId, verdict.name);
            if (!renamed) {
              notFound();
              return;
            }
            sendJsonTracked(res, 200, { layout: layoutMetaJson(renamed) });
            return;
          }

          if (req.method === "DELETE") {
            if (!store.deleteLayout(layoutId, userId)) {
              notFound();
              return;
            }
            sendJsonTracked(res, 200, { ok: true });
            return;
          }
        }
        // Unsupported method/shape under /api/layouts falls through to 404.
      }

      if (pathname === "/api/alerts" && req.method === "GET") {
        sendJsonTracked(res, 200, store.listAlerts(userId));
        return;
      }

      if (pathname === "/api/alerts/history" && req.method === "GET") {
        const limit = Number(reqUrl.searchParams.get("limit") || 100);
        sendJsonTracked(res, 200, store.listAlertLogs(userId, Number.isFinite(limit) ? limit : 100));
        return;
      }

      if (pathname === "/api/alerts" && req.method === "POST") {
        const body = await readBodyJson<{
          symbol?: string;
          condition?: "above" | "below" | "cross";
          targetPrice?: number;
          note?: string;
          oneShot?: boolean;
          sound?: string;
          telegramEnabled?: boolean;
        }>(req, 16_384);
        const sym = body?.symbol?.toUpperCase() || "";
        const condition = body?.condition || "cross";
        const targetPrice = Number(body?.targetPrice);
        if (!registry.has(sym) || !Number.isFinite(targetPrice) || targetPrice <= 0) {
          sendJsonTracked(res, 400, { error: "Invalid alert payload" });
          return;
        }
        if (!["above", "below", "cross"].includes(condition)) {
          sendJsonTracked(res, 400, { error: "Invalid condition" });
          return;
        }
        // Enforce concurrent active-alert cap (Free: 10, Pro: 50, Premium: 200)
        // plus daily creation limit per plan (Free: 30, Pro: 100, Premium: 200).
        const limits = getAlertLimitsForUser(userId);
        const activeAlerts = store.countActiveAlerts(userId);
        if (activeAlerts >= limits.maxActiveAlerts) {
          sendJsonTracked(res, 403, {
            error: `Active alert limit reached (${activeAlerts}/${limits.maxActiveAlerts} on ${limits.label}). Delete or disable an alert, or upgrade your plan for more.`,
            code: "ALERT_ACTIVE_LIMIT",
            limit: limits.maxActiveAlerts,
            used: activeAlerts,
            tier: limits.tier,
          });
          return;
        }
        const alertsToday = store.countAlertsCreatedSince(userId, startOfUtcDayMs());
        if (alertsToday >= limits.alertsPerDay) {
          sendJsonTracked(res, 403, {
            error: `Daily alert limit reached (${alertsToday}/${limits.alertsPerDay} on ${limits.label}). Upgrade your plan for more alerts.`,
            code: "ALERT_DAILY_LIMIT",
            limit: limits.alertsPerDay,
            used: alertsToday,
            tier: limits.tier,
          });
          return;
        }
        const created = store.createAlert({
          id: crypto.randomUUID(),
          userId,
          symbol: sym,
          condition,
          targetPrice,
          note: String(body?.note || "").slice(0, 140),
          enabled: true,
          oneShot: body?.oneShot !== false,
          sound: typeof body?.sound === "string" ? body.sound.slice(0, 32) : "chime",
          telegramEnabled: body?.telegramEnabled !== false,
        });
        sendJsonTracked(res, 201, created);
        return;
      }

      if (pathname.startsWith("/api/alerts/") && pathname !== "/api/alerts/test" && req.method === "PATCH") {
        const id = decodeURIComponent(pathname.slice("/api/alerts/".length));
        const body = await readBodyJson<{
          condition?: "above" | "below" | "cross";
          targetPrice?: number;
          note?: string;
          enabled?: boolean;
          oneShot?: boolean;
          sound?: string;
          telegramEnabled?: boolean;
        }>(req, 16_384);
        if (!body) {
          sendJsonTracked(res, 400, { error: "Invalid JSON body" });
          return;
        }
        if (body.condition !== undefined && !["above", "below", "cross"].includes(body.condition)) {
          sendJsonTracked(res, 400, { error: "Invalid condition" });
          return;
        }
        if (body.targetPrice !== undefined && (!Number.isFinite(body.targetPrice) || body.targetPrice <= 0)) {
          sendJsonTracked(res, 400, { error: "Invalid targetPrice" });
          return;
        }
        if (body.enabled === true) {
          const existing = store.getAlert(id, userId);
          if (existing && !existing.enabled) {
            const limits = getAlertLimitsForUser(userId);
            const activeAlerts = store.countActiveAlerts(userId);
            if (activeAlerts >= limits.maxActiveAlerts) {
              sendJsonTracked(res, 403, {
                error: `Active alert limit reached (${activeAlerts}/${limits.maxActiveAlerts} on ${limits.label}). Delete or disable an alert, or upgrade your plan for more.`,
                code: "ALERT_ACTIVE_LIMIT",
                limit: limits.maxActiveAlerts,
                used: activeAlerts,
                tier: limits.tier,
              });
              return;
            }
          }
        }
        const updated = store.updateAlert(id, userId, {
          ...(body.condition !== undefined ? { condition: body.condition } : {}),
          ...(body.targetPrice !== undefined ? { targetPrice: Number(body.targetPrice) } : {}),
          ...(body.note !== undefined ? { note: String(body.note).slice(0, 140) } : {}),
          ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
          ...(body.oneShot !== undefined ? { oneShot: Boolean(body.oneShot) } : {}),
          ...(body.sound !== undefined ? { sound: String(body.sound).slice(0, 32) } : {}),
          ...(body.telegramEnabled !== undefined ? { telegramEnabled: Boolean(body.telegramEnabled) } : {}),
        });
        if (!updated) {
          sendJsonTracked(res, 404, { error: "Alert not found" });
          return;
        }
        sendJsonTracked(res, 200, updated);
        return;
      }

      if (pathname.startsWith("/api/alerts/") && req.method === "DELETE") {
        const id = decodeURIComponent(pathname.slice("/api/alerts/".length));
        const deleted = store.deleteAlert(id, userId);
        sendJsonTracked(res, deleted ? 200 : 404, { ok: deleted });
        return;
      }

      if (pathname === "/api/alerts/test" && req.method === "POST") {
        const tgRate = telegramActionLimiter.consume(`tgtest:${userId}`);
        if (!tgRate.allowed) {
          res.setHeader("Retry-After", String(tgRate.retryAfterSec));
          sendJsonTracked(res, 429, { error: "Please wait before sending another test alert." });
          return;
        }
        const result = await alerts.sendTelegramTest(userId);
        sendJsonTracked(res, result.ok ? 200 : 400, result);
        return;
      }

      // ── Per-user verified Telegram Bot linking & preferences ──
      if (pathname === "/api/telegram/status" && req.method === "GET") {
        sendJsonTracked(res, 200, telegramBot.getUserStatus(userId));
        return;
      }

      if (pathname === "/api/telegram/link" && req.method === "POST") {
        const tgRate = telegramActionLimiter.consume(`tglink:${userId}`);
        if (!tgRate.allowed) {
          res.setHeader("Retry-After", String(tgRate.retryAfterSec));
          sendJsonTracked(res, 429, { error: "Too many link requests. Please wait a minute." });
          return;
        }
        const body = await readBodyJson<{ handle?: string }>(req, 16_384);
        try {
          const challenge = telegramBot.createLinkChallenge(userId, body?.handle);
          sendJsonTracked(res, 200, challenge);
        } catch (err) {
          sendJsonTracked(res, 400, { error: err instanceof Error ? err.message : "Invalid Telegram handle or ID" });
        }
        return;
      }

      if (pathname === "/api/telegram/link" && req.method === "DELETE") {
        store.expireUnusedTelegramLinkCodes(userId);
        const unlinked = store.softUnlinkTelegram(userId);
        sendJsonTracked(res, 200, { ok: true, unlinked });
        return;
      }

      if (pathname === "/api/telegram/link/pending" && req.method === "DELETE") {
        store.expireUnusedTelegramLinkCodes(userId);
        sendJsonTracked(res, 200, telegramBot.getUserStatus(userId));
        return;
      }

      if (pathname === "/api/telegram/preferences" && req.method === "PATCH") {
        const body = await readBodyJson<{ alertsEnabled?: boolean; broadcastOptIn?: boolean }>(req, 16_384);
        if (!body) {
          sendJsonTracked(res, 400, { error: "Invalid JSON body" });
          return;
        }
        const updated = store.updateTelegramLinkPrefs(userId, {
          ...(body.alertsEnabled !== undefined ? { alertsEnabled: Boolean(body.alertsEnabled) } : {}),
          ...(body.broadcastOptIn !== undefined ? { broadcastOptIn: Boolean(body.broadcastOptIn) } : {}),
        });
        if (!updated) {
          sendJsonTracked(res, 404, { error: "No verified Telegram link found for this account." });
          return;
        }
        sendJsonTracked(res, 200, telegramBot.getUserStatus(userId));
        return;
      }

      // ── Owner/Admin-only Telegram Broadcast endpoints (for promos & announcements) ──
      if (pathname === "/api/admin/telegram/broadcast" && req.method === "POST") {
        if (!telegramBot.isAdminUser(userId)) {
          sendJsonTracked(res, 403, { error: "Admin permission required for broadcasts." });
          return;
        }
        const body = await readBodyJson<{
          message?: string;
          targetTier?: BroadcastTargetTier;
          dryRun?: boolean;
        }>(req, 32_768);
        const message = typeof body?.message === "string" ? body.message : "";
        const rawTier = body?.targetTier ?? "all";
        if (!["all", "free", "pro", "premium"].includes(rawTier)) {
          sendJsonTracked(res, 400, { error: "Invalid targetTier (expected all, free, pro, or premium)." });
          return;
        }
        const result = await telegramBot.sendBroadcast({
          senderUserId: userId,
          message,
          targetTier: rawTier as BroadcastTargetTier,
          dryRun: Boolean(body?.dryRun),
        });
        sendJsonTracked(res, result.ok ? 200 : 400, result);
        return;
      }

      if (pathname === "/api/admin/telegram/broadcasts" && req.method === "GET") {
        if (!telegramBot.isAdminUser(userId)) {
          sendJsonTracked(res, 403, { error: "Admin permission required." });
          return;
        }
        sendJsonTracked(res, 200, {
          stats: telegramBot.getSubscriberStats(),
          history: store.listTelegramBroadcasts(30),
        });
        return;
      }

      sendJsonTracked(res, 404, { error: "Not found" });
      return;
    }

    // Serve built frontend in production (single-server VPS deployment)
    serveStatic(config.webDistDir, pathname, res);
  });

  // Proxy-safe HTTP timeouts (see HUB_HTTP_TIMEOUTS): ordered
  // keepAlive < headers < request so pooled Cloudflare/Fly origin
  // connections are never reaped mid-reuse or mid-response. (The
  // security batch's 10s/15s/30s values reintroduce the truncation
  // bug fixed 2026-12-18; requestTimeout still bounds slow bodies.)
  server.keepAliveTimeout = HUB_HTTP_TIMEOUTS.keepAliveTimeoutMs;
  server.headersTimeout = HUB_HTTP_TIMEOUTS.headersTimeoutMs;
  server.requestTimeout = HUB_HTTP_TIMEOUTS.requestTimeoutMs;

  // Hard cap inbound WS frames to 4 KB (client only sends small ping/subscribe JSON)
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 4 * 1024,
    perMessageDeflate: false,
  });

  // Heartbeat: ping every 30s; reap sockets silent for >70s (dead phone /
  // dropped network never sends a close frame, and a zombie session would
  // otherwise hold a slot against the user's session limit forever).
  const heartbeatTimer = setInterval(() => {
    bus.sweepStale(70_000);
    for (const ws of wss.clients) {
      if (ws.readyState === 1) {
        try {
          ws.ping();
        } catch {
          /* swept next round */
        }
      }
    }
  }, 30_000);
  heartbeatTimer.unref();

  server.on("upgrade", (req, socket, head) => {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (reqUrl.pathname !== "/ws/market") {
      socket.destroy();
      return;
    }

    const ip = clientIp(req);

    // Validate WebSocket Origin against ALLOWED_ORIGINS (blocks cross-site leeching / CSWSH)
    const originHeader = typeof req.headers.origin === "string" ? req.headers.origin : "";
    if (config.allowedOrigins.length > 0 && originHeader && !isOriginAllowed(originHeader, config.allowedOrigins)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }

    // Authenticate via single-use ticket (?ticket=wst_...) OR bearer/token fallback
    const ticketParam = reqUrl.searchParams.get("ticket")?.trim() || "";
    const ticketRec = ticketParam ? wsTickets.consume(ticketParam, ip) : null;
    const identity = ticketRec
      ? { userId: ticketRec.userId, via: ticketRec.via }
      : resolveIdentity(req, reqUrl);

    // Upgrade cap per user when authenticated (shared NAT / Cloudflare edge
    // IPs must not lock out each other's reconnects), per IP when anonymous.
    const upgradeRate = wsUpgradeLimiter.consume(
      identity ? `ws:user:${identity.userId}` : `ws:${ip}`,
    );
    if (!upgradeRate.allowed) {
      socket.write(`HTTP/1.1 429 Too Many Requests\r\nRetry-After: ${upgradeRate.retryAfterSec}\r\n\r\n`);
      socket.destroy();
      return;
    }

    const isAnonymous = !identity;
    if (isAnonymous) {
      if (!config.publicWatchEnabled) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }
      // Block anonymous non-browser scrapers with missing Origin when ALLOWED_ORIGINS is enforced
      if (config.allowedOrigins.length > 0 && !originHeader && !isLoopbackAddress(req.socket.remoteAddress)) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }
    }

    const userId = identity ? identity.userId : `anon:${ip}`;
    const isAdmin = Boolean(identity && telegramBot.isAdminUser(identity.userId));
    const tabId = reqUrl.searchParams.get("tabId")?.trim().slice(0, 64) || crypto.randomUUID();
    const deviceId = reqUrl.searchParams.get("deviceId")?.trim().slice(0, 64) || "";

    const maxTotalWs = config.maxTotalWs ?? 120;
    const maxAnonWs = config.maxAnonWs ?? 80;
    const maxAnonPerIp = config.maxAnonWsPerIp ?? 3;

    // Check if same user+tabId is reconnecting (replacement shouldn't trip capacity cap)
    const isReplacingExistingTab = bus
      .getUserClients(userId)
      .some((c) => Boolean(tabId) && c.tabId === tabId);

    const atCapacityReason = (() => {
      if (isAdmin || isReplacingExistingTab) return null;
      if (isAnonymous && egress.isOverBudget()) {
        return {
          retryAfterSec: 60,
          message:
            "Daily free bandwidth limit reached to protect server stability. Sign in for priority access or retry shortly.",
        };
      }
      if (isAnonymous && bus.countByIp(ip, true) >= maxAnonPerIp) {
        return {
          retryAfterSec: 15,
          message: `Maximum ${maxAnonPerIp} anonymous chart tabs per network. Close an extra tab or sign in free for priority access.`,
        };
      }
      if (isAnonymous && (bus.countAnonymous() >= maxAnonWs || bus.count() >= maxTotalWs)) {
        return {
          retryAfterSec: 15,
          message:
            "Live viewer queue is currently full. You're in the automatic waiting queue — or sign up free for priority access.",
        };
      }
      if (!isAnonymous && bus.count() >= maxTotalWs) {
        return {
          retryAfterSec: 15,
          message:
            "Server is at peak capacity right now. Automatically retrying your connection in a few seconds.",
        };
      }
      return null;
    })();

    wss.handleUpgrade(req, socket, head, (ws) => {
      if (atCapacityReason) {
        try {
          ws.send(
            JSON.stringify({
              type: "server_at_capacity",
              code: CAPACITY_CLOSE_REASON,
              retryAfterSec: atCapacityReason.retryAfterSec,
              activeViewers: bus.count(),
              maxViewers: maxTotalWs,
              message: atCapacityReason.message,
            }),
          );
          ws.close(CAPACITY_CLOSE_CODE, CAPACITY_CLOSE_REASON);
        } catch {
          try {
            ws.terminate();
          } catch {
            /* already closed */
          }
        }
        return;
      }

      const client = bus.add(ws, userId, tabId, deviceId, { ip, isAnonymous });
      if (!isAnonymous) {
        const limits = getLimitsForUser(userId);
        // Over the session limit: reject only this new connection.
        if (bus.enforceMaxTabs(userId, limits.maxActiveTabs, client)) {
          return;
        }
      }

      // Connect snapshot: pre-serialized & cached (rebuilt at most 1x/sec).
      // Same hard ceiling as fanoutBus sendRaw (64KB soft x HARD multiple):
      // a socket already buffered past it is stalled/dead — terminate
      // instead of piling the snapshot onto unbounded buffer.
      if ((ws.bufferedAmount ?? 0) > 64 * 1024 * HARD_BUFFERED_MULTIPLE) {
        bus.remove(client);
        try {
          ws.terminate();
        } catch {
          /* already closed */
        }
        return;
      }
      const snapshotJson = getCachedSnapshotJson();
      try {
        ws.send(snapshotJson);
        egress.record(Buffer.byteLength(snapshotJson, "utf8"));
      } catch {
        bus.remove(client);
        return;
      }

      const msgRateLimiter = new BoundedRateLimiter(15, 10_000, 4);
      ws.on("pong", () => bus.touch(client));
      ws.on("message", (raw) => {
        bus.touch(client);
        if (!msgRateLimiter.consume("msg").allowed) {
          bus.remove(client);
          try {
            ws.close(1008, "RATE_LIMITED");
          } catch {
            ws.terminate();
          }
          return;
        }
        try {
          const msg = JSON.parse(String(raw)) as {
            type?: string;
            symbols?: string[] | null;
            candles?: string[] | null;
          };
          if (msg.type === "subscribe") {
            if ("symbols" in msg) {
              const capped = Array.isArray(msg.symbols)
                ? msg.symbols.filter((s): s is string => typeof s === "string").slice(0, 50)
                : null;
              bus.setInterest(client, capped);
            }
            if ("candles" in msg) {
              const cappedCandles = Array.isArray(msg.candles)
                ? msg.candles.filter((c): c is string => typeof c === "string").slice(0, 32)
                : null;
              bus.setCandleInterest(client, cappedCandles);
            }
          } else if (msg.type === "ping") {
            const pong = JSON.stringify({ type: "pong", ts: Date.now() });
            ws.send(pong);
            egress.record(Buffer.byteLength(pong, "utf8"));
          }
        } catch {
          /* ignore invalid frame */
        }
      });

      ws.on("close", () => bus.remove(client));
      ws.on("error", () => bus.remove(client));
    });
  });

  return {
    server,
    wss,
    start: () =>
      new Promise<void>((resolve) => {
        server.listen(config.port, config.host, () => {
          console.log(`[KandlHub] HTTP + WS listening on http://${config.host}:${config.port}`);
          resolve();
        });
      }),
    stop: () =>
      new Promise<void>((resolve) => {
        clearInterval(heartbeatTimer);
        bus.dispose();
        for (const ws of wss.clients) {
          try {
            ws.terminate();
          } catch {
            /* already closed */
          }
        }
        wss.close(() => {
          server.close(() => resolve());
        });
      }),
  };
}

function authSuccessBody(result: AuthSuccess) {
  return {
    // Backward compatible: `token`/`expiresAt` are the access token and
    // its expiry, as before. Refresh fields are additive.
    token: result.token,
    accessToken: result.accessToken,
    tokenType: "Bearer",
    expiresAt: result.expiresAt,
    accessExpiresAt: result.accessExpiresAt,
    refreshToken: result.refreshToken,
    refreshExpiresAt: result.refreshExpiresAt,
    sessionPolicy: result.sessionPolicy,
    user: result.user,
  };
}

function sendAuthError(res: http.ServerResponse, err: unknown): void {
  if (err instanceof AuthError) {
    if (err.retryAfterSec) res.setHeader("Retry-After", String(err.retryAfterSec));
    sendJson(res, err.status, {
      error: err.message,
      code: err.code,
      ...(err.retryAfterSec ? { retryAfterSec: err.retryAfterSec } : {}),
    });
    return;
  }
  console.error("[KandlHub] auth error", err);
  sendJson(res, 500, { error: "Something went wrong. Please try again.", code: "INTERNAL" });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const serialized = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(Buffer.byteLength(serialized, "utf8")),
  });
  res.end(serialized);
}

/** Layout state document cap (serialized JSON). */
const LAYOUT_STATE_MAX_BYTES = 512 * 1024;
/** Request-body cap for layout create/save: state cap + envelope slack. */
const LAYOUT_BODY_MAX_BYTES = LAYOUT_STATE_MAX_BYTES + 64 * 1024;
const LAYOUT_NAME_MAX_CHARS = 80;
const DEFAULT_LAYOUT_STATE = { v: 1, multi: null, prefs: null, indicators: null } as const;

/** Public layout metadata shape (owner id never leaves the hub). */
function layoutMetaJson(meta: LayoutMeta): {
  id: string;
  name: string;
  rev: number;
  sharing: boolean;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
} {
  return {
    id: meta.id,
    name: meta.name,
    rev: meta.rev,
    sharing: meta.sharing,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    lastOpenedAt: meta.lastOpenedAt,
  };
}

function validateLayoutName(
  raw: unknown,
): { ok: true; name: string } | { ok: false; error: string } {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, error: "Layout name must be a non-empty string" };
  }
  const name = raw.trim();
  if (name.length > LAYOUT_NAME_MAX_CHARS) {
    return { ok: false, error: `Layout name must be at most ${LAYOUT_NAME_MAX_CHARS} characters` };
  }
  return { ok: true, name };
}

/** State must be a versioned JSON object {v:1, ...} within the size cap.
 *  Returns the canonical serialized form that gets stored. */
function validateLayoutState(
  raw: unknown,
): { ok: true; stateJson: string } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Layout state must be a JSON object" };
  }
  if ((raw as Record<string, unknown>).v !== 1) {
    return { ok: false, error: "Layout state must have v: 1" };
  }
  const stateJson = JSON.stringify(raw);
  if (Buffer.byteLength(stateJson, "utf8") > LAYOUT_STATE_MAX_BYTES) {
    return {
      ok: false,
      error: `Layout state exceeds ${LAYOUT_STATE_MAX_BYTES / 1024} KB limit`,
    };
  }
  return { ok: true, stateJson };
}

/** Parse an If-Match revision: bare (`3`) or quoted (`"3"`, `W/"3"`).
 *  Null = missing/invalid (caller 400s). */
function parseIfMatchRev(raw: string | string[] | undefined): number | null {
  if (typeof raw !== "string") return null;
  const match = /^(?:W\/)?"?([0-9]+)"?$/.exec(raw.trim());
  if (!match) return null;
  const rev = Number(match[1]);
  return Number.isSafeInteger(rev) && rev >= 1 ? rev : null;
}

type JsonBodyResult =
  | { kind: "empty" }
  | { kind: "invalid" }
  | { kind: "too_large" }
  | { kind: "ok"; value: unknown };

/** Like readBodyJson but distinguishes empty / invalid / oversized so
 *  routes can accept an omitted body yet 400 on garbage. Oversized
 *  bodies are drained-and-discarded (memory stays bounded). */
async function readJsonBody(req: http.IncomingMessage, maxBytes: number): Promise<JsonBodyResult> {
  const chunks: Buffer[] = [];
  let total = 0;
  let tooLarge = false;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      tooLarge = true;
      chunks.length = 0;
      continue;
    }
    if (!tooLarge) chunks.push(buf);
  }
  if (tooLarge) return { kind: "too_large" };
  if (total === 0) return { kind: "empty" };
  try {
    return { kind: "ok", value: JSON.parse(Buffer.concat(chunks).toString("utf8")) };
  } catch {
    return { kind: "invalid" };
  }
}

async function readBodyJson<T>(req: http.IncomingMessage, maxBytes = 64_000): Promise<T | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) return null;
    chunks.push(buf);
  }
  if (chunks.length === 0) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
  } catch {
    return null;
  }
}

function serveStatic(distDir: string, reqPath: string, res: http.ServerResponse): void {
  if (!fs.existsSync(distDir)) {
    const text = "Kandl Hub is running. Build apps/web or run Vite dev server on :5173.";
    res.writeHead(200, {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Length": String(Buffer.byteLength(text, "utf8")),
    });
    res.end(text);
    return;
  }
  const resolvedDist = path.resolve(distDir);
  const safePath = path.normalize(reqPath === "/" ? "/index.html" : reqPath).replace(/^(\.\.[/\\])+/, "");
  let filePath = path.resolve(resolvedDist, `.${path.sep}${safePath}`);
  if (
    (filePath !== resolvedDist && !filePath.startsWith(resolvedDist + path.sep)) ||
    !fs.existsSync(filePath) ||
    fs.statSync(filePath).isDirectory()
  ) {
    filePath = path.join(resolvedDist, "index.html");
  }
  const ext = path.extname(filePath);
  // Content-Length from stat (never chunked) — same proxy-framing
  // reason as sendJsonTracked.
  let size: number | null = null;
  try {
    size = fs.statSync(filePath).size;
  } catch {
    size = null;
  }
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    ...(size != null ? { "Content-Length": String(size) } : {}),
  });
  fs.createReadStream(filePath).pipe(res);
}
