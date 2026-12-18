import { describe, expect, it } from "vitest";
import { matchesPairSearch, normalizePairQuery, rankPairSearch } from "../symbolSearch.ts";

const PAIRS = [
  { name: "XAUUSD", displayName: "Gold / US Dollar", category: "METALS", subscribed: true },
  { name: "EURUSD", displayName: "Euro / US Dollar", category: "FOREX", subscribed: true },
  { name: "GBPUSD", displayName: "British Pound / US Dollar", category: "FOREX", subscribed: true },
  { name: "EURJPY", displayName: "Euro / Japanese Yen", category: "FOREX", subscribed: true },
  { name: "GBPJPY", displayName: "British Pound / Japanese Yen", category: "FOREX", subscribed: true },
  { name: "USDJPY", displayName: "US Dollar / Japanese Yen", category: "FOREX", subscribed: false },
  { name: "US500", displayName: "S&P 500 Index", category: "INDICES", subscribed: false },
];

describe("symbolSearch", () => {
  it("normalizes slashes, dashes, underscores, and whitespace", () => {
    expect(normalizePairQuery("XAU/USD")).toBe("xauusd");
    expect(normalizePairQuery("eur - jpy")).toBe("eurjpy");
  });

  it("matches by ticker, slash pair, full display name, multi-word tokens, category, and trader aliases", () => {
    expect(matchesPairSearch(PAIRS[0]!, "XAU/USD")).toBe(true);
    expect(matchesPairSearch(PAIRS[0]!, "gold")).toBe(true);
    expect(matchesPairSearch(PAIRS[0]!, "metals")).toBe(true);
    expect(matchesPairSearch(PAIRS[2]!, "cable")).toBe(true);
    expect(matchesPairSearch(PAIRS[3]!, "euro yen")).toBe(true);
    expect(matchesPairSearch(PAIRS[4]!, "gj")).toBe(true);
    expect(matchesPairSearch(PAIRS[5]!, "uj")).toBe(true);
    expect(matchesPairSearch(PAIRS[6]!, "sp500")).toBe(true);
    expect(matchesPairSearch(PAIRS[0]!, "bitcoin")).toBe(false);
  });

  it("matches futures-ticker aliases for indices and commodities", () => {
    const item = (name: string) => ({ name, displayName: name, category: "INDICES", subscribed: true });
    expect(matchesPairSearch(item("USTECH100"), "nq")).toBe(true);
    expect(matchesPairSearch(item("US500"), "es")).toBe(true);
    expect(matchesPairSearch(item("US30"), "ym")).toBe(true);
    expect(matchesPairSearch(item("XTIUSD"), "cl")).toBe(true);
    expect(matchesPairSearch(item("GER40"), "dax")).toBe(true);
    expect(matchesPairSearch(item("UK100"), "ftse")).toBe(true);
    expect(matchesPairSearch(item("JP225"), "nikkei")).toBe(true);
    expect(matchesPairSearch(item("US2000"), "rty")).toBe(true);
    expect(matchesPairSearch(item("XBRUSD"), "brent")).toBe(true);
    expect(matchesPairSearch(item("XNGUSD"), "natgas")).toBe(true);
    expect(matchesPairSearch(item("XCUUSD"), "copper")).toBe(true);
    expect(matchesPairSearch(item("AUS200"), "asx")).toBe(true);
    expect(matchesPairSearch(item("FRA40"), "cac")).toBe(true);
    expect(matchesPairSearch(item("EU50"), "stoxx")).toBe(true);
  });

  it("ranks exact ticker matches and subscribed pairs ahead of looser matches", () => {
    const query = "usd";
    const sorted = PAIRS.filter((p) => matchesPairSearch(p, query)).sort(
      (a, b) => rankPairSearch(a, query) - rankPairSearch(b, query) || a.name.localeCompare(b.name),
    );
    expect(sorted[0]?.name).toBe("USDJPY");

    const exactSorted = PAIRS.filter((p) => matchesPairSearch(p, "xau/usd")).sort(
      (a, b) => rankPairSearch(a, "xau/usd") - rankPairSearch(b, "xau/usd"),
    );
    expect(exactSorted[0]?.name).toBe("XAUUSD");
  });
});
