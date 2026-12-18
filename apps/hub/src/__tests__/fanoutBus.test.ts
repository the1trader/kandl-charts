import { describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import {
  FanoutBus,
  HARD_BUFFERED_MULTIPLE,
  MAX_INTEREST_SYMBOLS,
  MAX_PENDING_KEYS,
} from "../services/fanoutBus.ts";

function fakeWs(bufferedAmount = 0) {
  const sent: string[] = [];
  let terminated = false;
  const ws = {
    readyState: WebSocket.OPEN,
    bufferedAmount,
    send: (raw: string) => sent.push(raw),
    close: () => {},
    terminate: () => {
      terminated = true;
    },
  };
  return { ws: ws as unknown as WebSocket, sent, terminated: () => terminated };
}

describe("FanoutBus slow-consumer / flooding caps", () => {
  it("drops a consumer buffered past the hard ceiling on non-coalesced sends", () => {
    const bus = new FanoutBus({ coalesceMs: 0, maxBufferedBytes: 1024 });
    const slow = fakeWs(1024 * HARD_BUFFERED_MULTIPLE + 1);
    const healthy = fakeWs(0);
    bus.add(slow.ws, "slow");
    bus.add(healthy.ws, "healthy");
    bus.broadcast({ type: "status", bridgeConnected: true, feedSource: "live" });
    expect(slow.terminated()).toBe(true);
    expect(slow.sent).toHaveLength(0);
    expect(healthy.sent).toHaveLength(1);
    expect(bus.count()).toBe(1);
  });

  it("still delivers alerts to a consumer under the hard ceiling", () => {
    const bus = new FanoutBus({ coalesceMs: 0, maxBufferedBytes: 1024 });
    const c = fakeWs(1024 * HARD_BUFFERED_MULTIPLE);
    bus.add(c.ws, "u1");
    bus.sendToUser("u1", {
      type: "alert",
      symbol: "XAUUSD",
      price: 1,
      target: 1,
      direction: "above",
      label: "t",
      timestamp: 0,
    });
    expect(c.sent).toHaveLength(1);
    expect(bus.count()).toBe(1);
  });

  it("caps subscription interest list per connection", () => {
    const bus = new FanoutBus();
    const c = fakeWs();
    const client = bus.add(c.ws, "u1");
    bus.setInterest(
      client,
      Array.from({ length: 500 }, (_, i) => `SYM${i}`),
    );
    expect(client.symbols?.size).toBe(MAX_INTEREST_SYMBOLS);
  });

  it("bounds pending coalesce keys, evicting oldest", () => {
    const bus = new FanoutBus({ coalesceMs: 60_000 });
    const c = fakeWs();
    const client = bus.add(c.ws, "u1");
    for (let i = 0; i < MAX_PENDING_KEYS + 50; i++) {
      bus.broadcast({
        type: "candle",
        symbol: "XAUUSD",
        timeframe: `${i + 1}m`,
        open: 1,
        high: 1,
        low: 1,
        close: 1,
        volume: 0,
        timestamp: 0,
      });
    }
    expect(client.pending.size).toBe(MAX_PENDING_KEYS);
    expect(client.pending.has("candle:XAUUSD:1m")).toBe(false);
    bus.dispose();
  });

  it("holds coalesced flush above soft ceiling, drops after congested window", () => {
    const bus = new FanoutBus({ coalesceMs: 60_000, maxBufferedBytes: 1024, maxCongestedMs: 0 });
    const c = fakeWs(2048);
    const client = bus.add(c.ws, "u1");
    bus.broadcast({ type: "tick", symbol: "XAUUSD", bid: 1, ask: 2, timestamp: 0 });
    bus.flushPending(); // first sighting: mark congested, hold
    expect(c.sent).toHaveLength(0);
    expect(bus.count()).toBe(1);
    client.congestedSince = Date.now() - 1;
    bus.flushPending(); // past window: drop
    expect(c.terminated()).toBe(true);
    expect(bus.count()).toBe(0);
    bus.dispose();
  });
});
