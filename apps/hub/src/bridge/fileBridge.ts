import fs from "node:fs";
import path from "node:path";
import { getNyCloseShiftSec, type Timeframe } from "../services/barAggregator.ts";
import type { StoredCandle } from "../store/sqliteStore.ts";

export interface FileBridgeSymbolMeta {
  symbol: string;
  brokerSymbol?: string;
  digits?: number;
  tickSize?: number;
  contractSize?: number;
}

export interface FileBridgeStatus {
  connected: boolean;
  account?: number;
  server?: string;
  company?: string;
  tradeAllowed?: boolean;
  serverOffsetSec?: number;
  lastTickAt: number | null;
  lastHeartbeatAt: number | null;
  symbols?: FileBridgeSymbolMeta[];
}

export interface FileBridgeCallbacks {
  onHello: (info: FileBridgeStatus) => void;
  onDisconnect: () => void;
  onTick: (tick: { symbol: string; bid: number; ask: number; timestamp: number }) => void;
  onBars: (symbol: string, tf: Timeframe, bars: StoredCandle[]) => void;
}

const TIMEFRAMES: Timeframe[] = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"];

/** If neither status heartbeat nor quotes updated in this window, EA stopped. */
const STALE_HEARTBEAT_MS = 20_000;
const POLL_MS = 100;

/**
 * Tails the files published atomically by KandlBridge.mq5 into MetaTrader's
 * `MQL5/Files` sandbox (investor-login safe, zero Socket* calls).
 */
export class FileBridgeSource {
  private timer: NodeJS.Timeout | null = null;
  private status: FileBridgeStatus = { connected: false, lastTickAt: null, lastHeartbeatAt: null };
  private quotesMtime = 0;
  private statusMtime = 0;
  private readonly historyMtimes = new Map<string, number>();
  private readonly lastQuotes = new Map<string, { bid: number; ask: number; ts: number }>();

  constructor(
    private readonly dir: string,
    private readonly callbacks: FileBridgeCallbacks,
  ) {}

  start(): void {
    if (this.timer) return;
    if (!fs.existsSync(this.dir)) {
      console.warn(`[FileBridge] Directory not found: ${this.dir} (waiting for MT5)`);
    } else {
      console.log(`[FileBridge] Tailing MT5 files in ${this.dir}`);
    }
    this.pump();
    this.timer = setInterval(() => this.pump(), POLL_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getStatus(): FileBridgeStatus {
    return { ...this.status };
  }

  private pump(): void {
    const now = Date.now();
    const gotStatus = this.readStatus(now);
    // Read MT5 history before live quotes so authoritative OHLCV seeds BarAggregator before ticks arrive
    this.readHistoryFiles();
    const gotQuote = this.readQuotes();

    if (gotQuote) {
      this.status.lastTickAt = now;
      this.status.lastHeartbeatAt = now;
    }

    if (gotStatus || gotQuote) {
      if (!this.status.connected) {
        this.status.connected = true;
        console.log("[FileBridge] MT5 EA detected — live feed active");
        this.callbacks.onHello(this.getStatus());
      }
      return;
    }

    const lastBeat = this.status.lastHeartbeatAt ?? 0;
    if (this.status.connected && now - lastBeat > STALE_HEARTBEAT_MS) {
      this.status.connected = false;
      console.warn("[FileBridge] Heartbeat went stale — MT5 EA stopped publishing");
      this.callbacks.onDisconnect();
    }
  }

  private readStatus(now: number): boolean {
    const file = path.join(this.dir, "kandl_status.txt");
    let stat: fs.Stats;
    try {
      stat = fs.statSync(file);
    } catch {
      return false;
    }
    if (stat.mtimeMs === this.statusMtime) return false;
    this.statusMtime = stat.mtimeMs;

    // Ignore an old status file left behind from a prior day on initial boot
    if (!this.status.connected && now - stat.mtimeMs > STALE_HEARTBEAT_MS) {
      return false;
    }

    let text = "";
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      return false;
    }
    if (!text.trim()) return false;

    const symbols: FileBridgeSymbolMeta[] = [];
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith("account=")) {
        const n = Number(trimmed.slice(8));
        if (Number.isFinite(n)) this.status.account = n;
      } else if (trimmed.startsWith("server=")) {
        this.status.server = trimmed.slice(7).trim();
      } else if (trimmed.startsWith("company=")) {
        this.status.company = trimmed.slice(8).trim();
      } else if (trimmed.startsWith("tradeAllowed=")) {
        this.status.tradeAllowed = trimmed.slice(13).trim() === "1";
      } else if (trimmed.startsWith("serverOffsetSec=")) {
        const n = Number(trimmed.slice(16));
        if (Number.isFinite(n)) this.status.serverOffsetSec = n;
      } else if (trimmed.startsWith("symbol=")) {
        const parts = trimmed.slice(7).split("|");
        if (parts[0]) {
          const digits = parts[2] !== undefined && parts[2] !== "" ? Number(parts[2]) : undefined;
          const tickSize = parts[3] !== undefined && parts[3] !== "" ? Number(parts[3]) : undefined;
          const contractSize = parts[4] !== undefined && parts[4] !== "" ? Number(parts[4]) : undefined;
          symbols.push({
            symbol: parts[0],
            brokerSymbol: parts[1] || undefined,
            digits: digits !== undefined && Number.isFinite(digits) && digits >= 0 ? digits : undefined,
            tickSize: tickSize !== undefined && Number.isFinite(tickSize) && tickSize > 0 ? tickSize : undefined,
            contractSize:
              contractSize !== undefined && Number.isFinite(contractSize) && contractSize > 0
                ? contractSize
                : undefined,
          });
        }
      }
    }

