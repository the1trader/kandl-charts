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
import { AuthError, AuthService, isSessionToken, type PublicUser } from "./services/auth.ts";
import { BarAggregator, TIMEFRAMES, type Timeframe } from "./services/barAggregator.ts";
import {
  getPlanLimits,
  startOfUtcDayMs,
  type PlanTier,
} from "./services/entitlements.ts";
import {
  toPublicFeedStatus,
  type FanoutBus,
  type FeedSource,
} from "./services/fanoutBus.ts";
import { createMailer, type Mailer } from "./services/mailer.ts";
import { TelegramBotService, type BroadcastTargetTier } from "./services/telegramBot.ts";
import type { SqliteStore } from "./store/sqliteStore.ts";

const TF_SET = new Set<string>(TIMEFRAMES);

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

export function createHubServer(deps: HubServerDeps) {
  const { config, registry, store, aggregator, bus, alerts, bridge, getFeedSource, onRemoteIngest } = deps;
  const auth = new AuthService(store, {
    mailer: deps.mailer ?? createMailer(config),
    appBaseUrl: config.appBaseUrl,
  });
  const telegramBot = deps.telegramBot ?? new TelegramBotService(store, config);

  const resolveIdentity = (req: http.IncomingMessage, url: URL): ResolvedIdentity | null => {
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const queryToken = url.searchParams.get("token")?.trim() || "";
    const token = bearer || queryToken;

    // Named access tokens (owner / fan-out hardening) resolve first, so the
    // existing owner path can never be shadowed by an account session.
    if (token && config.accessTokens.has(token)) {
      const named = config.accessTokens.get(token);
      const userId =
        named || `tok_${crypto.createHash("sha256").update(token).digest("hex").slice(0, 12)}`;
      return { userId, via: "access-token" };
    }

    // Signed-up account session token. A session-shaped token that does
    // not resolve (expired/revoked/forged) fails closed — it must never
    // fall through to the loopback-owner trust below.
    if (token && isSessionToken(token)) {
      const session = auth.resolveSession(token);
      if (!session) return null;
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
    const remote = req.socket.remoteAddress || "";
    const isLoopback = remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
    const forwarded = req.headers["x-forwarded-for"] || req.headers["cf-connecting-ip"];
    if (config.allowOpenAccess || (isLoopback && !forwarded)) {
      const reqUser = req.headers["x-kandl-user"];
      if (config.allowOpenAccess && typeof reqUser === "string" && reqUser.trim()) {
        return { userId: reqUser.trim().slice(0, 64), via: "open-access" };
      }
      return { userId: "owner", via: config.allowOpenAccess ? "open-access" : "loopback" };
    }
    return null;
  };

  const resolveUserId = (req: http.IncomingMessage, url: URL): string | null =>
    resolveIdentity(req, url)?.userId ?? null;

  const clientIp = (req: http.IncomingMessage): string => {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim()) {
      return forwarded.split(",")[0]!.trim().slice(0, 64);
    }
    const cf = req.headers["cf-connecting-ip"];
    if (typeof cf === "string" && cf.trim()) return cf.trim().slice(0, 64);
    return req.socket.remoteAddress || "unknown";
  };

  // History backfill single-flight: many devices scrolling back over the
  // same range must collapse into ONE upstream request, with a cooldown,
  // so the provider never sees a burst of identical history calls.
  const HISTORY_COOLDOWN_MS = 30_000;
  const historyRequestedAt = new Map<string, number>();
  const requestHistoryOnce = (sym: string, tf: Timeframe, count: number, toSec: number): void => {
    const key = `${sym}:${tf}:${toSec > 0 ? Math.floor(toSec / 3600) : 0}`;
    const now = Date.now();
    const last = historyRequestedAt.get(key) || 0;
    if (now - last < HISTORY_COOLDOWN_MS) return;
    historyRequestedAt.set(key, now);
    if (historyRequestedAt.size > 512) {
      for (const [k, at] of historyRequestedAt) {
        if (now - at >= HISTORY_COOLDOWN_MS) historyRequestedAt.delete(k);
      }
    }
    bridge.requestHistory(sym, tf, count, toSec);
  };

  const resolveUserTier = (userId: string): PlanTier => {
    const mapped = config.userTiers?.[userId];
    if (mapped) return mapped;
    return config.defaultPlanTier ?? "free";
  };

  const getLimitsForUser = (userId: string) =>
    getPlanLimits(resolveUserTier(userId), config.maxActiveTabsPerUser);

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = reqUrl.pathname;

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
    res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization,X-Kandl-User,X-Bridge-Token");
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
      sendJson(res, 200, {
        ok: true,
        brand: config.brandName,
        feedSource: publicFeedSource,
        sessionAlignment: aggregator.getAlignment(),
        bridgeConnected: bridgeStatus.connected,
        lastTickAt: bridgeStatus.lastTickAt,
        lastHeartbeatAt: bridgeStatus.lastHeartbeatAt,
        subscribers: bus.count(),
        symbols: symbolNames,
        telegramConfigured: Boolean(config.telegramBotToken),
        mailerConfigured: auth.mailerConfigured,
        telegramBotUsername: telegramBot.getBotUsername(),
        lastTickAgeMs: tickHealth.lastTickAgeMs,
        staleCount: tickHealth.staleCount,
        totalSymbols: tickHealth.totalSymbols,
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
      if (!safeTokenEqual(headerToken, config.bridgeToken)) {
        sendJson(res, 401, { error: "Invalid bridge token" });
        return;
      }
      const body = await readBodyJson<RemoteIngestPayload>(req);
      if (!body) {
        sendJson(res, 400, { error: "Invalid JSON payload" });
        return;
      }
      onRemoteIngest?.(body);
      sendJson(res, 200, { ok: true });
      return;
    }

    // Account auth (sign-up gating). Register/login are public — a visitor
    // must be able to create an account without an ACCESS_TOKEN — while
    // every other /api/* route below keeps its existing gating. Watching
    // is free at the product level; market-data fan-out still requires an
    // access token, a session, or loopback-owner trust exactly as before.
    if (pathname === "/api/auth/register" && req.method === "POST") {
      const body = await readBodyJson<Record<string, unknown>>(req);
      if (!body) {
        sendJson(res, 400, { error: "Invalid JSON payload", code: "INVALID_JSON" });
        return;
      }
      try {
        // Generic, enumeration-safe: no session until email confirmed.
        const result = await auth.register({ ...body, ip: clientIp(req) });
        sendJson(res, 201, result);
      } catch (err) {
        sendAuthError(res, err);
      }
      return;
    }

    if (pathname === "/api/auth/login" && req.method === "POST") {
      const body = await readBodyJson<Record<string, unknown>>(req);
      if (!body) {
        sendJson(res, 400, { error: "Invalid JSON payload", code: "INVALID_JSON" });
        return;
      }
      try {
        const result = await auth.login({ ...body, ip: clientIp(req) });
        sendJson(res, 200, authSuccessBody(result));
      } catch (err) {
        sendAuthError(res, err);
      }
      return;
    }

    if (pathname === "/api/auth/me" && req.method === "GET") {
      const identity = resolveIdentity(req, reqUrl);
      if (!identity) {
        sendJson(res, 401, { error: "Unauthorized", code: "UNAUTHORIZED" });
        return;
      }
      sendJson(res, 200, {
        user: identity.user ?? null,
        identity: identity.userId,
        via: identity.via,
        ...(identity.sessionExpiresAt ? { expiresAt: identity.sessionExpiresAt } : {}),
      });
      return;
    }

    if (pathname === "/api/auth/logout" && req.method === "POST") {
      const authHeader = req.headers.authorization;
      const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
      const body = await readBodyJson<{ token?: unknown }>(req).catch(() => null);
      const token = bearer || (typeof body?.token === "string" ? body.token : "");
      auth.logout(token);
      sendJson(res, 200, { ok: true });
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
      const body = (await readBodyJson<Record<string, unknown>>(req).catch(() => null)) ?? {};
      try {
        sendJson(res, status, await run(body));
      } catch (err) {
        sendAuthError(res, err);
      }
    };

    if (pathname === "/api/auth/verify-email" && req.method === "POST") {
      await authJsonRoute(async (body) => {
        const { user } = await auth.verifyEmail({ token: body.token, ip: clientIp(req) });
        return { ok: true, emailVerified: true, user };
      });
      return;
    }

    if (pathname === "/api/auth/resend-confirmation" && req.method === "POST") {
      await authJsonRoute((body) => auth.resendConfirmation({ email: body.email, ip: clientIp(req) }));
      return;
    }

    if (pathname === "/api/auth/forgot-password" && req.method === "POST") {
      await authJsonRoute((body) => auth.forgotPassword({ email: body.email, ip: clientIp(req) }));
      return;
    }

    if (pathname === "/api/auth/reset-password" && req.method === "POST") {
      await authJsonRoute((body) =>
        auth.resetPassword({ token: body.token, newPassword: body.newPassword, ip: clientIp(req) }),
      );
      return;
    }

    if (pathname === "/api/auth/change-password" && req.method === "POST") {
      const session = requireSessionUser();
      if (!session) {
        sendJson(res, 401, { error: "Unauthorized", code: "UNAUTHORIZED" });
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
        sendJson(res, 401, { error: "Unauthorized", code: "UNAUTHORIZED" });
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
        sendJson(res, 401, { error: "Unauthorized", code: "UNAUTHORIZED" });
        return;
      }
      try {
        sendJson(res, 200, { user: auth.getProfile(session.userId) });
      } catch (err) {
        sendAuthError(res, err);
      }
      return;
    }

    if (pathname === "/api/auth/profile" && req.method === "PATCH") {
      const session = requireSessionUser();
      if (!session) {
        sendJson(res, 401, { error: "Unauthorized", code: "UNAUTHORIZED" });
        return;
      }
      await authJsonRoute(async (body) => ({
        user: auth.updateProfile(session.userId, { username: body.username, name: body.name }),
      }));
      return;
    }

    // Auth check for API routes when ACCESS_TOKENS is enabled
    if (pathname.startsWith("/api/")) {
      const userId = resolveUserId(req, reqUrl);
      if (!userId) {
        sendJson(res, 401, { error: "Unauthorized" });
        return;
      }

      if (pathname === "/api/plan" && req.method === "GET") {
        const tier = resolveUserTier(userId);
        const limits = getLimitsForUser(userId);
        const alertsToday = store.countAlertsCreatedSince(userId, startOfUtcDayMs());
        const activeTabs = bus.getUserConnectionCount(userId);
        sendJson(res, 200, {
          userId,
          tier,
          limits,
          usage: {
            alertsToday,
            activeTabs,
          },
        });
        return;
      }

      if (pathname === "/api/symbols" && req.method === "GET") {
        sendJson(res, 200, registry.list());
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

        const results = Array.from(merged.values())
          .filter((item) => matchesSymbolSearch(item, q))
          .sort((a, b) => {
            const ra = rankSymbolSearch(a, q);
            const rb = rankSymbolSearch(b, q);
            if (ra !== rb) return ra - rb;
            return a.name.localeCompare(b.name);
          })
          .slice(0, limit);

        sendJson(res, 200, results);
        return;
      }

      if (pathname === "/api/symbols/subscribe" && req.method === "POST") {
        const body = await readBodyJson<{ symbol?: string; timeframe?: string }>(req);
        const rawSym = (body?.symbol || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
        if (!rawSym || rawSym.length > 24) {
          sendJson(res, 400, { error: "Invalid symbol" });
          return;
        }
        const existing = registry.get(rawSym);
        if (existing) {
          sendJson(res, 200, existing);
          return;
        }
        const rawTf = body?.timeframe && TF_SET.has(body.timeframe) ? (body.timeframe as Timeframe) : "15m";
        if (!bridge.subscribeSymbol) {
          sendJson(res, 404, { error: `Symbol ${rawSym} is not available on this feed` });
          return;
        }
        const meta = await bridge.subscribeSymbol(rawSym, rawTf);
        if (!meta) {
          sendJson(res, 404, { error: `Symbol ${rawSym} not found on live market feed` });
          return;
        }
        const spec = registry.addOrUpdate(meta);
        aggregator.seedFromStore([spec.name]);
        sendJson(res, 200, spec);
        return;
      }

      if (pathname === "/api/quote" && req.method === "GET") {
        const sym = (reqUrl.searchParams.get("symbol") || "").toUpperCase();
        if (!sym || !registry.has(sym)) {
          sendJson(res, 404, { error: "Unknown symbol" });
          return;
        }
        const quote = aggregator.getQuote(sym);
        sendJson(res, 200, quote);
        return;
      }

      if (pathname === "/api/candles" && req.method === "GET") {
        const sym = (reqUrl.searchParams.get("symbol") || "").toUpperCase();
        const tf = reqUrl.searchParams.get("timeframe") || "15m";
        if (!sym || !registry.has(sym)) {
          sendJson(res, 404, { error: "Unknown symbol" });
          return;
        }
        if (!TF_SET.has(tf)) {
          sendJson(res, 400, { error: "Invalid timeframe" });
          return;
        }
        const limitRaw = reqUrl.searchParams.get("limit");
        const fromRaw = reqUrl.searchParams.get("fromMs");
        const toRaw = reqUrl.searchParams.get("toMs");

        const limit = Math.min(1000, Math.max(1, Math.floor(Number(limitRaw)) || 500));
        const fromMs = fromRaw != null && fromRaw !== "" ? Number(fromRaw) : undefined;
        const toMs = toRaw != null && toRaw !== "" ? Number(toRaw) : undefined;

        const candles = store.getCandles(sym, tf, { limit, fromMs, toMs });
        const active = aggregator.getActiveCandle(sym, tf as Timeframe);
        if (active) {
          const inFrom = fromMs == null || active.time >= Math.floor(fromMs / 1000);
          const inTo = toMs == null || active.time < Math.ceil(toMs / 1000);
          if (inFrom && inTo) {
            const last = candles[candles.length - 1];
            if (last && last.time === active.time) {
              candles[candles.length - 1] = active;
            } else if (!last || active.time > last.time) {
              candles.push(active);
            }
          }
        }
        // Trigger background backfill if client scrolls past stored bars
        if (candles.length < Math.min(limit, 50) && toMs != null) {
          requestHistoryOnce(sym, tf as Timeframe, Math.min(1000, limit), Math.floor(toMs / 1000));
        } else if (candles.length === 0) {
          requestHistoryOnce(sym, tf as Timeframe, 500, 0);
        }

        sendJson(res, 200, candles);
        return;
      }

      if (pathname.startsWith("/api/storage/")) {
        const key = decodeURIComponent(pathname.slice("/api/storage/".length));
        if (!key || key.length > 200 || !/^[A-Za-z0-9:_-]+$/.test(key)) {
          sendJson(res, 400, { error: "Invalid key" });
          return;
        }
        if (req.method === "GET") {
          const value = store.getStorage(userId, key);
          sendJson(res, 200, { key, value });
          return;
        }
        if (req.method === "PUT") {
          const body = await readBodyJson<{ value?: unknown }>(req);
          if (!body || typeof body.value !== "string") {
            sendJson(res, 400, { error: "Expected { value: string }" });
            return;
          }
          // Per-entity size cap: sync blobs are KBs; 512KB is generous and
          // stops one account filling the shared volume.
          if (body.value.length > 512 * 1024) {
            sendJson(res, 413, { error: "Value too large", code: "VALUE_TOO_LARGE" });
            return;
          }
          // Enforce tiered layout sync quota (free=1, pro=3, premium=7)
          if (key === "chart_templates" || key.endsWith(":chart_templates")) {
            try {
              const parsed = JSON.parse(body.value);
              const limits = getLimitsForUser(userId);
              if (Array.isArray(parsed) && parsed.length > limits.maxLayoutSyncs) {
                sendJson(res, 403, {
                  error: `Layout sync limit reached (${limits.maxLayoutSyncs} on ${limits.label}). Upgrade for more synced layouts.`,
                  code: "LAYOUT_SYNC_LIMIT",
                  limit: limits.maxLayoutSyncs,
                  tier: limits.tier,
                });
                return;
              }
            } catch {
              /* non-JSON value */
            }
          }
          store.setStorage(userId, key, body.value);
          sendJson(res, 200, { ok: true });
          return;
        }
        if (req.method === "DELETE") {
          store.removeStorage(userId, key);
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      if (pathname === "/api/alerts" && req.method === "GET") {
        sendJson(res, 200, store.listAlerts(userId));
        return;
      }

      if (pathname === "/api/alerts/history" && req.method === "GET") {
        const limit = Number(reqUrl.searchParams.get("limit") || 100);
        sendJson(res, 200, store.listAlertLogs(userId, Number.isFinite(limit) ? limit : 100));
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
        }>(req);
        const sym = body?.symbol?.toUpperCase() || "";
        const condition = body?.condition || "cross";
        const targetPrice = Number(body?.targetPrice);
        if (!registry.has(sym) || !Number.isFinite(targetPrice) || targetPrice <= 0) {
          sendJson(res, 400, { error: "Invalid alert payload" });
          return;
        }
        if (!["above", "below", "cross"].includes(condition)) {
          sendJson(res, 400, { error: "Invalid condition" });
          return;
        }
        // Enforce daily alert creation limit per plan (Free: 30, Pro: 100, Premium: 200)
        const limits = getLimitsForUser(userId);
        const alertsToday = store.countAlertsCreatedSince(userId, startOfUtcDayMs());
        if (alertsToday >= limits.alertsPerDay) {
          sendJson(res, 403, {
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
        sendJson(res, 201, created);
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
        }>(req);
        if (!body) {
          sendJson(res, 400, { error: "Invalid JSON body" });
          return;
        }
        if (body.condition !== undefined && !["above", "below", "cross"].includes(body.condition)) {
          sendJson(res, 400, { error: "Invalid condition" });
          return;
        }
        if (body.targetPrice !== undefined && (!Number.isFinite(body.targetPrice) || body.targetPrice <= 0)) {
          sendJson(res, 400, { error: "Invalid targetPrice" });
          return;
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
          sendJson(res, 404, { error: "Alert not found" });
          return;
        }
        sendJson(res, 200, updated);
        return;
      }

      if (pathname.startsWith("/api/alerts/") && req.method === "DELETE") {
        const id = decodeURIComponent(pathname.slice("/api/alerts/".length));
        const deleted = store.deleteAlert(id, userId);
        sendJson(res, deleted ? 200 : 404, { ok: deleted });
        return;
      }

      if (pathname === "/api/alerts/test" && req.method === "POST") {
        const result = await alerts.sendTelegramTest(userId);
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      // ── Per-user verified Telegram Bot linking & preferences ──
      if (pathname === "/api/telegram/status" && req.method === "GET") {
        sendJson(res, 200, telegramBot.getUserStatus(userId));
        return;
      }

      if (pathname === "/api/telegram/link" && req.method === "POST") {
        const body = await readBodyJson<{ handle?: string }>(req);
        try {
          const challenge = telegramBot.createLinkChallenge(userId, body?.handle);
          sendJson(res, 200, challenge);
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid Telegram handle or ID" });
        }
        return;
      }

      if (pathname === "/api/telegram/link" && req.method === "DELETE") {
        store.expireUnusedTelegramLinkCodes(userId);
        const unlinked = store.softUnlinkTelegram(userId);
        sendJson(res, 200, { ok: true, unlinked });
        return;
      }

      if (pathname === "/api/telegram/link/pending" && req.method === "DELETE") {
        store.expireUnusedTelegramLinkCodes(userId);
        sendJson(res, 200, telegramBot.getUserStatus(userId));
        return;
      }

      if (pathname === "/api/telegram/preferences" && req.method === "PATCH") {
        const body = await readBodyJson<{ alertsEnabled?: boolean; broadcastOptIn?: boolean }>(req);
        if (!body) {
          sendJson(res, 400, { error: "Invalid JSON body" });
          return;
        }
        const updated = store.updateTelegramLinkPrefs(userId, {
          ...(body.alertsEnabled !== undefined ? { alertsEnabled: Boolean(body.alertsEnabled) } : {}),
          ...(body.broadcastOptIn !== undefined ? { broadcastOptIn: Boolean(body.broadcastOptIn) } : {}),
        });
        if (!updated) {
          sendJson(res, 404, { error: "No verified Telegram link found for this account." });
          return;
        }
        sendJson(res, 200, telegramBot.getUserStatus(userId));
        return;
      }

      // ── Owner/Admin-only Telegram Broadcast endpoints (for promos & announcements) ──
      if (pathname === "/api/admin/telegram/broadcast" && req.method === "POST") {
        if (!telegramBot.isAdminUser(userId)) {
          sendJson(res, 403, { error: "Admin permission required for broadcasts." });
          return;
        }
        const body = await readBodyJson<{
          message?: string;
          targetTier?: BroadcastTargetTier;
          dryRun?: boolean;
        }>(req);
        const message = typeof body?.message === "string" ? body.message : "";
        const rawTier = body?.targetTier ?? "all";
        if (!["all", "free", "pro", "premium"].includes(rawTier)) {
          sendJson(res, 400, { error: "Invalid targetTier (expected all, free, pro, or premium)." });
          return;
        }
        const result = await telegramBot.sendBroadcast({
          senderUserId: userId,
          message,
          targetTier: rawTier as BroadcastTargetTier,
          dryRun: Boolean(body?.dryRun),
        });
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      if (pathname === "/api/admin/telegram/broadcasts" && req.method === "GET") {
        if (!telegramBot.isAdminUser(userId)) {
          sendJson(res, 403, { error: "Admin permission required." });
          return;
        }
        sendJson(res, 200, {
          stats: telegramBot.getSubscriberStats(),
          history: store.listTelegramBroadcasts(30),
        });
        return;
      }

      sendJson(res, 404, { error: "Not found" });
      return;
    }

    // Serve built frontend in production (single-server VPS deployment)
    serveStatic(config.webDistDir, pathname, res);
  });

  const wss = new WebSocketServer({ noServer: true });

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
    const userId = resolveUserId(req, reqUrl);
    if (!userId) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    const tabId = reqUrl.searchParams.get("tabId")?.trim().slice(0, 64) || crypto.randomUUID();
    const deviceId = reqUrl.searchParams.get("deviceId")?.trim().slice(0, 64) || "";
    wss.handleUpgrade(req, socket, head, (ws) => {
      const client = bus.add(ws, userId, tabId, deviceId);
      const limits = getLimitsForUser(userId);
      // Over the session limit: reject only this new connection.
      if (bus.enforceMaxTabs(userId, limits.maxActiveTabs, client)) {
        return;
      }

      // Connect snapshot: current quotes + active candle per symbol/timeframe
      // + broadcast seq, so a (re)connecting device resyncs in one frame
      // instead of waiting for the next tick or missing closed bars.
      const bridgeStatus = bridge.getStatus();
      const activeCandles = [];
      for (const sym of registry.list().map((entry) => entry.name)) {
        for (const tf of TIMEFRAMES) {
          const active = aggregator.getActiveCandle(sym, tf);
          if (active) activeCandles.push({ symbol: sym, timeframe: tf, ...active });
        }
      }
      ws.send(
        JSON.stringify({
          type: "snapshot",
          seq: bus.currentSeq(),
          bridgeConnected: bridgeStatus.connected,
          feedSource: toPublicFeedStatus(getFeedSource()),
          sessionAlignment: aggregator.getAlignment(),
          quotes: aggregator.getAllQuotes(),
          candles: activeCandles,
        }),
      );

      ws.on("pong", () => bus.touch(client));
      ws.on("message", (raw) => {
        bus.touch(client);
        try {
          const msg = JSON.parse(String(raw)) as { type?: string; symbols?: string[] };
          if (msg.type === "subscribe") {
            bus.setInterest(client, Array.isArray(msg.symbols) ? msg.symbols : null);
          } else if (msg.type === "ping") {
            ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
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

function authSuccessBody(result: { token: string; expiresAt: number; user: PublicUser }) {
  return {
    // `token` is the canonical field; `accessToken` mirrors it for the
    // pre-existing web client shape. There is no refresh token — the
    // session token itself is long-lived and revocable via logout.
    token: result.token,
    accessToken: result.token,
    tokenType: "Bearer",
    expiresAt: result.expiresAt,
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
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function readBodyJson<T>(req: http.IncomingMessage): Promise<T | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 2_000_000) return null;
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
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Kandl Hub is running. Build apps/web or run Vite dev server on :5173.");
    return;
  }
  const safePath = path.normalize(reqPath === "/" ? "/index.html" : reqPath).replace(/^(\.\.[/\\])+/, "");
  let filePath = path.join(distDir, safePath);
  if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(distDir, "index.html");
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
}
