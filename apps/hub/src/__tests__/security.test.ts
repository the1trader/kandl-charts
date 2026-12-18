import fs from "node:fs";
import type http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import type { HubConfig } from "../config.ts";
import { InstrumentRegistry } from "../instruments.ts";
import { createHubServer, HUB_RATE_LIMITS } from "../server.ts";
import { AlertEngine } from "../services/alertEngine.ts";
import { BarAggregator } from "../services/barAggregator.ts";
import { CAPACITY_CLOSE_CODE, FanoutBus } from "../services/fanoutBus.ts";
import {
  apiRateBucketFor,
  BusyError,
  ConcurrencySemaphore,
  DailyEgressTracker,
  extractClientIp,
  WsTicketStore,
} from "../services/security.ts";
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
    adminUsers: new Set(["owner", "thomas"]),
    publicWatchEnabled: true,
    maxTotalWs: 10,
    maxAnonWs: 2,
    maxAnonWsPerIp: 2,
    anonMaxCandleBars: 5,
    maxDailyEgressMb: 0,
    ...overrides,
  };
}

const tempDirs: string[] = [];
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-sec-test-"));
  tempDirs.push(d);
  return d;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function startServer(overrides?: Partial<HubConfig>) {
  const dir = tmpDir();
  const cfg = makeConfig(dir, overrides);
  const store = new SqliteStore(dir);
  const agg = new BarAggregator(store);
  const bus = new FanoutBus({ coalesceMs: 0 });
  const srv = createHubServer({
    config: cfg,
    registry: new InstrumentRegistry(cfg.symbols),
    store,
    aggregator: agg,
    bus,
    alerts: new AlertEngine(store, cfg),
    bridge: {
      getStatus: () => ({ connected: true, lastTickAt: Date.now(), lastHeartbeatAt: Date.now() }),
      requestHistory: () => false,
    },
    getFeedSource: () => "exness-mt5",
  });
  await srv.start();
  const addr = srv.server.address() as net.AddressInfo;
  return {
    base: `http://127.0.0.1:${addr.port}`,
    port: addr.port,
    store,
    bus,
    stop: async () => {
      await srv.stop();
      agg.close();
      store.close();
    },
  };
}

describe("security primitives", () => {
  it("extractClientIp ignores spoofed X-Forwarded-For and respects Fly/CF trust flags", () => {
    const fakeReq = {
      headers: {
        "x-forwarded-for": "9.9.9.9, 8.8.8.8",
        "fly-client-ip": "198.51.100.7",
        "cf-connecting-ip": "203.0.113.42",
      },
      socket: { remoteAddress: "::ffff:10.0.0.5" },
    } as unknown as http.IncomingMessage;

    expect(extractClientIp(fakeReq, { trustFlyHeaders: false, trustCloudflareHeaders: false })).toBe("10.0.0.5");
    expect(extractClientIp(fakeReq, { trustFlyHeaders: true, trustCloudflareHeaders: false })).toBe("198.51.100.7");
    expect(extractClientIp(fakeReq, { trustFlyHeaders: true, trustCloudflareHeaders: true })).toBe("203.0.113.42");
  });

  it("ConcurrencySemaphore enforces max concurrency and rejects overflow with BusyError", async () => {
    const sem = new ConcurrencySemaphore(1, 1);
    let releaseFirst!: () => void;
    const p1 = sem.run(
      () =>
        new Promise<string>((resolve) => {
          releaseFirst = () => resolve("first");
        }),
    );
    const p2 = sem.run(async () => "second");
    await expect(sem.run(async () => "overflow")).rejects.toBeInstanceOf(BusyError);
    releaseFirst();
    expect(await p1).toBe("first");
    expect(await p2).toBe("second");
  });

  it("DailyEgressTracker enforces UTC-day cap and resets on next UTC day", () => {
    let now = Date.UTC(2026, 11, 18, 23, 59, 0);
    const tracker = new DailyEgressTracker(1000, () => now);
    tracker.record(600);
    expect(tracker.isOverBudget()).toBe(false);
    tracker.record(400);
    expect(tracker.isOverBudget()).toBe(true);
    // Advance past UTC midnight
    now = Date.UTC(2026, 11, 19, 0, 1, 0);
    expect(tracker.isOverBudget()).toBe(false);
  });

  it("WsTicketStore issues single-use tickets bound to client IP", () => {
    let now = 1_700_000_000_000;
    const store = new WsTicketStore(10_000, 100, () => now);
    const { ticket } = store.issue("usr_1", "session", "1.2.3.4");
    expect(store.consume(ticket, "9.9.9.9")).toBeNull(); // wrong IP also burns ticket
    const { ticket: t2 } = store.issue("usr_1", "session", "1.2.3.4");
    expect(store.consume(t2, "1.2.3.4")?.userId).toBe("usr_1");
    expect(store.consume(t2, "1.2.3.4")).toBeNull(); // single-use replay rejected
    const { ticket: t3 } = store.issue("usr_1", "session", "1.2.3.4");
    now += 11_000;
    expect(store.consume(t3, "1.2.3.4")).toBeNull(); // expired
  });
});