    this.status.lastHeartbeatAt = now;
    if (symbols.length > 0) {
      this.status.symbols = symbols;
      if (this.status.connected) {
        this.callbacks.onHello({ ...this.getStatus(), symbols });
      }
    }
    return true;
  }

  private getSnappedServerOffsetSec(): number {
    const raw = this.status.serverOffsetSec;
    if (raw === undefined || !Number.isFinite(raw)) return 0;
    // Snap to nearest 15 minutes (900s) to eliminate 1–2s clock drift between TimeCurrent() and TimeGMT()
    return Math.round(raw / 900) * 900;
  }

  private normalizeBrokerTimeSec(rawSec: number): number {
    const offset = this.getSnappedServerOffsetSec();
    if (offset === 0) return rawSec;
    // NY-close MT5 brokers (GMT+2 winter / GMT+3 summer) shift with US DST across historical bars
    if (offset === 7200 || offset === 10800) {
      const approxUtc = rawSec - offset;
      return rawSec - getNyCloseShiftSec(approxUtc);
    }
    return rawSec - offset;
  }

  private readQuotes(): boolean {
    const file = path.join(this.dir, "kandl_quotes.txt");
    let stat: fs.Stats;
    try {
      stat = fs.statSync(file);
    } catch {
      return false;
    }
    if (stat.mtimeMs === this.quotesMtime) return false;
    this.quotesMtime = stat.mtimeMs;

    // On initial boot, do not treat days-old quotes as a live tick
    if (!this.status.connected && Date.now() - stat.mtimeMs > STALE_HEARTBEAT_MS) {
      return false;
    }

    let text = "";
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      return false;
    }

    let emitted = false;
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split("|");
      if (parts.length < 4) continue;
      const symbol = parts[0]!.toUpperCase();
      const bid = Number(parts[1]);
      const ask = Number(parts[2]);
      let ts = Number(parts[3]);
      if (!symbol || !Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask < bid) continue;
      if (!Number.isFinite(ts) || ts <= 0) ts = Date.now();
      else {
        if (ts < 1_000_000_000_000) ts *= 1000;
        const offset = this.getSnappedServerOffsetSec();
        if (offset !== 0) {
          ts -= offset * 1000;
        }
      }

      const prev = this.lastQuotes.get(symbol);
      if (prev && prev.bid === bid && prev.ask === ask && prev.ts === ts) {
        continue;
      }
      this.lastQuotes.set(symbol, { bid, ask, ts });
      this.callbacks.onTick({ symbol, bid, ask, timestamp: ts });
      emitted = true;
    }
    return emitted;
  }

  private readHistoryFiles(): void {
    let entries: string[];
    try {
      entries = fs.readdirSync(this.dir);
    } catch {
      return;
    }

    const histFiles: string[] = [];
    const recentFiles: string[] = [];
    for (const name of entries) {
      if (!name.endsWith(".csv")) continue;
      if (name.startsWith("kandl_hist_")) histFiles.push(name);
      else if (name.startsWith("kandl_recent_")) recentFiles.push(name);
    }

    // Ingest full history CSVs before recent 5-bar refresh CSVs
    for (const name of [...histFiles, ...recentFiles]) {
      const file = path.join(this.dir, name);
      let mtime = 0;
      try {
        mtime = fs.statSync(file).mtimeMs;
      } catch {
        continue;
      }
      if (this.historyMtimes.get(name) === mtime) continue;
      this.historyMtimes.set(name, mtime);

      const prefix = name.startsWith("kandl_recent_") ? "kandl_recent_" : "kandl_hist_";
      const base = name.slice(prefix.length, -".csv".length);
      const sep = base.lastIndexOf("_");
      if (sep <= 0) continue;
      const symbol = base.slice(0, sep).toUpperCase();
      const tf = base.slice(sep + 1) as Timeframe;
      if (!TIMEFRAMES.includes(tf)) continue;

      let text = "";
      try {
        text = fs.readFileSync(file, "utf8");
      } catch {
        continue;
      }
      const bars: StoredCandle[] = [];
      for (const line of text.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const f = trimmed.split(",");
        if (f.length < 5) continue;
        const time = Number(f[0]);
        const open = Number(f[1]);
        const high = Number(f[2]);
        const low = Number(f[3]);
        const close = Number(f[4]);
        const volume = f[5] != null ? Number(f[5]) : 0;
        if (
          !Number.isFinite(time) ||
          !Number.isFinite(open) ||
          !Number.isFinite(high) ||
          !Number.isFinite(low) ||
          !Number.isFinite(close)
        ) {
          continue;
        }
        bars.push({
          time: this.normalizeBrokerTimeSec(time),
          open,
          high,
          low,
          close,
          volume: Number.isFinite(volume) ? volume : 0,
        });
      }
      if (bars.length > 0) this.callbacks.onBars(symbol, tf, bars);
    }
  }
}
