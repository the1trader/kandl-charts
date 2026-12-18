import { describe, expect, it } from "vitest";
import {
  canonicalForBrokerSymbol,
  resolveCTraderSymbol,
} from "../bridge/ctraderBridge.ts";
import { inferInstrumentMetadata, matchesSymbolSearch } from "../instruments.ts";

const PACK = [
  "GER40",
  "UK100",
  "JP225",
  "AUS200",
  "FRA40",
  "EU50",
  "US2000",
  "NZDUSD",
  "USDCAD",
  "USDCHF",
  "EURGBP",
  "XBRUSD",
  "XNGUSD",
  "XCUUSD",
] as const;

describe("indices + majors symbols pack", () => {
  it("infers category/digits for every pack symbol", () => {
    const expected: Record<string, { category: string; digits: number }> = {
      GER40: { category: "INDICES", digits: 2 },
      UK100: { category: "INDICES", digits: 2 },
      JP225: { category: "INDICES", digits: 1 },
      AUS200: { category: "INDICES", digits: 1 },
      FRA40: { category: "INDICES", digits: 2 },
      EU50: { category: "INDICES", digits: 2 },
      US2000: { category: "INDICES", digits: 2 },
      NZDUSD: { category: "FOREX", digits: 5 },
      USDCAD: { category: "FOREX", digits: 5 },
      USDCHF: { category: "FOREX", digits: 5 },
      EURGBP: { category: "FOREX", digits: 5 },
      XBRUSD: { category: "COMMODITIES", digits: 2 },
      XNGUSD: { category: "COMMODITIES", digits: 3 },
      XCUUSD: { category: "COMMODITIES", digits: 3 },
    };
    for (const sym of PACK) {
      const meta = inferInstrumentMetadata(sym);
      expect(meta.category, sym).toBe(expected[sym]!.category);
      expect(meta.digits, sym).toBe(expected[sym]!.digits);
      expect(meta.displayName.length, sym).toBeGreaterThan(3);
    }
  });

  it("resolves broker name spellings to canonical symbols", () => {
    const catalog = [
      { symbolId: 1, symbolName: "US TECH 100" },
      { symbolId: 2, symbolName: "Germany 40" },
      { symbolId: 3, symbolName: "UK 100" },
      { symbolId: 4, symbolName: "Japan 225" },
      { symbolId: 5, symbolName: "Australia 200" },
      { symbolId: 6, symbolName: "France 40" },
      { symbolId: 7, symbolName: "EU 50" },
      { symbolId: 8, symbolName: "US 2000" },
      { symbolId: 9, symbolName: "XBRUSD" },
      { symbolId: 10, symbolName: "XNGUSD" },
      { symbolId: 11, symbolName: "XCUUSD" },
      { symbolId: 12, symbolName: "NZDUSD" },
    ];
    expect(resolveCTraderSymbol("USTECH100", catalog)?.symbolName).toBe("US TECH 100");
    expect(resolveCTraderSymbol("GER40", catalog)?.symbolName).toBe("Germany 40");
    expect(resolveCTraderSymbol("UK100", catalog)?.symbolName).toBe("UK 100");
    expect(resolveCTraderSymbol("JP225", catalog)?.symbolName).toBe("Japan 225");
    expect(resolveCTraderSymbol("AUS200", catalog)?.symbolName).toBe("Australia 200");
    expect(resolveCTraderSymbol("FRA40", catalog)?.symbolName).toBe("France 40");
    expect(resolveCTraderSymbol("EU50", catalog)?.symbolName).toBe("EU 50");
    expect(resolveCTraderSymbol("US2000", catalog)?.symbolName).toBe("US 2000");
    expect(resolveCTraderSymbol("XBRUSD", catalog)?.symbolName).toBe("XBRUSD");
    expect(resolveCTraderSymbol("XNGUSD", catalog)?.symbolName).toBe("XNGUSD");
    expect(resolveCTraderSymbol("XCUUSD", catalog)?.symbolName).toBe("XCUUSD");
    expect(resolveCTraderSymbol("NZDUSD", catalog)?.symbolName).toBe("NZDUSD");
    expect(resolveCTraderSymbol("NOTREAL", catalog)).toBeNull();

    // Short broker spellings resolve too.
    const shortCatalog = [
      { symbolId: 21, symbolName: "GER40" },
      { symbolId: 22, symbolName: "JP225" },
      { symbolId: 23, symbolName: "BRENT" },
      { symbolId: 24, symbolName: "COPPER" },
    ];
    expect(resolveCTraderSymbol("GER40", shortCatalog)?.symbolId).toBe(21);
    expect(resolveCTraderSymbol("JP225", shortCatalog)?.symbolId).toBe(22);
    expect(resolveCTraderSymbol("XBRUSD", shortCatalog)?.symbolId).toBe(23);
    expect(resolveCTraderSymbol("XCUUSD", shortCatalog)?.symbolId).toBe(24);
  });

  it("maps catalog names back to one canonical name per market", () => {
    expect(canonicalForBrokerSymbol("Germany 40")).toBe("GER40");
    expect(canonicalForBrokerSymbol("GER40")).toBe("GER40");
    expect(canonicalForBrokerSymbol("Japan 225")).toBe("JP225");
    expect(canonicalForBrokerSymbol("US TECH 100")).toBe("USTECH100");
    expect(canonicalForBrokerSymbol("EURUSD")).toBe("EURUSD");
  });

  it("finds symbols by futures-ticker aliases", () => {
    const item = (name: string) => ({ name, displayName: name, subscribed: true });
    expect(matchesSymbolSearch(item("USTECH100"), "nq")).toBe(true);
    expect(matchesSymbolSearch(item("USTECH100"), "nas")).toBe(true);
    expect(matchesSymbolSearch(item("US500"), "es")).toBe(true);
    expect(matchesSymbolSearch(item("US30"), "ym")).toBe(true);
    expect(matchesSymbolSearch(item("XTIUSD"), "cl")).toBe(true);
    expect(matchesSymbolSearch(item("GER40"), "dax")).toBe(true);
    expect(matchesSymbolSearch(item("UK100"), "ftse")).toBe(true);
    expect(matchesSymbolSearch(item("JP225"), "nikkei")).toBe(true);
    expect(matchesSymbolSearch(item("US2000"), "rty")).toBe(true);
    expect(matchesSymbolSearch(item("US2000"), "russell")).toBe(true);
    expect(matchesSymbolSearch(item("XBRUSD"), "brent")).toBe(true);
    expect(matchesSymbolSearch(item("XNGUSD"), "natgas")).toBe(true);
    expect(matchesSymbolSearch(item("XNGUSD"), "ng")).toBe(true);
    expect(matchesSymbolSearch(item("XCUUSD"), "copper")).toBe(true);
    expect(matchesSymbolSearch(item("XCUUSD"), "hg")).toBe(true);
    expect(matchesSymbolSearch(item("AUS200"), "asx")).toBe(true);
    expect(matchesSymbolSearch(item("FRA40"), "cac")).toBe(true);
    expect(matchesSymbolSearch(item("EU50"), "stoxx")).toBe(true);
  });
});
