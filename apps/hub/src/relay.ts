import { FileBridgeSource, type FileBridgeStatus } from "./bridge/fileBridge.ts";
import { loadConfig } from "./config.ts";
import type { Timeframe } from "./services/barAggregator.ts";
import type { StoredCandle } from "./store/sqliteStore.ts";

/**
 * Lightweight MT5-side relay.
 *
 * Runs alongside MetaTrader 5 (on Mac, Windows, or x86 Wine VPS), reads the
 * investor-safe `MQL5/Files/kandl_*` files, and forwards ticks, history bars,
 * and heartbeats over HTTPS to a remote Kandl Hub (`REMOTE_HUB_URL`).
 */
async function main() {
  const config = loadConfig();
  const target = config.remoteHubUrl;
  if (!target) {
    console.error("[KandlRelay] REMOTE_HUB_URL must be set in .env (e.g. https://hub.yourdomain.com)");
    process.exit(1);
  }

  const endpoint = `${target}/api/bridge/ingest`;
  let pendingStatus: FileBridgeStatus | null = null;
  const pendingTicks = new Map<string, { symbol: string; bid: number; ask: number; timestamp: number }>();
  const pendingBars = new Map<string, { symbol: string; timeframe: Timeframe; bars: StoredCandle[] }>();
  let flushing = false;
  let lastHeartbeatSent = 0;

  const flush = async () => {
    if (flushing) return;
    const now = Date.now();
    const hasData = pendingStatus !== null || pendingTicks.size > 0 || pendingBars.size > 0;
    if (!hasData && now - lastHeartbeatSent < 4000) return;

    flushing = true;
    const statusPayload = pendingStatus;
    const ticksPayload = Array.from(pendingTicks.values());
    const barsPayload = Array.from(pendingBars.values());

    pendingStatus = null;
    pendingTicks.clear();
    pendingBars.clear();

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Bridge-Token": config.bridgeToken,
        },
        body: JSON.stringify({
          ...(statusPayload
            ? {
                status: {
                  account: statusPayload.account,
                  server: statusPayload.server,
                  company: statusPayload.company,
                  serverOffsetSec: statusPayload.serverOffsetSec,
                  symbols: statusPayload.symbols,
                },
              }
            : {}),
          ...(ticksPayload.length > 0 ? { ticks: ticksPayload } : {}),
          ...(barsPayload.length > 0 ? { bars: barsPayload } : {}),
        }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${await res.text()}`);
      }
      lastHeartbeatSent = Date.now();
    } catch (err) {
      // Re-queue unsent status/bars so transient network blips never lose history
      if (statusPayload && !pendingStatus) pendingStatus = statusPayload;
      for (const b of barsPayload) {
        const k = `${b.symbol}:${b.timeframe}`;
        if (!pendingBars.has(k)) pendingBars.set(k, b);
      }
      console.error("[KandlRelay] Push failed:", err instanceof Error ? err.message : String(err));
    } finally {
      flushing = false;
    }
  };

  const source = new FileBridgeSource(config.bridgeFileDir, {
    onHello: (info) => {
      pendingStatus = info;
    },
    onDisconnect: () => {
      console.warn("[KandlRelay] Local MT5 files went stale");
    },
    onTick: (tick) => {
      pendingTicks.set(tick.symbol, tick);
    },
    onBars: (symbol, timeframe, bars) => {
      const key = `${symbol}:${timeframe}`;
      const existing = pendingBars.get(key);
      if (!existing) {
        pendingBars.set(key, { symbol, timeframe, bars });
      } else {
        const byTime = new Map<number, StoredCandle>();
        for (const b of existing.bars) byTime.set(b.time, b);
        for (const b of bars) byTime.set(b.time, b);
        const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
        pendingBars.set(key, { symbol, timeframe, bars: merged });
      }
    },
  });

  source.start();
  console.log(`[KandlRelay] Forwarding ${config.bridgeFileDir} -> ${endpoint}`);

  const timer = setInterval(() => void flush(), 250);
  const shutdown = () => {
    clearInterval(timer);
    source.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[KandlRelay] Fatal:", err);
  process.exit(1);
});
