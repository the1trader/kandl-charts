import { describe, expect, it } from "vitest";
import { aggregateCandles } from "../../../services/demo/candles.ts";
import {
  CATALOGUE_INTERVALS,
  DEFAULT_FAVORITE_INTERVALS,
  compareIntervals,
  customInterval,
  customIntervalError,
  intervalLabel,
  intervalLongLabel,
  intervalMs,
  isDailyOrHigher,
  MAX_FAVORITE_INTERVALS,
  maxVisibleFavorites,
  isTimeframe,
  normalizeFavorites,
  parseInterval,
  resolveQuickInterval,
  sortIntervals,
  toggleFavorite,
  toolbarIntervals,
  visibleToolbarSlots,
} from "../intervals.ts";
import { parseLayout, serializeLayout, singleLayout, timeframeLadder, withLayoutKind, withPaneTimeframe } from "../multiChartLayout.ts";
import { getCandleBucketTime, getCandleCloseTimeMs } from "../utils.ts";

describe("parseInterval / isTimeframe", () => {
  it("accepts legacy, catalogue and custom ids", () => {
    for (const tf of ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w", "2h", "45m", "12h", "3d", "2w", "1M", "12M", "7m", "1440m", "48h", "90d", "52w", "60M"]) {
      expect(isTimeframe(tf), tf).toBe(true);
    }
    expect(parseInterval("2h")).toEqual({ id: "2h", count: 2, unit: "h" });
    expect(parseInterval("1M")).toEqual({ id: "1M", count: 1, unit: "M" });
  });

  it("rejects invalid, over-cap, non-canonical and non-string values", () => {
    for (const bad of ["", "0m", "1441m", "49h", "91d", "53w", "61M", "1H", "1D", "1W", "m", "15", "-5m", "1.5h", "15x", null, undefined, 15, {}]) {
      expect(isTimeframe(bad), String(bad)).toBe(false);
    }
  });
});

describe("labels", () => {
  it("formats TradingView-style toolbar labels", () => {
    expect(["1m", "5m", "45m", "1h", "2h", "4h", "12h", "1d", "2d", "1w", "1M", "3M"].map(intervalLabel)).toEqual(
      ["1m", "5m", "45m", "1h", "2h", "4h", "12h", "D", "2D", "W", "M", "3M"],
    );
  });
  it("formats long labels with singular/plural", () => {
    expect(intervalLongLabel("1m")).toBe("1 minute");
    expect(intervalLongLabel("2h")).toBe("2 hours");
    expect(intervalLongLabel("1M")).toBe("1 month");
  });
});

describe("intervalMs / compare / sort", () => {
  it("generalizes TF_INTERVAL_MS to any interval", () => {
    expect(intervalMs("1m")).toBe(60_000);
    expect(intervalMs("2h")).toBe(7_200_000);
    expect(intervalMs("1w")).toBe(604_800_000);
    expect(intervalMs("1M")).toBeGreaterThan(intervalMs("2w"));
    expect(intervalMs("bogus")).toBe(900_000);
  });
  it("orders by size across units and de-dupes", () => {
    expect(sortIntervals(["1d", "2h", "15m", "1M", "1w", "2h", "bogus", "45m"])).toEqual([
      "15m", "45m", "2h", "1d", "1w", "1M",
    ]);
    expect(compareIntervals("60m", "1h")).not.toBe(0); // stable id tie-break
    expect(isDailyOrHigher("12h")).toBe(false);
    expect(isDailyOrHigher("1M")).toBe(true);
  });
  it("catalogue matches the shared contract", () => {
    expect(CATALOGUE_INTERVALS).toEqual([
      "1m", "2m", "3m", "5m", "10m", "15m", "30m", "45m",
      "1h", "2h", "3h", "4h", "6h", "8h", "12h",
      "1d", "2d", "3d", "1w", "2w", "1M", "3M", "6M", "12M",
    ]);
  });
});

describe("custom interval validation", () => {
  it("builds valid ids and reports cap errors", () => {
    expect(customInterval(2, "h")).toBe("2h");
    expect(customInterval(0, "h")).toBeNull();
    expect(customInterval(49, "h")).toBeNull();
    expect(customInterval(1.5, "m")).toBeNull();
    expect(customIntervalError(49, "h")).toMatch(/48 hours/);
    expect(customIntervalError(NaN, "m")).toMatch(/whole number/);
    expect(customIntervalError(2, "h")).toBeNull();
  });
});

