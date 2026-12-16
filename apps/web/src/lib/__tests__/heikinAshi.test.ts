import { describe, expect, it } from "vitest";
import { toHeikinAshi } from "../heikinAshi.ts";

describe("toHeikinAshi", () => {
  it("computes standard Heikin-Ashi OHLC recursively", () => {
    const input = [
      { time: 100, open: 10, high: 14, low: 9, close: 13 },
      { time: 200, open: 13, high: 16, low: 12, close: 15 },
    ];
    const ha = toHeikinAshi(input);
    expect(ha).toHaveLength(2);
    // Bar 0: haClose = (10+14+9+13)/4 = 11.5, haOpen = (10+13)/2 = 11.5
    expect(ha[0]).toEqual({ time: 100, open: 11.5, high: 14, low: 9, close: 11.5 });
    // Bar 1: haClose = (13+16+12+15)/4 = 14, haOpen = (11.5+11.5)/2 = 11.5, haHigh = 16, haLow = 11.5
    expect(ha[1]).toEqual({ time: 200, open: 11.5, high: 16, low: 11.5, close: 14 });
  });

  it("handles empty input cleanly", () => {
    expect(toHeikinAshi([])).toEqual([]);
  });
});
