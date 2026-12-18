export interface InstrumentSpec {
  id: string;
  name: string;
  displayName: string;
  category: string;
  contractSize: number;
  tickSize: number;
  pipSize: number;
  tickValue: number;
  marginPercent: number;
  maxLeverage: number;
  commission: number;
  swapLong: number;
  swapShort: number;
  tradingHoursStart: string | null;
  tradingHoursEnd: string | null;
  isActive: boolean;
  brokerSymbol?: string;
  digits: number;
}

export function computePipSize(symbol: string, digits: number, tickSize: number, category?: string): number {
  const sym = symbol.toUpperCase();
  if ((sym.startsWith("XAU") || sym.startsWith("XAG")) && digits === 3) {
    return 0.01;
  }
  if (sym.includes("JPY") && digits === 3) {
    return 0.01;
  }
  if (digits === 5 && (!category || category === "FOREX")) {
    return 0.0001;
  }
  return tickSize;
}

const BASE_SPECS: Record<string, Omit<InstrumentSpec, "id" | "name" | "pipSize">> = {
  XAUUSD: {
    displayName: "Gold / US Dollar",
    category: "METALS",
    contractSize: 100,
    tickSize: 0.01,
    tickValue: 1,
    marginPercent: 0.5,
    maxLeverage: 200,
    commission: 0,
    swapLong: 0,
    swapShort: 0,
    tradingHoursStart: null,
    tradingHoursEnd: null,
    isActive: true,
    digits: 2,
  },
  XAGUSD: {
    displayName: "Silver / US Dollar",
    category: "METALS",
    contractSize: 5000,
    tickSize: 0.001,
    tickValue: 5,
    marginPercent: 1,
    maxLeverage: 100,
    commission: 0,
    swapLong: 0,
    swapShort: 0,
    tradingHoursStart: null,
    tradingHoursEnd: null,
    isActive: true,
    digits: 3,
  },
  EURUSD: {
    displayName: "Euro / US Dollar",
    category: "FOREX",
    contractSize: 100000,
    tickSize: 0.00001,
    tickValue: 1,
    marginPercent: 0.5,
    maxLeverage: 200,
    commission: 0,
    swapLong: 0,
    swapShort: 0,
    tradingHoursStart: null,
    tradingHoursEnd: null,
    isActive: true,
    digits: 5,
  },
  GBPUSD: {
    displayName: "British Pound / US Dollar",
    category: "FOREX",
    contractSize: 100000,
    tickSize: 0.00001,
    tickValue: 1,
    marginPercent: 0.5,
    maxLeverage: 200,
    commission: 0,
    swapLong: 0,
    swapShort: 0,
    tradingHoursStart: null,
    tradingHoursEnd: null,
    isActive: true,
    digits: 5,
  },
  EURJPY: {
    displayName: "Euro / Japanese Yen",
    category: "FOREX",
    contractSize: 100000,
    tickSize: 0.001,
    tickValue: 1,
    marginPercent: 0.5,
    maxLeverage: 200,
    commission: 0,
    swapLong: 0,
    swapShort: 0,
    tradingHoursStart: null,
    tradingHoursEnd: null,
    isActive: true,
    digits: 3,
  },
  GBPJPY: {
    displayName: "British Pound / Japanese Yen",
    category: "FOREX",
    contractSize: 100000,
    tickSize: 0.001,
    tickValue: 1,
    marginPercent: 0.5,
    maxLeverage: 200,
    commission: 0,
    swapLong: 0,
    swapShort: 0,
    tradingHoursStart: null,
    tradingHoursEnd: null,
    isActive: true,
    digits: 3,
  },
};