describe("resolveQuickInterval", () => {
  it("keeps TV bare-minute conventions and m/M case", () => {
    expect(resolveQuickInterval("1")).toBe("1m");
    expect(resolveQuickInterval("15")).toBe("15m");
    expect(resolveQuickInterval("60")).toBe("1h");
    expect(resolveQuickInterval("240")).toBe("4h");
    expect(resolveQuickInterval("1440")).toBe("1d");
    expect(resolveQuickInterval("2h")).toBe("2h");
    expect(resolveQuickInterval("2H")).toBe("2h");
    expect(resolveQuickInterval("1d")).toBe("1d");
    expect(resolveQuickInterval("1M")).toBe("1M");
    expect(resolveQuickInterval("1m")).toBe("1m");
    expect(resolveQuickInterval("M")).toBe("1M");
    expect(resolveQuickInterval("9999")).toBeNull();
    expect(resolveQuickInterval("bogus")).toBeNull();
  });
});

describe("favorites logic", () => {
  it("defaults to 1m-5m-15m-1h-4h-D-W", () => {
    expect(DEFAULT_FAVORITE_INTERVALS).toEqual(["1m", "5m", "15m", "1h", "4h", "1d", "1w"]);
    expect(normalizeFavorites(null)).toEqual(DEFAULT_FAVORITE_INTERVALS);
    expect(normalizeFavorites("bogus")).toEqual(DEFAULT_FAVORITE_INTERVALS);
    expect(normalizeFavorites([])).toEqual(DEFAULT_FAVORITE_INTERVALS);
  });
  it("normalizes persisted lists: valid only, deduped, size-ordered", () => {
    expect(normalizeFavorites(["1d", "2h", "bogus", "2h", "5m"])).toEqual(["5m", "2h", "1d"]);
  });
  it("toggles in size order and refuses to remove the last favorite", () => {
    expect(toggleFavorite(DEFAULT_FAVORITE_INTERVALS, "2h")).toEqual([
      "1m", "5m", "15m", "1h", "2h", "4h", "1d", "1w",
    ]);
    expect(toggleFavorite(["1m", "2h"], "2h")).toEqual(["1m"]);
    expect(toggleFavorite(["1m"], "1m")).toEqual(["1m"]);
    expect(toggleFavorite(["1m"], "bogus")).toEqual(["1m"]);
  });
  it("caps favorites at MAX_FAVORITE_INTERVALS", () => {
    const many = ["1m","2m","3m","5m","10m","15m","30m","45m","1h","2h","3h","4h","6h","8h","12h","1d"];
    expect(normalizeFavorites(many)).toHaveLength(MAX_FAVORITE_INTERVALS);
    const full = normalizeFavorites(many);
    // Adding beyond the cap is refused; removing still works.
    expect(toggleFavorite(full, "1w")).toEqual(full);
    expect(toggleFavorite(full, "1m")).toHaveLength(MAX_FAVORITE_INTERVALS - 1);
  });
  it("overflow collapses into picker but active always stays inline", () => {
    const slots = toolbarIntervals(DEFAULT_FAVORITE_INTERVALS, "1w");
    expect(visibleToolbarSlots(slots, 4).map((s) => s.tf)).toEqual(["1m", "5m", "15m", "1w"]);
    expect(visibleToolbarSlots(slots, 99)).toHaveLength(7);
    // Removing the active favorite keeps it visible as temporary slot.
    const removed = toolbarIntervals(["1m", "5m"], "1w");
    expect(removed.find((s) => s.tf === "1w")).toMatchObject({ isFavorite: false, isActive: true });
    expect(maxVisibleFavorites(390)).toBe(4);
    expect(maxVisibleFavorites(700)).toBe(6);
    expect(maxVisibleFavorites(900)).toBe(8);
    expect(maxVisibleFavorites(1440)).toBe(MAX_FAVORITE_INTERVALS + 1);
  });
  it("toolbar shows active non-favorite as a temporary slot", () => {
    const slots = toolbarIntervals(DEFAULT_FAVORITE_INTERVALS, "2h");
    expect(slots.map((s) => s.tf)).toEqual(["1m", "5m", "15m", "1h", "2h", "4h", "1d", "1w"]);
    expect(slots.find((s) => s.tf === "2h")).toMatchObject({ isFavorite: false, isActive: true });
    const favActive = toolbarIntervals(DEFAULT_FAVORITE_INTERVALS, "4h");
    expect(favActive).toHaveLength(7);
    expect(favActive.find((s) => s.tf === "4h")).toMatchObject({ isFavorite: true, isActive: true });
  });
});

