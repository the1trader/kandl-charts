import { WebSocket } from "ws";

export interface SubscriberClient {
  ws: WebSocket;
  userId: string;
  tabId: string;
  connectedAt: number;
  symbols: Set<string> | null; // null = all symbols
}

export type FeedSource = "exness-mt5" | "ctrader" | "simulated" | "disconnected";
export type PublicFeedStatus = "live" | "simulated" | "disconnected";

/** Strip upstream broker/vendor identity before sending status to browsers. */
export function toPublicFeedStatus(source: FeedSource): PublicFeedStatus {
  if (source === "disconnected") return "disconnected";
  if (source === "simulated") return "simulated";
  return "live";
}

export const MAX_TABS_CLOSE_CODE = 4003;
export const MAX_TABS_CLOSE_REASON = "MAX_TABS_EXCEEDED";

export type FanoutPayload =
  | { type: "tick"; symbol: string; bid: number; ask: number; timestamp: number }
  | {
      type: "candle";
      symbol: string;
      timeframe: string;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      timestamp: number;
    }
  | {
      type: "status";
      bridgeConnected: boolean;
      feedSource: PublicFeedStatus;
    }
  | {
      type: "alert";
      symbol: string;
      price: number;
      target: number;
      direction: "above" | "below";
      label: string;
      sound?: string;
      timestamp: number;
    }
  | {
      type: "session_terminated";
      code: typeof MAX_TABS_CLOSE_REASON;
      maxTabs: number;
      message: string;
    };

/**
 * Single-stream fan-out bus: one upstream market data stream fans out ticks,
 * bars, and alerts to every connected device/client over WebSockets, while
 * enforcing the per-user concurrent active tab ceiling (max 3 tabs; >3 cuts
 * off ALL active sessions for that user).
 */
export class FanoutBus {
  private readonly clients = new Set<SubscriberClient>();

  add(ws: WebSocket, userId: string, tabId = ""): SubscriberClient {
    const client: SubscriberClient = {
      ws,
      userId,
      tabId,
      connectedAt: Date.now(),
      symbols: null,
    };
    this.clients.add(client);
    return client;
  }

  remove(client: SubscriberClient): void {
    this.clients.delete(client);
  }

  getUserClients(userId: string): SubscriberClient[] {
    const out: SubscriberClient[] = [];
    for (const c of this.clients) {
      if (c.userId === userId) out.push(c);
    }
    return out;
  }

  getUserConnectionCount(userId: string): number {
    let n = 0;
    for (const c of this.clients) {
      if (c.userId === userId) n += 1;
    }
    return n;
  }

  /**
   * Enforce per-user concurrent tab limit: if a user exceeds `maxTabs`,
   * terminate ALL active connections for that user immediately.
   * Returns true if the user was cut off.
   */
  enforceMaxTabs(userId: string, maxTabs: number): boolean {
    const userClients = this.getUserClients(userId);
    if (userClients.length <= maxTabs) return false;

    const payload = JSON.stringify({
      type: "session_terminated",
      code: MAX_TABS_CLOSE_REASON,
      maxTabs,
      message: `Maximum ${maxTabs} active tabs exceeded. All active sessions have been disconnected.`,
    });

    for (const client of userClients) {
      this.clients.delete(client);
      try {
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.send(payload);
        }
        client.ws.close(MAX_TABS_CLOSE_CODE, MAX_TABS_CLOSE_REASON);
      } catch {
        try {
          client.ws.terminate();
        } catch {
          /* already closed */
        }
      }
    }
    return true;
  }

  setInterest(client: SubscriberClient, symbols: string[] | null): void {
    if (!symbols || symbols.length === 0) {
      client.symbols = null;
      return;
    }
    client.symbols = new Set(symbols.map((s) => s.toUpperCase()));
  }

  broadcast(payload: FanoutPayload): void {
    if (this.clients.size === 0) return;
    const raw = JSON.stringify(payload);
    const symbol = "symbol" in payload ? payload.symbol.toUpperCase() : null;

    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (symbol && client.symbols && !client.symbols.has(symbol)) continue;
      client.ws.send(raw);
    }
  }

  broadcastCandle(candle: Extract<FanoutPayload, { type: "candle" }>): void {
    this.broadcast(candle);
  }

  sendToUser(userId: string, payload: FanoutPayload): void {
    if (this.clients.size === 0) return;
    const raw = JSON.stringify(payload);
    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (client.userId !== userId) continue;
      client.ws.send(raw);
    }
  }

  count(): number {
    return this.clients.size;
  }
}