const CURRENCY_NAMES: Record<string, string> = {
  USD: "US Dollar",
  EUR: "Euro",
  GBP: "British Pound",
  JPY: "Japanese Yen",
  CHF: "Swiss Franc",
  AUD: "Australian Dollar",
  NZD: "New Zealand Dollar",
  CAD: "Canadian Dollar",
  SGD: "Singapore Dollar",
  HKD: "Hong Kong Dollar",
  CNH: "Chinese Yuan",
  CNY: "Chinese Yuan",
  SEK: "Swedish Krona",
  NOK: "Norwegian Krone",
  DKK: "Danish Krone",
  PLN: "Polish Zloty",
  MXN: "Mexican Peso",
  ZAR: "South African Rand",
  TRY: "Turkish Lira",
  CZK: "Czech Koruna",
  HUF: "Hungarian Forint",
  XAU: "Gold",
  XAG: "Silver",
  XPT: "Platinum",
  XPD: "Palladium",
  BTC: "Bitcoin",
  ETH: "Ethereum",
  SOL: "Solana",
  XRP: "XRP",
  LTC: "Litecoin",
  ADA: "Cardano",
  BNB: "BNB",
  DOGE: "Dogecoin",
  AVAX: "Avalanche",
  DOT: "Polkadot",
  LINK: "Chainlink",
  SUI: "Sui",
  TON: "Toncoin",
  TRX: "TRON",
  NEAR: "NEAR Protocol",
  ARB: "Arbitrum",
  OP: "Optimism",
  AAVE: "Aave",
  UNI: "Uniswap",
  ATOM: "Cosmos",
  BCH: "Bitcoin Cash",
  PEPE: "Pepe",
  WIF: "dogwifhat",
  SHIB: "Shiba Inu",
  APT: "Aptos",
  SEI: "Sei",
  INJ: "Injective",
  USDT: "Tether USD",
};

const KNOWN_INDEX_OR_COMMODITY: Record<
  string,
  { displayName: string; category: string; digits: number; tickSize: number; contractSize: number }