describe("bucket math for new intervals", () => {
  it("2H buckets anchor to NY close in summer (EDT, shift +3h)", () => {
    // 2026-07-15 12:30 UTC = 08:30 EDT; shifted clock 15:30 -> 2H bucket 14:00 shifted = 11:00 UTC.
    const tick = Date.UTC(2026, 6, 15, 12, 30);
    expect(getCandleBucketTime(tick, "2h", "ny_close")).toBe(Date.UTC(2026, 6, 15, 11, 0) / 1000);
    expect(getCandleBucketTime(tick, "2h", "utc")).toBe(Date.UTC(2026, 6, 15, 12, 0) / 1000);
  });
  it("monthly buckets are calendar months; 3M anchors to quarters", () => {
    const tick = Date.UTC(2026, 6, 15, 12, 30);
    // NY-close months start 17:00 NY on the last day of the prior month
    // (21:00 UTC in EDT), matching the hub aggregator.
    expect(getCandleBucketTime(tick, "1M", "ny_close")).toBe(Date.UTC(2026, 5, 30, 21, 0) / 1000);
    expect(getCandleBucketTime(tick, "1M", "utc")).toBe(Date.UTC(2026, 6, 1) / 1000);
    expect(
      getCandleCloseTimeMs(Date.UTC(2026, 5, 30, 21, 0) / 1000, "1M", "ny_close"),
    ).toBe(Date.UTC(2026, 6, 31, 21, 0));
    expect(getCandleBucketTime(tick, "3M", "utc")).toBe(Date.UTC(2026, 6, 1) / 1000);
    expect(getCandleBucketTime(Date.UTC(2026, 1, 10), "3M", "utc")).toBe(Date.UTC(2026, 0, 1) / 1000);
    expect(getCandleCloseTimeMs(Date.UTC(2026, 6, 1) / 1000, "1M", "utc")).toBe(Date.UTC(2026, 7, 1));
    expect(getCandleCloseTimeMs(Date.UTC(2026, 11, 1) / 1000, "3M", "utc")).toBe(Date.UTC(2027, 2, 1));
  });
  it("2W and 45m buckets step correctly", () => {
    const tick = Date.UTC(2026, 6, 15, 12, 47);
    expect(getCandleBucketTime(tick, "45m", "utc")).toBe(Date.UTC(2026, 6, 15, 12, 45) / 1000);
    const w2 = getCandleBucketTime(tick, "2w", "utc");
    expect(getCandleCloseTimeMs(w2, "2w", "utc") - w2 * 1000).toBe(14 * 86_400_000);
    // Sunday-anchored under utc alignment.
    expect(new Date(w2 * 1000).getUTCDay()).toBe(0);
  });
});

describe("demo aggregation", () => {
  it("aggregates 1m base bars into 2h and 1M bars", () => {
    const base = Array.from({ length: 180 }, (_, i) => ({
      time: Date.UTC(2026, 6, 15, 10, 0) / 1000 + i * 60,
      open: 100 + i,
      high: 101 + i,
      low: 99 + i,
      close: 100.5 + i,
      volume: 2,
    }));
    const twoHour = aggregateCandles(base, "2h");
    expect(twoHour).toHaveLength(2);
    expect(twoHour[0]).toMatchObject({ open: 100, close: 100.5 + 119, volume: 240 });
    const monthly = aggregateCandles(base, "1M");
    expect(monthly).toHaveLength(1);
    expect(monthly[0]!.time).toBe(Date.UTC(2026, 6, 1) / 1000);
  });
});

describe("split-screen with new intervals", () => {
  it("ladder steps sensibly from 2h and 1M seeds", () => {
    expect(timeframeLadder("2h", 4)).toEqual(["2h", "4h", "12h", "1d"]);
    expect(timeframeLadder("1M", 4)).toEqual(["1M", "1w", "1d", "12h"]);
    expect(timeframeLadder("15m", 4)).toEqual(["15m", "1h", "4h", "1d"]);
  });
  it("layout persistence round-trips 2h / 1M panes", () => {
    let layout = withLayoutKind(singleLayout({ symbol: "XAUUSD", timeframe: "2h" }), "two-cols");
    layout = withPaneTimeframe(layout, layout.panes[1]!.id, "1M");
    const parsed = parseLayout(serializeLayout(layout), { symbol: "XAUUSD", timeframe: "15m" });
    expect(parsed.panes.map((p) => p.timeframe)).toEqual(["2h", "1M"]);
  });
});
