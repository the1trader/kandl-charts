import { SimProvider } from "./bridge/simProvider.ts";
import { TcpBridgeServer } from "./bridge/tcpBridge.ts";
import { loadConfig } from "./config.ts";
import { InstrumentRegistry } from "./instruments.ts";
import { createHubServer } from "./server.ts";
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

  const bridge = new TcpBridgeServer(config, registry, {
    onHello: (info) => {
      if (usingSim && sim) {
        sim.stop();
        usingSim = false;
      }
      bus.broadcast({
        type: "status",
        bridgeConnected: true,
        feedSource: "exness-mt5",
        account: info.account,
        server: info.server,
      });
    },
    onDisconnect: () => {
      bus.broadcast({
        type: "status",
        bridgeConnected: false,
        feedSource: usingSim ? "simulated" : "disconnected",
      });
    },
    onTick: handleTick,
    onBars: (symbol, tf, bars) => {
      aggregator.ingestHistory(symbol, tf, bars);
    },
  });

  const getFeedSource = (): "exness-mt5" | "simulated" | "disconnected" => {
    if (bridge.getStatus().connected) return "exness-mt5";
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
    bridge,
    getFeedSource,
  });

  await bridge.start();
  await httpServer.start();

  if (config.simFallback && !bridge.getStatus().connected) {
    console.log("[KandlHub] SIM_FALLBACK=1 active until MT5 KandlBridge connects");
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
    await bridge.stop();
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
