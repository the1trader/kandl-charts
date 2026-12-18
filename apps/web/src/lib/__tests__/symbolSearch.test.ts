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