describe("public watch vs hard-gated server enforcement", () => {
  it("allows anonymous watch-only symbols/recent candles while hard-gating storage, alerts, subscribe, and deep history", async () => {
    const { base, store, stop } = await startServer({ anonMaxCandleBars: 3 });
    store.upsertCandles("XAUUSD", "15m", [
      { time: 1000, open: 2600, high: 2601, low: 2599, close: 2600, volume: 1 },
      { time: 1900, open: 2600, high: 2602, low: 2599, close: 2601, volume: 1 },
      { time: 2800, open: 2601, high: 2603, low: 2600, close: 2602, volume: 1 },
      { time: 3700, open: 2602, high: 2604, low: 2601, close: 2603, volume: 1 },
      { time: 4600, open: 2603, high: 2605, low: 2602, close: 2604, volume: 1 },
    ]);

    // Anonymous watch-only succeeds and is clamped to anonMaxCandleBars (3)
    expect((await fetch(`${base}/api/symbols`)).status).toBe(200);
    const anonCandles = (await fetch(`${base}/api/candles?symbol=XAUUSD&timeframe=15m&limit=500`).then((r) =>
      r.json(),
    )) as unknown[];
    expect(anonCandles).toHaveLength(3);

    // Hard server-enforced 401 gates (impossible to bypass via Chrome DevTools)
    expect((await fetch(`${base}/api/candles?symbol=XAUUSD&timeframe=15m&toMs=3700000`)).status).toBe(401);
    expect(
      (
        await fetch(`${base}/api/storage/oc_drawings_XAUUSD`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ value: "[]" }),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(`${base}/api/alerts`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ symbol: "XAUUSD", condition: "above", targetPrice: 2700 }),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(`${base}/api/symbols/subscribe`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ symbol: "USDJPY" }),
        })
      ).status,
    ).toBe(401);
    expect((await fetch(`${base}/api/plan`)).status).toBe(401);

    // Authenticated user gets full candles & storage quota protection (>128KB rejected with 413)
    const authHeaders = { Authorization: "Bearer owner-secret" };
    const authedCandles = (await fetch(`${base}/api/candles?symbol=XAUUSD&timeframe=15m&limit=500`, {
      headers: authHeaders,
    }).then((r) => r.json())) as unknown[];
    expect(authedCandles).toHaveLength(5);

    const oversized = await fetch(`${base}/api/storage/oc_drawings_XAUUSD`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ value: "x".repeat(130 * 1024) }),
    });
    expect(oversized.status).toBe(413);

    await stop();
  });

  it("enforces the chart-template tier limit server-side (free = 2)", async () => {
    const { base, stop } = await startServer();
    const authHeaders = {
      Authorization: "Bearer owner-secret",
      "Content-Type": "application/json",
    };
    const tpl = (name: string) => ({ id: name, name, panels: [] });

    // At the free limit: accepted.
    const atLimit = await fetch(`${base}/api/storage/chart_templates`, {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({ value: JSON.stringify([tpl("a"), tpl("b")]) }),
    });
    expect(atLimit.status).toBe(200);

    // Over the free limit: rejected by the hub, not just the UI.
    const overLimit = await fetch(`${base}/api/storage/chart_templates`, {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({ value: JSON.stringify([tpl("a"), tpl("b"), tpl("c")]) }),
    });
    expect(overLimit.status).toBe(403);
    const body = (await overLimit.json()) as { code?: string; limit?: number; tier?: string };
    expect(body.code).toBe("LAYOUT_SYNC_LIMIT");
    expect(body.limit).toBe(2);
    expect(body.tier).toBe("free");

    // Legacy key name cannot bypass the limit either.
    const legacyKey = await fetch(`${base}/api/storage/oc_chart_templates`, {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({ value: JSON.stringify([tpl("a"), tpl("b"), tpl("c")]) }),
    });
    expect(legacyKey.status).toBe(403);

    await stop();
  });

  it("queues excess anonymous WS viewers with 4008 while reserving priority slots for signed-in tickets", async () => {
    const { base, port, store, stop } = await startServer({
      maxTotalWs: 4,
      maxAnonWs: 1,
      maxAnonWsPerIp: 2,
      allowedOrigins: ["https://kandl-charts.vercel.app"],
    });

    // Disallowed Origin is blocked at upgrade with 403
    const badOrigin = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/market?tabId=bad`, {
        headers: { Origin: "https://evil-leecher.example" },
      });
      ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
      ws.on("error", () => {});
    });
    expect(badOrigin).toBe(403);

    // 1st anonymous viewer connects cleanly
    const anon1 = new WebSocket(`ws://127.0.0.1:${port}/ws/market?tabId=a1`, {
      headers: { Origin: "https://kandl-charts.vercel.app" },
    });
    const firstMsg = await new Promise<Record<string, unknown>>((resolve, reject) => {
      anon1.once("message", (raw) => resolve(JSON.parse(String(raw)) as Record<string, unknown>));
      anon1.once("error", reject);
    });
    expect(firstMsg.type).toBe("snapshot");

    // 2nd anonymous viewer hits MAX_ANON_WS=1 -> receives server_at_capacity + close 4008
    const queued = await new Promise<{ msg: Record<string, unknown>; code: number }>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/market?tabId=a2`, {
        headers: { Origin: "https://kandl-charts.vercel.app" },
      });
      let msg: Record<string, unknown> = {};
      ws.on("message", (raw) => {
        msg = JSON.parse(String(raw)) as Record<string, unknown>;
      });
      ws.on("close", (code) => resolve({ msg, code }));
      ws.on("error", reject);
    });
    expect(queued.code).toBe(CAPACITY_CLOSE_CODE);
    expect(queued.msg.type).toBe("server_at_capacity");

    // Signed-in user exchanges bearer token for one-time WS ticket and gets priority slot!
    await fetch(`${base}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "vip@example.com", password: "password-123" }),
    });
    // Register issues no session until email is confirmed; seed verification
    // directly (mailer token flow is covered in auth.test.ts), then log in.
    const vip = store.getUserByEmail("vip@example.com");
    expect(vip).toBeTruthy();
    store.markEmailVerified(vip!.id, Date.now());
    const reg = (await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "vip@example.com", password: "password-123" }),
    }).then((r) => r.json())) as { token: string };

    const { ticket } = (await fetch(`${base}/api/auth/ws-ticket`, {
      method: "POST",
      headers: { Authorization: `Bearer ${reg.token}` },
    }).then((r) => r.json())) as { ticket: string };
    expect(ticket.startsWith("wst_")).toBe(true);

    const vipWs = new WebSocket(`ws://127.0.0.1:${port}/ws/market?ticket=${ticket}&tabId=v1`, {
      headers: { Origin: "https://kandl-charts.vercel.app" },
    });
    const vipMsg = await new Promise<Record<string, unknown>>((resolve, reject) => {
      vipWs.once("message", (raw) => resolve(JSON.parse(String(raw)) as Record<string, unknown>));
      vipWs.once("error", reject);
    });
    expect(vipMsg.type).toBe("snapshot");

    anon1.close();
    vipWs.close();
    await stop();
  });
});

