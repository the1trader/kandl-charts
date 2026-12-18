import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HubConfig } from "../config.ts";
import { InstrumentRegistry } from "../instruments.ts";
import { createHubServer } from "../server.ts";
import { AlertEngine, type TriggeredAlertEvent } from "../services/alertEngine.ts";
import { PLAN_LIMITS, resolveAlertTier, startOfUtcDayMs } from "../services/entitlements.ts";
import { FanoutBus } from "../services/fanoutBus.ts";
import type { TelegramBotService } from "../services/telegramBot.ts";
import { SqliteStore } from "../store/sqliteStore.ts";
import { BarAggregator } from "../services/barAggregator.ts";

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
    accessTokens: new Map([["alice-secret", "alice"]]),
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
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-alert-limits-"));
  tempDirs.push(d);
  return d;
}
afterEach(() => {
  vi.useRealTimers();
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function seedAlert(store: SqliteStore, userId: string, i: number, enabled = true) {
  return store.createAlert({
    id: `${userId}-alert-${i}`,
    userId,
    symbol: "XAUUSD",
    condition: "cross",
    targetPrice: 3000 + i,
    note: "",
    enabled,
    oneShot: false,
  });
}

describe("alert abuse entitlements", () => {
  it("free 10/20/300, pro 50/100/120, premium 200/500/60; creation caps unchanged", () => {
    expect(PLAN_LIMITS.free).toMatchObject({
      alertsPerDay: 30, maxActiveAlerts: 10, telegramNotificationsPerDay: 20, alertCooldownSec: 300,
    });
    expect(PLAN_LIMITS.pro).toMatchObject({
      alertsPerDay: 100, maxActiveAlerts: 50, telegramNotificationsPerDay: 100, alertCooldownSec: 120,
    });
    expect(PLAN_LIMITS.premium).toMatchObject({
      alertsPerDay: 200, maxActiveAlerts: 200, telegramNotificationsPerDay: 500, alertCooldownSec: 60,
    });
  });

  it("owner/admin are premium-equivalent; USER_TIERS may key by username", () => {
    const opts = {
      userTiers: { bob: "pro" as const, carol: "premium" as const },
      adminUsers: new Set(["owner", "thomas"]),
    };
    expect(resolveAlertTier("owner", opts)).toBe("premium");
    expect(resolveAlertTier("usr_x", { ...opts, username: "thomas" })).toBe("premium");
    expect(resolveAlertTier("bob", opts)).toBe("pro");
    expect(resolveAlertTier("usr_y", { ...opts, username: "carol" })).toBe("premium");
    expect(resolveAlertTier("alice", opts)).toBe("free");
  });
});

describe("active alert cap over HTTP", () => {
  it("POST 11th enabled alert 403s for free; PATCH re-enable respects the cap", async () => {
    const dir = tmpDir();
    const cfg = makeConfig(dir);
    const store = new SqliteStore(dir);
    const agg = new BarAggregator(store);
    const alerts = new AlertEngine(store, cfg);
    const srv = createHubServer({
      config: cfg,
      registry: new InstrumentRegistry(cfg.symbols),
      store,
      aggregator: agg,
      bus: new FanoutBus(),
      alerts,
      bridge: {
        getStatus: () => ({ connected: true, lastTickAt: Date.now(), lastHeartbeatAt: Date.now() }),
        requestHistory: () => false,
      },
      getFeedSource: () => "exness-mt5",
    });
    await srv.start();
    const base = `http://127.0.0.1:${(srv.server.address() as net.AddressInfo).port}`;
    const auth = { "Content-Type": "application/json", Authorization: "Bearer alice-secret" };
    try {
      for (let i = 0; i < 10; i++) seedAlert(store, "alice", i);
      const disabled = seedAlert(store, "alice", 99, false);

      const over = await fetch(`${base}/api/alerts`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ symbol: "XAUUSD", condition: "above", targetPrice: 4000 }),
      });
      expect(over.status).toBe(403);
      expect(await over.json()).toMatchObject({ code: "ALERT_ACTIVE_LIMIT", limit: 10, used: 10, tier: "free" });

      const reEnable = await fetch(`${base}/api/alerts/${disabled.id}`, {
        method: "PATCH",
        headers: auth,
        body: JSON.stringify({ enabled: true }),
      });
      expect(reEnable.status).toBe(403);
      expect(await reEnable.json()).toMatchObject({ code: "ALERT_ACTIVE_LIMIT" });

      // Disabling one frees a slot for both create and re-enable paths.
      const off = await fetch(`${base}/api/alerts/alice-alert-0`, {
        method: "PATCH",
        headers: auth,
        body: JSON.stringify({ enabled: false }),
      });
      expect(off.status).toBe(200);
      const on = await fetch(`${base}/api/alerts/${disabled.id}`, {
        method: "PATCH",
        headers: auth,
        body: JSON.stringify({ enabled: true }),
      });
      expect(on.status).toBe(200);
      expect(store.countActiveAlerts("alice")).toBe(10);
    } finally {
      await srv.stop();
      agg.close();
      store.close();
    }
  });
});

function fakeTelegram() {
  return { sendAlertToUser: vi.fn(async () => ({ ok: true })) };
}

