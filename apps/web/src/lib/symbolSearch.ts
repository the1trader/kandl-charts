/**
 * Smart pair-name search & ranking shared by Symbol Search (⌘K) and Watchlist.
 * Supports tickers (`XAUUSD`), slashes/spaces (`XAU/USD`, `eur usd`), full names
 * (`Gold`, `Euro`, `British Pound`, `Japanese Yen`), categories (`FOREX`, `METALS`),
 * and common trader aliases (`cable`, `fiber`, `gj`, `ej`, `uj`, `nasdaq`, `sp500`).
 */

export interface SearchablePair {
  name: string;
  displayName?: string | null;
  category?: string | null;
  assetClass?: string | null;
  description?: string | null;
  subscribed?: boolean;
}

const PAIR_ALIASES: Record<string, string[]> = {
  XAUUSD: ["gold", "spot gold", "xau/usd"],
  XAGUSD: ["silver", "spot silver", "xag/usd"],
  EURUSD: ["fiber", "euro", "eur/usd"],
  GBPUSD: ["cable", "pound", "sterling", "gbp/usd"],
  USDJPY: ["gopher", "uj", "ninja", "usd/jpy"],
  GBPJPY: ["gj", "geppy", "dragon", "beast", "gbp/jpy"],
  EURJPY: ["ej", "yuppy", "eur/jpy"],
  AUDUSD: ["aussie", "aud/usd"],
  NZDUSD: ["kiwi", "nzd/usd"],
  USDCAD: ["loonie", "usd/cad"],
  USDCHF: ["swissy", "usd/chf"],
  US500: ["sp500", "spx", "es", "s&p"],
  SPX500: ["sp500", "spx", "es", "s&p"],
  US100: ["nasdaq", "nq", "nas", "tech100", "ustech100"],
  USTEC: ["nasdaq", "nq", "nas", "us100", "ustech100"],
  USTECH100: ["nasdaq", "nq", "nas", "us100", "ustec", "ndx"],
  NAS100: ["nasdaq", "nq", "us100", "ustech100"],
  US30: ["dow", "ym", "djia"],
  GER40: ["dax", "de40", "germany40"],
  GERMANY40: ["dax", "de40", "ger40"],
  DE40: ["dax", "ger40", "germany40"],
  UK100: ["ftse", "ftse100"],
  JP225: ["nikkei", "japan225", "nikkei225"],
  JAPAN225: ["nikkei", "jp225", "nikkei225"],
  AUS200: ["asx", "asx200", "australia200"],
  AUSTRALIA200: ["asx", "asx200", "aus200"],
  FRA40: ["cac", "cac40", "france40"],
  FRANCE40: ["cac", "cac40", "fra40"],
  EU50: ["stoxx", "stoxx50", "eurostoxx", "euro stoxx"],
  US2000: ["russell", "russell2000", "rty"],
  EURGBP: ["euro pound", "eur/gbp"],
  XTIUSD: ["oil", "crude", "wti", "usoil", "cl"],
  USOIL: ["oil", "crude", "wti", "xtiusd"],
  XBRUSD: ["brent", "oil", "ukoil"],
  UKOIL: ["brent", "oil", "xbrusd"],
  XNGUSD: ["natgas", "natural gas", "ng", "gas"],
  XCUUSD: ["copper", "hg"],
  BTCUSDT: ["bitcoin", "btc", "btcusd", "btc/usd", "btc/usdt"],
  ETHUSDT: ["ethereum", "eth", "ethusd", "eth/usd", "eth/usdt"],
  SOLUSDT: ["solana", "sol", "solusd", "sol/usd", "sol/usdt"],
  BNBUSDT: ["bnb", "binance", "bnbusd"],
  XRPUSDT: ["ripple", "xrp", "xrpusd"],
  ADAUSDT: ["cardano", "ada", "adausd"],
  DOGEUSDT: ["dogecoin", "doge", "dogeusd"],
  AVAXUSDT: ["avalanche", "avax", "avaxusd"],
  LINKUSDT: ["chainlink", "link", "linkusd"],
  SUIUSDT: ["sui", "suiusd"],
};

export function normalizePairQuery(raw: string): string {
  return raw.toLowerCase().replace(/[/\-_\s]+/g, "");
}

export function getPairAliases(symbolName: string): string[] {
  return PAIR_ALIASES[symbolName.toUpperCase()] ?? [];
}

export function matchesPairSearch(item: SearchablePair, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;

  const compactQ = normalizePairQuery(q);
  const nameLower = item.name.toLowerCase();
  const compactName = normalizePairQuery(item.name);
  const displayLower = (item.displayName || "").toLowerCase();
  const descLower = (item.description || "").toLowerCase();
  const catLower = (item.category || item.assetClass || "").toLowerCase();
  const aliases = getPairAliases(item.name);

  if (
    compactName.includes(compactQ) ||
    nameLower.includes(q) ||
    displayLower.includes(q) ||
    descLower.includes(q) ||
    catLower.includes(q) ||
    aliases.some((a) => a.includes(q) || normalizePairQuery(a).includes(compactQ))
  ) {
    return true;
  }

  // Multi-word queries such as "euro yen", "gold usd", "british pound"
  const tokens = q.split(/[\s/,-]+/).filter(Boolean);
  if (tokens.length > 1) {
    const haystack = `${nameLower} ${displayLower} ${descLower} ${catLower} ${aliases.join(" ")}`;
    return tokens.every((tok) => haystack.includes(tok));
  }

  return false;
}

export function rankPairSearch(item: SearchablePair, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase();
  const subPenalty = item.subscribed === false ? 1 : 0;
  if (!q) return subPenalty * 10;

  const compactQ = normalizePairQuery(q);
  const compactName = normalizePairQuery(item.name);
  if (compactName === compactQ) return 0 + subPenalty;
  if (compactName.startsWith(compactQ)) return 2 + subPenalty;

  const aliases = getPairAliases(item.name);
  if (aliases.some((a) => a === q || normalizePairQuery(a) === compactQ)) {
    return 4 + subPenalty;
  }
  if (compactName.includes(compactQ)) return 6 + subPenalty;
  if ((item.displayName || "").toLowerCase().includes(q)) return 8 + subPenalty;
  return 10 + subPenalty;
}
