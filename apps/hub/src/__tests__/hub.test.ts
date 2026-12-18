import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import {
  CTRADER_PAYLOAD,
  CTraderBridgeSource,
  decodeCTraderTrendbars,
  resolveCTraderSymbol,
} from "../bridge/ctraderBridge.ts";
import { FileBridgeSource } from "../bridge/fileBridge.ts";
import { TcpBridgeServer } from "../bridge/tcpBridge.ts";
import type { HubConfig } from "../config.ts";
import { InstrumentRegistry } from "../instruments.ts";
import { createHubServer, HUB_HTTP_TIMEOUTS, isOriginAllowed } from "../server.ts";
import { AlertEngine, type TriggeredAlertEvent } from "../services/alertEngine.ts";
import { BarAggregator, bucketTimeSec, resampleHourlyBars } from "../services/barAggregator.ts";
import { FanoutBus } from "../services/fanoutBus.ts";
import { SqliteStore } from "../store/sqliteStore.ts";

function makeConfig(dataDir: string, overrides?: Partial<HubConfig>): HubConfig {
  return {
    brandName: "Kandl",
    port: 0,
    host: "127.0.0.1",
    bridgeHost: "127.0.0.1",
    bridgePort: 0,
    bridgeToken: "secret-bridge",
    feedMode: "mt5",
    candleSessionAlignment: "utc",
    ctrader: {
      env: "demo",
      clientId: "",
      clientSecret: "",
      accessToken: "",
      refreshToken: "",
    },
    simFallback: false,
    symbols: ["XAUUSD", "XAGUSD", "EURUSD", "GBPUSD", "EURJPY", "GBPJPY"],
    binanceCryptoEnabled: false,
    cryptoSymbols: [],
    dataDir,
    webDistDir: path.join(dataDir, "dist"),
    bridgeFileDir: path.join(dataDir, "mt5-files"),
    bridgeTransport: "tcp",
    remoteHubUrl: "",
    allowedOrigins: [],
    accessTokens: new Map(),
    allowOpenAccess: false,
    fanoutCoalesceMs: 0,
    telegramBotToken: "",
    telegramBotUsername: "kandlchartsbot",
    telegramChatId: "",
    telegramCooldownSec: 60,
    telegramPollEnabled: false,
    adminUsers: new Set(["owner", "thomas"]),
    ...overrides,
  };
}

const tempDirs: string[] = [];
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-hub-test-"));
  tempDirs.push(d);
  return d;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("SqliteStore + BarAggregator", () => {
  it("stores and paginates candles oldest-first with exclusive toMs", () => {
    const store = new SqliteStore(tmpDir());
    store.upsertCandles("XAUUSD", "1m", [
      { time: 1000, open: 2600, high: 2605, low: 2599, close: 2602, volume: 10 },
      { time: 1060, open: 2602, high: 2608, low: 2601, close: 2607, volume: 12 },
      { time: 1120, open: 2607, high: 2610, low: 2606, close: 2609, volume: 8 },
    ]);

    const all = store.getCandles("XAUUSD", "1m");
    expect(all.map((b) => b.time)).toEqual([1000, 1060, 1120]);

    const paged = store.getCandles("XAUUSD", "1m", { toMs: 1120 * 1000, limit: 10 });
    expect(paged.map((b) => b.time)).toEqual([1000, 1060]);
    store.close();
  });

  it("aggregates ticks into 1m..1w bars", () => {
    const store = new SqliteStore(tmpDir());
    const agg = new BarAggregator(store);

    const t0 = Date.UTC(2026, 11, 8, 10, 0, 10);
    agg.onTick({ symbol: "EURUSD", bid: 1.055, ask: 1.0551, timestamp: t0 });
    agg.onTick({ symbol: "EURUSD", bid: 1.056, ask: 1.0561, timestamp: t0 + 15000 });
    agg.onTick({ symbol: "EURUSD", bid: 1.0545, ask: 1.0546, timestamp: t0 + 30000 });
    agg.flush();

    const m1 = store.getCandles("EURUSD", "1m");
    expect(m1).toHaveLength(1);
    expect(m1[0]).toMatchObject({
      time: bucketTimeSec(t0, "1m"),
      open: 1.055,
      high: 1.056,
      low: 1.0545,
      close: 1.0545,
      volume: 3,
    });

    agg.close();
    store.close();
  });

  // Regression: MT5/Exness publish PERIOD_W1 bars aligned to SUNDAY 00:00 UTC.
  // A Monday-aligned bucket opened a second, tick-only weekly candle next to
  // the broker's real one (a tiny 4-point candle on the chart).
  it("aligns weekly buckets to Sunday 00:00 UTC like MT5", () => {
    // Sun 2026-12-06 00:00 UTC — matches the bar start Exness publishes.
    const sunday = Date.UTC(2026, 11, 6, 0, 0, 0);
    expect(bucketTimeSec(sunday, "1w")).toBe(sunday / 1000);

    const cases = [
      Date.UTC(2026, 11, 6, 0, 0, 0), // Sunday 00:00 exactly
      Date.UTC(2026, 11, 8, 22, 46, 40), // Tuesday
      Date.UTC(2026, 11, 11, 14, 40, 0), // Friday
      Date.UTC(2026, 11, 12, 23, 59, 59), // Saturday 23:59
    ];
    for (const ts of cases) {
      expect(bucketTimeSec(ts, "1w")).toBe(sunday / 1000);
    }

    // The following Sunday starts a new week.
    const nextSunday = Date.UTC(2026, 11, 13, 0, 0, 0);
    expect(bucketTimeSec(nextSunday, "1w")).toBe(nextSunday / 1000);
    expect(bucketTimeSec(nextSunday + 86_400_000, "1w")).toBe(nextSunday / 1000);
  });
});

