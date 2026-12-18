import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import type { CTraderConfig } from "./bridge/ctraderBridge.ts";
import type { SessionAlignment } from "./services/barAggregator.ts";
import { normalizePlanTier, type PlanTier } from "./services/entitlements.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");

dotenv.config({ path: path.join(repoRoot, ".env") });

export interface HubConfig {
  brandName: string;
  port: number;
  host: string;
  bridgeHost: string;
  bridgePort: number;
  bridgeToken: string;
  feedMode: "mt5" | "ctrader" | "auto";
  /** Candle session alignment for 4H/1D/1W: `ny_close` (5pm America/New_York = OANDA/TV) or `utc` (Exness UTC+0). */
  candleSessionAlignment: SessionAlignment;
  ctrader: CTraderConfig;
  simFallback: boolean;
  symbols: string[];
  /** Enable free Binance Spot public market data feed for 24/7 crypto pairs. */
  binanceCryptoEnabled: boolean;
  /** Default Binance Spot USDT pairs subscribed on boot. */
  cryptoSymbols: string[];
  dataDir: string;
  webDistDir: string;
  /** Directory the MT5 EA publishes kandl_*.txt/csv files into (MQL5/Files). */
  bridgeFileDir: string;
  /** Preferred feed transport. `file` works on read-only/investor logins; `http` accepts remote relay pushes. */
  bridgeTransport: "file" | "tcp" | "http";
  /** Remote Hub URL when running `npm run relay` on an MT5 host. */
  remoteHubUrl: string;
  /** Comma-separated allowed CORS origins (empty = `*` for local dev). */
  allowedOrigins: string[];
  /** token -> userId. Named entries (`alice:secret`) give each person their
   * own identity/session limit; a bare token maps to "" and the server
   * derives a stable id from the token hash (legacy single-token mode). */
  accessTokens: Map<string, string>;
  /** Explicit opt-in to unauthenticated access (local dev only). Without
   * tokens and without this, only direct loopback requests are trusted. */
  allowOpenAccess: boolean;
  /** Browser tick/candle coalescing window in ms (0 = every tick). */
  fanoutCoalesceMs: number;
  telegramBotToken: string;
  telegramBotUsername: string;
  telegramChatId: string;
  telegramCooldownSec: number;
  telegramPollEnabled: boolean;
  /** Admin user IDs allowed to send Telegram broadcasts (parsed from ADMIN_USERS). */
  adminUsers: Set<string>;
  /** Admin account emails (parsed from ADMIN_EMAILS, normalized lowercase).
   *  Email-based admin survives username changes — the operator's account
   *  is admin because of WHO it is, not what it is currently called. */
  adminEmails?: Set<string>;
  /** Preset sign-up allowlist emails (SIGNUP_ALLOWLIST_EMAILS): these may
   *  register in invite mode without an invite code, like DB allowlist rows. */
  signupAllowlistEmails?: Set<string>;
  /** Default subscription tier for users not listed in `userTiers`. */
  defaultPlanTier?: PlanTier;
  /** Optional per-user tier map parsed from `USER_TIERS=user1:pro,user2:premium`. */
  userTiers?: Record<string, PlanTier>;
  /** Maximum concurrent sessions per user (default 3; extra sessions are rejected, existing ones stay). */
  maxActiveTabsPerUser?: number;
  /** Resend API key for account email (confirmation / reset). Empty = mailer unconfigured. */
  resendApiKey?: string;
  /** Verified sender for account email, e.g. "Kandl <no-reply@kandl.one>". */
  mailFrom?: string;
  /** Public app base URL for email links (default https://kandl.one). */
  appBaseUrl?: string;
  /** Require email confirmation before login (EMAIL_VERIFICATION_REQUIRED=1).
   *  Default OFF: sign-up auto-verifies and signs in immediately. Turn on
   *  only once the mailer (Resend) is configured, or sign-ups lock out. */
  emailVerificationRequired?: boolean;
  /** Allow anonymous visitors to watch default live prices/charts without sign-up (mutations stay 401 hard-gated). */
  publicWatchEnabled?: boolean;
  /** Hard global ceiling on concurrent WebSocket viewers (protects 256MB Fly VM & billing). */
  maxTotalWs?: number;
  /** Max concurrent anonymous watch-only WebSocket connections (leaves reserved capacity for signed-in users). */
  maxAnonWs?: number;
  /** Max concurrent anonymous WebSocket connections per client IP (default 3). */
  maxAnonWsPerIp?: number;
  /** Max historical bars returned to anonymous visitors on /api/candles (default 300; deep history/replay needs sign-up). */
  anonMaxCandleBars?: number;
  /** Daily outbound egress circuit breaker in MB (default 5000 MB = 5 GB/day; 0 disables). */
  maxDailyEgressMb?: number;
  /** Trust Cloudflare's CF-Connecting-IP header (ONLY enable when origin firewall restricts to Cloudflare IPs). */
  trustCloudflareHeaders?: boolean;
  /** Trust Fly.io's Fly-Client-IP header (defaults to true when FLY_APP_NAME is set). */
  trustFlyHeaders?: boolean;
  /** Sign-up gate: `invite` (club members only, default) or `open`. */
  signupMode?: "invite" | "open";
  /** Optional shared secret for agent invite generation via `x-admin-token` header. */
  inviteAdminToken?: string;
}

