import { WebSocket } from "ws";
import {
  inferInstrumentMetadata,
  matchesSymbolSearch,
  rankSymbolSearch,
} from "../instruments.ts";
import type { Timeframe } from "../services/barAggregator.ts";
import { upstreamTimeframeFor } from "../services/intervals.ts";
import type { StoredCandle } from "../store/sqliteStore.ts";
import type { CatalogSymbolItem, SubscribedSymbolMeta } from "./ctraderBridge.ts";
import type { FileBridgeStatus, FileBridgeSymbolMeta } from "./fileBridge.ts";

const DEFAULT_REST_BASES = [
  "https://data-api.binance.vision/api/v3",
  "https://api.binance.com/api/v3",
] as const;

const DEFAULT_WS_BASES = [
  "wss://data-stream.binance.vision/stream",
  "wss://stream.binance.com:9443/stream",
] as const;

const HISTORY_PACE_MS = 180; // Well within Binance public REST weight limit (6,000 weight/min; klines = 2 weight)
const MAX_ACTIVE_CRYPTO_SYMBOLS = 25; // Memory-safe cap for 256MB Fly VM

export interface BinanceBridgeConfig {
  restBases?: readonly string[];
  wsBases?: readonly string[];
  fetchImpl?: typeof fetch;
}

export interface BinanceBridgeCallbacks {
  onHello: (info: FileBridgeStatus) => void;
  onDisconnect: () => void;
  onTick: (tick: { symbol: string; bid: number; ask: number; timestamp: number }) => void;
  onLive1mBar: (symbol: string, bar: StoredCandle, isClosed: boolean) => void;
  onBars: (symbol: string, tf: Timeframe, bars: StoredCandle[]) => void;
}

interface BinanceSymbolSlot {
  symbol: string; // e.g. SOLUSDT
  baseAsset: string;
  quoteAsset: string;
  displayName: string;
  digits: number;
  tickSize: number;
}

interface PendingHistoryJob {
  symbol: string;
  tf: Timeframe;
  count: number;
  toSec: number;
}

/**
 * Parse Binance PRICE_FILTER `tickSize` string (e.g. "0.01000000" -> { tickSize: 0.01, digits: 2 }).
 */
export function parseBinanceTickSize(rawTickSize: string | number | undefined): {
  tickSize: number;
  digits: number;
} | null {
  if (rawTickSize == null) return null;
  const num = Number(rawTickSize);
  if (!Number.isFinite(num) || num <= 0) return null;
  const fixed = num.toFixed(10).replace(/0+$/, "");
  const dot = fixed.indexOf(".");
  const digits = dot < 0 ? 0 : Math.min(8, fixed.length - dot - 1);
  return { tickSize: num, digits };
}

/**
 * Decode Binance `/api/v3/klines` rows into Kandl `StoredCandle[]` (oldest-first, unix seconds).
 */