describe("AlertEngine", () => {
  it("fires when live mid crosses a synced drawing alert line", () => {
    const dir = tmpDir();
    const store = new SqliteStore(dir);
    const engine = new AlertEngine(store, makeConfig(dir));
    const fired: TriggeredAlertEvent[] = [];
    engine.onAlert((ev) => fired.push(ev));

    store.setStorage(
      "owner",
      "oc_drawings_XAUUSD",
      JSON.stringify([
        { id: "line-1", type: "horizontal", price: 2650, alertEnabled: true, label: "Asia High" },
        { id: "line-2", type: "horizontal", price: 2640, alertEnabled: false },
      ]),
    );

    const now = Date.now();
    engine.evaluateTick({ symbol: "XAUUSD", bid: 2649.0, ask: 2649.2, timestamp: now });
    expect(fired).toHaveLength(0);

    engine.evaluateTick({ symbol: "XAUUSD", bid: 2650.4, ask: 2650.6, timestamp: now + 1000 });
    expect(fired).toHaveLength(1);
    expect(fired[0]).toMatchObject({
      source: "drawing",
      symbol: "XAUUSD",
      direction: "above",
      target: 2650,
      label: "Asia High",
    });

    store.close();
  });
});

describe("TcpBridgeServer", () => {
  it("authenticates hello, updates broker symbol metadata, and ingests ticks and bars", async () => {
    const dir = tmpDir();
    // Pick an available ephemeral port
    const probe = net.createServer();
    await new Promise<void>((r) => probe.listen(0, "127.0.0.1", () => r()));
    const port = (probe.address() as net.AddressInfo).port;
    await new Promise<void>((r) => probe.close(() => r()));

    const cfg = makeConfig(dir, { bridgePort: port });
    const reg = new InstrumentRegistry(cfg.symbols);
    const onHello = vi.fn();
    const onTick = vi.fn();
    const onBars = vi.fn();

    const bridge = new TcpBridgeServer(cfg, reg, {
      onHello,
      onDisconnect: vi.fn(),
      onTick,
      onBars,
    });
    await bridge.start();

    const client = net.createConnection({ host: "127.0.0.1", port });
    await new Promise<void>((resolve) => client.once("connect", resolve));

    client.write(
      JSON.stringify({
        type: "hello",
        token: "secret-bridge",
        account: 10000001,
        server: "Example-MT5Demo",
        symbols: [{ symbol: "XAUUSD", brokerSymbol: "XAUUSDz", digits: 2, tickSize: 0.01 }],
      }) + "\n",
    );
    client.write(
      JSON.stringify({
        type: "bars",
        symbol: "XAUUSD",
        tf: "15m",
        bars: [[1700000000, 2640, 2645, 2639, 2644, 120]],
      }) + "\n",
    );
    client.write(
      JSON.stringify({
        type: "tick",
        symbol: "XAUUSD",
        bid: 2644.1,
        ask: 2644.2,
        ts: 1700000100000,
      }) + "\n",
    );

    await new Promise((r) => setTimeout(r, 100));

    expect(onHello).toHaveBeenCalledTimes(1);
    expect(reg.get("XAUUSD")?.brokerSymbol).toBe("XAUUSDz");
    expect(onBars).toHaveBeenCalledWith("XAUUSD", "15m", [
      { time: 1700000000, open: 2640, high: 2645, low: 2639, close: 2644, volume: 120 },
    ]);
    expect(onTick).toHaveBeenCalledWith({
      symbol: "XAUUSD",
      bid: 2644.1,
      ask: 2644.2,
      timestamp: 1700000100000,
    });

    client.destroy();
    await bridge.stop();
  });
});

