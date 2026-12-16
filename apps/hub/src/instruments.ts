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

export class InstrumentRegistry {
  private readonly specs = new Map<string, InstrumentSpec>();

  constructor(symbols: string[]) {
    for (const sym of symbols) {
      const base = BASE_SPECS[sym] ?? {
        displayName: sym,
        category: "FOREX",
        contractSize: 100000,
        tickSize: 0.00001,
        tickValue: 1,
        marginPercent: 1,
        maxLeverage: 100,
        commission: 0,
        swapLong: 0,
        swapShort: 0,
        tradingHoursStart: null,
        tradingHoursEnd: null,
        isActive: true,
        digits: 5,
      };
      this.specs.set(sym, {
        id: sym,
        name: sym,
        ...base,
        pipSize: computePipSize(sym, base.digits, base.tickSize, base.category),
      });
    }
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
      const existing = this.specs.get(sym);
      if (!existing) continue;
      if (item.brokerSymbol) existing.brokerSymbol = item.brokerSymbol;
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
