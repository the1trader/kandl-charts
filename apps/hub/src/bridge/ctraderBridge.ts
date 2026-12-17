import { WebSocket } from "ws";
import type { Timeframe } from "../services/barAggregator.ts";
import type { StoredCandle } from "../store/sqliteStore.ts";
import type { FileBridgeStatus, FileBridgeSymbolMeta } from "./fileBridge.ts";

/**
 * Official Spotware cTrader Open API ProtoOAPayloadType enum values
 * (verified against spotware/openapi-proto-messages OpenApiModelMessages.proto).
 */
export const CTRADER_PAYLOAD = {
  HEARTBEAT_EVENT: 51,
  APPLICATION_AUTH_REQ: 2100,
  APPLICATION_AUTH_RES: 2101,
  ACCOUNT_AUTH_REQ: 2102,
  ACCOUNT_AUTH_RES: 2103,
  SYMBOLS_LIST_REQ: 2114,
  SYMBOLS_LIST_RES: 2115,
  SYMBOL_BY_ID_REQ: 2116,
  SYMBOL_BY_ID_RES: 2117,
  SUBSCRIBE_SPOTS_REQ: 2127,
  SUBSCRIBE_SPOTS_RES: 2128,
  UNSUBSCRIBE_SPOTS_REQ: 2129,
  UNSUBSCRIBE_SPOTS_RES: 2130,
  SPOT_EVENT: 2131,
  GET_TRENDBARS_REQ: 2137,
  GET_TRENDBARS_RES: 2138,
  ERROR_RES: 2142,
  GET_ACCOUNTS_BY_ACCESS_TOKEN_REQ: 2149,
  GET_ACCOUNTS_BY_ACCESS_TOKEN_RES: 2150,
  REFRESH_TOKEN_REQ: 2173,
  REFRESH_TOKEN_RES: 2174,
} as const;

/** Official Spotware ProtoOATrendbarPeriod enum values. */
export const CTRADER_PERIOD: Record<Timeframe, number> = {
  "1m": 1,
  "5m": 5,
  "15m": 7,
  "30m": 8,
  "1h": 9,
  "4h": 10,
  "1d": 12,
  "1w": 13,
};

const PERIOD_TO_TF = new Map<number, Timeframe>(
  (Object.entries(CTRADER_PERIOD) as Array<[Timeframe, number]>).map(([tf, period]) => [period, tf]),
);

const INITIAL_LOOKBACK_MS: Record<Timeframe, number> = {
  "1m": 2 * 86_400_000, // 2 days (~2,880 bars -> capped by count)
  "5m": 10 * 86_400_000,
  "15m": 25 * 86_400_000,
  "30m": 45 * 86_400_000,
  "1h": 60 * 86_400_000, // ~1,000+ trading hours -> feeds NY-close 4h & 1d resampler cleanly
  "4h": 180 * 86_400_000,
  "1d": 365 * 86_400_000,
  "1w": 5 * 365 * 86_400_000,
};

const PRICE_SCALE = 100_000;
const HEARTBEAT_INTERVAL_MS = 25_000;
const HISTORY_PACE_MS = 260; // ~3.8 req/sec (comfortably below Spotware's 5 req/sec historical limit)

export interface CTraderConfig {
  env: "demo" | "live";
  clientId: string;
  clientSecret: string;
  accessToken: string;
  refreshToken: string;
  accountId?: number;
  wsUrl?: string;
}

export interface CTraderBridgeCallbacks {
  onHello: (info: FileBridgeStatus) => void;
  onDisconnect: () => void;
  onTick: (tick: { symbol: string; bid: number; ask: number; timestamp: number }) => void;
  onBars: (symbol: string, tf: Timeframe, bars: StoredCandle[]) => void;
  onTokenRefreshed?: (tokens: { accessToken: string; refreshToken: string }) => void;
}

interface ResolvedSymbol {
  canonical: string;
  symbolId: number;
  brokerSymbol: string;
  digits: number;
  tickSize: number;
  contractSize: number;
}

