import type {
  CandleRequest,
  ConnectionState,
  MarketDataSource,
  MarketEvent,
  OpenChartsAdapter,
  Quote,
  StorageDriver,
  Unsubscribe,
} from "./types.ts";
import { playAlertSound } from "../lib/alertSounds.ts";
import { safeSession, safeStorage } from "../lib/safe-storage.ts";
import { getRefreshToken, refreshSessionTokens } from "../auth/sessionTokens.ts";
import type { Candle, Symbol } from "../services/schemas.ts";
import { toast } from "../services/toast.ts";

export interface HubFeedStatus {
  bridgeConnected: boolean;
  feedSource: "live" | "exness-mt5" | "ctrader" | "simulated" | "disconnected";
  sessionAlignment?: "ny_close" | "utc";
}

export interface SessionTerminatedInfo {
  code: string;
  maxTabs: number;
  message: string;
}

export interface CapacityQueueInfo {
  code: string;
  retryAfterSec: number;
  activeViewers: number;
  maxViewers: number;
  message: string;
}

export interface HubPlanResponse {
  userId: string;
  tier: "free" | "pro" | "premium";
  limits: {
    tier: "free" | "pro" | "premium";
    label: string;
    maxActiveTabs: number;
    alertsPerDay: number;
    maxActiveAlerts: number;
    telegramNotificationsPerDay: number;
    alertCooldownSec: number;
    maxBuiltInIndicators: number | null;
    maxCustomIndicators: number | null;
    maxTotalIndicators: number | null;
    /** Template quota. Optional: old hubs send only maxLayoutSyncs. */
    maxTemplates?: number;
    /** Layout quota (free 2 / pro 5 / premium 7). Absent on old hubs. */
    maxLayouts?: number;
    /** @deprecated Old hub name for maxTemplates; read as alias. */
    maxLayoutSyncs?: number;
    replayMaxBars: number;
    unlimitedDrawings: true;
  };
  usage: {
    alertsToday: number;
    activeAlerts?: number;
    telegramToday?: number;
    activeTabs: number;
  };
}

export const SESSION_TERMINATED_EVENT = "kandl-session-terminated";
let lastSessionTerminated: SessionTerminatedInfo | null = null;
const sessionTermListeners = new Set<(info: SessionTerminatedInfo | null) => void>();

export function getSessionTerminated(): SessionTerminatedInfo | null {
  return lastSessionTerminated;
}

function setSessionTerminated(info: SessionTerminatedInfo | null): void {
  lastSessionTerminated = info;
  for (const cb of [...sessionTermListeners]) {
    try {
      cb(info);
    } catch {
      /* ignore */
    }
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SESSION_TERMINATED_EVENT, { detail: info }));
  }
}

export function subscribeSessionTerminated(
  cb: (info: SessionTerminatedInfo | null) => void,
): Unsubscribe {
  sessionTermListeners.add(cb);
  return () => {
    sessionTermListeners.delete(cb);
  };
}

export const CAPACITY_QUEUE_EVENT = "kandl-capacity-queue";
let lastCapacityQueue: CapacityQueueInfo | null = null;
const capacityQueueListeners = new Set<(info: CapacityQueueInfo | null) => void>();

export function getCapacityQueue(): CapacityQueueInfo | null {
  return lastCapacityQueue;
}

function setCapacityQueue(info: CapacityQueueInfo | null): void {
  lastCapacityQueue = info;
  for (const cb of [...capacityQueueListeners]) {
    try {
      cb(info);
    } catch {
      /* ignore */
    }
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CAPACITY_QUEUE_EVENT, { detail: info }));
  }
}

export function subscribeCapacityQueue(
  cb: (info: CapacityQueueInfo | null) => void,
): Unsubscribe {
  capacityQueueListeners.add(cb);
  return () => {
    capacityQueueListeners.delete(cb);
  };
}