describe("split rate-limit buckets (2026-12-18 lockout regression)", () => {
  it("classifies reads, writes, and storage-sync writes into separate buckets", () => {
    expect(apiRateBucketFor("GET", "/api/alerts")).toBe("read");
    expect(apiRateBucketFor("HEAD", "/api/candles")).toBe("read");
    expect(apiRateBucketFor("POST", "/api/alerts")).toBe("write");
    expect(apiRateBucketFor("DELETE", "/api/alerts/abc")).toBe("write");
    expect(apiRateBucketFor("PATCH", "/api/auth/profile")).toBe("write");
    expect(apiRateBucketFor("PUT", "/api/storage/prefs:chart")).toBe("storage-write");
    expect(apiRateBucketFor("GET", "/api/storage/prefs:chart")).toBe("read");
    // Layout autosaves join the storage-sync bucket; layout reads stay reads.
    expect(apiRateBucketFor("GET", "/api/layouts")).toBe("read");
    expect(apiRateBucketFor("GET", "/api/layouts/AbC123xYz9")).toBe("read");
    expect(apiRateBucketFor("POST", "/api/layouts")).toBe("storage-write");
    expect(apiRateBucketFor("PUT", "/api/layouts/AbC123xYz9")).toBe("storage-write");
    expect(apiRateBucketFor("PATCH", "/api/layouts/AbC123xYz9")).toBe("storage-write");
    expect(apiRateBucketFor("DELETE", "/api/layouts/AbC123xYz9")).toBe("storage-write");
  });

  it("extractClientIp prefers CF-Connecting-IP over the Fly edge IP and rejects garbage", () => {
    const req = (headers: Record<string, string>) =>
      ({ headers, socket: { remoteAddress: "10.0.0.5" } }) as unknown as http.IncomingMessage;
    // Browser -> Cloudflare -> Fly: Fly-Client-IP is the shared CF edge node.
    expect(
      extractClientIp(
        req({ "cf-connecting-ip": "203.0.113.9", "fly-client-ip": "198.51.100.7" }),
        { trustFlyHeaders: true, trustCloudflareHeaders: true },
      ),
    ).toBe("203.0.113.9");
    // Garbage forwarded values fall through instead of minting buckets.
    expect(
      extractClientIp(
        req({ "cf-connecting-ip": "not-an-ip", "fly-client-ip": "198.51.100.7" }),
        { trustFlyHeaders: true, trustCloudflareHeaders: true },
      ),
    ).toBe("198.51.100.7");
    expect(
      extractClientIp(req({ "cf-connecting-ip": "999.1.1.1" }), {
        trustFlyHeaders: false,
        trustCloudflareHeaders: true,
      }),
    ).toBe("10.0.0.5");
  });

  it("chart polling cannot exhaust writes; buckets are per user, not per IP", async () => {
    const { base, stop } = await startServer({
      accessTokens: new Map([
        ["tok-a", "user-a"],
        ["tok-b", "user-b"],
      ]),
    });
    const asA = { Authorization: "Bearer tok-a", "Content-Type": "application/json" };
    const asB = { Authorization: "Bearer tok-b", "Content-Type": "application/json" };
    const createAlert = (headers: Record<string, string>) =>
      fetch(`${base}/api/alerts`, {
        method: "POST",
        headers,
        body: JSON.stringify({ symbol: "XAUUSD", condition: "above", targetPrice: 9999 }),
      });
    try {
      // Polling far past the old single 180/min per-IP cap…
      for (let i = 0; i < 250; i += 50) {
        const batch = await Promise.all(
          Array.from({ length: 50 }, () => fetch(`${base}/api/symbols`, { headers: asA })),
        );
        expect(batch.every((r) => r.status === 200)).toBe(true);
      }
      // …must not lock out an ordinary write.
      expect((await createAlert(asA)).status).toBe(201);

      // Exhaust user A's write bucket (1 used above) with invalid writes.
      let last: Response | null = null;
      for (let i = 0; i < HUB_RATE_LIMITS.userWritePerMin; i += 1) {
        last = await fetch(`${base}/api/alerts`, {
          method: "POST",
          headers: asA,
          body: JSON.stringify({}),
        });
      }
      expect(last!.status).toBe(429);
      expect(Number(last!.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
      const limited = (await last!.json()) as { retryAfterSec: number };
      expect(limited.retryAfterSec).toBeGreaterThanOrEqual(1);

      // Same IP, different user: unaffected. A's reads + storage sync too.
      expect((await createAlert(asB)).status).toBe(201);
      expect((await fetch(`${base}/api/alerts`, { headers: asA })).status).toBe(200);
      expect(
        (
          await fetch(`${base}/api/storage/prefs:chart`, {
            method: "PUT",
            headers: asA,
            body: JSON.stringify({ value: "{}" }),
          })
        ).status,
      ).toBe(200);
    } finally {
      await stop();
    }
  });

  it("boot symbols survive an exhausted general bucket; stale credentials don't share the IP bucket", async () => {
    const { base, stop } = await startServer({
      accessTokens: new Map([["tok-a", "user-a"]]),
    });
    try {
      // Exhaust the anonymous per-IP read bucket with a general read.
      let last: Response | null = null;
      for (let i = 0; i <= HUB_RATE_LIMITS.anonReadPerMin; i += 1) {
        last = await fetch(`${base}/api/alerts`);
      }
      expect(last!.status).toBe(429);
      // Adapter boot (GET /api/symbols) draws from its own bucket: still 200.
      expect((await fetch(`${base}/api/symbols`)).status).toBe(200);
      // A presented-but-stale credential keys by credential hash, not the
      // shared IP bucket, so it is not locked out by anonymous traffic.
      const stale = await fetch(`${base}/api/alerts`, {
        headers: { Authorization: "Bearer stale-owner-token" },
      });
      expect(stale.status).not.toBe(429);
    } finally {
      await stop();
    }
  });

  it("auth endpoints stay strict, with register/login buckets isolated", async () => {
    const { base, stop } = await startServer();
    try {
      let last: Response | null = null;
      for (let i = 0; i < 31; i += 1) {
        last = await fetch(`${base}/api/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
      }
      expect(last!.status).toBe(429);
      expect(Number(last!.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
      // Register exhaustion must not lock out login (separate bucket);
      // empty password fails fast as invalid credentials, not 429.
      const login = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "nobody@example.com", password: "" }),
      });
      expect(login.status).toBe(401);
    } finally {
      await stop();
    }
  });
});
