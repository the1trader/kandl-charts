import { WebSocket } from "ws";

export interface SubscriberClient {
  ws: WebSocket;
  userId: string;
  tabId: string;
  deviceId: string;
  ip: string;
  isAnonymous: boolean;
  connectedAt: number;
  lastSeenAt: number;
  congestedSince: number | null;
  symbols: Set<string> | null;
  /**
   * Explicit `"SYMBOL:timeframe"` candle subscriptions (e.g. `"XAUUSD:15m"`).
   * `null` = legacy unfiltered client (receives all candle timeframes for its
   * subscribed symbols); non-null Set = strictly receives only active chart panes.
   */
  candleTopics: Set<string> | null;
  pending: Map<string, string>;
}

export type FeedSource = "exness-mt5" | "ctrader" | "simulated" | "disconnected";
export type PublicFeedStatus = "live" | "simulated" | "disconnected";

export function toPublicFeedStatus(source: FeedSource): PublicFeedStatus {
  if (source === "disconnected") return "disconnected";
  if (source === "simulated") return "simulated";
  return "live";
}

export const MAX_TABS_CLOSE_CODE = 4003;
export const MAX_TABS_CLOSE_REASON = "MAX_TABS_EXCEEDED";
export const REPLACED_CLOSE_CODE = 4004;
export const REPLACED_CLOSE_REASON = "SESSION_REPLACED";
export const CAPACITY_CLOSE_CODE = 4008;
export const CAPACITY_CLOSE_REASON = "SERVER_AT_CAPACITY";

export type FanoutPayload =
  | { type: "tick"; symbol: string; bid: number; ask: number; timestamp: number; seq?: number }
  | {
      type: "candle";
      symbol: string;
      timeframe: string;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      timestamp: number;
      seq?: number;
    }
  | { type: "status"; bridgeConnected: boolean; feedSource: PublicFeedStatus; seq?: number }
  | {
      type: "alert";
      symbol: string;
      price: number;
      target: number;
      direction: "above" | "below";
      label: string;
      sound?: string;
      timestamp: number;
      seq?: number;
    }
  | {
      type: "session_terminated";
      code: typeof MAX_TABS_CLOSE_REASON;
      maxTabs: number;
      message: string;
    }
  | {
      type: "server_at_capacity";
      code: typeof CAPACITY_CLOSE_REASON;
      retryAfterSec: number;
      activeViewers: number;
      maxViewers: number;
      message: string;
    };

export interface FanoutBusOptions {
  coalesceMs?: number;
  maxBufferedBytes?: number;
  maxCongestedMs?: number;
  onBytesSent?: (bytes: number) => void;
}

const DEFAULT_COALESCE_MS = 100;
const DEFAULT_MAX_BUFFERED_BYTES = 64 * 1024;
const DEFAULT_MAX_CONGESTED_MS = 10_000;
/** Defense-in-depth caps (server also caps subscribe lists): a single
 * connection must never grow hub memory without bound, whatever it asks for. */
export const MAX_INTEREST_SYMBOLS = 50;
export const MAX_PENDING_KEYS = 256;
/** Non-coalesced sends (alert/status) bypass the soft coalesce ceiling so
 * they are never delayed — but a consumer buffered past this hard multiple
 * is stalled/dead; drop it instead of buffering without bound (OOM guard
 * on the 256MB hub). */
export const HARD_BUFFERED_MULTIPLE = 4;

/**
 * Single-stream fan-out: one upstream feeds every connected device.
 * Tick/candle updates coalesce latest-only per client; slow clients are
 * held at a buffered-bytes ceiling (bounded memory); a reconnecting tab
 * replaces its stale socket; exceeding the session limit rejects only
 * the new connection; every broadcast carries a monotonic seq.
 * Alerts/status are never coalesced. Alert evaluation upstream still
 * runs on every raw tick.
 */
export class FanoutBus {
  private readonly clients = new Set<SubscriberClient>();
  private readonly coalesceMs: number;
  private readonly maxBufferedBytes: number;
  private readonly maxCongestedMs: number;
  private onBytesSent?: (bytes: number) => void;
  private flushTimer: NodeJS.Timeout | null = null;
  private seq = 0;

  constructor(options: FanoutBusOptions = {}) {
    this.coalesceMs = options.coalesceMs ?? DEFAULT_COALESCE_MS;
    this.maxBufferedBytes = options.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
    this.maxCongestedMs = options.maxCongestedMs ?? DEFAULT_MAX_CONGESTED_MS;
    this.onBytesSent = options.onBytesSent;
  }

  setBytesSentObserver(fn: (bytes: number) => void): void {
    this.onBytesSent = fn;
  }