export interface PriceAlertItem {
  id: string;
  userId: string;
  symbol: string;
  condition: "above" | "below" | "cross";
  targetPrice: number;
  note: string;
  enabled: boolean;
  oneShot: boolean;
  sound?: string;
  telegramEnabled?: boolean;
  lastFiredAt: number;
  createdAt: number;
}

export interface AlertLogItem {
  id: string;
  userId: string;
  source: "drawing" | "price_alert";
  symbol: string;
  price: number;
  target: number;
  direction: "above" | "below";
  label: string;
  timestamp: number;
}

export const ALERTS_CHANGED_EVENT = "kandl-alerts-changed";

export function notifyAlertsChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(ALERTS_CHANGED_EVENT));
  }
}

const statusListeners = new Set<(status: HubFeedStatus) => void>();
let currentFeedStatus: HubFeedStatus = {
  bridgeConnected: false,
  feedSource: "disconnected",
};

function setFeedStatus(next: HubFeedStatus): void {
  currentFeedStatus = next;
  for (const cb of [...statusListeners]) {
    try {
      cb(next);
    } catch {
      /* ignore */
    }
  }
}

export function getHubFeedStatus(): HubFeedStatus {
  return currentFeedStatus;
}

export function subscribeHubFeedStatus(cb: (status: HubFeedStatus) => void): Unsubscribe {
  statusListeners.add(cb);
  return () => {
    statusListeners.delete(cb);
  };
}

export function getHubBaseUrl(): string {
  // ?hub=<url> once (e.g. preview frontend -> hub on your own machine):
  // stored, then stripped from the URL like the access token.
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    const qHub = params.get("hub")?.trim();
    if (qHub) {
      safeStorage.setItem("kandl_hub_url", qHub.replace(/\/+$/, ""));
      params.delete("hub");
      const qs = params.toString();
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`,
      );
      return qHub.replace(/\/+$/, "");
    }
    const stored = safeStorage.getItem("kandl_hub_url")?.trim();
    if (stored) return stored.replace(/\/+$/, "");
  }
  const configured = import.meta.env.VITE_HUB_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  return "";
}

export class HubAuthError extends Error {
  readonly status = 401;
  constructor(message = "Unauthorized") {
    super(message);
    this.name = "HubAuthError";
  }
}

export function getHubAccessToken(): string {
  return getAccessToken();
}

export function setHubAccessToken(token: string): void {
  const clean = token.trim();
  if (clean) {
    safeStorage.setItem("kandl_access_token", clean);
  } else {
    safeStorage.removeItem("kandl_access_token");
  }
}

function getAccessToken(): string {
  // Per-person token only. Never bake a token into the bundle (VITE_* env
  // ships to every visitor): each device opens its personal link once
  // (?token=...), the token is stored, and stripped from the URL so it
  // does not leak through screenshots, history, or shared links.
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    const qTok = params.get("token")?.trim();
    if (qTok) {
      safeStorage.setItem("kandl_access_token", qTok);
      params.delete("token");
      const qs = params.toString();
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`,
      );
      return qTok;
    }
  }
  return safeStorage.getItem("kandl_access_token") ?? "";
}

/** Owner token first, else signed-up account session (auth/authStore.ts). */
function getHubCredential(): string {
  return getAccessToken() || (safeStorage.getItem("kandl_session_token")?.trim() ?? "");
}

function persistentId(storage: typeof safeStorage, key: string): string {
  const existing = storage.getItem(key);
  if (existing) return existing;
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `id_${Math.random().toString(36).slice(2)}`;
  storage.setItem(key, id);
  return id;
}

function buildHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const token = getHubCredential();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

// Device id survives reloads (localStorage); tab id survives a reload of
// the same tab (sessionStorage) so the hub replaces the stale socket
// instead of counting one physical tab as two sessions.
const DEVICE_ID = persistentId(safeStorage, "kandl_device_id");
const TAB_ID = persistentId(safeSession, "kandl_tab_id");

