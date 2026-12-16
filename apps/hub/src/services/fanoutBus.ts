import { WebSocket } from "ws";

export interface SubscriberClient {
  ws: WebSocket;
  userId: string;
  symbols: Set<string> | null; // null = all symbols
}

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
      feedSource: "exness-mt5" | "simulated" | "disconnected";
      account?: number;
      server?: string;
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
    };

export class FanoutBus {
  private readonly clients = new Set<SubscriberClient>();

  add(ws: WebSocket, userId: string): SubscriberClient {
    const client: SubscriberClient = { ws, userId, symbols: null };
    this.clients.add(client);
    return client;
  }

  remove(client: SubscriberClient): void {
    this.clients.delete(client);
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