describe("BarAggregator history merge + FileBridgeSource + Remote Ingest", () => {
  it("preserves live tick close while healing wrong open from history and flushing healed open to SQLite", () => {
    const store = new SqliteStore(tmpDir());
    const agg = new BarAggregator(store);

    const t0 = Date.UTC(2026, 11, 8, 10, 0, 10);
    const barTime = bucketTimeSec(t0, "1m");
    // Tick arrives before history: creates dirty bar with corrupted open=2652.5
    agg.onTick({ symbol: "XAUUSD", bid: 2652.5, ask: 2652.6, timestamp: t0 });

    // Authoritative MT5 history snapshot arrives for the same minute with true open=2650.0
    const healed = agg.ingestHistory("XAUUSD", "1m", [
      { time: barTime, open: 2650.0, high: 2654.0, low: 2649.0, close: 2651.0, volume: 42 },
    ]);

    expect(healed).toMatchObject({
      type: "candle",
      symbol: "XAUUSD",
      timeframe: "1m",
      timestamp: barTime,
      open: 2650.0,
      high: 2654.0,
      low: 2649.0,
      close: 2652.5,
      volume: 42,
    });

    const active = agg.getActiveCandle("XAUUSD", "1m");
    expect(active).toMatchObject({
      time: barTime,
      open: 2650.0,
      high: 2654.0,
      low: 2649.0,
      close: 2652.5,
      volume: 42,
    });

    // Flush must persist the healed open (2650.0) and live tick close (2652.5), NOT the corrupted open (2652.5)
    agg.flush();
    const persisted = store.getCandles("XAUUSD", "1m");
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({
      time: barTime,
      open: 2650.0,
      high: 2654.0,
      low: 2649.0,
      close: 2652.5,
      volume: 42,
    });

    // Newer history bar replaces active and clears stale dirty bar so flush does not overwrite finalized bar
    const nextBarTime = barTime + 60;
    const replaced = agg.ingestHistory("XAUUSD", "1m", [
      { time: barTime, open: 2650.0, high: 2655.0, low: 2649.0, close: 2653.0, volume: 60 },
      { time: nextBarTime, open: 2653.0, high: 2654.0, low: 2652.0, close: 2653.5, volume: 5 },
    ]);
    expect(replaced).toMatchObject({
      type: "candle",
      timestamp: nextBarTime,
      open: 2653.0,
      close: 2653.5,
    });
    agg.flush();
    const allPersisted = store.getCandles("XAUUSD", "1m");
    expect(allPersisted).toHaveLength(2);
    expect(allPersisted[0]).toMatchObject({ time: barTime, open: 2650.0, high: 2655.0, close: 2653.0, volume: 60 });
    expect(allPersisted[1]).toMatchObject({ time: nextBarTime, open: 2653.0, close: 2653.5, volume: 5 });

    agg.close();
    store.close();
  });

  it("FileBridgeSource reads history before quotes and parses tickSize, contractSize, and serverOffsetSec", () => {
    const dir = tmpDir();
    fs.writeFileSync(
      path.join(dir, "kandl_status.txt"),
      [
        "account=10000001",
        "server=Exness-MT5Real8",
        "serverOffsetSec=0",
        "symbol=XAUUSD|XAUUSD|3|0.001|100",
        "symbol=XAGUSD|XAGUSD|3|0.001|5000",
        "symbol=EURUSD|EURUSD|5|1e-05|100000",
        "",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(dir, "kandl_quotes.txt"),
      `XAUUSD|2661.205|2661.325|${Date.now()}\n`,
    );
    fs.writeFileSync(
      path.join(dir, "kandl_hist_XAUUSD_15m.csv"),
      "1700000000,2655.000,2660.000,2654.000,2659.500,80\n",
    );
    fs.writeFileSync(
      path.join(dir, "kandl_recent_XAUUSD_15m.csv"),
      "1700000000,2655.000,2661.000,2654.000,2660.500,95\n",
    );

    const callOrder: string[] = [];
    const onHello = vi.fn(() => callOrder.push("hello"));
    const onTick = vi.fn(() => callOrder.push("tick"));
    const onBars = vi.fn((_sym: string, _tf: string, bars: Array<{ volume: number }>) => {
      callOrder.push(`bars:${bars[0]?.volume}`);
    });
    const fb = new FileBridgeSource(dir, {
      onHello,
      onDisconnect: vi.fn(),
      onTick,
      onBars,
    });
    fb.start();
    fb.stop();

    const status = fb.getStatus();
    expect(status.connected).toBe(true);
    expect(status.serverOffsetSec).toBe(0);
    expect(status.symbols).toEqual([
      { symbol: "XAUUSD", brokerSymbol: "XAUUSD", digits: 3, tickSize: 0.001, contractSize: 100 },
      { symbol: "XAGUSD", brokerSymbol: "XAGUSD", digits: 3, tickSize: 0.001, contractSize: 5000 },
      { symbol: "EURUSD", brokerSymbol: "EURUSD", digits: 5, tickSize: 0.00001, contractSize: 100000 },
    ]);

    // History (full then recent) MUST fire before live quotes
    expect(callOrder.slice(0, 3)).toEqual(["bars:80", "bars:95", "tick"]);
    expect(onHello).toHaveBeenCalledWith(
      expect.objectContaining({
        serverOffsetSec: 0,
        symbols: expect.arrayContaining([
          expect.objectContaining({ symbol: "XAUUSD", digits: 3, tickSize: 0.001, contractSize: 100 }),
          expect.objectContaining({ symbol: "XAGUSD", digits: 3, tickSize: 0.001, contractSize: 5000 }),
        ]),
      }),
    );
    expect(onTick).toHaveBeenCalledWith(expect.objectContaining({ symbol: "XAUUSD", bid: 2661.205 }));
    expect(onBars).toHaveBeenNthCalledWith(1, "XAUUSD", "15m", [
      { time: 1700000000, open: 2655, high: 2660, low: 2654, close: 2659.5, volume: 80 },
    ]);
    expect(onBars).toHaveBeenNthCalledWith(2, "XAUUSD", "15m", [
      { time: 1700000000, open: 2655, high: 2661, low: 2654, close: 2660.5, volume: 95 },
    ]);
  });

  it("InstrumentRegistry updates digits, tickSize, contractSize, and pipSize accurately", () => {
    const reg = new InstrumentRegistry(["XAUUSD", "XAGUSD", "EURUSD", "GBPUSD", "EURJPY", "GBPJPY"]);
    reg.updateFromBridge([
      { symbol: "XAUUSD", brokerSymbol: "XAUUSD", digits: 3, tickSize: 0.001, contractSize: 100 },
      { symbol: "XAGUSD", brokerSymbol: "XAGUSD", digits: 3, tickSize: 0.001, contractSize: 5000 },
      { symbol: "EURUSD", brokerSymbol: "EURUSD", digits: 5, tickSize: 0.00001, contractSize: 100000 },
      { symbol: "EURJPY", brokerSymbol: "EURJPY", digits: 3, tickSize: 0.001, contractSize: 100000 },
    ]);

    expect(reg.get("XAUUSD")).toMatchObject({
      digits: 3,
      tickSize: 0.001,
      pipSize: 0.01,
      contractSize: 100,
    });
    expect(reg.get("XAGUSD")).toMatchObject({
      digits: 3,
      tickSize: 0.001,
      pipSize: 0.01,
      contractSize: 5000,
    });
    expect(reg.get("EURUSD")).toMatchObject({
      digits: 5,
      tickSize: 0.00001,
      pipSize: 0.0001,
      contractSize: 100000,
    });
    expect(reg.get("EURJPY")).toMatchObject({
      digits: 3,
      tickSize: 0.001,
      pipSize: 0.01,
      contractSize: 100000,
    });
  });

  it("GET /api/symbols exposes updated digits, tickSize, pipSize, and contractSize", async () => {
    const dir = tmpDir();
    const cfg = makeConfig(dir);
    const store = new SqliteStore(dir);
    const agg = new BarAggregator(store);
    const reg = new InstrumentRegistry(cfg.symbols);
    reg.updateFromBridge([
      { symbol: "XAUUSD", brokerSymbol: "XAUUSD", digits: 3, tickSize: 0.001, contractSize: 100 },
      { symbol: "XAGUSD", brokerSymbol: "XAGUSD", digits: 3, tickSize: 0.001, contractSize: 5000 },
    ]);
    const bus = new FanoutBus();
    const alerts = new AlertEngine(store, cfg);
    const srv = createHubServer({
      config: cfg,
      registry: reg,
      store,
      aggregator: agg,
      bus,
      alerts,
      bridge: {
        getStatus: () => ({ connected: true, lastTickAt: Date.now(), lastHeartbeatAt: Date.now() }),
        requestHistory: () => false,
      },
      getFeedSource: () => "exness-mt5",
    });
    await srv.start();
    const addr = srv.server.address() as net.AddressInfo;
    const symbols = (await fetch(`http://127.0.0.1:${addr.port}/api/symbols`).then((r) => r.json())) as Array<{
      name: string;
      digits: number;
      tickSize: number;
      pipSize: number;
      contractSize: number;
    }>;

    expect(symbols.find((s) => s.name === "XAUUSD")).toMatchObject({
      digits: 3,
      tickSize: 0.001,
      pipSize: 0.01,
      contractSize: 100,
    });
    expect(symbols.find((s) => s.name === "XAGUSD")).toMatchObject({
      digits: 3,
      tickSize: 0.001,
      pipSize: 0.01,
      contractSize: 5000,
    });
    expect(symbols.find((s) => s.name === "EURUSD")).toMatchObject({
      digits: 5,
      tickSize: 0.00001,
      pipSize: 0.0001,
      contractSize: 100000,
    });

    await srv.stop();
    agg.close();
    store.close();
  });

  it("POST /api/bridge/ingest enforces BRIDGE_TOKEN and forwards payload", async () => {
    const dir = tmpDir();
    const cfg = makeConfig(dir, { bridgeTransport: "http", bridgeToken: "top-secret-token" });
    const store = new SqliteStore(dir);
    const agg = new BarAggregator(store);
    const reg = new InstrumentRegistry(cfg.symbols);
    const bus = new FanoutBus();
    const alerts = new AlertEngine(store, cfg);
    const onRemoteIngest = vi.fn();

    const srv = createHubServer({
      config: cfg,
      registry: reg,
      store,
      aggregator: agg,
      bus,
      alerts,
      bridge: {
        getStatus: () => ({ connected: true, lastTickAt: Date.now(), lastHeartbeatAt: Date.now() }),
        requestHistory: () => false,
      },
      getFeedSource: () => "exness-mt5",
      onRemoteIngest,
    });
    await srv.start();
    const addr = srv.server.address() as net.AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    const unauth = await fetch(`${base}/api/bridge/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Bridge-Token": "wrong" },
      body: JSON.stringify({ ticks: [] }),
    });
    expect(unauth.status).toBe(401);

    const ok = await fetch(`${base}/api/bridge/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Bridge-Token": "top-secret-token" },
      body: JSON.stringify({ ticks: [{ symbol: "XAUUSD", bid: 2670, ask: 2670.1 }] }),
    });
    expect(ok.status).toBe(200);
    expect(onRemoteIngest).toHaveBeenCalledTimes(1);

    const health = (await fetch(`${base}/api/health`).then((r) => r.json())) as Record<string, unknown>;
    expect(health.adapter).toEqual({ status: "ok" });

    await srv.stop();
    agg.close();
    store.close();
  });

  it("named tokens give per-person identity, open access fails closed, snapshot + history single-flight", async () => {
    const dir = tmpDir();
    const requestHistory = vi.fn(() => true);
    const cfg = makeConfig(dir, {
      accessTokens: new Map([["secret-a", "alice"]]),
    });
    const store = new SqliteStore(dir);
    const agg = new BarAggregator(store);
    const reg = new InstrumentRegistry(cfg.symbols);
    const bus = new FanoutBus({ coalesceMs: 0 });
    const alerts = new AlertEngine(store, cfg);
    const srv = createHubServer({
      config: cfg,
      registry: reg,
      store,
      aggregator: agg,
      bus,
      alerts,
      bridge: {
        getStatus: () => ({ connected: true, lastTickAt: Date.now(), lastHeartbeatAt: Date.now() }),
        requestHistory,
      },
      getFeedSource: () => "exness-mt5",
    });
    await srv.start();
    const addr = srv.server.address() as net.AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    expect((await fetch(`${base}/api/plan`)).status).toBe(401);
    const plan = (await fetch(`${base}/api/plan`, {
      headers: { Authorization: "Bearer secret-a" },
    }).then((r) => r.json())) as { userId: string };
    expect(plan.userId).toBe("alice");

    // Many devices scrolling back over the same range = one upstream call.
    const candlesUrl = `${base}/api/candles?symbol=XAUUSD&timeframe=15m&limit=500&toMs=${Date.now()}`;
    const auth = { headers: { Authorization: "Bearer secret-a" } };
    await fetch(candlesUrl, auth);
    await fetch(candlesUrl, auth);
    await fetch(candlesUrl, auth);
    expect(requestHistory).toHaveBeenCalledTimes(1);

    // WS connect gets one snapshot frame with seq + quotes + active candles.
    const snapshot = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws/market?token=secret-a&tabId=t1&deviceId=phone`);
      ws.on("message", (raw) => {
        const msg = JSON.parse(String(raw)) as Record<string, unknown>;
        ws.close();
        resolve(msg);
      });
      ws.on("error", reject);
    });
    expect(snapshot.type).toBe("snapshot");
    expect(typeof snapshot.seq).toBe("number");
    expect(Array.isArray(snapshot.quotes)).toBe(true);
    expect(Array.isArray(snapshot.candles)).toBe(true);
    expect(snapshot.feedSource).toBe("live");

    await srv.stop();
    agg.close();
    store.close();

    // No tokens: direct loopback is owner, forwarded (tunnel/proxy) is not.
    const dir2 = tmpDir();
    const cfg2 = makeConfig(dir2);
    const store2 = new SqliteStore(dir2);
    const agg2 = new BarAggregator(store2);
    const srv2 = createHubServer({
      config: cfg2,
      registry: new InstrumentRegistry(cfg2.symbols),
      store: store2,
      aggregator: agg2,
      bus: new FanoutBus({ coalesceMs: 0 }),
      alerts: new AlertEngine(store2, cfg2),
      bridge: {
        getStatus: () => ({ connected: true, lastTickAt: Date.now(), lastHeartbeatAt: Date.now() }),
        requestHistory: () => false,
      },
      getFeedSource: () => "exness-mt5",
    });
    await srv2.start();
    const addr2 = srv2.server.address() as net.AddressInfo;
    const base2 = `http://127.0.0.1:${addr2.port}`;
    expect((await fetch(`${base2}/api/plan`)).status).toBe(200);
    expect(
      (await fetch(`${base2}/api/plan`, { headers: { "X-Forwarded-For": "203.0.113.9" } })).status,
    ).toBe(401);
    await srv2.stop();
    agg2.close();
    store2.close();
  });

  it("supports creating, patching, firing, and listing history for price alerts", async () => {
    const dir = tmpDir();
    const cfg = makeConfig(dir);
    const store = new SqliteStore(dir);
    const agg = new BarAggregator(store);
    const reg = new InstrumentRegistry(cfg.symbols);
    const bus = new FanoutBus();
    const alerts = new AlertEngine(store, cfg);

    const srv = createHubServer({
      config: cfg,
      registry: reg,
      store,
      aggregator: agg,
      bus,
      alerts,
      bridge: {
        getStatus: () => ({ connected: true, lastTickAt: Date.now(), lastHeartbeatAt: Date.now() }),
        requestHistory: () => false,
      },
      getFeedSource: () => "exness-mt5",
    });
    await srv.start();
    const addr = srv.server.address() as net.AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    const created = (await fetch(`${base}/api/alerts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        symbol: "XAUUSD",
        condition: "above",
        targetPrice: 2700,
        note: "Breakout",
        oneShot: true,
        sound: "radar",
        telegramEnabled: false,
      }),
    }).then((r) => r.json())) as { id: string; sound: string; telegramEnabled: boolean };

    expect(created.sound).toBe("radar");
    expect(created.telegramEnabled).toBe(false);

    // Pause via PATCH, then re-enable with updated target price
    const patched = (await fetch(`${base}/api/alerts/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetPrice: 2705, enabled: true, sound: "cash" }),
    }).then((r) => r.json())) as { targetPrice: number; sound: string; enabled: boolean };
    expect(patched).toMatchObject({ targetPrice: 2705, sound: "cash", enabled: true });

    // Trigger via AlertEngine and verify alert_logs history
    const fired: TriggeredAlertEvent[] = [];
    alerts.onAlert((ev) => fired.push(ev));
    const now = Date.now();
    alerts.evaluateTick({ symbol: "XAUUSD", bid: 2704.0, ask: 2704.2, timestamp: now });
    alerts.evaluateTick({ symbol: "XAUUSD", bid: 2706.0, ask: 2706.2, timestamp: now + 1000 });

    expect(fired).toHaveLength(1);
    expect(fired[0]).toMatchObject({
      symbol: "XAUUSD",
      target: 2705,
      sound: "cash",
      telegramEnabled: false,
    });

    const history = (await fetch(`${base}/api/alerts/history`).then((r) => r.json())) as Array<{
      symbol: string;
      target: number;
      label: string;
    }>;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      symbol: "XAUUSD",
      target: 2705,
      label: "Breakout",
    });

    await srv.stop();
    agg.close();
    store.close();
  });
});

