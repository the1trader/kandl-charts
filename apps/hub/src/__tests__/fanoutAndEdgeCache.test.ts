import fs from "node:fs";
import type net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import type { HubConfig } from "../config.ts";
import { InstrumentRegistry } from "../instruments.ts";
import { createHubServer } from "../server.ts";
import { AlertEngine } from "../services/alertEngine.ts";
import { BarAggregator } from "../services/barAggregator.ts";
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
    candleSessionAlignment: "ny_close",
    ctrader: { env: "demo", clientId: "", clientSecret: "", accessToken: "", refreshToken: "" },
    simFallback: false,
    symbols: ["XAUUSD", "EURUSD"],
    binanceCryptoEnabled: false,
    cryptoSymbols: [],
    dataDir,
    webDistDir: path.join(dataDir, "dist"),
    bridgeFileDir: path.join(dataDir, "mt5-files"),
    bridgeTransport: "tcp",
    remoteHubUrl: "",
    allowedOrigins: [],
    accessTokens: new Map([["owner-secret", "owner"]]),
    allowOpenAccess: false,
    fanoutCoalesceMs: 0,
    telegramBotToken: "",
    telegramBotUsername: "kandlchartsbot",
    telegramChatId: "",
    telegramCooldownSec: 60,
    telegramPollEnabled: false,
    adminUsers: new Set(["owner"]),
    publicWatchEnabled: true,
    maxTotalWs: 20,
    maxAnonWs: 10,
    maxAnonWsPerIp: 10,
    anonMaxCandleBars: 300,
    maxDailyEgressMb: 0,
    ...overrides,
  };
}