export function decodeBinanceKlines(rawRows: unknown): StoredCandle[] {
  if (!Array.isArray(rawRows)) return [];
  const out: StoredCandle[] = [];
  for (const row of rawRows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const openTimeMs = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[5]);
    if (
      !Number.isFinite(openTimeMs) ||
      openTimeMs <= 0 ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      close <= 0
    ) {
      continue;
    }
    out.push({
      time: Math.floor(openTimeMs / 1000),
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
    });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

function normalizeCryptoSymbol(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * Free, zero-auth Binance Spot public market data adapter.
 * Streams `@bookTicker` (real-time Bid/Ask) + `@kline_1m` (authoritative trade OHLCV)
 * and paginates full multi-year history from `/api/v3/klines` across 1m..1w.
 */
export class BinanceBridgeSource {
  private readonly restBases: readonly string[];
  private readonly wsBases: readonly string[];
  private readonly doFetch: typeof fetch;

  private ws: WebSocket | null = null;
  private wsBaseIndex = 0;
  private stopped = false;
  private reconnectAttempt = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private historyTimer: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private wsReqId = 0;

  private readonly activeSymbols = new Map<string, BinanceSymbolSlot>();
  private readonly catalog = new Map<string, BinanceSymbolSlot>();
  private readonly historyQueue: PendingHistoryJob[] = [];
  private readonly inflightSubscriptions = new Map<string, Promise<SubscribedSymbolMeta | null>>();

  private status: FileBridgeStatus = {
    connected: false,
    server: "Binance Spot Public",
    company: "Binance",
    lastTickAt: null,
    lastHeartbeatAt: null,
  };

  constructor(
    private readonly initialSymbols: readonly string[],
    private readonly callbacks: BinanceBridgeCallbacks,
    cfg: BinanceBridgeConfig = {},
  ) {
    this.restBases = cfg.restBases?.length ? cfg.restBases : DEFAULT_REST_BASES;
    this.wsBases = cfg.wsBases?.length ? cfg.wsBases : DEFAULT_WS_BASES;
    this.doFetch = cfg.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  getStatus(): FileBridgeStatus {
    return { ...this.status };
  }

  hasActiveSymbol(symbol: string): boolean {
    return this.activeSymbols.has(normalizeCryptoSymbol(symbol));
  }

  ownsSymbol(rawSymbol: string): boolean {
    const sym = normalizeCryptoSymbol(rawSymbol);
    if (!sym) return false;
    if (this.activeSymbols.has(sym) || this.catalog.has(sym)) return true;
    // Direct USD -> USDT alias lookup (e.g. SOLUSD -> SOLUSDT if present in Binance catalog)
    if (sym.endsWith("USD") && !sym.endsWith("USDT")) {
      const usdtCandidate = `${sym.slice(0, -3)}USDT`;
      if (this.activeSymbols.has(usdtCandidate) || this.catalog.has(usdtCandidate)) {
        return true;
      }
    }
    return false;
  }

  resolveCanonical(rawSymbol: string): string | null {
    const sym = normalizeCryptoSymbol(rawSymbol);
    if (!sym) return null;
    if (this.activeSymbols.has(sym) || this.catalog.has(sym)) return sym;
    if (sym.endsWith("USD") && !sym.endsWith("USDT")) {
      const usdtCandidate = `${sym.slice(0, -3)}USDT`;
      if (this.activeSymbols.has(usdtCandidate) || this.catalog.has(usdtCandidate)) {
        return usdtCandidate;
      }
    }
    return null;
  }

  getActiveSymbolNames(): string[] {
    return Array.from(this.activeSymbols.keys());
  }

  async start(): Promise<void> {
    this.stopped = false;
    // Seed configured crypto symbols immediately with inferred metadata so startup never blocks
    for (const raw of this.initialSymbols) {
      const sym = normalizeCryptoSymbol(raw);
      if (!sym) continue;
      const meta = inferInstrumentMetadata(sym);
      const baseAsset = sym.endsWith("USDT") ? sym.slice(0, -4) : sym.slice(0, -3);
      const quoteAsset = sym.endsWith("USDT") ? "USDT" : "USD";
      const slot: BinanceSymbolSlot = {
        symbol: sym,
        baseAsset,
        quoteAsset,
        displayName: meta.displayName,
        digits: meta.digits,
        tickSize: meta.tickSize,
      };
      this.activeSymbols.set(sym, slot);
      this.catalog.set(sym, slot);
    }

    if (this.activeSymbols.size === 0) return;

    // Fetch exact exchange precision + full USDT spot catalog (non-fatal on transient failure)
    await this.loadExchangeInfo();

    const meta: FileBridgeSymbolMeta[] = Array.from(this.activeSymbols.values()).map((s) => ({
      symbol: s.symbol,
      brokerSymbol: s.symbol,
      digits: s.digits,
      tickSize: s.tickSize,
      contractSize: 1,
    }));
    this.status.symbols = meta;

    // Connect multiplexed WebSocket stream + seed history for all active crypto pairs
    this.connectWs();

    const initialTfs: Timeframe[] = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"];
    for (const tf of initialTfs) {
      for (const sym of this.activeSymbols.keys()) {
        const count = tf === "1h" || tf === "1m" ? 1000 : 500;
        this.historyQueue.push({ symbol: sym, tf, count, toSec: 0 });
      }
    }
    this.scheduleHistoryPump();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.clearTimers();
    this.historyQueue.length = 0;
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
    // Custom intervals derive locally; upstream only receives base TFs.
    const upstreamTf = upstreamTimeframeFor(tf);
    if (!upstreamTf) return false;
    tf = upstreamTf;
    const sym = normalizeCryptoSymbol(symbol);
    if (!this.activeSymbols.has(sym)) return false;

    const alreadyQueued = this.historyQueue.some(
      (j) => j.symbol === sym && j.tf === tf && j.toSec === toSec,
    );
    if (!alreadyQueued && this.historyQueue.length < 64) {
      this.historyQueue.push({
        symbol: sym,
        tf,
        count: Math.min(1000, Math.max(10, count)),
        toSec,
      });
      this.scheduleHistoryPump();
    }
    return true;
  }

  searchCatalog(query: string, limit = 40): CatalogSymbolItem[] {
    const cappedLimit = Math.min(100, Math.max(1, Math.floor(limit) || 40));
    const matches: CatalogSymbolItem[] = [];
    let idx = 1;
    for (const item of this.catalog.values()) {
      const subscribed = this.activeSymbols.has(item.symbol);
      const candidate: CatalogSymbolItem = {
        symbolId: 900_000 + idx++,
        name: item.symbol,
        brokerSymbol: item.symbol,
        displayName: item.displayName,
        description: `${item.baseAsset} / ${item.quoteAsset} Spot`,
        category: "CRYPTO",
        subscribed,
      };
      if (matchesSymbolSearch(candidate, query)) {
        matches.push(candidate);
      }
    }
    matches.sort((a, b) => {
      const ra = rankSymbolSearch(a, query);
      const rb = rankSymbolSearch(b, query);
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name);
    });
    return matches.slice(0, cappedLimit);
  }

  async subscribeSymbol(
    rawSymbol: string,
    priorityTf: Timeframe = "15m",
  ): Promise<SubscribedSymbolMeta | null> {
    const canonical = this.resolveCanonical(rawSymbol);
    if (!canonical) return null;

    const existing = this.activeSymbols.get(canonical);
    if (existing) {
      return {
        symbol: existing.symbol,
        brokerSymbol: existing.symbol,
        digits: existing.digits,
        tickSize: existing.tickSize,
        contractSize: 1,
        displayName: existing.displayName,
        description: `${existing.baseAsset} / ${existing.quoteAsset} Spot`,
        category: "CRYPTO",
      };
    }

    const inflight = this.inflightSubscriptions.get(canonical);
    if (inflight) return inflight;

    const task = this.doSubscribeSymbol(canonical, priorityTf).finally(() => {
      this.inflightSubscriptions.delete(canonical);
    });
    this.inflightSubscriptions.set(canonical, task);
    return task;
  }

  private async doSubscribeSymbol(
    canonical: string,
    priorityTf: Timeframe,
  ): Promise<SubscribedSymbolMeta | null> {
    if (this.activeSymbols.size >= MAX_ACTIVE_CRYPTO_SYMBOLS) {
      console.warn(`[Binance] Active crypto symbol cap (${MAX_ACTIVE_CRYPTO_SYMBOLS}) reached; rejecting ${canonical}`);
      return null;
    }
    const slot = this.catalog.get(canonical);
    if (!slot) return null;

    this.activeSymbols.set(canonical, slot);
    this.status.symbols = Array.from(this.activeSymbols.values()).map((s) => ({
      symbol: s.symbol,
      brokerSymbol: s.symbol,
      digits: s.digits,
      tickSize: s.tickSize,
      contractSize: 1,
    }));

    // Dynamically add streams to the live WebSocket without reconnecting
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      const lower = canonical.toLowerCase();
      this.ws.send(
        JSON.stringify({
          method: "SUBSCRIBE",
          params: [`${lower}@bookTicker`, `${lower}@kline_1m`],
          id: ++this.wsReqId,
        }),
      );
    }

    // Fetch priority timeframe synchronously so the chart paints immediately on switch
    const firstTf: Timeframe = upstreamTimeframeFor(priorityTf) ?? "15m";
    await this.fetchKlines(canonical, firstTf, firstTf === "1m" || firstTf === "1h" ? 1000 : 500, 0);

    // Queue all remaining timeframes in background
    const allTfs: Timeframe[] = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"];
    for (const tf of allTfs) {
      if (tf === firstTf) continue;
      this.historyQueue.push({
        symbol: canonical,
        tf,
        count: tf === "1m" || tf === "1h" ? 1000 : 500,
        toSec: 0,
      });
    }
    this.scheduleHistoryPump();

    return {
      symbol: slot.symbol,
      brokerSymbol: slot.symbol,
      digits: slot.digits,
      tickSize: slot.tickSize,
      contractSize: 1,
      displayName: slot.displayName,
      description: `${slot.baseAsset} / ${slot.quoteAsset} Spot`,
      category: "CRYPTO",
    };
  }

  private async fetchFromRest(pathWithQuery: string): Promise<Response | null> {
    for (const base of this.restBases) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8_000);
        timer.unref();
        const res = await this.doFetch(`${base}${pathWithQuery}`, { signal: ctrl.signal });
        clearTimeout(timer);
        if (res.ok) return res;
      } catch {
        /* try next fallback host */
      }
    }
    return null;
  }

  private async loadExchangeInfo(): Promise<void> {
    try {
      const res = await this.fetchFromRest("/exchangeInfo?permissions=SPOT");
      if (!res) {
        console.warn("[Binance] exchangeInfo unavailable on boot; using inferred crypto specs");
        return;
      }
      const data = (await res.json()) as {
        symbols?: Array<{
          symbol?: string;
          status?: string;
          baseAsset?: string;
          quoteAsset?: string;
          filters?: Array<{ filterType?: string; tickSize?: string }>;
        }>;
      };
      const rows = Array.isArray(data.symbols) ? data.symbols : [];
      let count = 0;
      for (const row of rows) {
        if (row.status !== "TRADING" || row.quoteAsset !== "USDT" || !row.symbol || !row.baseAsset) {
          continue;
        }
        const sym = row.symbol.toUpperCase();
        const priceFilter = row.filters?.find((f) => f.filterType === "PRICE_FILTER");
        const parsed = parseBinanceTickSize(priceFilter?.tickSize);
        const inferred = inferInstrumentMetadata(sym);
        const slot: BinanceSymbolSlot = {
          symbol: sym,
          baseAsset: row.baseAsset.toUpperCase(),
          quoteAsset: "USDT",
          displayName: inferred.displayName,
          digits: parsed ? parsed.digits : inferred.digits,
          tickSize: parsed ? parsed.tickSize : inferred.tickSize,
        };
        this.catalog.set(sym, slot);
        if (this.activeSymbols.has(sym)) {
          this.activeSymbols.set(sym, slot);
        }
        count++;
      }
      console.log(`[Binance] Loaded ${count} active USDT spot pairs from exchangeInfo`);
    } catch (err) {
      console.warn(
        `[Binance] Failed loading exchangeInfo: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private buildStreamUrl(): string {
    const streams: string[] = [];
    for (const sym of this.activeSymbols.keys()) {
      const lower = sym.toLowerCase();
      streams.push(`${lower}@bookTicker`, `${lower}@kline_1m`);
    }
    const base = this.wsBases[this.wsBaseIndex % this.wsBases.length]!;
    return `${base}?streams=${streams.join("/")}`;
  }

  private connectWs(): void {
    if (this.stopped || this.activeSymbols.size === 0) return;
    this.clearReconnectAndPing();

    const url = this.buildStreamUrl();
    console.log(`[Binance] Connecting WebSocket (${this.activeSymbols.size} crypto pairs)...`);
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.on("open", () => {
      if (this.ws !== ws || this.stopped) return;
      this.reconnectAttempt = 0;
      this.status.connected = true;
      this.status.lastHeartbeatAt = Date.now();
      this.callbacks.onHello(this.getStatus());

      this.pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.ping();
          } catch {
            /* close handler reconnects */
          }
        }
      }, 25_000);
      this.pingTimer.unref();
    });

    ws.on("pong", () => {
      this.status.lastHeartbeatAt = Date.now();
    });

    ws.on("message", (raw) => {
      if (this.ws !== ws || this.stopped) return;
      this.handleWsMessage(String(raw));
    });

    ws.on("error", (err) => {
      if (this.ws !== ws) return;
      console.warn(`[Binance] WebSocket error: ${err.message}`);
    });

    ws.on("close", (code) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearReconnectAndPing();
      if (this.status.connected) {
        this.status.connected = false;
        this.callbacks.onDisconnect();
      }
      if (!this.stopped) {
        this.wsBaseIndex = (this.wsBaseIndex + 1) % this.wsBases.length;
        const delayMs = Math.min(30_000, 1_500 * Math.pow(2, this.reconnectAttempt));
        this.reconnectAttempt++;
        console.warn(`[Binance] WS closed (code=${code}) — reconnecting in ${Math.round(delayMs / 1000)}s`);
        this.reconnectTimer = setTimeout(() => this.connectWs(), delayMs);
        this.reconnectTimer.unref();
      }
    });
  }

  private handleWsMessage(raw: string): void {
    let parsed: { stream?: string; data?: Record<string, unknown> };
    try {
      parsed = JSON.parse(raw) as typeof parsed;
    } catch {
      return;
    }
    const stream = parsed.stream;
    const data = parsed.data;
    if (!stream || !data) return;

    const now = Date.now();
    this.status.lastHeartbeatAt = now;

    if (stream.endsWith("@bookTicker")) {
      const sym = String(data.s || "").toUpperCase();
      if (!this.activeSymbols.has(sym)) return;
      const bid = Number(data.b);
      const ask = Number(data.a);
      if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0) return;
      this.status.lastTickAt = now;
      this.callbacks.onTick({ symbol: sym, bid, ask, timestamp: now });
      return;
    }

    if (stream.endsWith("@kline_1m")) {
      const sym = String(data.s || "").toUpperCase();
      if (!this.activeSymbols.has(sym)) return;
      const k = data.k as
        | {
            t?: number;
            o?: string;
            h?: string;
            l?: string;
            c?: string;
            v?: string;
            x?: boolean;
          }
        | undefined;
      if (!k) return;
      const openTimeMs = Number(k.t);
      const open = Number(k.o);
      const high = Number(k.h);
      const low = Number(k.l);
      const close = Number(k.c);
      const volume = Number(k.v ?? 0);
      if (
        !Number.isFinite(openTimeMs) ||
        openTimeMs <= 0 ||
        !Number.isFinite(open) ||
        !Number.isFinite(high) ||
        !Number.isFinite(low) ||
        !Number.isFinite(close) ||
        close <= 0
      ) {
        return;
      }
      this.status.lastTickAt = now;
      this.callbacks.onLive1mBar(
        sym,
        {
          time: Math.floor(openTimeMs / 1000),
          open,
          high,
          low,
          close,
          volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
        },
        Boolean(k.x),
      );
    }
  }

  private scheduleHistoryPump(): void {
    if (this.historyTimer) return;
    void this.pumpNextHistoryJob();
    this.historyTimer = setInterval(() => {
      void this.pumpNextHistoryJob();
    }, HISTORY_PACE_MS);
    this.historyTimer.unref();
  }

  private async pumpNextHistoryJob(): Promise<void> {
    if (this.historyQueue.length === 0) {
      if (this.historyTimer) {
        clearInterval(this.historyTimer);
        this.historyTimer = null;
      }
      return;
    }
    const job = this.historyQueue.shift();
    if (!job || this.stopped) return;
    await this.fetchKlines(job.symbol, job.tf, job.count, job.toSec);
  }

  private async fetchKlines(
    symbol: string,
    tf: Timeframe,
    count: number,
    toSec: number,
  ): Promise<void> {
    const params = new URLSearchParams({
      symbol,
      interval: tf,
      limit: String(Math.min(1000, Math.max(1, count))),
    });
    if (toSec > 0) {
      // Binance `endTime` is inclusive; step back 1ms to avoid duplicating boundary bar
      params.set("endTime", String(toSec * 1000 - 1));
    }
    const res = await this.fetchFromRest(`/klines?${params.toString()}`);
    if (!res) return;
    try {
      const raw = await res.json();
      const bars = decodeBinanceKlines(raw);
      if (bars.length > 0) {
        this.callbacks.onBars(symbol, tf, bars);
      }
    } catch {
      /* ignore malformed response */
    }
  }

  private clearReconnectAndPing(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearReconnectAndPing();
    if (this.historyTimer) {
      clearInterval(this.historyTimer);
      this.historyTimer = null;
    }
  }
}
