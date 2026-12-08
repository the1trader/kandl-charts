import { SimProvider } from "./bridge/simProvider.ts";
import { FileBridgeSource } from "./bridge/fileBridge.ts";
import { TcpBridgeServer } from "./bridge/tcpBridge.ts";
import { loadConfig } from "./config.ts";
import { InstrumentRegistry } from "./instruments.ts";
import { createHubServer, type FeedStatusProvider } from "./server.ts";
import { AlertEngine } from "./services/alertEngine.ts";
import { BarAggregator } from "./services/barAggregator.ts";
import { FanoutBus } from "./services/fanoutBus.ts";
import { SqliteStore } from "./store/sqliteStore.ts";

async function main() {
  const config = loadConfig();
  const registry = new InstrumentRegistry(config.symbols);
  const store = new SqliteStore(config.dataDir);
  const aggregator = new BarAggregator(store);
  aggregator.seedFromStore(config.symbols);

  const bus = new FanoutBus();
  const alerts = new AlertEngine(store, config);

  let usingSim = false;
  let sim: SimProvider | null = null;

  alerts.onAlert((ev) => {
    bus.broadcast({ type: "alert", ...ev });
  });

  const handleTick = (tick: { symbol: string; bid: number; ask: number; timestamp: number }) => {
    const candleUpdates = aggregator.onTick(tick);
    bus.broadcast({ type: "tick", ...tick });
    for (const c of candleUpdates) {
      bus.broadcast(c);
    }
    alerts.evaluateTick(tick);
  };

  const announceConnected = (info: {
    account?: number;
    server?: string;
    symbols?: Array<{ symbol: string; brokerSymbol?: string; digits?: number }>;
  }) => {
    if (usingSim && sim) {
      sim.stop();
      usingSim = false;
    }
    if (info.symbols) registry.updateFromBridge(info.symbols);
    bus.broadcast({
      type: "status",
      bridgeConnected: true,
      feedSource: "exness-mt5",
      account: info.account,
      server: info.server,
    });
  };

  const announceDisconnected = () => {
    bus.broadcast({
      type: "status",
      bridgeConnected: false,
      feedSource: usingSim ? "simulated" : "disconnected",
    });
  };

  // ── Feed transport: file (investor-safe) or TCP ──────────────────
  let feed: FeedStatusProvider;
  let startFeed: () => Promise<void>;
  let stopFeed: () => Promise<void>;
  let feedConnected: () => boolean;

  if (config.bridgeTransport === "tcp") {
    const server = new TcpBridgeServer(config, registry, {
      onHello: (info) => announceConnected(info),
      onDisconnect: announceDisconnected,
      onTick: handleTick,
      onBars: (symbol, tf, bars) => aggregator.ingestHistory(symbol, tf, bars),
    });
    feed = server;
    startFeed = () => server.start();
    stopFeed = () => server.stop();
    feedConnected = () => server.getStatus().connected;
  } else {
    const source = new FileBridgeSource(config.bridgeFileDir, {
      onHello: (info) => announceConnected(info),
      onDisconnect: announceDisconnected,
      onTick: handleTick,
      onBars: (symbol, tf, bars) => aggregator.ingestHistory(symbol, tf, bars),
    });
    feed = {
      getStatus: () => source.getStatus(),
      // MT5 republishes history files on its own schedule; no request channel.
      requestHistory: () => false,
    };
    startFeed = async () => {
      source.start();
    };
    stopFeed = async () => {
      source.stop();
    };
    feedConnected = () => source.getStatus().connected;
  }

  const getFeedSource = (): "exness-mt5" | "simulated" | "disconnected" => {
    if (feedConnected()) return "exness-mt5";
    if (usingSim) return "simulated";
    return "disconnected";
  };

  const httpServer = createHubServer({
    config,
    registry,
    store,
    aggregator,
    bus,
    alerts,
    bridge: feed,
    getFeedSource,
  });

  await startFeed();
  await httpServer.start();

  if (config.simFallback && !feedConnected()) {
    console.log("[KandlHub] SIM_FALLBACK=1 active until MT5 KandlBridge publishes data");
    usingSim = true;
    sim = new SimProvider(
      config.symbols,
      (symbol, tf, bars) => aggregator.ingestHistory(symbol, tf, bars),
      handleTick,
    );
    sim.start();
  }

  const shutdown = async () => {
    console.log("[KandlHub] Shutting down...");
    sim?.stop();
    aggregator.close();
    await stopFeed();
    await httpServer.stop();
    store.close();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((err) => {
  console.error("[KandlHub] Fatal:", err);
  process.exit(1);
});