/** Parse `ACCESS_TOKENS=alice:secret1,bob:secret2` or legacy bare tokens. */
export function parseAccessTokens(raw: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  for (const entry of (raw || "").split(",")) {
    const clean = entry.trim();
    if (!clean) continue;
    const named = clean.match(/^([A-Za-z0-9_-]{1,64}):(.+)$/);
    if (named) map.set(named[2]!.trim(), named[1]!);
    else map.set(clean, "");
  }
  return map;
}

function parseList(raw: string | undefined, fallback: string[]): string[] {
  if (!raw || !raw.trim()) return fallback;
  return raw
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

/**
 * Locate MetaTrader 5's `MQL5/Files` sandbox — the only directory the EA is
 * allowed to write to. MT5 on macOS runs inside a Wine bottle under
 * `~/Library/Application Support/net.metaquotes.wine.metatrader5`.
 * `BRIDGE_FILE_DIR` overrides this (use it on a VPS/Windows host).
 */
function resolveBridgeFileDir(repoRoot: string): string {
  const override = process.env.BRIDGE_FILE_DIR?.trim();
  if (override) {
    return path.isAbsolute(override) ? override : path.resolve(repoRoot, override);
  }
  const home = process.env.HOME || "";
  const candidates = [
    path.join(
      home,
      "Library/Application Support/net.metaquotes.wine.metatrader5/drive_c/Program Files/MetaTrader 5/MQL5/Files",
    ),
    path.join(home, "Library/Application Support/net.metaquotes.wine.metatrader5/drive_c/users/user/AppData/Roaming/MetaQuotes/Terminal/Common/Files"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[0]!;
}

export function loadConfig(): HubConfig {
  const dataDirRaw = process.env.DATA_DIR?.trim() || "./data";
  const dataDir = path.isAbsolute(dataDirRaw) ? dataDirRaw : path.resolve(repoRoot, dataDirRaw);

  const accessTokens = parseAccessTokens(process.env.ACCESS_TOKENS);

  return {
    brandName: process.env.BRAND_NAME?.trim() || "Kandl",
    port: Number(process.env.PORT || 3000),
    host: process.env.HOST?.trim() || "0.0.0.0",
    bridgeHost: process.env.BRIDGE_HOST?.trim() || "127.0.0.1",
    bridgePort: Number(process.env.BRIDGE_PORT || 18080),
    bridgeToken:
      process.env.BRIDGE_TOKEN?.trim() ||
      (process.env.NODE_ENV === "production" ? "" : "change-me-local-bridge-token"),
    feedMode: (() => {
      const m = process.env.FEED_MODE?.trim().toLowerCase();
      if (m === "ctrader" || m === "auto") return m;
      return "mt5";
    })(),
    candleSessionAlignment:
      process.env.CANDLE_SESSION_ALIGNMENT?.trim().toLowerCase() === "utc" ? "utc" : "ny_close",
    ctrader: {
      env: process.env.CTRADER_ENV?.trim().toLowerCase() === "live" ? "live" : "demo",
      clientId: process.env.CTRADER_CLIENT_ID?.trim() || "",
      clientSecret: process.env.CTRADER_CLIENT_SECRET?.trim() || "",
      accessToken: process.env.CTRADER_ACCESS_TOKEN?.trim() || "",
      refreshToken: process.env.CTRADER_REFRESH_TOKEN?.trim() || "",
      accountId: process.env.CTRADER_ACCOUNT_ID?.trim()
        ? Number(process.env.CTRADER_ACCOUNT_ID.trim())
        : undefined,
      wsUrl: process.env.CTRADER_WS_URL?.trim() || undefined,
    },
    simFallback: process.env.SIM_FALLBACK === "1",
    // US2000 (Russell) and XCUUSD (copper) are intentionally absent: the
    // broker catalog carries neither under any known spelling (verified live
    // 2026-12-18). Their metadata/aliases remain for dynamic subscribe.
    symbols: parseList(process.env.SYMBOLS, [
      "XAUUSD",
      "XAGUSD",
      "EURUSD",
      "GBPUSD",
      "USDJPY",
      "EURJPY",
      "GBPJPY",
      "AUDUSD",
      "USTECH100",
      "US500",
      "US30",
      "XTIUSD",
      "GER40",
      "UK100",
      "JP225",
      "AUS200",
      "FRA40",
      "EU50",
      "NZDUSD",
      "USDCAD",
      "USDCHF",
      "EURGBP",
      "XBRUSD",
      "XNGUSD",
    ]),
    binanceCryptoEnabled: process.env.BINANCE_CRYPTO_ENABLED !== "0",
    cryptoSymbols: parseList(process.env.CRYPTO_SYMBOLS, [
      "BTCUSDT",
      "ETHUSDT",
      "SOLUSDT",
      "BNBUSDT",
      "XRPUSDT",
      "DOGEUSDT",
    ]),
    dataDir,
    webDistDir: path.join(repoRoot, "apps", "web", "dist"),
    bridgeFileDir: resolveBridgeFileDir(repoRoot),
    bridgeTransport: (() => {
      const t = process.env.BRIDGE_TRANSPORT?.trim().toLowerCase();
      if (t === "tcp" || t === "http") return t;
      return "file";
    })(),
    remoteHubUrl: process.env.REMOTE_HUB_URL?.trim().replace(/\/+$/, "") || "",
    allowedOrigins: (process.env.ALLOWED_ORIGINS?.trim() || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    accessTokens,
    allowOpenAccess: process.env.ALLOW_OPEN_ACCESS === "1",
    fanoutCoalesceMs: Math.max(0, Number(process.env.FANOUT_COALESCE_MS ?? 100) || 0),
    telegramBotToken: process.env.TELEGRAM_BOT_TOKEN?.trim() || "",
    telegramBotUsername: (process.env.TELEGRAM_BOT_USERNAME?.trim() || "kandlchartsbot").replace(/^@/, ""),
    telegramChatId: process.env.TELEGRAM_CHAT_ID?.trim() || "",
    telegramCooldownSec: Math.max(5, Number(process.env.TELEGRAM_COOLDOWN_SEC || 60)),
    telegramPollEnabled:
      process.env.TELEGRAM_POLL_ENABLED !== undefined
        ? process.env.TELEGRAM_POLL_ENABLED === "1" || process.env.TELEGRAM_POLL_ENABLED === "true"
        : Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()) && process.env.NODE_ENV !== "test",
    adminUsers: new Set(
      (process.env.ADMIN_USERS?.trim() || "owner,thomas")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
    adminEmails: new Set(
      (process.env.ADMIN_EMAILS || "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
    signupAllowlistEmails: new Set(
      (process.env.SIGNUP_ALLOWLIST_EMAILS || "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
    defaultPlanTier: normalizePlanTier(process.env.DEFAULT_PLAN_TIER),
    userTiers: (() => {
      const map: Record<string, PlanTier> = {};
      const raw = process.env.USER_TIERS?.trim() || "";
      for (const pair of raw.split(",")) {
        const [u, t] = pair.split(":").map((s) => s.trim());
        if (u && t) map[u] = normalizePlanTier(t);
      }
      return map;
    })(),
    maxActiveTabsPerUser: Math.max(1, Number(process.env.MAX_ACTIVE_TABS_PER_USER || 3)),
    resendApiKey: process.env.RESEND_API_KEY?.trim() || "",
    mailFrom: process.env.MAIL_FROM?.trim() || "",
    appBaseUrl: (process.env.APP_BASE_URL?.trim() || "https://kandl.one").replace(/\/+$/, ""),
    // Mandatory confirmation is the product default; only an explicit
    // EMAIL_VERIFICATION_REQUIRED=0/false disables the gate.
    emailVerificationRequired:
      process.env.EMAIL_VERIFICATION_REQUIRED !== "0" &&
      process.env.EMAIL_VERIFICATION_REQUIRED !== "false",
    publicWatchEnabled: process.env.PUBLIC_WATCH_ENABLED === "1",
    maxTotalWs: Math.max(10, Number(process.env.MAX_TOTAL_WS || 120)),
    maxAnonWs: Math.max(5, Number(process.env.MAX_ANON_WS || 80)),
    maxAnonWsPerIp: Math.max(1, Number(process.env.MAX_ANON_WS_PER_IP || 3)),
    anonMaxCandleBars: Math.max(50, Math.min(500, Number(process.env.ANON_MAX_CANDLE_BARS || 300))),
    maxDailyEgressMb: Math.max(0, Number(process.env.MAX_DAILY_EGRESS_MB ?? 5000)),
    trustCloudflareHeaders: process.env.TRUST_CLOUDFLARE === "1",
    trustFlyHeaders:
      process.env.TRUST_FLY_HEADERS !== undefined
        ? process.env.TRUST_FLY_HEADERS === "1"
        : Boolean(process.env.FLY_APP_NAME),
    // Club-members-only by default; only an explicit SIGNUP_MODE=open opens it.
    signupMode: process.env.SIGNUP_MODE?.trim().toLowerCase() === "open" ? "open" : "invite",
    inviteAdminToken: process.env.INVITE_ADMIN_TOKEN?.trim() || "",
  };
}