describe("NY-Close 4H/1D Alignment & cTrader Open API Adapter", () => {
  it("aligns 4h, 1d, and 1w buckets to 17:00 America/New_York across US EST (winter) and EDT (summer)", () => {
    // Winter (EST, UTC-5): NY 17:00 = 22:00 UTC -> 4H opens at 22:00, 02:00, 06:00, 10:00, 14:00, 18:00 UTC
    const winterTs = Date.UTC(2026, 11, 16, 23, 30, 0); // Dec 16 23:30 UTC (18:30 NY)
    expect(bucketTimeSec(winterTs, "4h", "ny_close")).toBe(Date.UTC(2026, 11, 16, 22, 0, 0) / 1000);
    expect(bucketTimeSec(winterTs, "1d", "ny_close")).toBe(Date.UTC(2026, 11, 16, 22, 0, 0) / 1000);

    const winterNext4h = Date.UTC(2026, 11, 17, 4, 15, 0); // Dec 17 04:15 UTC -> belongs to 02:00 UTC 4H bar
    expect(bucketTimeSec(winterNext4h, "4h", "ny_close")).toBe(Date.UTC(2026, 11, 17, 2, 0, 0) / 1000);
    expect(bucketTimeSec(winterNext4h, "1d", "ny_close")).toBe(Date.UTC(2026, 11, 16, 22, 0, 0) / 1000);

    // Summer (EDT, UTC-4): NY 17:00 = 21:00 UTC -> 4H opens at 21:00, 01:00, 05:00, 09:00, 13:00, 17:00 UTC
    const summerTs = Date.UTC(2026, 6, 15, 22, 30, 0); // Jul 15 22:30 UTC (18:30 NY)
    expect(bucketTimeSec(summerTs, "4h", "ny_close")).toBe(Date.UTC(2026, 6, 15, 21, 0, 0) / 1000);
    expect(bucketTimeSec(summerTs, "1d", "ny_close")).toBe(Date.UTC(2026, 6, 15, 21, 0, 0) / 1000);

    const summerNext4h = Date.UTC(2026, 6, 16, 3, 0, 0); // Jul 16 03:00 UTC -> belongs to 01:00 UTC 4H bar
    expect(bucketTimeSec(summerNext4h, "4h", "ny_close")).toBe(Date.UTC(2026, 6, 16, 1, 0, 0) / 1000);

    // Weekly opens Sunday 17:00 NY (Sun Dec 6 2026 22:00 UTC)
    const wedWinter = Date.UTC(2026, 11, 9, 15, 0, 0);
    expect(bucketTimeSec(wedWinter, "1w", "ny_close")).toBe(Date.UTC(2026, 11, 6, 22, 0, 0) / 1000);
  });

  it("resamples 1h bars into NY-close 4h/1d candles and ignores UTC-aligned broker 4h/1d history", () => {
    const store = new SqliteStore(tmpDir());
    const agg = new BarAggregator(store, "ny_close");

    // 4 consecutive 1h bars starting at 22:00 UTC (17:00 NY winter): 22:00, 23:00, 00:00, 01:00
    const h1Start = Date.UTC(2026, 11, 16, 22, 0, 0) / 1000;
    const hourly = [
      { time: h1Start, open: 2650, high: 2655, low: 2648, close: 2652, volume: 100 },
      { time: h1Start + 3600, open: 2652, high: 2660, low: 2651, close: 2658, volume: 120 },
      { time: h1Start + 7200, open: 2658, high: 2659, low: 2645, close: 2649, volume: 90 },
      { time: h1Start + 10800, open: 2649, high: 2654, low: 2647, close: 2653, volume: 110 },
      // Next 4H starts at 02:00 UTC
      { time: h1Start + 14400, open: 2653, high: 2662, low: 2652, close: 2661, volume: 80 },
    ];

    const resampled = resampleHourlyBars(hourly, "4h", "ny_close");
    expect(resampled).toEqual([
      { time: h1Start, open: 2650, high: 2660, low: 2645, close: 2653, volume: 420 },
      { time: h1Start + 14400, open: 2653, high: 2662, low: 2652, close: 2661, volume: 80 },
    ]);

    agg.ingestHistory("XAUUSD", "1h", hourly);

    // UTC-aligned Exness 4H bar (00:00 UTC) must be ignored in ny_close mode
    const ignored = agg.ingestHistory("XAUUSD", "4h", [
      { time: Date.UTC(2026, 11, 17, 0, 0, 0) / 1000, open: 9999, high: 9999, low: 9999, close: 9999, volume: 1 },
    ]);
    expect(ignored).toBeNull();

    const stored4h = store.getCandles("XAUUSD", "4h");
    expect(stored4h).toHaveLength(2);
    expect(stored4h[0]).toMatchObject({ time: h1Start, open: 2650, high: 2660, low: 2645, close: 2653, volume: 420 });
    expect(stored4h[1]).toMatchObject({ time: h1Start + 14400, open: 2653, close: 2661 });

    agg.close();
    store.close();
  });

  it("heals the forming 1w candle from 1d history even if ticks arrived before 1w or broker omits forming W1", () => {
    const store = new SqliteStore(tmpDir());
    const agg = new BarAggregator(store, "ny_close");

    const sunOpen = Date.UTC(2026, 11, 13, 22, 0, 0) / 1000; // Sun Dec 13 22:00 UTC (Mon trading day)
    const monOpen = Date.UTC(2026, 11, 14, 22, 0, 0) / 1000;
    const tueOpen = Date.UTC(2026, 11, 15, 22, 0, 0) / 1000;
    const wedOpen = Date.UTC(2026, 11, 16, 22, 0, 0) / 1000;

    // Live tick arrives mid-week before 1d/1w history loads
    agg.onTick({
      symbol: "XAUUSD",
      bid: 3688.5,
      ask: 3688.9,
      timestamp: Date.UTC(2026, 11, 17, 13, 0, 0),
    });

    // Upstream 1d history arrives with full Mon-Thu daily bars
    agg.ingestHistory("XAUUSD", "1d", [
      { time: sunOpen, open: 3731.34, high: 3747.73, low: 3654.4, close: 3665.83, volume: 346000 },
      { time: monOpen, open: 3664.83, high: 3726.61, low: 3652.89, close: 3703.29, volume: 335000 },
      { time: tueOpen, open: 3701.53, high: 3706.73, low: 3613.53, close: 3658.1, volume: 340000 },
      { time: wedOpen, open: 3657.32, high: 3698.79, low: 3653.16, close: 3688.5, volume: 100000 },
    ]);

    // Upstream 1w history omits the still-forming week (only returns previous closed week)
    agg.ingestHistory("XAUUSD", "1w", [
      {
        time: Date.UTC(2026, 11, 6, 22, 0, 0) / 1000,
        open: 3787.94,
        high: 3854.19,
        low: 3641.54,
        close: 3731.21,
        volume: 1821618,
      },
    ]);

    const active1w = agg.getActiveCandle("XAUUSD", "1w");
    expect(active1w).toMatchObject({
      time: sunOpen,
      open: 3731.34,
      high: 3747.73,
      low: 3613.53,
      close: 3688.5,
      volume: 1121000,
    });

    // Also verify seedFromStore heals a previously corrupted 1w row in SQLite
    store.upsertCandles("XAUUSD", "1w", [
      { time: sunOpen, open: 3655.26, high: 3698.79, low: 3653.16, close: 3688.5, volume: 100000 },
    ]);
    const agg2 = new BarAggregator(store, "ny_close");
    agg2.seedFromStore(["XAUUSD"]);
    expect(agg2.getActiveCandle("XAUUSD", "1w")).toMatchObject({
      time: sunOpen,
      open: 3731.34,
      high: 3747.73,
      low: 3613.53,
      close: 3688.5,
      volume: 1121000,
    });

    agg2.close();
    agg.close();
    store.close();
  });

  it("FileBridgeSource normalizes GMT+2 broker server timestamps to true UTC", () => {
    const dir = tmpDir();
    // Simulate OANDA Global Markets MT5 (GMT+2 in winter = serverOffsetSec ~7200)
    const serverBarTime = Date.UTC(2026, 11, 17, 0, 0, 0) / 1000; // 00:00 server time = Dec 16 22:00 UTC
    fs.writeFileSync(
      path.join(dir, "kandl_status.txt"),
      ["account=999", "server=OANDA-MT5Demo", "serverOffsetSec=7201", "symbol=XAUUSD|XAUUSD|2|0.01|100", ""].join("\n"),
    );
    fs.writeFileSync(
      path.join(dir, "kandl_hist_XAUUSD_4h.csv"),
      `${serverBarTime},2650.00,2660.00,2645.00,2655.00,400\n`,
    );

    const onBars = vi.fn();
    const fb = new FileBridgeSource(dir, {
      onHello: vi.fn(),
      onDisconnect: vi.fn(),
      onTick: vi.fn(),
      onBars,
    });
    fb.start();
    fb.stop();

    expect(onBars).toHaveBeenCalledWith("XAUUSD", "4h", [
      {
        time: Date.UTC(2026, 11, 16, 22, 0, 0) / 1000,
        open: 2650,
        high: 2660,
        low: 2645,
        close: 2655,
        volume: 400,
      },
    ]);
  });

  it("CTraderBridgeSource completes Open API JSON handshake, decodes trendbars, and streams delta spot ticks", async () => {
    expect(
      resolveCTraderSymbol("XAUUSD", [
        { symbolId: 1, symbolName: "EUR/USD", enabled: true },
        { symbolId: 41, symbolName: "XAU/USD", enabled: true },
      ]),
    ).toEqual({ symbolId: 41, symbolName: "XAU/USD" });

    expect(
      decodeCTraderTrendbars(
        [
          {
            utcTimestampInMinutes: 29_955_000,
            low: 265000000,
            deltaOpen: 200000,
            deltaHigh: 800000,
            deltaClose: 500000,
            volume: 320,
          },
        ],
        2,
      ),
    ).toEqual([
      {
        time: 29_955_000 * 60,
        open: 2652,
        high: 2658,
        low: 2650,
        close: 2655,
        volume: 320,
      },
    ]);

    // End-to-end handshake test against a local mock cTrader JSON WebSocket server
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((resolve) => wss.once("listening", resolve));
    const port = (wss.address() as net.AddressInfo).port;

    wss.on("connection", (ws) => {
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as {
          clientMsgId?: string;
          payloadType: number;
          payload: Record<string, unknown>;
        };
        const reply = (payloadType: number, payload: Record<string, unknown>) =>
          ws.send(JSON.stringify({ clientMsgId: msg.clientMsgId, payloadType, payload }));

        if (msg.payloadType === CTRADER_PAYLOAD.APPLICATION_AUTH_REQ) {
          reply(CTRADER_PAYLOAD.APPLICATION_AUTH_RES, {});
        } else if (msg.payloadType === CTRADER_PAYLOAD.GET_ACCOUNTS_BY_ACCESS_TOKEN_REQ) {
          reply(CTRADER_PAYLOAD.GET_ACCOUNTS_BY_ACCESS_TOKEN_RES, {
            accessToken: "demo-tok",
            ctidTraderAccount: [
              { ctidTraderAccountId: 777001, isLive: false, traderLogin: 500123, brokerTitleShort: "Spotware" },
            ],
          });
        } else if (msg.payloadType === CTRADER_PAYLOAD.ACCOUNT_AUTH_REQ) {
          reply(CTRADER_PAYLOAD.ACCOUNT_AUTH_RES, { ctidTraderAccountId: 777001 });
        } else if (msg.payloadType === CTRADER_PAYLOAD.SYMBOLS_LIST_REQ) {
          reply(CTRADER_PAYLOAD.SYMBOLS_LIST_RES, {
            ctidTraderAccountId: 777001,
            symbol: [{ symbolId: 41, symbolName: "XAUUSD", enabled: true }],
          });
        } else if (msg.payloadType === CTRADER_PAYLOAD.SYMBOL_BY_ID_REQ) {
          reply(CTRADER_PAYLOAD.SYMBOL_BY_ID_RES, {
            ctidTraderAccountId: 777001,
            symbol: [{ symbolId: 41, digits: 2, lotSize: 10000 }],
          });
        } else if (msg.payloadType === CTRADER_PAYLOAD.SUBSCRIBE_SPOTS_REQ) {
          reply(CTRADER_PAYLOAD.SUBSCRIBE_SPOTS_RES, { ctidTraderAccountId: 777001 });
          // Send delta bid-only then ask-only spot events
          ws.send(
            JSON.stringify({
              payloadType: CTRADER_PAYLOAD.SPOT_EVENT,
              payload: { ctidTraderAccountId: 777001, symbolId: 41, bid: 266015000, timestamp: 1700000100000 },
            }),
          );
          ws.send(
            JSON.stringify({
              payloadType: CTRADER_PAYLOAD.SPOT_EVENT,
              payload: { ctidTraderAccountId: 777001, symbolId: 41, ask: 266035000, timestamp: 1700000100500 },
            }),
          );
        } else if (msg.payloadType === CTRADER_PAYLOAD.GET_TRENDBARS_REQ) {
          reply(CTRADER_PAYLOAD.GET_TRENDBARS_RES, {
            ctidTraderAccountId: 777001,
            symbolId: 41,
            period: msg.payload.period,
            trendbar: [
              {
                utcTimestampInMinutes: 29_955_000,
                low: 265900000,
                deltaOpen: 100000,
                deltaHigh: 300000,
                deltaClose: 200000,
                volume: 50,
              },
            ],
          });
        }
      });
    });

    const onHello = vi.fn();
    const onTick = vi.fn();
    const onBars = vi.fn();
    const bridge = new CTraderBridgeSource(
      {
        env: "demo",
        clientId: "cid",
        clientSecret: "csec",
        accessToken: "demo-tok",
        refreshToken: "",
        wsUrl: `ws://127.0.0.1:${port}`,
      },
      ["XAUUSD"],
      {
        onHello,
        onDisconnect: vi.fn(),
        onTick,
        onBars,
      },
    );

    await bridge.start();
    await new Promise((r) => setTimeout(r, 200));

    expect(bridge.getStatus().connected).toBe(true);
    expect(onHello).toHaveBeenCalledWith(
      expect.objectContaining({
        connected: true,
        account: 500123,
        server: "cTrader Demo (Spotware)",
      }),
    );
    expect(onTick).toHaveBeenCalledWith({
      symbol: "XAUUSD",
      bid: 2660.15,
      ask: 2660.35,
      timestamp: 1700000100500,
    });
    expect(onBars).toHaveBeenCalledWith(
      "XAUUSD",
      "1h",
      [{ time: 29_955_000 * 60, open: 2660, high: 2662, low: 2659, close: 2661, volume: 50 }],
    );

    await bridge.stop();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  });

  it("isOriginAllowed matches exact origins and safe Vercel project wildcards without subdomain injection", () => {
    const allow = [
      "https://kandl-charts.vercel.app",
      "https://kandl-charts-*-thomas108s-projects.vercel.app",
      "https://kandl-charts.fly.dev",
    ];
    expect(isOriginAllowed("https://kandl-charts.vercel.app", allow)).toBe(true);
    expect(
      isOriginAllowed("https://kandl-charts-3mtj553ab-thomas108s-projects.vercel.app", allow),
    ).toBe(true);
    expect(
      isOriginAllowed("https://kandl-charts-git-main-thomas108s-projects.vercel.app", allow),
    ).toBe(true);
    expect(isOriginAllowed("https://evil.vercel.app", allow)).toBe(false);
    expect(
      isOriginAllowed("https://kandl-charts-evil.com-thomas108s-projects.vercel.app", allow),
    ).toBe(false);
    expect(
      isOriginAllowed("http://kandl-charts-3mtj553ab-thomas108s-projects.vercel.app", allow),
    ).toBe(false);
  });

  it("supports /api/symbols/search with smart aliases and /api/symbols/subscribe on-demand activation", async () => {
    const dataDir = tmpDir();
    const config = makeConfig(dataDir, {
      symbols: ["XAUUSD", "EURUSD"],
      allowedOrigins: [
        "https://kandl-charts.vercel.app",
        "https://kandl-charts-*-thomas108s-projects.vercel.app",
      ],
    });
    const registry = new InstrumentRegistry(config.symbols);
    const store = new SqliteStore(dataDir);
    const aggregator = new BarAggregator(store);
    const bus = new FanoutBus({ coalesceMs: 0 });
    const alerts = new AlertEngine(store, config);

    const mockCatalog = [
      {
        symbolId: 41,
        name: "XAUUSD",
        brokerSymbol: "XAUUSD",
        displayName: "Gold / US Dollar",
        description: "Spot Gold",
        category: "METALS",
        subscribed: true,
      },
      {
        symbolId: 55,
        name: "USDJPY",
        brokerSymbol: "USDJPY",
        displayName: "US Dollar / Japanese Yen",
        description: "USD vs JPY",
        category: "FOREX",
        subscribed: false,
      },
      {
        symbolId: 90,
        name: "US500",
        brokerSymbol: "US500",
        displayName: "S&P 500 Index",
        description: "US 500 Cash Index",
        category: "INDICES",
        subscribed: false,
      },
    ];

    const hub = createHubServer({
      config,
      registry,
      store,
      aggregator,
      bus,
      alerts,
      bridge: {
        getStatus: () => ({ connected: true, lastTickAt: Date.now(), lastHeartbeatAt: Date.now() }),
        requestHistory: () => true,
        searchCatalog: () => mockCatalog,
        subscribeSymbol: async (sym) => {
          if (sym === "USDJPY") {
            return {
              symbol: "USDJPY",
              brokerSymbol: "USDJPY",
              digits: 3,
              tickSize: 0.001,
              contractSize: 100000,
              displayName: "US Dollar / Japanese Yen",
              category: "FOREX",
            };
          }
          return null;
        },
      },
      getFeedSource: () => "ctrader",
    });

    await hub.start();
    const addr = hub.server.address() as net.AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      // Wildcard CORS header returned for Vercel deployment preview URL
      const corsRes = await fetch(`${base}/api/health`, {
        headers: { Origin: "https://kandl-charts-isibypuwb-thomas108s-projects.vercel.app" },
      });
      expect(corsRes.headers.get("access-control-allow-origin")).toBe(
        "https://kandl-charts-isibypuwb-thomas108s-projects.vercel.app",
      );

      // Search by alias ("gold"), slash ("xau/usd"), and catalog pair ("sp500")
      const goldSearch = (await (await fetch(`${base}/api/symbols/search?q=gold`)).json()) as Array<{
        name: string;
        subscribed: boolean;
      }>;
      expect(goldSearch[0]?.name).toBe("XAUUSD");
      expect(goldSearch[0]?.subscribed).toBe(true);

      const slashSearch = (await (await fetch(`${base}/api/symbols/search?q=xau/usd`)).json()) as Array<{
        name: string;
      }>;
      expect(slashSearch[0]?.name).toBe("XAUUSD");

      const spSearch = (await (await fetch(`${base}/api/symbols/search?q=sp500`)).json()) as Array<{
        name: string;
        subscribed: boolean;
      }>;
      expect(spSearch[0]?.name).toBe("US500");
      expect(spSearch[0]?.subscribed).toBe(false);

      // Dynamically subscribe to USDJPY
      const subRes = await fetch(`${base}/api/symbols/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: "USD/JPY", timeframe: "15m" }),
      });
      expect(subRes.status).toBe(200);
      const spec = (await subRes.json()) as { name: string; digits: number; category: string };
      expect(spec.name).toBe("USDJPY");
      expect(spec.digits).toBe(3);
      expect(spec.category).toBe("FOREX");
      expect(registry.has("USDJPY")).toBe(true);

      // Unknown symbol returns 404
      const missingRes = await fetch(`${base}/api/symbols/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: "FAKESYM" }),
      });
      expect(missingRes.status).toBe(404);
    } finally {
      await hub.stop();
      aggregator.close();
      store.close();
    }
  });
});