  currentSeq(): number {
    return this.seq;
  }

  add(
    ws: WebSocket,
    userId: string,
    tabId = "",
    deviceId = "",
    meta?: { ip?: string; isAnonymous?: boolean },
  ): SubscriberClient {
    if (tabId) {
      for (const existing of [...this.clients]) {
        if (existing.userId === userId && existing.tabId === tabId && existing.ws !== ws) {
          this.clients.delete(existing);
          try {
            existing.ws.close(REPLACED_CLOSE_CODE, REPLACED_CLOSE_REASON);
          } catch {
            try {
              existing.ws.terminate();
            } catch {
              /* already closed */
            }
          }
        }
      }
    }
    const client: SubscriberClient = {
      ws,
      userId,
      tabId,
      deviceId,
      ip: meta?.ip ?? "",
      isAnonymous: Boolean(meta?.isAnonymous),
      connectedAt: Date.now(),
      lastSeenAt: Date.now(),
      congestedSince: null,
      symbols: null,
      candleTopics: null,
      pending: new Map(),
    };
    this.clients.add(client);
    return client;
  }

  remove(client: SubscriberClient): void {
    client.pending.clear();
    this.clients.delete(client);
  }

  touch(client: SubscriberClient): void {
    client.lastSeenAt = Date.now();
  }

  sweepStale(maxSilentMs: number, now = Date.now()): number {
    let reaped = 0;
    for (const client of [...this.clients]) {
      if (now - client.lastSeenAt <= maxSilentMs) continue;
      this.remove(client);
      reaped += 1;
      try {
        client.ws.terminate();
      } catch {
        /* already closed */
      }
    }
    return reaped;
  }

  getUserClients(userId: string): SubscriberClient[] {
    return [...this.clients].filter((c) => c.userId === userId);
  }

  getUserConnectionCount(userId: string): number {
    return this.getUserClients(userId).length;
  }

  countAnonymous(): number {
    let n = 0;
    for (const c of this.clients) {
      if (c.isAnonymous) n += 1;
    }
    return n;
  }

  countByIp(ip: string, anonymousOnly = false): number {
    if (!ip) return 0;
    let n = 0;
    for (const c of this.clients) {
      if (c.ip !== ip) continue;
      if (anonymousOnly && !c.isAnonymous) continue;
      n += 1;
    }
    return n;
  }

  /** Disconnect anonymous viewers when daily bandwidth circuit breaker trips. */
  shedAnonymous(reason = "DAILY_BANDWIDTH_PROTECT"): number {
    let dropped = 0;
    for (const c of [...this.clients]) {
      if (!c.isAnonymous) continue;
      this.remove(c);
      dropped += 1;
      try {
        c.ws.close(CAPACITY_CLOSE_CODE, reason);
      } catch {
        try {
          c.ws.terminate();
        } catch {
          /* already closed */
        }
      }
    }
    return dropped;
  }

  enforceMaxTabs(userId: string, maxTabs: number, newClient?: SubscriberClient): boolean {
    const userClients = this.getUserClients(userId);
    if (userClients.length <= maxTabs) return false;
    const target =
      newClient && userClients.includes(newClient)
        ? newClient
        : userClients.reduce((a, b) => (a.connectedAt >= b.connectedAt ? a : b));
    const payload = JSON.stringify({
      type: "session_terminated",
      code: MAX_TABS_CLOSE_REASON,
      maxTabs,
      message: `Maximum ${maxTabs} active sessions reached. Close a session on another device, then reconnect.`,
    });
    this.remove(target);
    try {
      if (target.ws.readyState === WebSocket.OPEN) target.ws.send(payload);
      target.ws.close(MAX_TABS_CLOSE_CODE, MAX_TABS_CLOSE_REASON);
    } catch {
      try {
        target.ws.terminate();
      } catch {
        /* already closed */
      }
    }
    return true;
  }

  setInterest(client: SubscriberClient, symbols: string[] | null): void {
    if (!symbols || symbols.length === 0) {
      client.symbols = null;
      return;
    }
    client.symbols = new Set(
      symbols.slice(0, MAX_INTEREST_SYMBOLS).map((s) => s.toUpperCase()),
    );
    for (const key of [...client.pending.keys()]) {
      const symbol = key.split(":")[1];
      if (symbol && !client.symbols.has(symbol)) client.pending.delete(key);
    }
  }

