import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TcpBridgeServer } from "../bridge/tcpBridge.ts";
import type { HubConfig } from "../config.ts";
import { InstrumentRegistry } from "../instruments.ts";
import { AlertEngine, type TriggeredAlertEvent } from "../services/alertEngine.ts";
import { BarAggregator, bucketTimeSec } from "../services/barAggregator.ts";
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
    simFallback: false,
    symbols: ["XAUUSD", "XAGUSD", "EURUSD", "GBPUSD", "EURJPY", "GBPJPY"],
    dataDir,
    webDistDir: path.join(dataDir, "dist"),
    bridgeFileDir: path.join(dataDir, "mt5-files"),
    bridgeTransport: "tcp",
    accessTokens: new Set(),
    telegramBotToken: "",
    telegramChatId: "",
    telegramCooldownSec: 60,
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
