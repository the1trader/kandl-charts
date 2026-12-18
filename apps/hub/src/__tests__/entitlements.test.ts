import { describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { PLAN_LIMITS } from "../services/entitlements.ts";
import { parseAccessTokens } from "../config.ts";
import {
  FanoutBus,
  MAX_TABS_CLOSE_CODE,
  MAX_TABS_CLOSE_REASON,
  REPLACED_CLOSE_CODE,
  toPublicFeedStatus,
} from "../services/fanoutBus.ts";

function makeMockSocket() {
  return {
    readyState: WebSocket.OPEN,
    bufferedAmount: 0,
    sent: [] as string[],
    closed: null as { code: number; reason: string } | null,
    send: vi.fn(function (this: { sent: string[] }, data: string) {
      this.sent.push(data);
    }),
    close: vi.fn(function (
      this: { closed: { code: number; reason: string } | null; readyState: number },
      code: number,
      reason: string,
    ) {
      this.closed = { code, reason };
      this.readyState = WebSocket.CLOSED;
    }),
    terminate: vi.fn(),
  };
}

describe("FanoutBus single-stream fan-out & session limit", () => {
  it("fans out to 3 sessions and rejects only the 4th, existing devices stay", () => {
    const bus = new FanoutBus({ coalesceMs: 0 });
    const socks = [makeMockSocket(), makeMockSocket(), makeMockSocket()];
    const clients = socks.map((sock, i) =>
      bus.add(sock as unknown as WebSocket, "alice", `tab-${i + 1}`),
    );
    const otherUser = makeMockSocket();
    bus.add(otherUser as unknown as WebSocket, "bob", "tab-b1");

    expect(bus.enforceMaxTabs("alice", 3, clients[2])).toBe(false);
    bus.broadcast({ type: "tick", symbol: "XAUUSD", bid: 3680, ask: 3680.1, timestamp: 1 });
    for (const sock of [...socks, otherUser]) expect(sock.sent).toHaveLength(1);
    expect(JSON.parse(socks[0]!.sent[0]!).seq).toBe(1);

    const s4 = makeMockSocket();
    const c4 = bus.add(s4 as unknown as WebSocket, "alice", "tab-4");
    expect(bus.enforceMaxTabs("alice", 3, c4)).toBe(true);

    expect(bus.getUserConnectionCount("alice")).toBe(3);
    expect(bus.getUserConnectionCount("bob")).toBe(1);
    expect(s4.closed).toEqual({ code: MAX_TABS_CLOSE_CODE, reason: MAX_TABS_CLOSE_REASON });
    for (const sock of socks) expect(sock.closed).toBeNull();
    expect(otherUser.closed).toBeNull();
  });

  it("reconnecting tab replaces its stale socket instead of counting twice", () => {
    const bus = new FanoutBus({ coalesceMs: 0 });
    const stale = makeMockSocket();
    bus.add(stale as unknown as WebSocket, "alice", "tab-1", "phone");
    const fresh = makeMockSocket();
    bus.add(fresh as unknown as WebSocket, "alice", "tab-1", "phone");
    expect(bus.getUserConnectionCount("alice")).toBe(1);
    expect(stale.closed?.code).toBe(REPLACED_CLOSE_CODE);
    expect(fresh.closed).toBeNull();
  });

  it("coalesces ticks latest-only per symbol; alerts go immediately", () => {
    const bus = new FanoutBus({ coalesceMs: 60_000 });
    const sock = makeMockSocket();
    bus.add(sock as unknown as WebSocket, "alice", "tab-1");
    for (let i = 0; i < 50; i++) {
      bus.broadcast({ type: "tick", symbol: "XAUUSD", bid: 3680 + i, ask: 3680.1 + i, timestamp: i });
    }
    bus.broadcast({ type: "tick", symbol: "EURUSD", bid: 1.1, ask: 1.1001, timestamp: 1 });
    expect(sock.sent).toHaveLength(0);
    bus.sendToUser("alice", {
      type: "alert", symbol: "XAUUSD", price: 3700, target: 3700,
      direction: "above", label: "3700", timestamp: 2,
    });
    expect(sock.sent).toHaveLength(1);
    bus.flushPending();
    expect(sock.sent).toHaveLength(3);
    const gold = sock.sent.map((m) => JSON.parse(m)).find((m) => m.type === "tick" && m.symbol === "XAUUSD");
    expect(gold.bid).toBe(3729);
    bus.dispose();
  });

  it("holds coalesced updates for slow clients instead of piling up", () => {
    const bus = new FanoutBus({ coalesceMs: 60_000, maxBufferedBytes: 1024 });
    const slow = makeMockSocket();
    slow.bufferedAmount = 999_999;
    const fast = makeMockSocket();
    bus.add(slow as unknown as WebSocket, "alice", "tab-1");
    bus.add(fast as unknown as WebSocket, "alice", "tab-2");
    bus.broadcast({ type: "tick", symbol: "XAUUSD", bid: 1, ask: 2, timestamp: 1 });
    bus.flushPending();
    expect(fast.sent).toHaveLength(1);
    expect(slow.sent).toHaveLength(0);
    // Newer tick overwrites the held one; once drained, only latest arrives.
    bus.broadcast({ type: "tick", symbol: "XAUUSD", bid: 3, ask: 4, timestamp: 2 });
    slow.bufferedAmount = 0;
    bus.flushPending();
    expect(slow.sent).toHaveLength(1);
    expect(JSON.parse(slow.sent[0]!).bid).toBe(3);
    bus.dispose();
  });

  it("sweeps silent clients and keeps active ones", () => {
    const bus = new FanoutBus({ coalesceMs: 0 });
    const dead = makeMockSocket();
    const alive = makeMockSocket();
    const deadClient = bus.add(dead as unknown as WebSocket, "alice", "tab-1");
    const aliveClient = bus.add(alive as unknown as WebSocket, "alice", "tab-2");
    deadClient.lastSeenAt = Date.now() - 120_000;
    bus.touch(aliveClient);
    expect(bus.sweepStale(70_000)).toBe(1);
    expect(dead.terminate).toHaveBeenCalled();
    expect(bus.getUserConnectionCount("alice")).toBe(1);
  });

  it("hides upstream feed vendor names in public status", () => {
    expect(toPublicFeedStatus("ctrader")).toBe("live");
    expect(toPublicFeedStatus("exness-mt5")).toBe("live");
    expect(toPublicFeedStatus("simulated")).toBe("simulated");
    expect(toPublicFeedStatus("disconnected")).toBe("disconnected");
  });
});

describe("parseAccessTokens", () => {
  it("parses named per-person tokens and legacy bare tokens", () => {
    const map = parseAccessTokens("alice:secret-a, bob:secret-b, legacy-token");
    expect(map.get("secret-a")).toBe("alice");
    expect(map.get("secret-b")).toBe("bob");
    expect(map.get("legacy-token")).toBe("");
    expect(parseAccessTokens("").size).toBe(0);
    expect(parseAccessTokens(undefined).size).toBe(0);
  });
});

describe("Tiered plan entitlements", () => {
  it("matches exact free / pro / premium quotas", () => {
    expect(PLAN_LIMITS.free).toMatchObject({
      maxActiveTabs: 3,
      alertsPerDay: 30,
      maxActiveAlerts: 10,
      telegramNotificationsPerDay: 20,
      alertCooldownSec: 300,
      maxBuiltInIndicators: 2,
      maxCustomIndicators: 1,
      maxTotalIndicators: 3,
      maxTemplates: 2,
      maxLayouts: 2,
      replayMaxBars: 2000,
      unlimitedDrawings: true,
    });
    expect(PLAN_LIMITS.pro).toMatchObject({
      maxActiveTabs: 3,
      alertsPerDay: 100,
      maxActiveAlerts: 50,
      telegramNotificationsPerDay: 100,
      alertCooldownSec: 120,
      maxTemplates: 5,
      maxLayouts: 5,
      replayMaxBars: 5000,
      unlimitedDrawings: true,
    });
    expect(PLAN_LIMITS.premium).toMatchObject({
      maxActiveTabs: 3,
      alertsPerDay: 200,
      maxActiveAlerts: 200,
      telegramNotificationsPerDay: 500,
      alertCooldownSec: 60,
      maxTemplates: 7,
      maxLayouts: 7,
      replayMaxBars: 10000,
      unlimitedDrawings: true,
    });
  });
});
