import { describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { PLAN_LIMITS } from "../services/entitlements.ts";
import {
  FanoutBus,
  MAX_TABS_CLOSE_CODE,
  MAX_TABS_CLOSE_REASON,
  toPublicFeedStatus,
} from "../services/fanoutBus.ts";

function makeMockSocket() {
  return {
    readyState: WebSocket.OPEN,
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

describe("FanoutBus single-stream fan-out & 3-tab cutoff", () => {
  it("fans out ticks to up to 3 active tabs per user and cuts off ALL tabs on the 4th", () => {
    const bus = new FanoutBus();
    const s1 = makeMockSocket();
    const s2 = makeMockSocket();
    const s3 = makeMockSocket();
    const otherUser = makeMockSocket();

    bus.add(s1 as unknown as WebSocket, "alice", "tab-1");
    bus.add(s2 as unknown as WebSocket, "alice", "tab-2");
    bus.add(s3 as unknown as WebSocket, "alice", "tab-3");
    bus.add(otherUser as unknown as WebSocket, "bob", "tab-b1");

    expect(bus.enforceMaxTabs("alice", 3)).toBe(false);
    expect(bus.getUserConnectionCount("alice")).toBe(3);

    bus.broadcast({ type: "tick", symbol: "XAUUSD", bid: 3680, ask: 3680.1, timestamp: 1 });
    expect(s1.sent).toHaveLength(1);
    expect(s2.sent).toHaveLength(1);
    expect(s3.sent).toHaveLength(1);
    expect(otherUser.sent).toHaveLength(1);

    // 4th tab triggers total cutoff for alice, while bob stays connected.
    const s4 = makeMockSocket();
    bus.add(s4 as unknown as WebSocket, "alice", "tab-4");
    expect(bus.enforceMaxTabs("alice", 3)).toBe(true);

    expect(bus.getUserConnectionCount("alice")).toBe(0);
    expect(bus.getUserConnectionCount("bob")).toBe(1);
    for (const sock of [s1, s2, s3, s4]) {
      expect(sock.closed).toEqual({ code: MAX_TABS_CLOSE_CODE, reason: MAX_TABS_CLOSE_REASON });
      expect(sock.sent.some((m) => m.includes("session_terminated"))).toBe(true);
    }
    expect(otherUser.closed).toBeNull();
  });

  it("hides upstream feed vendor names in public status", () => {
    expect(toPublicFeedStatus("ctrader")).toBe("live");
    expect(toPublicFeedStatus("exness-mt5")).toBe("live");
    expect(toPublicFeedStatus("simulated")).toBe("simulated");
    expect(toPublicFeedStatus("disconnected")).toBe("disconnected");
  });
});

describe("Tiered plan entitlements", () => {
  it("matches exact free / pro / premium quotas", () => {
    expect(PLAN_LIMITS.free).toMatchObject({
      maxActiveTabs: 3,
      alertsPerDay: 30,
      maxBuiltInIndicators: 2,
      maxCustomIndicators: 1,
      maxTotalIndicators: 3,
      maxLayoutSyncs: 1,
      replayMaxBars: 2000,
      unlimitedDrawings: true,
    });
    expect(PLAN_LIMITS.pro).toMatchObject({
      maxActiveTabs: 3,
      alertsPerDay: 100,
      maxLayoutSyncs: 3,
      replayMaxBars: 5000,
      unlimitedDrawings: true,
    });
    expect(PLAN_LIMITS.premium).toMatchObject({
      maxActiveTabs: 3,
      alertsPerDay: 200,
      maxLayoutSyncs: 7,
      replayMaxBars: 10000,
      unlimitedDrawings: true,
    });
  });
});