async function fetchWsTicket(): Promise<string | null> {
  const token = getHubCredential();
  if (!token) return null;
  try {
    const res = await hubFetch<{ ticket: string; expiresAt: number }>("/api/auth/ws-ticket", {
      method: "POST",
    });
    return res.ticket || null;
  } catch {
    return null;
  }
}

function buildWsUrl(ticket?: string | null): string {
  const base = getHubBaseUrl();
  const params = new URLSearchParams();
  if (ticket) {
    params.set("ticket", ticket);
  }
  params.set("tabId", TAB_ID);
  params.set("deviceId", DEVICE_ID);
  const qs = `?${params.toString()}`;
  if (base) {
    const u = new URL(base);
    const proto = u.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${u.host}/ws/market${qs}`;
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/ws/market${qs}`;
}

async function hubFetch<T>(path: string, init?: RequestInit, retried = false): Promise<T> {
  const base = getHubBaseUrl();
  const sentCredential = getHubCredential();
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: buildHeaders(init?.headers as Record<string, string> | undefined),
  });
  // Access token expired (45m) while the tab lived on: silent refresh
  // and retry exactly once. Owner access tokens never refresh — only
  // account sessions with a refresh token take this path. This covers
  // WS-ticket minting too, so reconnects survive access expiry.
  if (
    res.status === 401 &&
    !retried &&
    sentCredential.startsWith("ks1_") &&
    getRefreshToken() &&
    (await refreshSessionTokens(sentCredential))
  ) {
    return hubFetch<T>(path, init, true);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null) as { error?: string } | null;
    const message = body?.error || `Hub HTTP ${res.status}`;
    if (res.status === 401) {
      throw new HubAuthError(message);
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export interface HubSymbolSearchItem {
  id: string;
  name: string;
  displayName: string;
  category: string;
  description?: string;
  subscribed: boolean;
}

export const kandlSymbolsApi = {
  search: (query: string, limit = 50) => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    params.set("limit", String(limit));
    return hubFetch<HubSymbolSearchItem[]>(`/api/symbols/search?${params.toString()}`);
  },
  subscribe: (symbol: string, timeframe?: string) =>
    hubFetch<Symbol>("/api/symbols/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbol, timeframe }),
    }),
};