> = {
  US500: { displayName: "S&P 500 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  SPX500: { displayName: "S&P 500 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  US100: { displayName: "Nasdaq 100 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  USTEC: { displayName: "Nasdaq 100 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  USTECH100: { displayName: "Nasdaq 100 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  NAS100: { displayName: "Nasdaq 100 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  US30: { displayName: "Dow Jones 30 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  DJ30: { displayName: "Dow Jones 30 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  GER40: { displayName: "DAX 40 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  GERMANY40: { displayName: "DAX 40 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  DE40: { displayName: "DAX 40 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  GER30: { displayName: "DAX Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  UK100: { displayName: "FTSE 100 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  JP225: { displayName: "Nikkei 225 Index", category: "INDICES", digits: 1, tickSize: 0.1, contractSize: 1 },
  JAPAN225: { displayName: "Nikkei 225 Index", category: "INDICES", digits: 1, tickSize: 0.1, contractSize: 1 },
  HK50: { displayName: "Hang Seng 50 Index", category: "INDICES", digits: 1, tickSize: 0.1, contractSize: 1 },
  HONGKONG50: { displayName: "Hang Seng 50 Index", category: "INDICES", digits: 1, tickSize: 0.1, contractSize: 1 },
  AUS200: { displayName: "ASX 200 Index", category: "INDICES", digits: 1, tickSize: 0.1, contractSize: 1 },
  AUSTRALIA200: { displayName: "ASX 200 Index", category: "INDICES", digits: 1, tickSize: 0.1, contractSize: 1 },
  FRA40: { displayName: "CAC 40 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  FRANCE40: { displayName: "CAC 40 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  ITALY40: { displayName: "FTSE MIB 40 Index", category: "INDICES", digits: 1, tickSize: 0.1, contractSize: 1 },
  SPAIN35: { displayName: "IBEX 35 Index", category: "INDICES", digits: 1, tickSize: 0.1, contractSize: 1 },
  NETHERLANDS25: { displayName: "AEX 25 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  EU50: { displayName: "Euro Stoxx 50 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  US2000: { displayName: "Russell 2000 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  RUSSELL2000: { displayName: "Russell 2000 Index", category: "INDICES", digits: 2, tickSize: 0.01, contractSize: 1 },
  DXY: { displayName: "US Dollar Index", category: "INDICES", digits: 3, tickSize: 0.001, contractSize: 1 },
  USDX: { displayName: "US Dollar Index", category: "INDICES", digits: 3, tickSize: 0.001, contractSize: 1 },
  XTIUSD: { displayName: "WTI Crude Oil", category: "COMMODITIES", digits: 2, tickSize: 0.01, contractSize: 100 },
  USOIL: { displayName: "WTI Crude Oil", category: "COMMODITIES", digits: 2, tickSize: 0.01, contractSize: 100 },
  WTI: { displayName: "WTI Crude Oil", category: "COMMODITIES", digits: 2, tickSize: 0.01, contractSize: 100 },
  XBRUSD: { displayName: "Brent Crude Oil", category: "COMMODITIES", digits: 2, tickSize: 0.01, contractSize: 100 },
  UKOIL: { displayName: "Brent Crude Oil", category: "COMMODITIES", digits: 2, tickSize: 0.01, contractSize: 100 },
  XNGUSD: { displayName: "Natural Gas", category: "COMMODITIES", digits: 3, tickSize: 0.001, contractSize: 1000 },
  XCUUSD: { displayName: "Copper", category: "COMMODITIES", digits: 3, tickSize: 0.001, contractSize: 1000 },
};

const CRYPTO_BASES = new Set([
  "BTC",
  "ETH",
  "SOL",
  "XRP",
  "LTC",
  "ADA",
  "BNB",
  "DOGE",
  "AVAX",
  "DOT",
  "LINK",
  "BCH",
  "UNI",
  "MATIC",
  "POL",
  "TON",
  "SHIB",
  "XLM",
  "ATOM",
  "SUI",
  "TRX",
  "NEAR",
  "ARB",
  "OP",
  "AAVE",
  "PEPE",
  "WIF",
  "APT",
  "SEI",
  "INJ",
  "HBAR",
  "FIL",
  "ETC",
  "RENDER",
  "FET",
]);

const TWO_DIGIT_CRYPTO = new Set(["BTC", "ETH", "SOL", "BNB", "LTC", "AVAX", "LINK", "BCH", "AAVE", "TAO", "MKR"]);

const METAL_BASES = new Set(["XAU", "XAG", "XPT", "XPD"]);

const SEARCH_ALIASES: Record<string, string[]> = {
  XAUUSD: ["gold", "spot gold"],
  XAGUSD: ["silver", "spot silver"],
  EURUSD: ["fiber", "euro"],
  GBPUSD: ["cable", "pound", "sterling"],
  USDJPY: ["gopher", "uj", "ninja"],
  GBPJPY: ["gj", "geppy", "dragon", "beast"],
  EURJPY: ["ej", "yuppy"],
  AUDUSD: ["aussie"],
  NZDUSD: ["kiwi"],
  USDCAD: ["loonie"],
  USDCHF: ["swissy"],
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

export function inferInstrumentMetadata(
  rawSymbol: string,
  description?: string,
): Omit<InstrumentSpec, "id" | "name" | "pipSize"> {
  const sym = rawSymbol.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (BASE_SPECS[sym]) {
    return { ...BASE_SPECS[sym]! };
  }
  const known = KNOWN_INDEX_OR_COMMODITY[sym];
  if (known) {
    return {
      displayName: description?.trim() || known.displayName,
      category: known.category,
      contractSize: known.contractSize,
      tickSize: known.tickSize,
      tickValue: 1,
      marginPercent: 1,
      maxLeverage: 100,
      commission: 0,
      swapLong: 0,
      swapShort: 0,
      tradingHoursStart: null,
      tradingHoursEnd: null,
      isActive: true,
      digits: known.digits,
    };
  }

  // Standard 6-char FX / Metal / Crypto pairs (e.g. USDJPY, AUDUSD, XAUEUR, BTCUSD)
  if (sym.length === 6) {
    const base = sym.slice(0, 3);
    const quote = sym.slice(3, 6);
    const baseName = CURRENCY_NAMES[base];
    const quoteName = CURRENCY_NAMES[quote];
    const isMetal = METAL_BASES.has(base);
    const isCrypto = CRYPTO_BASES.has(base);
    const isFx = Boolean(baseName && quoteName && !isMetal && !isCrypto);
    const isJpy = quote === "JPY";
    const digits = isMetal
      ? base === "XAU"
        ? 2
        : 3
      : isCrypto
        ? TWO_DIGIT_CRYPTO.has(base)
          ? 2
          : 4
        : isJpy
          ? 3
          : 5;
    const tickSize = Number(Math.pow(10, -digits).toFixed(digits));
    return {
      displayName:
        description?.trim() || (baseName && quoteName ? `${baseName} / ${quoteName}` : sym),
      category: isMetal ? "METALS" : isCrypto ? "CRYPTO" : isFx ? "FOREX" : "OTHER",
      contractSize: isMetal ? (base === "XAU" ? 100 : 5000) : isCrypto ? 1 : 100000,
      tickSize,
      tickValue: 1,
      marginPercent: isCrypto ? 5 : 0.5,
      maxLeverage: isCrypto ? 20 : 200,
      commission: 0,
      swapLong: 0,
      swapShort: 0,
      tradingHoursStart: null,
      tradingHoursEnd: null,
      isActive: true,
      digits,
    };
  }

  // Crypto pairs with 2-10 char base + USDT/USDC/USD/EUR/BTC quote
  const cryptoMatch = sym.match(/^([A-Z0-9]{2,10})(USDT|USDC|USD|EUR|BTC)$/);
  if (cryptoMatch && (CRYPTO_BASES.has(cryptoMatch[1]!) || cryptoMatch[2] === "USDT" || cryptoMatch[2] === "USDC")) {
    const base = cryptoMatch[1]!;
    const quote = cryptoMatch[2]!;
    const digits = TWO_DIGIT_CRYPTO.has(base) ? 2 : base === "DOGE" ? 5 : 4;
    const tickSize = Number(Math.pow(10, -digits).toFixed(digits));
    return {
      displayName:
        description?.trim() ||
        `${CURRENCY_NAMES[base] ?? base} / ${CURRENCY_NAMES[quote] ?? quote}`,
      category: "CRYPTO",
      contractSize: 1,
      tickSize,
      tickValue: 1,
      marginPercent: 5,
      maxLeverage: 20,
      commission: 0,
      swapLong: 0,
      swapShort: 0,
      tradingHoursStart: null,
      tradingHoursEnd: null,
      isActive: true,
      digits,
    };
  }

  const descLower = (description || "").toLowerCase();
  const inferredCategory =
    /gold|silver|platinum|palladium|metal/.test(descLower)
      ? "METALS"
      : /bitcoin|ether|solana|crypto|coin/.test(descLower)
        ? "CRYPTO"
        : /index|s&p|nasdaq|dow|dax|ftse|nikkei|hang seng/.test(descLower)
          ? "INDICES"
          : /oil|gas|crude|brent|wti|copper|coffee|wheat|sugar/.test(descLower)
            ? "COMMODITIES"
            : "FOREX";

  return {
    displayName: description?.trim() || sym,
    category: inferredCategory,
    contractSize: inferredCategory === "FOREX" ? 100000 : 1,
    tickSize: inferredCategory === "FOREX" ? 0.00001 : 0.01,
    tickValue: 1,
    marginPercent: 1,
    maxLeverage: 100,
    commission: 0,
    swapLong: 0,
    swapShort: 0,
    tradingHoursStart: null,
    tradingHoursEnd: null,
    isActive: true,
    digits: inferredCategory === "FOREX" ? 5 : 2,
  };
}

function normalizeQuery(raw: string): string {
  return raw.toLowerCase().replace(/[/\-_\s]+/g, "");
}

export interface SearchableSymbol {
  name: string;
  displayName?: string;
  category?: string;
  description?: string;
  brokerSymbol?: string;
  subscribed?: boolean;
}

export function matchesSymbolSearch(item: SearchableSymbol, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const compactQ = normalizeQuery(q);
  const nameLower = item.name.toLowerCase();
  const compactName = normalizeQuery(item.name);
  const brokerLower = (item.brokerSymbol || "").toLowerCase();
  const displayLower = (item.displayName || "").toLowerCase();
  const descLower = (item.description || "").toLowerCase();
  const catLower = (item.category || "").toLowerCase();
  const aliases = SEARCH_ALIASES[item.name.toUpperCase()] ?? [];

  if (
    compactName.includes(compactQ) ||
    nameLower.includes(q) ||
    brokerLower.includes(q) ||
    displayLower.includes(q) ||
    descLower.includes(q) ||
    catLower.includes(q) ||
    aliases.some((a) => a.includes(q) || normalizeQuery(a).includes(compactQ))
  ) {
    return true;
  }

  // Multi-word token search: e.g. "euro yen", "gold usd", "gbp jpy"
  const tokens = q.split(/[\s/,-]+/).filter(Boolean);
  if (tokens.length > 1) {
    const haystack = `${nameLower} ${displayLower} ${descLower} ${catLower} ${aliases.join(" ")}`;
    return tokens.every((tok) => haystack.includes(tok));
  }
  return false;
}

export function rankSymbolSearch(item: SearchableSymbol, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase();
  const subBonus = item.subscribed ? 0 : 10;
  if (!q) return subBonus;
  const compactQ = normalizeQuery(q);
  const compactName = normalizeQuery(item.name);
  if (compactName === compactQ) return 0 + (item.subscribed ? 0 : 1);
  if (compactName.startsWith(compactQ)) return 2 + (item.subscribed ? 0 : 1);
  const aliases = SEARCH_ALIASES[item.name.toUpperCase()] ?? [];
  if (aliases.some((a) => a === q || normalizeQuery(a) === compactQ)) {
    return 4 + (item.subscribed ? 0 : 1);
  }
  if (compactName.includes(compactQ)) return 6 + (item.subscribed ? 0 : 1);
  if ((item.displayName || "").toLowerCase().includes(q)) return 8 + (item.subscribed ? 0 : 1);
  return 12 + subBonus;
}

export class InstrumentRegistry {
  private readonly specs = new Map<string, InstrumentSpec>();

  constructor(symbols: string[]) {
    for (const sym of symbols) {
      this.addOrUpdate({ symbol: sym });
    }
  }

  addOrUpdate(item: {
    symbol: string;
    brokerSymbol?: string;
    displayName?: string;
    description?: string;
    category?: string;
    digits?: number;
    tickSize?: number;
    contractSize?: number;
  }): InstrumentSpec {
    const sym = item.symbol.toUpperCase();
    let existing = this.specs.get(sym);
    if (!existing) {
      const base = inferInstrumentMetadata(sym, item.description || item.displayName);
      if (item.displayName) base.displayName = item.displayName;
      if (item.category) base.category = item.category;
      existing = {
        id: sym,
        name: sym,
        ...base,
        brokerSymbol: item.brokerSymbol,
        pipSize: computePipSize(sym, base.digits, base.tickSize, base.category),
      };
      this.specs.set(sym, existing);
    }

    if (item.brokerSymbol) existing.brokerSymbol = item.brokerSymbol;
    if (item.displayName) existing.displayName = item.displayName;
    if (item.category) existing.category = item.category;
    const prevDigits = existing.digits;
    if (typeof item.digits === "number" && Number.isInteger(item.digits) && item.digits >= 0) {
      existing.digits = item.digits;
    }
    if (typeof item.tickSize === "number" && Number.isFinite(item.tickSize) && item.tickSize > 0) {
      existing.tickSize = item.tickSize;
    } else if (existing.digits !== prevDigits) {
      existing.tickSize = Number(Math.pow(10, -existing.digits).toFixed(existing.digits));
    }
    if (
      typeof item.contractSize === "number" &&
      Number.isFinite(item.contractSize) &&
      item.contractSize > 0
    ) {
      existing.contractSize = item.contractSize;
    }
    existing.pipSize = computePipSize(sym, existing.digits, existing.tickSize, existing.category);
    return existing;
  }

  updateFromBridge(
    items: Array<{
      symbol: string;
      brokerSymbol?: string;
      digits?: number;
      tickSize?: number;
      contractSize?: number;
    }>,
  ): void {
    for (const item of items) {
      const sym = item.symbol.toUpperCase();
      if (!this.specs.has(sym)) continue;
      this.addOrUpdate(item);
    }
  }

  list(): InstrumentSpec[] {
    return Array.from(this.specs.values());
  }

  has(symbol: string): boolean {
    return this.specs.has(symbol.toUpperCase());
  }

  get(symbol: string): InstrumentSpec | undefined {
    return this.specs.get(symbol.toUpperCase());
  }
}