  /**
   * Restrict `type: "candle"` frames for `client` to active `"SYMBOL:timeframe"`
   * topics (preserving timeframe case: `"1m"` vs `"1M"`). Pass `null` to revert
   * to unfiltered mode; pass `[]` to mute candle frames while keeping ticks.
   */
  setCandleInterest(client: SubscriberClient, topics: string[] | null): void {
    if (topics === null) {
      client.candleTopics = null;
      return;
    }
    const normalized = new Set<string>();
    for (const raw of topics) {
      const idx = raw.indexOf(":");
      if (idx <= 0 || idx >= raw.length - 1) continue;
      const sym = raw.slice(0, idx).trim().toUpperCase();
      const tf = raw.slice(idx + 1).trim();
      if (sym && tf) normalized.add(`${sym}:${tf}`);
    }
    client.candleTopics = new Set([...normalized].slice(0, MAX_PENDING_KEYS));
    for (const key of [...client.pending.keys()]) {
      if (!key.startsWith("candle:")) continue;
      const topic = key.slice("candle:".length);
      if (!normalized.has(topic)) client.pending.delete(key);
    }
  }

  private coalesceKey(payload: FanoutPayload): string | null {
    if (payload.type === "tick") return `tick:${payload.symbol.toUpperCase()}`;
    if (payload.type === "candle") return `candle:${payload.symbol.toUpperCase()}:${payload.timeframe}`;
    return null;
  }

  private sendRaw(client: SubscriberClient, raw: string): void {
    if ((client.ws.bufferedAmount ?? 0) > this.maxBufferedBytes * HARD_BUFFERED_MULTIPLE) {
      this.remove(client);
      try {
        client.ws.terminate();
      } catch {
        /* already closed */
      }
      return;
    }
    try {
      client.ws.send(raw);
      this.onBytesSent?.(Buffer.byteLength(raw, "utf8"));
    } catch {
      this.remove(client);
    }
  }

  broadcast(payload: FanoutPayload): void {
    if (this.clients.size === 0) return;
    const symbol = "symbol" in payload ? payload.symbol.toUpperCase() : null;
    const candleTopic =
      payload.type === "candle" && symbol ? `${symbol}:${payload.timeframe}` : null;
    const key = this.coalesceMs > 0 ? this.coalesceKey(payload) : null;
    // Lazy-serialize: skip JSON.stringify and seq bump completely when no
    // connected client subscribes to this symbol / candle timeframe.
    let raw: string | null = null;
    let matched = false;
    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (symbol && client.symbols && !client.symbols.has(symbol)) continue;
      if (candleTopic && client.candleTopics && !client.candleTopics.has(candleTopic)) continue;
      if (raw === null) {
        this.seq += 1;
        raw = JSON.stringify({ ...payload, seq: this.seq });
      }
      matched = true;
      if (key) {
        if (!client.pending.has(key) && client.pending.size >= MAX_PENDING_KEYS) {
          const oldest = client.pending.keys().next().value;
          if (oldest !== undefined) client.pending.delete(oldest);
        }
        client.pending.set(key, raw);
      } else this.sendRaw(client, raw);
    }
    if (key && matched) this.scheduleFlush();
  }

  broadcastCandle(candle: Extract<FanoutPayload, { type: "candle" }>): void {
    this.broadcast(candle);
  }

  sendToUser(userId: string, payload: FanoutPayload): void {
    if (this.clients.size === 0) return;
    this.seq += 1;
    const raw = JSON.stringify({ ...payload, seq: this.seq });
    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (client.userId !== userId) continue;
      this.sendRaw(client, raw);
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushPending();
    }, this.coalesceMs);
    this.flushTimer.unref?.();
  }

  flushPending(): void {
    let held = false;
    const now = Date.now();
    for (const client of [...this.clients]) {
      if (client.pending.size === 0) continue;
      if (client.ws.readyState !== WebSocket.OPEN) {
        client.pending.clear();
        continue;
      }
      if ((client.ws.bufferedAmount ?? 0) > this.maxBufferedBytes) {
        if (client.congestedSince == null) {
          client.congestedSince = now;
        } else if (now - client.congestedSince >= this.maxCongestedMs) {
          // Slow/stalled consumer held above ceiling too long: drop to protect server RAM.
          this.remove(client);
          try {
            client.ws.terminate();
          } catch {
            /* already closed */
          }
          continue;
        }
        held = true;
        continue;
      }
      client.congestedSince = null;
      const queued = [...client.pending.values()];
      client.pending.clear();
      for (const raw of queued) this.sendRaw(client, raw);
    }
    if (held) this.scheduleFlush();
  }

  dispose(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }

  count(): number {
    return this.clients.size;
  }

  /** Unique signed-in userIds with a live socket (anonymous excluded). */
  countOnlineUsers(): number {
    const users = new Set<string>();
    for (const c of this.clients) {
      if (!c.isAnonymous) users.add(c.userId);
    }
    return users.size;
  }
}