describe("hub HTTP proxy-safety (Cloudflare -> Fly -> hub)", () => {
  it("server timeouts are ordered keepAlive < headers < request and above proxy idle reuse", async () => {
    const dir = tmpDir();
    const cfg = makeConfig(dir);
    const store = new SqliteStore(dir);
    const agg = new BarAggregator(store);
    const reg = new InstrumentRegistry(cfg.symbols);
    const bus = new FanoutBus();
    const alerts = new AlertEngine(store, cfg);
    const srv = createHubServer({
      config: cfg,
      registry: reg,
      store,
      aggregator: agg,
      bus,
      alerts,
      bridge: {
        getStatus: () => ({ connected: true, lastTickAt: Date.now(), lastHeartbeatAt: Date.now() }),
        requestHistory: () => false,
      },
      getFeedSource: () => "exness-mt5",
    });
    try {
      // Regression: headers 10s < keepAlive 30s + request 15s reaped
      // pooled proxy origin sockets mid-reuse / mid-response, which
      // surfaced as IncompleteRead drops only on the Cloudflare path.
      expect(srv.server.keepAliveTimeout).toBe(HUB_HTTP_TIMEOUTS.keepAliveTimeoutMs);
      expect(srv.server.headersTimeout).toBe(HUB_HTTP_TIMEOUTS.headersTimeoutMs);
      expect(srv.server.requestTimeout).toBe(HUB_HTTP_TIMEOUTS.requestTimeoutMs);
      expect(HUB_HTTP_TIMEOUTS.keepAliveTimeoutMs).toBeGreaterThan(60_000);
      expect(HUB_HTTP_TIMEOUTS.headersTimeoutMs).toBeGreaterThan(HUB_HTTP_TIMEOUTS.keepAliveTimeoutMs);
      expect(HUB_HTTP_TIMEOUTS.requestTimeoutMs).toBeGreaterThan(HUB_HTTP_TIMEOUTS.headersTimeoutMs);
      expect(HUB_HTTP_TIMEOUTS.requestTimeoutMs).toBeLessThan(100_000);

      await srv.start();
      const addr = srv.server.address() as net.AddressInfo;
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/health`);
      const body = await res.text();
      expect(res.status).toBe(200);
      // Known-length framing, never chunked (lost final 0-chunk
      // through the proxy chain read as a truncated body).
      expect(res.headers.get("transfer-encoding")).toBeNull();
      expect(Number(res.headers.get("content-length"))).toBe(Buffer.byteLength(body, "utf8"));

      // `Connection: close` must not close our socket after the
      // response (tail truncation through Cloudflare -> Fly).
      const closeRes = await fetch(`http://127.0.0.1:${addr.port}/api/health`, {
        headers: { Connection: "close" },
      });
      await closeRes.text();
      expect(closeRes.headers.get("connection")).toBe("keep-alive");
    } finally {
      await srv.stop();
      agg.close();
      store.close();
    }
  });
});