interface PendingHistoryJob {
  symbol: string;
  tf: Timeframe;
  count: number;
  toSec: number;
}

function normalizeSymbolKey(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function roundPrice(value: number, digits: number): number {
  const factor = Math.pow(10, Math.min(8, Math.max(0, digits)));
  return Math.round(value * factor) / factor;
}

export function resolveCTraderSymbol(
  canonical: string,
  catalog: ReadonlyArray<{ symbolId: number; symbolName?: string; enabled?: boolean }>,
): { symbolId: number; symbolName: string } | null {
  const target = normalizeSymbolKey(canonical);
  let bestPrefix: { symbolId: number; symbolName: string; len: number } | null = null;

  for (const item of catalog) {
    if (item.enabled === false || !item.symbolName) continue;
    const norm = normalizeSymbolKey(item.symbolName);
    if (norm === target) {
      return { symbolId: Number(item.symbolId), symbolName: item.symbolName };
    }
    if (norm.startsWith(target)) {
      const rest = norm.slice(target.length);
      if (rest.startsWith("USDT") || rest.startsWith("USDC") || rest.startsWith("BTC")) continue;
      if (!bestPrefix || norm.length < bestPrefix.len) {
        bestPrefix = { symbolId: Number(item.symbolId), symbolName: item.symbolName, len: norm.length };
      }
    }
  }
  return bestPrefix ? { symbolId: bestPrefix.symbolId, symbolName: bestPrefix.symbolName } : null;
}

export function decodeCTraderTrendbars(
  rawBars: ReadonlyArray<{
    low?: number | string;
    deltaOpen?: number | string;
    deltaHigh?: number | string;
    deltaClose?: number | string;
    volume?: number | string;
    utcTimestampInMinutes?: number | string;
  }>,
  digits = 5,
): StoredCandle[] {
  const out: StoredCandle[] = [];
  for (const tb of rawBars) {
    const mins = Number(tb.utcTimestampInMinutes);
    const lowRaw = Number(tb.low);
    if (!Number.isFinite(mins) || mins <= 0 || !Number.isFinite(lowRaw)) continue;
    const dOpen = Number(tb.deltaOpen ?? 0);
    const dHigh = Number(tb.deltaHigh ?? 0);
    const dClose = Number(tb.deltaClose ?? 0);
    const vol = Number(tb.volume ?? 0);

    out.push({
      time: Math.floor(mins) * 60,
      open: roundPrice((lowRaw + dOpen) / PRICE_SCALE, digits),
      high: roundPrice((lowRaw + dHigh) / PRICE_SCALE, digits),
      low: roundPrice(lowRaw / PRICE_SCALE, digits),
      close: roundPrice((lowRaw + dClose) / PRICE_SCALE, digits),
      volume: Number.isFinite(vol) ? vol : 0,
    });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

/**
 * Cloud-native cTrader Open API JSON WebSocket feed adapter.
 * Connects directly to `wss://demo.ctraderapi.com:5036` (or live) with zero MT5 dependency.
 */
export class CTraderBridgeSource {
  private ws: WebSocket | null = null;
  private stopped = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private historyTimer: NodeJS.Timeout | null = null;
  private reconnectAttempt = 0;
  private msgSeq = 0;
  private accessToken: string;
  private refreshToken: string;
  private accountId: number | undefined;
  private tokenRefreshAttempted = false;

  private readonly byCanonical = new Map<string, ResolvedSymbol>();
  private readonly bySymbolId = new Map<number, ResolvedSymbol>();
  private readonly lastQuotes = new Map<number, { bid: number; ask: number }>();
  private readonly historyQueue: PendingHistoryJob[] = [];
  private readonly pendingReqMeta = new Map<string, { symbol: string; tf: Timeframe }>();

  private status: FileBridgeStatus = {
    connected: false,
    lastTickAt: null,
    lastHeartbeatAt: null,
  };

  constructor(
    private readonly cfg: CTraderConfig,
    private readonly symbols: readonly string[],
    private readonly callbacks: CTraderBridgeCallbacks,
  ) {
    this.accessToken = cfg.accessToken.trim();
    this.refreshToken = cfg.refreshToken.trim();
    this.accountId = cfg.accountId;
  }

  getEndpointUrl(): string {
    if (this.cfg.wsUrl?.trim()) return this.cfg.wsUrl.trim();
    return this.cfg.env === "live"
      ? "wss://live.ctraderapi.com:5036"
      : "wss://demo.ctraderapi.com:5036";
  }

  hasCredentials(): boolean {
    return Boolean(this.cfg.clientId.trim() && this.cfg.clientSecret.trim() && this.accessToken);
  }

  getStatus(): FileBridgeStatus {
    return { ...this.status };
  }

  async start(): Promise<void> {
    this.stopped = false;
    if (!this.hasCredentials()) {
      console.warn(
        "[cTrader] Missing CTRADER_CLIENT_ID / CTRADER_CLIENT_SECRET / CTRADER_ACCESS_TOKEN — waiting for credentials in .env",
      );
      return;
    }
    this.connect();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.clearTimers();
    this.historyQueue.length = 0;
    this.pendingReqMeta.clear();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        /* ignore */
      }
      this.ws = null;
    }
    if (this.status.connected) {
      this.status.connected = false;
      this.callbacks.onDisconnect();
    }
  }

  requestHistory(symbol: string, tf: Timeframe, count = 500, toSec = 0): boolean {
    if (!this.status.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    const sym = symbol.toUpperCase();
    if (!this.byCanonical.has(sym)) return false;

    const alreadyQueued = this.historyQueue.some(
      (j) => j.symbol === sym && j.tf === tf && j.toSec === toSec,
    );
    if (!alreadyQueued) {
      this.historyQueue.push({ symbol: sym, tf, count: Math.min(2000, Math.max(10, count)), toSec });
      this.scheduleHistoryPump();
    }
    return true;
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.historyTimer) {
      clearInterval(this.historyTimer);
      this.historyTimer = null;
    }
  }

  private connect(): void {
    if (this.stopped) return;
    this.clearTimers();
    const url = this.getEndpointUrl();
    console.log(`[cTrader] Connecting to ${url} (${this.cfg.env})...`);

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.on("open", () => {
      if (this.ws !== ws || this.stopped) return;
      this.reconnectAttempt = 0;
      this.tokenRefreshAttempted = false;
      this.status.lastHeartbeatAt = Date.now();
      this.startHeartbeat();

      this.sendMessage(CTRADER_PAYLOAD.APPLICATION_AUTH_REQ, {
        clientId: this.cfg.clientId.trim(),
        clientSecret: this.cfg.clientSecret.trim(),
      });
    });

    ws.on("message", (raw) => {
      if (this.ws !== ws || this.stopped) return;
      this.handleRawMessage(raw.toString());
    });

    ws.on("error", (err) => {
      if (this.ws !== ws) return;
      console.warn(`[cTrader] WebSocket error: ${err.message}`);
    });

    ws.on("close", (code, reason) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearTimers();
      this.pendingReqMeta.clear();
      if (this.status.connected) {
        this.status.connected = false;
        this.callbacks.onDisconnect();
      }
      if (!this.stopped) {
        const delayMs = Math.min(30_000, 2_000 * Math.pow(2, this.reconnectAttempt));
        this.reconnectAttempt++;
        console.warn(
          `[cTrader] Connection closed (code=${code}${reason.length ? `, reason=${reason.toString()}` : ""}) — retrying in ${Math.round(delayMs / 1000)}s`,
        );
        this.reconnectTimer = setTimeout(() => this.connect(), delayMs);
        this.reconnectTimer.unref();
      }
    });
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      this.sendMessage(CTRADER_PAYLOAD.HEARTBEAT_EVENT, {});
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref();
  }

  private sendMessage(payloadType: number, payload: Record<string, unknown>, clientMsgId?: string): string {
    const id = clientMsgId ?? `ct-${++this.msgSeq}`;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ clientMsgId: id, payloadType, payload }));
    }
    return id;
  }

  private handleRawMessage(raw: string): void {
    let msg: { clientMsgId?: string; payloadType?: number; payload?: Record<string, unknown> };
    try {
      msg = JSON.parse(raw) as typeof msg;
    } catch {
      return;
    }
    this.status.lastHeartbeatAt = Date.now();
    const type = Number(msg.payloadType);
    const payload = msg.payload ?? {};

    switch (type) {
      case CTRADER_PAYLOAD.HEARTBEAT_EVENT:
        return;

      case CTRADER_PAYLOAD.APPLICATION_AUTH_RES:
        if (this.accountId && Number.isFinite(this.accountId)) {
          this.authorizeAccount(this.accountId);
        } else {
          this.sendMessage(CTRADER_PAYLOAD.GET_ACCOUNTS_BY_ACCESS_TOKEN_REQ, {
            accessToken: this.accessToken,
          });
        }
        return;

      case CTRADER_PAYLOAD.GET_ACCOUNTS_BY_ACCESS_TOKEN_RES: {
        const accounts = Array.isArray(payload.ctidTraderAccount)
          ? (payload.ctidTraderAccount as Array<{
              ctidTraderAccountId: number | string;
              isLive?: boolean;
              traderLogin?: number | string;
              brokerTitleShort?: string;
            }>)
          : [];
        const wantLive = this.cfg.env === "live";
        const picked =
          accounts.find((a) => Boolean(a.isLive) === wantLive) ?? accounts[0];
        if (!picked) {
          console.error(
            "[cTrader] No trading accounts found for access token — create a free Demo account on id.ctrader.com / app.ctrader.com",
          );
          return;
        }
        this.accountId = Number(picked.ctidTraderAccountId);
        this.status.account = Number(picked.traderLogin || picked.ctidTraderAccountId);
        this.status.company = picked.brokerTitleShort || "cTrader";
        this.status.server = `cTrader ${picked.isLive ? "Live" : "Demo"}${picked.brokerTitleShort ? ` (${picked.brokerTitleShort})` : ""}`;
        this.authorizeAccount(this.accountId);
        return;
      }

      case CTRADER_PAYLOAD.ACCOUNT_AUTH_RES:
        if (!this.accountId) return;
        console.log(`[cTrader] Authorized account ${this.accountId}`);
        this.sendMessage(CTRADER_PAYLOAD.SYMBOLS_LIST_REQ, {
          ctidTraderAccountId: this.accountId,
          includeArchivedSymbols: false,
        });
        return;

      case CTRADER_PAYLOAD.SYMBOLS_LIST_RES:
        this.handleSymbolsList(payload);
        return;

      case CTRADER_PAYLOAD.SYMBOL_BY_ID_RES:
        this.handleSymbolDetails(payload);
        return;

      case CTRADER_PAYLOAD.SPOT_EVENT:
        this.handleSpotEvent(payload);
        return;

      case CTRADER_PAYLOAD.GET_TRENDBARS_RES:
        this.handleTrendbarsRes(msg.clientMsgId, payload);
        return;

      case CTRADER_PAYLOAD.REFRESH_TOKEN_RES: {
        const nextAccess = typeof payload.accessToken === "string" ? payload.accessToken : "";
        const nextRefresh = typeof payload.refreshToken === "string" ? payload.refreshToken : this.refreshToken;
        if (nextAccess) {
          this.accessToken = nextAccess;
          this.refreshToken = nextRefresh;
          console.log("[cTrader] Access token refreshed cleanly");
          this.callbacks.onTokenRefreshed?.({ accessToken: nextAccess, refreshToken: nextRefresh });
          if (this.accountId) {
            this.authorizeAccount(this.accountId);
          } else {
            this.sendMessage(CTRADER_PAYLOAD.GET_ACCOUNTS_BY_ACCESS_TOKEN_REQ, {
              accessToken: this.accessToken,
            });
          }
        }
        return;
      }

      case CTRADER_PAYLOAD.ERROR_RES: {
        const code = String(payload.errorCode ?? "UNKNOWN");
        const desc = String(payload.description ?? "");
        console.error(`[cTrader] Error ${code}: ${desc}`);
        if (
          !this.tokenRefreshAttempted &&
          this.refreshToken &&
          /TOKEN|AUTH/i.test(code)
        ) {
          this.tokenRefreshAttempted = true;
          console.log("[cTrader] Attempting OAuth token refresh...");
          this.sendMessage(CTRADER_PAYLOAD.REFRESH_TOKEN_REQ, {
            refreshToken: this.refreshToken,
          });
        }
        return;
      }

      default:
        return;
    }
  }

  private authorizeAccount(accountId: number): void {
    this.sendMessage(CTRADER_PAYLOAD.ACCOUNT_AUTH_REQ, {
      ctidTraderAccountId: accountId,
      accessToken: this.accessToken,
    });
  }

  private handleSymbolsList(payload: Record<string, unknown>): void {
    const rawList = Array.isArray(payload.symbol)
      ? (payload.symbol as Array<{ symbolId: number; symbolName?: string; enabled?: boolean }>)
      : [];

    this.byCanonical.clear();
    this.bySymbolId.clear();

    const matchedIds: number[] = [];
    for (const canonical of this.symbols) {
      const sym = canonical.toUpperCase();
      const match = resolveCTraderSymbol(sym, rawList);
      if (!match) {
        console.warn(`[cTrader] Symbol not found on broker: ${sym}`);
        continue;
      }
      const slot: ResolvedSymbol = {
        canonical: sym,
        symbolId: match.symbolId,
        brokerSymbol: match.symbolName,
        digits: sym.includes("JPY") ? 3 : sym.startsWith("XAU") ? 2 : sym.startsWith("XAG") ? 3 : 5,
        tickSize: sym.includes("JPY") ? 0.001 : sym.startsWith("XAU") ? 0.01 : sym.startsWith("XAG") ? 0.001 : 0.00001,
        contractSize: sym.startsWith("XAU") ? 100 : sym.startsWith("XAG") ? 5000 : 100000,
      };
      this.byCanonical.set(sym, slot);
      this.bySymbolId.set(match.symbolId, slot);
      matchedIds.push(match.symbolId);
    }

    if (matchedIds.length === 0) {
      console.error("[cTrader] Zero configured symbols matched on broker catalog");
      return;
    }

    this.sendMessage(CTRADER_PAYLOAD.SYMBOL_BY_ID_REQ, {
      ctidTraderAccountId: this.accountId,
      symbolId: matchedIds,
    });
  }

  private handleSymbolDetails(payload: Record<string, unknown>): void {
    const details = Array.isArray(payload.symbol)
      ? (payload.symbol as Array<{
          symbolId: number | string;
          digits?: number;
          lotSize?: number;
        }>)
      : [];

    for (const d of details) {
      const slot = this.bySymbolId.get(Number(d.symbolId));
      if (!slot) continue;
      if (typeof d.digits === "number" && Number.isInteger(d.digits) && d.digits >= 0) {
        slot.digits = d.digits;
        slot.tickSize = Number(Math.pow(10, -d.digits).toFixed(d.digits));
      }
      // cTrader lotSize is in cents of base unit (e.g., 10_000_000 => 100,000 units)
      if (typeof d.lotSize === "number" && d.lotSize > 0) {
        slot.contractSize = d.lotSize / 100;
      }
    }

    const meta: FileBridgeSymbolMeta[] = Array.from(this.byCanonical.values()).map((s) => ({
      symbol: s.canonical,
      brokerSymbol: s.brokerSymbol,
      digits: s.digits,
      tickSize: s.tickSize,
      contractSize: s.contractSize,
    }));

    this.status.connected = true;
    this.status.server = this.status.server || `cTrader ${this.cfg.env === "live" ? "Live" : "Demo"}`;
    this.status.serverOffsetSec = 0; // cTrader timestamps are always true UTC
    this.status.symbols = meta;
    this.callbacks.onHello(this.getStatus());

    // Subscribe to live Bid/Ask spot ticks for all mapped symbols
    this.sendMessage(CTRADER_PAYLOAD.SUBSCRIBE_SPOTS_REQ, {
      ctidTraderAccountId: this.accountId,
      symbolId: Array.from(this.bySymbolId.keys()),
      subscribeToSpotTimestamp: true,
    });

    // Seed historical bars (1h first so NY-close 4h & 1d resampler fills immediately)
    const initialTfs: Timeframe[] = ["1h", "15m", "5m", "1m", "30m", "4h", "1d", "1w"];
    for (const tf of initialTfs) {
      for (const s of this.byCanonical.values()) {
        const count = tf === "1h" ? 1000 : 500;
        this.historyQueue.push({ symbol: s.canonical, tf, count, toSec: 0 });
      }
    }
    this.scheduleHistoryPump();
  }

  private scheduleHistoryPump(): void {
    if (this.historyTimer) return;
    this.pumpNextHistoryJob();
    this.historyTimer = setInterval(() => this.pumpNextHistoryJob(), HISTORY_PACE_MS);
    this.historyTimer.unref();
  }

  private pumpNextHistoryJob(): void {
    if (this.historyQueue.length === 0) {
      if (this.historyTimer) {
        clearInterval(this.historyTimer);
        this.historyTimer = null;
      }
      return;
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.accountId) return;

    const job = this.historyQueue.shift()!;
    const slot = this.byCanonical.get(job.symbol);
    if (!slot) return;

    const toMs = job.toSec > 0 ? job.toSec * 1000 : Date.now();
    const fromMs = Math.max(0, toMs - INITIAL_LOOKBACK_MS[job.tf]);
    const reqId = this.sendMessage(CTRADER_PAYLOAD.GET_TRENDBARS_REQ, {
      ctidTraderAccountId: this.accountId,
      symbolId: slot.symbolId,
      period: CTRADER_PERIOD[job.tf],
      fromTimestamp: fromMs,
      toTimestamp: toMs,
      count: job.count,
    });
    this.pendingReqMeta.set(reqId, { symbol: slot.canonical, tf: job.tf });
  }

  private handleTrendbarsRes(clientMsgId: string | undefined, payload: Record<string, unknown>): void {
    const meta = clientMsgId ? this.pendingReqMeta.get(clientMsgId) : undefined;
    if (clientMsgId) this.pendingReqMeta.delete(clientMsgId);

    const symbolId = Number(payload.symbolId);
    const slot = (meta ? this.byCanonical.get(meta.symbol) : undefined) ?? this.bySymbolId.get(symbolId);
    const tf = meta?.tf ?? PERIOD_TO_TF.get(Number(payload.period));
    if (!slot || !tf) return;

    const rawBars = Array.isArray(payload.trendbar) ? payload.trendbar : [];
    const bars = decodeCTraderTrendbars(rawBars as Parameters<typeof decodeCTraderTrendbars>[0], slot.digits);
    if (bars.length > 0) {
      this.callbacks.onBars(slot.canonical, tf, bars);
    }
  }

  private handleSpotEvent(payload: Record<string, unknown>): void {
    const symbolId = Number(payload.symbolId);
    const slot = this.bySymbolId.get(symbolId);
    if (!slot) return;

    const prev = this.lastQuotes.get(symbolId) ?? { bid: 0, ask: 0 };
    const bid =
      payload.bid !== undefined && Number.isFinite(Number(payload.bid))
        ? roundPrice(Number(payload.bid) / PRICE_SCALE, slot.digits)
        : prev.bid;
    const ask =
      payload.ask !== undefined && Number.isFinite(Number(payload.ask))
        ? roundPrice(Number(payload.ask) / PRICE_SCALE, slot.digits)
        : prev.ask;

    this.lastQuotes.set(symbolId, { bid, ask });
    if (bid <= 0 || ask <= 0) return;

    const rawTs = Number(payload.timestamp);
    const ts = Number.isFinite(rawTs) && rawTs > 0 ? rawTs : Date.now();
    this.status.lastTickAt = Date.now();

    this.callbacks.onTick({
      symbol: slot.canonical,
      bid,
      ask,
      timestamp: ts,
    });
  }
}
