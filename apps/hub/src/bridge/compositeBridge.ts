import { rankSymbolSearch } from "../instruments.ts";
import type { FeedStatusProvider } from "../server.ts";
import type { Timeframe } from "../services/barAggregator.ts";
import { upstreamTimeframeFor } from "../services/intervals.ts";
import type { CatalogSymbolItem, SubscribedSymbolMeta } from "./ctraderBridge.ts";
import type { BinanceBridgeSource } from "./binanceBridge.ts";

/**
 * Composes the primary FX/Metals/Indices bridge (cTrader or MT5) with the free
 * public Binance Spot crypto bridge behind a single `FeedStatusProvider` contract.
 *
 * Routing rules:
 * - History requests route to whichever upstream owns the symbol.
 * - Catalog search merges both upstreams (deduplicated by canonical symbol, preferring
 *   subscribed pairs and Binance Spot USDT pairs for crypto searches).
 * - On-demand subscriptions route crypto (`*USDT` / Binance-owned pairs) to Binance
 *   and Forex/Metals/Indices/Commodities to the primary broker bridge.
 */
export class CompositeBridge implements FeedStatusProvider {
  constructor(
    private readonly primary: FeedStatusProvider,
    private readonly crypto: BinanceBridgeSource | null,
    private readonly onCryptoSubscribed?: (symbol: string) => void,
  ) {}

  getStatus() {
    const p = this.primary.getStatus();
    const c = this.crypto?.getStatus();
    const lastTickAt = Math.max(p.lastTickAt ?? 0, c?.lastTickAt ?? 0) || null;
    const lastHeartbeatAt = Math.max(p.lastHeartbeatAt ?? 0, c?.lastHeartbeatAt ?? 0) || null;
    return {
      connected: p.connected || Boolean(c?.connected),
      server: p.server ?? c?.server,
      account: p.account,
      company: p.company ?? c?.company,
      lastTickAt,
      lastHeartbeatAt,
    };
  }

  requestHistory(symbol: string, tf: Timeframe, count = 500, toSec = 0): boolean {
    // Custom intervals derive locally; upstream only receives base TFs.
    const upstreamTf = upstreamTimeframeFor(tf);
    if (!upstreamTf) return false;
    tf = upstreamTf;
    if (this.crypto?.hasActiveSymbol(symbol)) {
      return this.crypto.requestHistory(symbol, tf, count, toSec);
    }
    return this.primary.requestHistory(symbol, tf, count, toSec);
  }

  searchCatalog(query: string, limit = 40): CatalogSymbolItem[] {
    const capped = Math.min(100, Math.max(1, Math.floor(limit) || 40));
    const merged = new Map<string, CatalogSymbolItem>();

    // Binance Spot crypto first so USDT spot pairs take priority on crypto lookups
    if (this.crypto) {
      for (const item of this.crypto.searchCatalog(query, capped)) {
        merged.set(item.name.toUpperCase(), item);
      }
    }

    if (this.primary.searchCatalog) {
      for (const item of this.primary.searchCatalog(query, capped)) {
        const key = item.name.toUpperCase();
        if (!merged.has(key)) {
          merged.set(key, item);
        }
      }
    }

    return Array.from(merged.values())
      .sort((a, b) => {
        const ra = rankSymbolSearch(a, query);
        const rb = rankSymbolSearch(b, query);
        if (ra !== rb) return ra - rb;
        return a.name.localeCompare(b.name);
      })
      .slice(0, capped);
  }

  async subscribeSymbol(
    symbol: string,
    priorityTf: Timeframe = "15m",
  ): Promise<SubscribedSymbolMeta | null> {
    priorityTf = upstreamTimeframeFor(priorityTf) ?? "15m";
    if (this.crypto && this.crypto.ownsSymbol(symbol)) {
      const canonical = this.crypto.resolveCanonical(symbol);
      if (canonical) {
        this.onCryptoSubscribed?.(canonical);
      }
      const meta = await this.crypto.subscribeSymbol(symbol, priorityTf);
      if (meta) return meta;
    }
    if (this.primary.subscribeSymbol) {
      return this.primary.subscribeSymbol(symbol, priorityTf);
    }
    return null;
  }
}