export const kandlAlertsApi = {
  list: () => hubFetch<PriceAlertItem[]>("/api/alerts"),
  history: (limit = 100) => hubFetch<AlertLogItem[]>(`/api/alerts/history?limit=${limit}`),
  create: async (input: {
    symbol: string;
    condition: "above" | "below" | "cross";
    targetPrice: number;
    note?: string;
    oneShot?: boolean;
    sound?: string;
    telegramEnabled?: boolean;
  }) => {
    const created = await hubFetch<PriceAlertItem>("/api/alerts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    notifyAlertsChanged();
    return created;
  },
  update: async (
    id: string,
    patch: Partial<{
      condition: "above" | "below" | "cross";
      targetPrice: number;
      note: string;
      enabled: boolean;
      oneShot: boolean;
      sound: string;
      telegramEnabled: boolean;
    }>,
  ) => {
    const updated = await hubFetch<PriceAlertItem>(`/api/alerts/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    notifyAlertsChanged();
    return updated;
  },
  remove: async (id: string) => {
    const res = await hubFetch<{ ok: boolean }>(`/api/alerts/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    notifyAlertsChanged();
    return res;
  },
  sendTest: () =>
    hubFetch<{ ok: boolean; error?: string }>("/api/alerts/test", {
      method: "POST",
    }),
  health: () =>
    hubFetch<{
      ok: boolean;
      brand: string;
      feedSource: HubFeedStatus["feedSource"];
      bridgeConnected: boolean;
      lastTickAt: number | null;
      subscribers: number;
      telegramConfigured: boolean;
      telegramBotUsername?: string;
    }>("/api/health"),
  telegramStatus: () =>
    hubFetch<TelegramUserStatus>("/api/telegram/status"),
  createTelegramLink: (handle?: string) =>
    hubFetch<TelegramLinkChallengeItem>("/api/telegram/link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle: handle ?? "" }),
    }),
  unlinkTelegram: () =>
    hubFetch<{ ok: boolean; unlinked: boolean }>("/api/telegram/link", {
      method: "DELETE",
    }),
  cancelPendingTelegramLink: () =>
    hubFetch<TelegramUserStatus>("/api/telegram/link/pending", {
      method: "DELETE",
    }),
  updateTelegramPrefs: (patch: { alertsEnabled?: boolean; broadcastOptIn?: boolean }) =>
    hubFetch<TelegramUserStatus>("/api/telegram/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }),
  sendBroadcast: (input: {
    message: string;
    targetTier?: "all" | "free" | "pro" | "premium";
    dryRun?: boolean;
  }) =>
    hubFetch<TelegramBroadcastResult>("/api/admin/telegram/broadcast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  broadcastHistory: () =>
    hubFetch<{
      stats: {
        totalReachable: number;
        verifiedLinked: number;
        byTier: Record<"free" | "pro" | "premium", number>;
      };
      history: TelegramBroadcastLogItem[];
    }>("/api/admin/telegram/broadcasts"),
};

export interface TelegramUserStatus {
  userId?: string;
  botConfigured: boolean;
  botUsername: string;
  linked: boolean;
  verified: boolean;
  verifiedAt?: number | null;
  usingOwnerFallback: boolean;
  tgUsername: string;
  tgFirstName: string;
  tgChatId: string;
  expectedHandle: string;
  alertsEnabled: boolean;
  broadcastOptIn: boolean;
  pendingChallenge?: TelegramLinkChallengeItem | null;
  isAdmin: boolean;
  subscriberStats?: {
    totalReachable: number;
    verifiedLinked: number;
    byTier: Record<"free" | "pro" | "premium", number>;
  };
}

export interface TelegramLinkChallengeItem {
  code: string;
  deepLink: string;
  botUsername: string;
  expectedHandle: string;
  expiresAt: number;
}

export interface TelegramBroadcastResult {
  ok: boolean;
  dryRun?: boolean;
  id?: string;
  targetTier: "all" | "free" | "pro" | "premium";
  totalTargets: number;
  sentCount: number;
  failedCount: number;
  error?: string;
}

export interface TelegramBroadcastLogItem {
  id: string;
  senderUserId: string;
  targetTier: "all" | "free" | "pro" | "premium";
  message: string;
  totalTargets: number;
  sentCount: number;
  failedCount: number;
  createdAt: number;
}

export const kandlPlanApi = {
  get: () => hubFetch<HubPlanResponse>("/api/plan"),
};

export function createKandlHubAdapter(): OpenChartsAdapter {
  const handlers = new Set<(event: MarketEvent) => void>();
  const stateListeners = new Set<(state: ConnectionState) => void>();

  let socket: WebSocket | null = null;
  let state: ConnectionState = "disconnected";
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let closedByUs = false;
  let cutOffForMaxTabs = false;
  let queuedRetryAfterSec: number | null = null;
  let openGeneration = 0;
  let symbolInterest: string[] | null = null;
  let candleInterest: string[] | null = null;
  let subscribeTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSentSubscribeJson = "";

  const flushSubscriptionNow = () => {
    if (subscribeTimer) {
      clearTimeout(subscribeTimer);
      subscribeTimer = null;
    }
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    if (symbolInterest === null && candleInterest === null) return;
    const payload: Record<string, unknown> = { type: "subscribe" };
    if (symbolInterest !== null) payload.symbols = symbolInterest;
    if (candleInterest !== null) payload.candles = candleInterest;
    const raw = JSON.stringify(payload);
    if (raw === lastSentSubscribeJson) return;
    lastSentSubscribeJson = raw;
    try {
      socket.send(raw);
    } catch {
      /* socket closing */
    }
  };

  // Micro-debounce subscription updates (120ms) so rapid timeframe clicking
  // or split-screen layout mounts coalesce into 1 WS frame and never trip the
  // Hub's 15-msg/10s WebSocket rate limiter.
  const scheduleSubscription = () => {
    if (subscribeTimer) return;
    subscribeTimer = setTimeout(flushSubscriptionNow, 120);
  };

  const setState = (next: ConnectionState) => {
    if (state === next) return;
    state = next;
    for (const cb of [...stateListeners]) {
      try {
        cb(next);
      } catch {
        /* ignore */
      }
    }
  };

  const emit = (event: MarketEvent) => {
    for (const handler of [...handlers]) {
      try {
        handler(event);
      } catch {
        /* ignore */
      }
    }
  };

  // Login/logout changes identity: drop the socket (or exit capacity queue) so it
  // immediately reconnects with the new credential/priority.
  const triggerReconnect = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (socket) {
      const ws = socket;
      socket = null;
      try { ws.close(); } catch { /* ignore */ }
    }
    reconnectAttempt = 0;
    queuedRetryAfterSec = null;
    setCapacityQueue(null);
    if (!closedByUs) {
      void open();
    }
  };

  if (typeof window !== "undefined") {
    window.addEventListener("kandl-auth-changed", triggerReconnect);
    window.addEventListener("online", () => {
      if (!closedByUs && !cutOffForMaxTabs && state !== "connected") {
        triggerReconnect();
      }
    });
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (
          document.visibilityState === "visible" &&
          !closedByUs &&
          !cutOffForMaxTabs &&
          (!socket || socket.readyState !== WebSocket.OPEN)
        ) {
          triggerReconnect();
        }
      });
    }
  }

  const open = async () => {
    if (socket) return;
    closedByUs = false;
    cutOffForMaxTabs = false;
    queuedRetryAfterSec = null;
    setSessionTerminated(null);
    setState(reconnectAttempt === 0 ? "connecting" : "reconnecting");

    const gen = ++openGeneration;
    const ticket = await fetchWsTicket();
    // Guard against disconnect() or another open() racing while fetching ticket
    if (closedByUs || gen !== openGeneration || socket) return;

    const ws = new WebSocket(buildWsUrl(ticket));
    socket = ws;

    ws.onopen = () => {
      reconnectAttempt = 0;
      queuedRetryAfterSec = null;
      setCapacityQueue(null);
      setState("connected");
      lastSentSubscribeJson = "";
      flushSubscriptionNow();
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "ping" }));
        }
      }, 20_000);
    };

    ws.onmessage = (msg) => {
      try {
        const data = JSON.parse(String(msg.data)) as Record<string, unknown>;
        const type = String(data.type || "");
        if (type === "snapshot") {
          setFeedStatus({
            bridgeConnected: Boolean(data.bridgeConnected),
            feedSource: (data.feedSource as HubFeedStatus["feedSource"]) ?? "disconnected",
            sessionAlignment:
              data.sessionAlignment === "ny_close" || data.sessionAlignment === "utc"
                ? data.sessionAlignment
                : currentFeedStatus.sessionAlignment,
          });
          const quotes = Array.isArray(data.quotes) ? data.quotes : [];
          for (const q of quotes as Array<Record<string, unknown>>) {
            emit({
              type: "tick",
              symbol: String(q.symbol),
              bid: Number(q.bid),
              ask: Number(q.ask),
              timestamp: Number(q.timestamp || Date.now()),
            });
          }
          const candles = Array.isArray(data.candles) ? data.candles : [];
          for (const c of candles as Array<Record<string, unknown>>) {
            emit({
              type: "candle",
              symbol: String(c.symbol),
              timeframe: String(c.timeframe),
              open: Number(c.open),
              high: Number(c.high),
              low: Number(c.low),
              close: Number(c.close),
              volume: Number(c.volume ?? 0),
              timestamp: Number(c.time), // epoch seconds, like live candle events
            });
          }
        } else if (type === "tick") {
          emit({
            type: "tick",
            symbol: String(data.symbol),
            bid: Number(data.bid),
            ask: Number(data.ask),
            timestamp: Number(data.timestamp || Date.now()),
          });
        } else if (type === "candle") {
          emit({
            type: "candle",
            symbol: String(data.symbol),
            timeframe: String(data.timeframe),
            open: Number(data.open),
            high: Number(data.high),
            low: Number(data.low),
            close: Number(data.close),
            volume: Number(data.volume ?? 0),
            timestamp: Number(data.timestamp),
          });
        } else if (type === "status") {
          setFeedStatus({
            bridgeConnected: Boolean(data.bridgeConnected),
            feedSource: (data.feedSource as HubFeedStatus["feedSource"]) ?? "disconnected",
            sessionAlignment: currentFeedStatus.sessionAlignment,
          });
        } else if (type === "server_at_capacity") {
          const retrySec = Math.max(5, Number(data.retryAfterSec || 15));
          queuedRetryAfterSec = retrySec;
          setCapacityQueue({
            code: String(data.code || "SERVER_AT_CAPACITY"),
            retryAfterSec: retrySec,
            activeViewers: Number(data.activeViewers || 0),
            maxViewers: Number(data.maxViewers || 0),
            message: String(
              data.message ||
                "Live viewer queue is full. Retrying automatically — or sign up free for priority access.",
            ),
          });
        } else if (type === "session_terminated") {
          cutOffForMaxTabs = true;
          const info: SessionTerminatedInfo = {
            code: String(data.code || "MAX_TABS_EXCEEDED"),
            maxTabs: Number(data.maxTabs || 3),
            message: String(
              data.message ||
                "Maximum active sessions reached. Close a session on another device, then reconnect.",
            ),
          };
          setSessionTerminated(info);
          toast.error("Session disconnected", info.message);
        } else if (type === "alert") {
          const sym = String(data.symbol || "");
          const dir = data.direction === "above" ? "above" : "below";
          const label = String(data.label || data.target || "");
          const sound = typeof data.sound === "string" ? data.sound : undefined;
          playAlertSound(sound);
          toast.info(`Alert · ${sym}`, `Crossed ${dir}: ${label}`);
          notifyAlertsChanged();
        }
      } catch {
        /* ignore malformed frame */
      }
    };

    ws.onclose = (ev) => {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      socket = null;
      if (ev.code === 4004) {
        // A newer socket for this same tab took over; stay disconnected.
        setState("disconnected");
        return;
      }
      if (ev.code === 4003 || cutOffForMaxTabs) {
        cutOffForMaxTabs = true;
        if (!lastSessionTerminated) {
          setSessionTerminated({
            code: "MAX_TABS_EXCEEDED",
            maxTabs: 3,
            message:
              "Maximum 3 active tabs exceeded. Close extra tabs and click Reconnect.",
          });
        }
        setState("disconnected");
        return;
      }
      if (ev.code === 4008 || queuedRetryAfterSec != null) {
        const retrySec = queuedRetryAfterSec ?? 15;
        if (!lastCapacityQueue) {
          setCapacityQueue({
            code: "SERVER_AT_CAPACITY",
            retryAfterSec: retrySec,
            activeViewers: 0,
            maxViewers: 0,
            message:
              "Live viewer queue is full. Retrying automatically — or sign up free for priority access.",
          });
        }
        setState("reconnecting");
        const jitteredMs = Math.round(retrySec * 1000 * (0.85 + Math.random() * 0.35));
        reconnectTimer = setTimeout(() => void open(), jitteredMs);
        return;
      }
      if (closedByUs) {
        setState("disconnected");
        return;
      }
      setState("reconnecting");
      // Full jittered exponential backoff prevents thundering-herd reconnect spikes on Hub restart
      const baseDelay = Math.min(15_000, 1_000 * 2 ** reconnectAttempt);
      const jitteredDelay = Math.round(baseDelay * (0.5 + Math.random() * 0.5));
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(() => void open(), jitteredDelay);
    };

    ws.onerror = () => {
      /* onclose handles reconnect */
    };
  };

  const marketData: MarketDataSource = {
    getSymbols: () => hubFetch<Symbol[]>("/api/symbols"),

    getCandles: (req: CandleRequest): Promise<Candle[]> => {
      const params = new URLSearchParams({
        symbol: req.symbol,
        timeframe: req.timeframe,
      });
      if (req.limit != null) params.set("limit", String(req.limit));
      if (req.fromMs != null) params.set("fromMs", String(req.fromMs));
      if (req.toMs != null) params.set("toMs", String(req.toMs));
      return hubFetch<Candle[]>(`/api/candles?${params.toString()}`);
    },

    getQuote: (symbol: string) =>
      hubFetch<Quote | null>(`/api/quote?symbol=${encodeURIComponent(symbol)}`),

    subscribe: (handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },

    connect: () => {
      void open();
    },

    disconnect: () => {
      closedByUs = true;
      openGeneration += 1;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      if (subscribeTimer) clearTimeout(subscribeTimer);
      subscribeTimer = null;
      lastSentSubscribeJson = "";
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = null;
      socket?.close();
      socket = null;
      setCapacityQueue(null);
      setState("disconnected");
    },

    getConnectionState: () => state,

    onConnectionChange: (listener) => {
      stateListeners.add(listener);
      listener(state);
      return () => stateListeners.delete(listener);
    },

    setSymbolInterest: (symbols: string[]) => {
      symbolInterest = symbols;
      scheduleSubscription();
    },

    setCandleInterest: (topics: string[]) => {
      candleInterest = topics;
      scheduleSubscription();
    },

    getHealth: async () => {
      try {
        const h = await hubFetch<Record<string, unknown> & {
          feedSource?: HubFeedStatus["feedSource"];
          bridgeConnected?: boolean;
          sessionAlignment?: "ny_close" | "utc";
        }>("/api/health");
        if (h.feedSource) {
          setFeedStatus({
            bridgeConnected: Boolean(h.bridgeConnected),
            feedSource: h.feedSource,
            sessionAlignment:
              h.sessionAlignment === "ny_close" || h.sessionAlignment === "utc"
                ? h.sessionAlignment
                : currentFeedStatus.sessionAlignment,
          });
        }
        return h;
      } catch {
        return { adapter: { status: "unavailable", reason: "Hub unreachable" } };
      }
    },
  };

  const storage: StorageDriver = {
    get: async (key: string) => {
      try {
        const res = await hubFetch<{ key: string; value: string | null }>(
          `/api/storage/${encodeURIComponent(key)}`,
        );
        return res.value ?? null;
      } catch (err) {
        // Hard-gated: anonymous visitors never inherit another user's cached drawings/templates
        if (err instanceof HubAuthError) return null;
        return null;
      }
    },

    set: async (key: string, value: string) => {
      try {
        await hubFetch(`/api/storage/${encodeURIComponent(key)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ value }),
        });
      } catch (err) {
        if (err instanceof HubAuthError) {
          // Server-enforced hard gate: never persist drawings/templates locally when unauthenticated
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("kandl:require-auth", {
                detail: { label: "Sign up to save drawings and chart changes", mode: "signup" },
              }),
            );
          }
          throw err;
        }
        throw err;
      }
    },

    remove: async (key: string) => {
      try {
        await hubFetch(`/api/storage/${encodeURIComponent(key)}`, {
          method: "DELETE",
        });
      } catch {
        /* ignore */
      }
    },
  };

  return {
    name: "kandl-hub",
    marketData,
    storage,
  };
}
