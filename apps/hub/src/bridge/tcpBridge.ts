import crypto from "node:crypto";
import net from "node:net";
import type { HubConfig } from "../config.ts";
import type { InstrumentRegistry } from "../instruments.ts";
import { TIMEFRAMES, type Timeframe } from "../services/barAggregator.ts";
import { upstreamTimeframeFor } from "../services/intervals.ts";
import type { StoredCandle } from "../store/sqliteStore.ts";

export interface BridgeStatus {
  connected: boolean;
  account?: number;
  server?: string;
  company?: string;
  lastTickAt: number | null;
  lastHeartbeatAt: number | null;
}

export interface BridgeCallbacks {
  onHello: (info: BridgeStatus) => void;
  onDisconnect: () => void;
  onTick: (tick: { symbol: string; bid: number; ask: number; timestamp: number }) => void;
  onBars: (symbol: string, tf: Timeframe, bars: StoredCandle[]) => void;
}

const VALID_TFS = new Set<string>(TIMEFRAMES);

export class TcpBridgeServer {
  private server: net.Server | null = null;
  private activeSocket: net.Socket | null = null;
  private status: BridgeStatus = {
    connected: false,
    lastTickAt: null,
    lastHeartbeatAt: null,
  };
  private pendingHistory = new Map<string, number>();

  constructor(
    private readonly config: HubConfig,
    private readonly registry: InstrumentRegistry,
    private readonly callbacks: BridgeCallbacks,
  ) {}

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = net.createServer((socket) => this.handleConnection(socket));
      server.on("error", reject);
      server.listen(this.config.bridgePort, this.config.bridgeHost, () => {
        this.server = server;
        console.log(
          `[TcpBridge] Listening for KandlBridge.mq5 on ${this.config.bridgeHost}:${this.config.bridgePort}`,
        );
        resolve();
      });
    });
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      if (this.activeSocket) {
        this.activeSocket.destroy();
        this.activeSocket = null;
      }
      if (!this.server) {
        resolve();
        return;
      }
      this.server.close(() => resolve());
      this.server = null;
    });
  }

  getStatus(): BridgeStatus {
    return { ...this.status };
  }

  requestHistory(symbol: string, tf: Timeframe, count = 500, toSec = 0): boolean {
    // Custom intervals derive locally; the MT5 EA only receives base TFs.
    const upstreamTf = upstreamTimeframeFor(tf);
    if (!upstreamTf) return false;
    tf = upstreamTf;
    if (!this.activeSocket || !this.status.connected) return false;
    const key = `${symbol}:${tf}:${toSec}`;
    const now = Date.now();
    const last = this.pendingHistory.get(key) ?? 0;
    if (now - last < 5000) return false; // debounce duplicate scrollback pulls
    this.pendingHistory.set(key, now);

    const payload = JSON.stringify({
      type: "history",
      symbol: symbol.toUpperCase(),
      tf,
      count,
      toSec,
      reqId: `${symbol}-${tf}-${now}`,
    });
    this.activeSocket.write(`${payload}\n`);
    return true;
  }

  private handleConnection(socket: net.Socket): void {
    socket.setEncoding("utf8");
    socket.setNoDelay(true);

    let authenticated = false;
    let buffer = "";

    const failClose = (reason: string) => {
      console.warn(`[TcpBridge] Closing socket: ${reason}`);
      socket.destroy();
    };

    // Require hello within 5 seconds
    const helloTimer = setTimeout(() => {
      if (!authenticated) failClose("hello timeout");
    }, 5000);
    helloTimer.unref();

    socket.on("data", (chunk: string) => {
      buffer += chunk;
      // Guard against runaway line
      if (buffer.length > 4_000_000) {
        failClose("rx buffer overflow");
        return;
      }

      let nl = buffer.indexOf("\n");
      while (nl >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        nl = buffer.indexOf("\n");

        if (!line) continue;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(line) as Record<string, unknown>;
        } catch {
          continue;
        }

        const msgType = String(msg.type || "");
        if (!authenticated) {
          if (msgType !== "hello") {
            failClose("expected hello first");
            return;
          }
          const token = String(msg.token || "");
          const expected = this.config.bridgeToken;
          const a = Buffer.from(token, "utf8");
          const b = Buffer.from(expected, "utf8");
          if (!expected || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
            failClose("invalid bridge token");
            return;
          }
          clearTimeout(helloTimer);
          authenticated = true;

          if (this.activeSocket && this.activeSocket !== socket) {
            this.activeSocket.destroy();
          }
          this.activeSocket = socket;

          if (Array.isArray(msg.symbols)) {
            this.registry.updateFromBridge(
              msg.symbols as Array<{
                symbol: string;
                brokerSymbol?: string;
                digits?: number;
                tickSize?: number;
                contractSize?: number;
              }>,
            );
          }

          this.status = {
            connected: true,
            account: typeof msg.account === "number" ? msg.account : undefined,
            server: typeof msg.server === "string" ? msg.server : undefined,
            company: typeof msg.company === "string" ? msg.company : undefined,
            lastTickAt: this.status.lastTickAt,
            lastHeartbeatAt: Date.now(),
          };
          console.log(
            `[TcpBridge] MT5 authenticated: account=${this.status.account ?? "?"} server=${this.status.server ?? "?"}`,
          );
          this.callbacks.onHello(this.getStatus());
          continue;
        }

        if (msgType === "tick") {
          const symbol = String(msg.symbol || "").toUpperCase();
          const bid = Number(msg.bid);
          const ask = Number(msg.ask);
          const ts = Number(msg.ts) || Date.now();
          if (!symbol || !Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask < bid) continue;
          this.status.lastTickAt = Date.now();
          this.callbacks.onTick({ symbol, bid, ask, timestamp: ts });
        } else if (msgType === "bars") {
          const symbol = String(msg.symbol || "").toUpperCase();
          const tf = String(msg.tf || "");
          if (!symbol || !VALID_TFS.has(tf) || !Array.isArray(msg.bars)) continue;
          const bars: StoredCandle[] = [];
          for (const row of msg.bars) {
            if (!Array.isArray(row) || row.length < 5) continue;
            const time = Number(row[0]);
            const open = Number(row[1]);
            const high = Number(row[2]);
            const low = Number(row[3]);
            const close = Number(row[4]);
            const volume = Number(row[5] ?? 0);
            if (
              Number.isFinite(time) &&
              Number.isFinite(open) &&
              Number.isFinite(high) &&
              Number.isFinite(low) &&
              Number.isFinite(close)
            ) {
              bars.push({ time, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
            }
          }
          if (bars.length > 0) {
            this.callbacks.onBars(symbol, tf as Timeframe, bars);
          }
        } else if (msgType === "heartbeat") {
          this.status.lastHeartbeatAt = Date.now();
        }
      }
    });

    socket.on("close", () => {
      clearTimeout(helloTimer);
      if (this.activeSocket === socket) {
        this.activeSocket = null;
        this.status.connected = false;
        console.log("[TcpBridge] MT5 bridge disconnected");
        this.callbacks.onDisconnect();
      }
    });

    socket.on("error", (err) => {
      console.warn("[TcpBridge] Socket error:", err.message);
    });
  }
}