describe("telegram daily cap + tier cooldown (engine)", () => {
  it("over daily cap: in-app event + log still happen, Telegram skipped", () => {
    const dir = tmpDir();
    const store = new SqliteStore(dir);
    const tg = fakeTelegram();
    const engine = new AlertEngine(store, makeConfig(dir), tg as unknown as TelegramBotService);
    const fired: TriggeredAlertEvent[] = [];
    engine.onAlert((ev) => fired.push(ev));

    // Exhaust alice's free 20/day Telegram budget with persisted log rows.
    for (let i = 0; i < 20; i++) {
      store.recordAlertLog({
        id: `seed-${i}`, userId: "alice", source: "price_alert", symbol: "XAUUSD",
        price: 3000, target: 3000, direction: "above", label: "seed",
        timestamp: startOfUtcDayMs() + i * 1000, telegramSent: true,
      });
    }
    expect(store.countTelegramSendsSince("alice", startOfUtcDayMs())).toBe(20);

    store.setStorage("alice", "oc_drawings_XAUUSD", JSON.stringify([
      { id: "line-1", type: "horizontal", price: 2650, alertEnabled: true },
    ]));
    const now = Date.now();
    engine.evaluateTick({ symbol: "XAUUSD", bid: 2649, ask: 2649.2, timestamp: now });
    engine.evaluateTick({ symbol: "XAUUSD", bid: 2650.4, ask: 2650.6, timestamp: now + 1000 });

    expect(fired).toHaveLength(1);
    expect(tg.sendAlertToUser).not.toHaveBeenCalled();
    const logs = store.listAlertLogs("alice", 5);
    expect(logs[0]).toMatchObject({ source: "drawing", telegramSent: false });
    store.close();
  });

  it("under cap sends and reserves the send in alert_logs", () => {
    const dir = tmpDir();
    const store = new SqliteStore(dir);
    const tg = fakeTelegram();
    const engine = new AlertEngine(store, makeConfig(dir), tg as unknown as TelegramBotService);
    store.setStorage("alice", "oc_drawings_XAUUSD", JSON.stringify([
      { id: "line-1", type: "horizontal", price: 2650, alertEnabled: true },
    ]));
    const now = Date.now();
    engine.evaluateTick({ symbol: "XAUUSD", bid: 2649, ask: 2649.2, timestamp: now });
    engine.evaluateTick({ symbol: "XAUUSD", bid: 2650.4, ask: 2650.6, timestamp: now + 1000 });
    expect(tg.sendAlertToUser).toHaveBeenCalledTimes(1);
    expect(store.countTelegramSendsSince("alice", startOfUtcDayMs())).toBe(1);
    store.close();
  });

  it("free repeat cooldown is 300s; owner stays at 60s", () => {
    vi.useFakeTimers();
    const t0 = Date.UTC(2026, 11, 18, 12, 0, 0);
    vi.setSystemTime(t0);
    const dir = tmpDir();
    const store = new SqliteStore(dir);
    const engine = new AlertEngine(store, makeConfig(dir), fakeTelegram() as unknown as TelegramBotService);
    const fired: TriggeredAlertEvent[] = [];
    engine.onAlert((ev) => fired.push(ev));

    for (const userId of ["alice", "owner"]) {
      store.createAlert({
        id: `${userId}-repeat`, userId, symbol: "XAUUSD", condition: "cross",
        targetPrice: 100, note: "", enabled: true, oneShot: false,
      });
    }
    const tick = (mid: number, ts: number) =>
      engine.evaluateTick({ symbol: "XAUUSD", bid: mid - 0.1, ask: mid + 0.1, timestamp: ts });

    tick(99, t0);
    tick(101, t0 + 1000); // both fire
    expect(fired).toHaveLength(2);

    vi.setSystemTime(t0 + 61_000);
    tick(99, t0 + 61_000);
    tick(101, t0 + 62_000); // owner (60s) refires, alice (300s) blocked
    expect(fired).toHaveLength(3);
    expect(fired[2]!.userId).toBe("owner");

    vi.setSystemTime(t0 + 301_000);
    tick(99, t0 + 301_000);
    tick(101, t0 + 302_000); // alice refires after 300s
    expect(fired.filter((e) => e.userId === "alice")).toHaveLength(2);
    store.close();
  });

  it("drawing alerts capped at maxActiveAlerts, oldest first", () => {
    const dir = tmpDir();
    const store = new SqliteStore(dir);
    const engine = new AlertEngine(store, makeConfig(dir), fakeTelegram() as unknown as TelegramBotService);
    const fired: TriggeredAlertEvent[] = [];
    engine.onAlert((ev) => fired.push(ev));

    // 11 alert-enabled drawings for free alice (cap 10): the 11th never fires.
    const drawings = Array.from({ length: 11 }, (_, i) => ({
      id: `line-${i}`, type: "horizontal", price: 2000 + i * 100, alertEnabled: true,
    }));
    store.setStorage("alice", "oc_drawings_XAUUSD", JSON.stringify(drawings));
    const now = Date.now();
    // Cross only the 11th line (3000) from below without crossing others first:
    // start above line-10 (2900) so only the 3000 crossing straddles.
    engine.evaluateTick({ symbol: "XAUUSD", bid: 2950, ask: 2950.2, timestamp: now });
    engine.evaluateTick({ symbol: "XAUUSD", bid: 3050, ask: 3050.2, timestamp: now + 1000 });
    expect(fired).toHaveLength(0);
    // Cross back down through 2900 (line-10, within cap) fires.
    engine.evaluateTick({ symbol: "XAUUSD", bid: 2850, ask: 2850.2, timestamp: now + 2000 });
    expect(fired).toHaveLength(1);
    store.close();
  });
});