const tempDirs: string[] = [];
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-fanout-cache-"));
  tempDirs.push(d);
  return d;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("Per-pane WS candle topic filtering & /api/candles ETag + Cloudflare edge cache", () => {
  it("streams only subscribed symbol:timeframe candle topics while keeping ticks live and preserving 1m vs 1M case", async () => {
    const dir = tmpDir();
    const cfg = makeConfig(dir);
    const registry = new InstrumentRegistry(cfg.symbols);
    const store = new SqliteStore(path.join(dir, "hub.sqlite"));
    const aggregator = new BarAggregator(store, "ny_close");
    const bus = new FanoutBus({ coalesceMs: 0 });
    const alerts = new AlertEngine(store, cfg);
    const hub = createHubServer({
      config: cfg,
      registry,
      store,
      aggregator,
      bus,
      alerts,
      bridge: {
        getStatus: () => ({ connected: true, lastTickAt: Date.now(), lastHeartbeatAt: Date.now() }),
        requestHistory: () => false,
      },
      getFeedSource: () => "ctrader",
    });

    await hub.start();
    const port = (hub.server.address() as net.AddressInfo).port;

    const receivedScoped: Array<Record<string, unknown>> = [];
    const receivedLegacy: Array<Record<string, unknown>> = [];

    const wsScoped = new WebSocket(`ws://127.0.0.1:${port}/ws/market?tabId=scoped`);
    const wsLegacy = new WebSocket(`ws://127.0.0.1:${port}/ws/market?tabId=legacy`);

    await Promise.all([
      new Promise<void>((resolve) => wsScoped.once("open", () => resolve())),
      new Promise<void>((resolve) => wsLegacy.once("open", () => resolve())),
    ]);

    wsScoped.on("message", (d) => receivedScoped.push(JSON.parse(String(d)) as Record<string, unknown>));
    wsLegacy.on("message", (d) => receivedLegacy.push(JSON.parse(String(d)) as Record<string, unknown>));

    // Scoped client subscribes ONLY to XAUUSD:15m (and 1M monthly, NOT 1m minute)
    wsScoped.send(JSON.stringify({ type: "subscribe", candles: ["xauusd:15m", "XAUUSD:1M"] }));
    wsScoped.send(JSON.stringify({ type: "ping" }));
    await new Promise<void>((resolve) => {
      const check = () => {
        if (receivedScoped.some((m) => m.type === "pong")) resolve();
        else setTimeout(check, 5);
      };
      check();
    });

    // Broadcast ticks for both symbols + candles across multiple timeframes
    bus.broadcast({ type: "tick", symbol: "XAUUSD", bid: 2650, ask: 2650.2, timestamp: 1_700_000_000_000 });
    bus.broadcast({ type: "tick", symbol: "EURUSD", bid: 1.08, ask: 1.0801, timestamp: 1_700_000_000_000 });
    bus.broadcast({
      type: "candle",
      symbol: "XAUUSD",
      timeframe: "15m",
      open: 2649,
      high: 2651,
      low: 2648,
      close: 2650,
      volume: 10,
      timestamp: 1_700_000_000,
    });
    bus.broadcast({
      type: "candle",
      symbol: "XAUUSD",
      timeframe: "1m",
      open: 2650,
      high: 2650.5,
      low: 2649.8,
      close: 2650,
      volume: 2,
      timestamp: 1_700_000_000,
    });
    bus.broadcast({
      type: "candle",
      symbol: "XAUUSD",
      timeframe: "1M",
      open: 2600,
      high: 2680,
      low: 2590,
      close: 2650,
      volume: 500,
      timestamp: 1_700_000_000,
    });
    bus.broadcast({
      type: "candle",
      symbol: "EURUSD",
      timeframe: "15m",
      open: 1.08,
      high: 1.081,
      low: 1.079,
      close: 1.08,
      volume: 5,
      timestamp: 1_700_000_000,
    });

    await new Promise((r) => setTimeout(r, 25));

    const scopedCandles = receivedScoped
      .filter((m) => m.type === "candle")
      .map((m) => `${String(m.symbol)}:${String(m.timeframe)}`);
    const scopedTicks = receivedScoped
      .filter((m) => m.type === "tick")
      .map((m) => String(m.symbol));

    expect(scopedTicks).toEqual(["XAUUSD", "EURUSD"]);
    expect(scopedCandles).toEqual(["XAUUSD:15m", "XAUUSD:1M"]);

    // Legacy client (no `candles` filter sent) still receives all 4 candle frames
    const legacyCandles = receivedLegacy.filter((m) => m.type === "candle");
    expect(legacyCandles).toHaveLength(4);

    wsScoped.close();
    wsLegacy.close();
    await hub.stop();
    store.close();
  });

  it("emits public Cloudflare s-maxage on anon base /api/candles, private on authed, and 304 on matching ETag", async () => {
    const dir = tmpDir();
    const cfg = makeConfig(dir);
    const registry = new InstrumentRegistry(cfg.symbols);
    const store = new SqliteStore(path.join(dir, "hub.sqlite"));
    const aggregator = new BarAggregator(store, "ny_close");
    const bus = new FanoutBus({ coalesceMs: 0 });
    const alerts = new AlertEngine(store, cfg);
    store.upsertCandles("XAUUSD", "15m", [
      { time: 1_700_000_100, open: 2600, high: 2605, low: 2599, close: 2603, volume: 12 },
      { time: 1_700_001_000, open: 2603, high: 2608, low: 2601, close: 2607, volume: 19 },
    ]);

    const hub = createHubServer({
      config: cfg,
      registry,
      store,
      aggregator,
      bus,
      alerts,
      bridge: {
        getStatus: () => ({ connected: true, lastTickAt: Date.now(), lastHeartbeatAt: Date.now() }),
        requestHistory: () => false,
      },
      getFeedSource: () => "ctrader",
    });

    await hub.start();
    const port = (hub.server.address() as net.AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    // Anonymous base TF -> public edge-cacheable + ETag + Vary
    const anonRes = await fetch(`${base}/api/candles?symbol=XAUUSD&timeframe=15m&limit=300`);
    expect(anonRes.status).toBe(200);
    expect(anonRes.headers.get("cache-control")).toContain("public");
    expect(anonRes.headers.get("cache-control")).toContain("s-maxage=10");
    expect(anonRes.headers.get("vary")).toContain("Authorization");
    const etag = anonRes.headers.get("etag");
    expect(etag).toBeTruthy();

    // Conditional If-None-Match -> 304 Not Modified with empty body
    const notMod = await fetch(`${base}/api/candles?symbol=XAUUSD&timeframe=15m&limit=300`, {
      headers: { "If-None-Match": etag! },
    });
    expect(notMod.status).toBe(304);
    expect(await notMod.text()).toBe("");

    // Authenticated request -> private Cache-Control (never shared at CDN edge)
    const authedRes = await fetch(`${base}/api/candles?symbol=XAUUSD&timeframe=15m&limit=1000`, {
      headers: { Authorization: "Bearer owner-secret" },
    });
    expect(authedRes.status).toBe(200);
    expect(authedRes.headers.get("cache-control")).toContain("private");
    expect(authedRes.headers.get("cache-control")).not.toContain("public");

    await hub.stop();
    store.close();
  });
});
