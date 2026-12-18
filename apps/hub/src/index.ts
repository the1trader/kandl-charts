import { BinanceBridgeSource } from "./bridge/binanceBridge.ts";
import { CompositeBridge } from "./bridge/compositeBridge.ts";
import { CTraderBridgeSource } from "./bridge/ctraderBridge.ts";
import { FileBridgeSource } from "./bridge/fileBridge.ts";
import { SimProvider } from "./bridge/simProvider.ts";
import { TcpBridgeServer } from "./bridge/tcpBridge.ts";
import { loadConfig } from "./config.ts";
import { InstrumentRegistry } from "./instruments.ts";
import { createHubServer, type FeedStatusProvider, type RemoteIngestPayload } from "./server.ts";
import { AlertEngine } from "./services/alertEngine.ts";
import { BarAggregator, TIMEFRAMES, type Timeframe } from "./services/barAggregator.ts";
import { FanoutBus, type FeedSource } from "./services/fanoutBus.ts";
import { TelegramBotService } from "./services/telegramBot.ts";
import { SqliteStore, type StoredCandle } from "./store/sqliteStore.ts";

const VALID_TFS = new Set<string>(TIMEFRAMES);
const REMOTE_STALE_MS = 20_000;

async function main() {
  const config = loadConfig();
  if (config.bridgeToken === "change-me-local-bridge-token" && config.host === "0.0.0.0") {
    console.warn("[KandlHub] WARNING: BRIDGE_TOKEN is still default; set a strong secret in .env before exposing publicly.");
  }
  if (config.accessTokens.size === 0 && !config.allowOpenAccess) {
    console.warn(
      "[KandlHub] No ACCESS_TOKENS set: only direct loopback requests are trusted. " +
        "Set ACCESS_TOKENS=name:secret per person before sharing the hub with other devices.",
    );
  }
  if (config.allowOpenAccess) {
    console.warn("[KandlHub] WARNING: ALLOW_OPEN_ACCESS=1 — anyone who can reach the hub is the owner.");
  }

  const initialSymbols = [
    ...config.symbols,
    ...(config.binanceCryptoEnabled ? config.cryptoSymbols : []),
  ];
  const registry = new InstrumentRegistry(initialSymbols);
  const store = new SqliteStore(config.dataDir);

  // If the candle session alignment changed (e.g. utc -> ny_close), clear old 4h/1d/1w bars
  // so they rebuild cleanly from 1h history without mixing overlapping UTC & NY-close buckets.
  const prevAlignment = store.getStorage("__system__", "candle_session_alignment");
  if (prevAlignment !== config.candleSessionAlignment) {
    console.log(
      `[KandlHub] Session alignment ${prevAlignment ?? "unset"} -> ${config.candleSessionAlignment}; rebuilding 4h/1d/1w candles`,
    );
    store.clearCandlesForTimeframes(["4h", "1d", "1w"]);
    store.setStorage("__system__", "candle_session_alignment", config.candleSessionAlignment);
  }

  const aggregator = new BarAggregator(store, config.candleSessionAlignment);
  const configureCryptoAggregator = (sym: string) => {
    aggregator.setSymbolAlignment(sym, "crypto_utc");
    aggregator.setExchangeCandleDriven(sym, true);
  };
  if (config.binanceCryptoEnabled) {
    for (const sym of config.cryptoSymbols) {
      configureCryptoAggregator(sym);
    }
  }
  aggregator.seedFromStore(initialSymbols);

  const bus = new FanoutBus({ coalesceMs: config.fanoutCoalesceMs });
  const telegramBot = new TelegramBotService(store, config);
  const alerts = new AlertEngine(store, config, telegramBot);

  let usingSim = false;
  let sim: SimProvider | null = null;

  alerts.onAlert((ev) => {
    bus.sendToUser(ev.userId, {
      type: "alert",
      symbol: ev.symbol,
      price: ev.price,
      target: ev.target,
      direction: ev.direction,
      label: ev.label,
      sound: ev.sound,
      timestamp: ev.timestamp,
    });
  });

  const handleTick = (tick: { symbol: string; bid: number; ask: number; timestamp: number }) => {
    const droppedBefore = aggregator.getDroppedTickCount();
    const candleUpdates = aggregator.onTick(tick);
    // Integrity-filtered ticks (bad price/spread/jump/replay) must not
    // reach clients or fire alerts. onTick also returns [] for accepted
    // exchange-driven ticks, so the dropped counter is the signal.
    if (aggregator.getDroppedTickCount() > droppedBefore) return;
    bus.broadcast({ type: "tick", ...tick });
    for (const c of candleUpdates) {
      bus.broadcast(c);
    }
    alerts.evaluateTick(tick);
  };

  const handleBars = (symbol: string, tf: Timeframe, bars: StoredCandle[]) => {
    const healed = aggregator.ingestHistory(symbol, tf, bars);
    if (healed) {
      bus.broadcastCandle(healed);
    }
  };

  const handleExchange1mBar = (symbol: string, bar: StoredCandle, isClosed: boolean) => {
    const candleUpdates = aggregator.onExchange1mBar(symbol, bar, isClosed);
    for (const c of candleUpdates) {
      bus.broadcast(c);
    }
  };

  const liveFeedLabel: FeedSource = config.feedMode === "ctrader" ? "ctrader" : "exness-mt5";

  const announceConnected = (info: {
    account?: number;
    server?: string;
    symbols?: Array<{
      symbol: string;
      brokerSymbol?: string;
      digits?: number;
      tickSize?: number;
      contractSize?: number;
    }>;
  }) => {
    if (usingSim && sim) {
      sim.stop();
      usingSim = false;
    }
    if (info.symbols) registry.updateFromBridge(info.symbols);
    bus.broadcast({
      type: "status",
      bridgeConnected: true,
      feedSource: "live",
    });
  };

  const announceDisconnected = () => {
    bus.broadcast({
      type: "status",
      bridgeConnected: false,
      feedSource: usingSim ? "simulated" : "disconnected",
    });
  };

  // Remote HTTPS relay state (active when BRIDGE_TRANSPORT=http or when relay pushes)
  const remoteStatus = {
    connected: false,
    account: undefined as number | undefined,
    server: undefined as string | undefined,
    company: undefined as string | undefined,
    lastTickAt: null as number | null,
    lastHeartbeatAt: null as number | null,
  };
  let remoteWatchdog: NodeJS.Timeout | null = null;

  const handleRemoteIngest = (payload: RemoteIngestPayload) => {
    const now = Date.now();
    const wasConnected = remoteStatus.connected;
    remoteStatus.connected = true;
    remoteStatus.lastHeartbeatAt = now;

    if (payload.status) {
      if (typeof payload.status.account === "number") remoteStatus.account = payload.status.account;
      if (typeof payload.status.server === "string") remoteStatus.server = payload.status.server;
      if (typeof payload.status.company === "string") remoteStatus.company = payload.status.company;
      if (Array.isArray(payload.status.symbols)) {
        registry.updateFromBridge(payload.status.symbols);
      }
    }

    if (!wasConnected) {
      announceConnected({
        account: remoteStatus.account,
        server: remoteStatus.server,
        symbols: payload.status?.symbols,
      });
    }

    if (Array.isArray(payload.bars)) {
      for (const batch of payload.bars) {
        if (!batch.symbol || !VALID_TFS.has(batch.timeframe) || !Array.isArray(batch.bars)) continue;
        handleBars(
          batch.symbol,
          batch.timeframe as Timeframe,
          batch.bars.map((b) => ({
            time: Number(b.time),
            open: Number(b.open),
            high: Number(b.high),
            low: Number(b.low),
            close: Number(b.close),
            volume: Number(b.volume ?? 0),
          })),
        );
      }
    }

    if (Array.isArray(payload.ticks)) {
      for (const t of payload.ticks) {
        if (!t.symbol || !Number.isFinite(t.bid) || !Number.isFinite(t.ask)) continue;
        remoteStatus.lastTickAt = now;
        handleTick({
          symbol: t.symbol.toUpperCase(),
          bid: Number(t.bid),
          ask: Number(t.ask),
          timestamp: Number(t.timestamp || now),
        });
      }
    }
  };

  // ── Feed transport: cTrader Open API WS, or MT5 (file / tcp / http relay) ──
  let feed: FeedStatusProvider;
  let startFeed: () => Promise<void>;
  let stopFeed: () => Promise<void>;
  let feedConnected: () => boolean;

  if (config.feedMode === "ctrader") {
    // Load previously refreshed cTrader OAuth tokens from SQLite if they match the active clientId
    let effectiveCtraderCfg = config.ctrader;
    try {
      const savedRaw = store.getStorage("__system__", "ctrader_oauth_tokens");
      if (savedRaw) {
        const saved = JSON.parse(savedRaw) as {
          clientId?: string;
          accessToken?: string;
          refreshToken?: string;
        };
        if (
          saved.clientId === config.ctrader.clientId &&
          saved.accessToken &&
          saved.refreshToken
        ) {
          effectiveCtraderCfg = {
            ...config.ctrader,
            accessToken: saved.accessToken,
            refreshToken: saved.refreshToken,
          };
          console.log("[KandlHub] Loaded persisted cTrader OAuth tokens from SQLite");
        }
      }
    } catch {
      /* ignore malformed saved token cache */
    }

    const ctrader = new CTraderBridgeSource(effectiveCtraderCfg, config.symbols, {
      onHello: (info) => announceConnected(info),
      onDisconnect: announceDisconnected,
      onTick: handleTick,
      onBars: handleBars,
      onTokenRefreshed: ({ accessToken, refreshToken }) => {
        store.setStorage(
          "__system__",
          "ctrader_oauth_tokens",
          JSON.stringify({
            clientId: config.ctrader.clientId,
            accessToken,
            refreshToken,
            updatedAt: Date.now(),
          }),
        );
        console.log("[KandlHub] Persisted refreshed cTrader OAuth tokens to SQLite");
      },
    });
    feed = ctrader;
    startFeed = () => ctrader.start();
    stopFeed = () => ctrader.stop();
    feedConnected = () => ctrader.getStatus().connected;
  } else if (config.bridgeTransport === "tcp") {
    const server = new TcpBridgeServer(config, registry, {
      onHello: (info) => announceConnected(info),
      onDisconnect: announceDisconnected,
      onTick: handleTick,
      onBars: handleBars,
    });
    feed = server;
    startFeed = () => server.start();
    stopFeed = () => server.stop();
    feedConnected = () => server.getStatus().connected || remoteStatus.connected;
  } else if (config.bridgeTransport === "http") {
    feed = {
      getStatus: () => ({ ...remoteStatus }),
      requestHistory: () => false,
    };
    startFeed = async () => {
      console.log("[KandlHub] HTTP relay ingest mode active (/api/bridge/ingest)");
      remoteWatchdog = setInterval(() => {
        if (
          remoteStatus.connected &&
          remoteStatus.lastHeartbeatAt &&
          Date.now() - remoteStatus.lastHeartbeatAt > REMOTE_STALE_MS
        ) {
          remoteStatus.connected = false;
          console.warn("[KandlHub] Remote relay heartbeat went stale");
          announceDisconnected();
        }
      }, 5_000);
      remoteWatchdog.unref();
    };
    stopFeed = async () => {
      if (remoteWatchdog) clearInterval(remoteWatchdog);
      remoteWatchdog = null;
    };
    feedConnected = () => remoteStatus.connected;
  } else {
    const source = new FileBridgeSource(config.bridgeFileDir, {
      onHello: (info) => announceConnected(info),
      onDisconnect: announceDisconnected,
      onTick: handleTick,
      onBars: handleBars,
    });
    feed = {
      getStatus: () => (source.getStatus().connected ? source.getStatus() : { ...remoteStatus }),
      requestHistory: () => false,
    };
    startFeed = async () => {
      source.start();
    };
    stopFeed = async () => {
      source.stop();
    };
    feedConnected = () => source.getStatus().connected || remoteStatus.connected;
  }

  // ── Optional free Binance Spot public feed for 24/7 crypto pairs ──
  const binanceBridge =
    config.binanceCryptoEnabled && config.cryptoSymbols.length > 0
      ? new BinanceBridgeSource(config.cryptoSymbols, {
          onHello: (info) => {
            if (info.symbols) registry.updateFromBridge(info.symbols);
            bus.broadcast({
              type: "status",
              bridgeConnected: true,
              feedSource: "live",
            });
          },
          onDisconnect: () => {
            if (!feedConnected()) announceDisconnected();
          },
          onTick: handleTick,
          onLive1mBar: handleExchange1mBar,
          onBars: handleBars,
        })
      : null;

  const compositeFeed: FeedStatusProvider = binanceBridge
    ? new CompositeBridge(feed, binanceBridge, configureCryptoAggregator)
    : feed;

  const getFeedSource = (): FeedSource => {
    if (feedConnected() || binanceBridge?.getStatus().connected) return liveFeedLabel;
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
    telegramBot,
    bridge: compositeFeed,
    getFeedSource,
    onRemoteIngest: handleRemoteIngest,
  });

  await startFeed();
  if (binanceBridge) {
    void binanceBridge.start().catch((err) => {
      console.warn(`[Binance] Startup warning: ${err instanceof Error ? err.message : String(err)}`);
    });
  }
  await httpServer.start();
  await telegramBot.start();

  if (config.simFallback && !feedConnected()) {
    console.log("[KandlHub] SIM_FALLBACK=1 active until MT5 KandlBridge publishes data");
    usingSim = true;
    sim = new SimProvider(
      config.symbols,
      handleBars,
      handleTick,
    );
    sim.start();
  }

  const shutdown = async () => {
    console.log("[KandlHub] Shutting down...");
    telegramBot.stop();
    sim?.stop();
    aggregator.close();
    await Promise.all([stopFeed(), binanceBridge?.stop()]);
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
