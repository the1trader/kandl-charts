import { describe, expect, it } from "vitest";
import type { TickMarkType } from "lightweight-charts";
import {
  buildTimeFormatters,
  hexWithOpacity,
  transformCandlesForStyle,
  type CandleTransformOptions,
} from "../chartFormatters.ts";
import {
  detectSeriesAlignment,
  getCandleBucketTime,
  getCandleCloseTimeMs,
} from "../utils.ts";

const BASE_OPTS: CandleTransformOptions = {
  upColor: "#089981",
  downColor: "#f23645",
  borderUpColor: "#089981",
  borderDownColor: "#f23645",
  wickUpColor: "#089981",
  wickDownColor: "#f23645",
  hollowBg: "#0b0e14",
  colorBarsByPrevClose: false,
  candleOpacity: 100,
};

const SAMPLE_CANDLES = [
  { time: 1700000000, open: 100, high: 110, low: 95, close: 105 },
  { time: 1700000060, open: 108, high: 112, low: 102, close: 106 }, // red vs open (106 < 108), green vs prev close (106 >= 105)
  { time: 1700000120, open: 103, high: 107, low: 100, close: 104 }, // green vs open (104 >= 103), red vs prev close (104 < 106)
];

function extractAlpha(rgba: string | undefined): number {
  const match = rgba?.match(/rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)/);
  return match ? Number(match[1]) : -1;
}

describe("hexWithOpacity", () => {
  it("converts 6-digit hex colors with percentage opacity", () => {
    expect(hexWithOpacity("#089981", 50)).toBe("rgba(8, 153, 129, 0.5)");
    expect(hexWithOpacity("#f23645", 100)).toBe("rgba(242, 54, 69, 1)");
    expect(hexWithOpacity("#000000", 0)).toBe("rgba(0, 0, 0, 0)");
  });

  it("supports 3-digit shorthand hex and 8-digit hex", () => {
    expect(hexWithOpacity("#fff", 25)).toBe("rgba(255, 255, 255, 0.25)");
    expect(hexWithOpacity("#089981ff", 40)).toBe("rgba(8, 153, 129, 0.4)");
  });

  it("clamps opacity outside 0..100 and handles rgb/rgba or invalid strings", () => {
    expect(hexWithOpacity("#2962ff", 150)).toBe("rgba(41, 98, 255, 1)");
    expect(hexWithOpacity("#2962ff", -20)).toBe("rgba(41, 98, 255, 0)");
    expect(hexWithOpacity("rgba(10, 20, 30, 0.9)", 30)).toBe("rgba(10, 20, 30, 0.3)");
    expect(hexWithOpacity("not-a-color", 50)).toBe("not-a-color");
  });
});

describe("buildTimeFormatters", () => {
  // 2025-01-15T19:30:45Z -> 14:30:45 EST in America/New_York (UTC-5)
  const ts = Math.floor(Date.UTC(2025, 0, 15, 19, 30, 45) / 1000);
  // Midnight UTC: 2025-01-15T00:05:00Z
  const midnightUtc = Math.floor(Date.UTC(2025, 0, 15, 0, 5, 0) / 1000);

  it("formats UTC timestamps in 24h and 12h modes across all date formats", () => {
    const f1 = buildTimeFormatters("UTC", "24h", "dd MMM yy");
    expect(f1.timeFormatter(ts)).toBe("15 Jan 25 19:30");
    expect(f1.timeFormatter(midnightUtc)).toBe("15 Jan 25 00:05");

    const f2 = buildTimeFormatters("UTC", "12h", "yyyy-MM-dd");
    expect(f2.timeFormatter(ts)).toBe("2025-01-15 7:30 PM");
    expect(f2.timeFormatter(midnightUtc)).toBe("2025-01-15 12:05 AM");

    const f3 = buildTimeFormatters("UTC", "24h", "MM/dd/yyyy");
    expect(f3.timeFormatter(ts)).toBe("01/15/2025 19:30");

    const f4 = buildTimeFormatters("UTC", "24h", "dd/MM/yyyy");
    expect(f4.timeFormatter(ts)).toBe("15/01/2025 19:30");
  });

  it("applies America/New_York timezone conversion accurately", () => {
    const ny24 = buildTimeFormatters("America/New_York", "24h", "yyyy-MM-dd");
    expect(ny24.timeFormatter(ts)).toBe("2025-01-15 14:30");

    const ny12 = buildTimeFormatters("America/New_York", "12h", "dd MMM yy");
    expect(ny12.timeFormatter(ts)).toBe("15 Jan 25 2:30 PM");
  });

  it("handles local timezone and invalid timezone gracefully without throwing", () => {
    const localFmt = buildTimeFormatters("local", "24h", "yyyy-MM-dd");
    const out = localFmt.timeFormatter(ts);
    expect(out).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

    const fallbackFmt = buildTimeFormatters("Invalid/Zone_Name", "12h", "dd MMM yy");
    expect(fallbackFmt.timeFormatter(ts)).toMatch(/^\d{2} [A-Z][a-z]{2} \d{2} \d{1,2}:\d{2} (AM|PM)$/);
  });

  it("formats tick marks for Year, Month, DayOfMonth, Time, and TimeWithSeconds", () => {
    const { tickMarkFormatter } = buildTimeFormatters("UTC", "12h", "dd MMM yy");
    expect(tickMarkFormatter(ts, 0 as TickMarkType)).toBe("2025");
    expect(tickMarkFormatter(ts, 1 as TickMarkType)).toBe("Jan");
    expect(tickMarkFormatter(ts, 2 as TickMarkType)).toBe("15 Jan");
    expect(tickMarkFormatter(ts, 3 as TickMarkType)).toBe("7:30 PM");
    expect(tickMarkFormatter(ts, 4 as TickMarkType)).toBe("7:30:45 PM");

    const iso = buildTimeFormatters("UTC", "24h", "yyyy-MM-dd");
    expect(iso.tickMarkFormatter(ts, 2 as TickMarkType)).toBe("01-15");
    expect(iso.tickMarkFormatter(ts, 3 as TickMarkType)).toBe("19:30");
    expect(iso.tickMarkFormatter(ts, 4 as TickMarkType)).toBe("19:30:45");
  });
});

describe("transformCandlesForStyle", () => {
  it("computes Heikin-Ashi OHLC values while preserving timestamps", () => {
    const out = transformCandlesForStyle(SAMPLE_CANDLES, "heikin-ashi", BASE_OPTS);
    expect(out).toHaveLength(3);
    expect(out[0]!.time).toBe(1700000000);
    // Bar 0: haOpen = (100+105)/2 = 102.5, haClose = (100+110+95+105)/4 = 102.5
    expect(out[0]!.open).toBeCloseTo(102.5);
    expect(out[0]!.close).toBeCloseTo(102.5);
    expect(out[0]!.high).toBeCloseTo(110);
    expect(out[0]!.low).toBeCloseTo(95);
    // Bar 1: haOpen = (102.5+102.5)/2 = 102.5, haClose = (108+112+102+106)/4 = 107
    expect(out[1]!.open).toBeCloseTo(102.5);
    expect(out[1]!.close).toBeCloseTo(107);
    expect(out[1]!.high).toBeCloseTo(112);
    expect(out[1]!.low).toBeCloseTo(102);
  });

  it("colors bars based on previous close when colorBarsByPrevClose is enabled", () => {
    const out = transformCandlesForStyle(SAMPLE_CANDLES, "candles", {
      ...BASE_OPTS,
      colorBarsByPrevClose: true,
    });
    // Bar 0: close 105 >= open 100 -> up
    expect(out[0]!.color).toBe("#089981");
    // Bar 1: close 106 >= prev close 105 (even though open=108 > close=106) -> up
    expect(out[1]!.color).toBe("#089981");
    // Bar 2: close 104 < prev close 106 (even though close=104 > open=103) -> down
    expect(out[2]!.color).toBe("#f23645");
  });

  it("renders hollow up candles with hollowBg body and filled down candles", () => {
    const out = transformCandlesForStyle(SAMPLE_CANDLES, "hollow", BASE_OPTS);
    // Bar 0: close >= open -> hollow body with up border/wick
    expect(out[0]!.color).toBe("#0b0e14");
    expect(out[0]!.borderColor).toBe("#089981");
    // Bar 1: close < open -> filled down body
    expect(out[1]!.color).toBe("#f23645");
  });

  it("applies candleOpacity across body, border, and wick when below 100%", () => {
    const out = transformCandlesForStyle(SAMPLE_CANDLES, "candles", {
      ...BASE_OPTS,
      candleOpacity: 50,
    });
    expect(out[0]!.color).toBe("rgba(8, 153, 129, 0.5)");
    expect(out[0]!.borderColor).toBe("rgba(8, 153, 129, 0.5)");
    expect(out[0]!.wickColor).toBe("rgba(8, 153, 129, 0.5)");
    expect(out[1]!.color).toBe("rgba(242, 54, 69, 0.5)");
  });

  it("scales body opacity by rolling relative volume for volume-candles", () => {
    const candles = [
      { time: 1, open: 100, high: 105, low: 98, close: 104 },
      { time: 2, open: 104, high: 106, low: 102, close: 105 },
      { time: 3, open: 105, high: 108, low: 104, close: 107 },
      { time: 4, open: 107, high: 112, low: 106, close: 111 },
    ];
    const volumes = [100, 100, 20, 500]; // bar 2 is very low vol, bar 3 is huge vol spike
    const out = transformCandlesForStyle(candles, "volume-candles", {
      ...BASE_OPTS,
      volumes,
    });

    const lowVolAlpha = extractAlpha(out[2]!.color);
    const highVolAlpha = extractAlpha(out[3]!.color);
    expect(lowVolAlpha).toBeGreaterThanOrEqual(0.25);
    expect(lowVolAlpha).toBeLessThan(0.5);
    expect(highVolAlpha).toBeGreaterThan(0.9);
    expect(highVolAlpha).toBeGreaterThan(lowVolAlpha);
  });
});

describe("NY-close candle bucketing, countdowns & daily/weekly formatting", () => {
  it("keeps live ticks inside the active NY-close 1D, 4H, and 1W buckets across EST/EDT", () => {
    // Winter EST: Thu Dec 17 2026 13:25 UTC -> active 1D is Dec 16 22:00 UTC, 4H is Dec 17 10:00 UTC, 1W is Sun Dec 13 22:00 UTC
    const winterTickMs = Date.UTC(2026, 11, 17, 13, 25, 0);
    expect(getCandleBucketTime(winterTickMs, "1d", "ny_close")).toBe(
      Date.UTC(2026, 11, 16, 22, 0, 0) / 1000,
    );
    expect(getCandleBucketTime(winterTickMs, "4h", "ny_close")).toBe(
      Date.UTC(2026, 11, 17, 10, 0, 0) / 1000,
    );
    expect(getCandleBucketTime(winterTickMs, "1w", "ny_close")).toBe(
      Date.UTC(2026, 11, 13, 22, 0, 0) / 1000,
    );

    // Close boundary for 10:00 UTC 4H bar is 14:00 UTC (NOT 16:00 UTC)
    expect(getCandleCloseTimeMs(Date.UTC(2026, 11, 17, 10, 0, 0) / 1000, "4h", "ny_close")).toBe(
      Date.UTC(2026, 11, 17, 14, 0, 0),
    );
    expect(getCandleCloseTimeMs(Date.UTC(2026, 11, 16, 22, 0, 0) / 1000, "1d", "ny_close")).toBe(
      Date.UTC(2026, 11, 17, 22, 0, 0),
    );

    // Summer EDT: Thu Jul 16 2026 14:30 UTC -> 1D is Jul 15 21:00 UTC, 4H is Jul 16 13:00 UTC
    const summerTickMs = Date.UTC(2026, 6, 16, 14, 30, 0);
    expect(getCandleBucketTime(summerTickMs, "1d", "ny_close")).toBe(
      Date.UTC(2026, 6, 15, 21, 0, 0) / 1000,
    );
    expect(getCandleBucketTime(summerTickMs, "4h", "ny_close")).toBe(
      Date.UTC(2026, 6, 16, 13, 0, 0) / 1000,
    );

    // Lower timeframes remain standard UTC multiples
    expect(getCandleBucketTime(winterTickMs, "1h", "ny_close")).toBe(
      Date.UTC(2026, 11, 17, 13, 0, 0) / 1000,
    );
    expect(getCandleBucketTime(winterTickMs, "15m", "ny_close")).toBe(
      Date.UTC(2026, 11, 17, 13, 15, 0) / 1000,
    );
  });

  it("detects ny_close vs utc alignment from loaded candle timestamps", () => {
    const nyDaily = [
      { time: Date.UTC(2026, 11, 13, 22, 0, 0) / 1000 },
      { time: Date.UTC(2026, 11, 14, 22, 0, 0) / 1000 },
      { time: Date.UTC(2026, 11, 15, 22, 0, 0) / 1000 },
      { time: Date.UTC(2026, 11, 16, 22, 0, 0) / 1000 },
    ];
    const utcDaily = [
      { time: Date.UTC(2026, 11, 14, 0, 0, 0) / 1000 },
      { time: Date.UTC(2026, 11, 15, 0, 0, 0) / 1000 },
      { time: Date.UTC(2026, 11, 16, 0, 0, 0) / 1000 },
    ];
    expect(detectSeriesAlignment(nyDaily, "1d", "utc")).toBe("ny_close");
    expect(detectSeriesAlignment(utcDaily, "1d", "ny_close")).toBe("utc");
  });

  it("formats NY-close daily/weekly bars as clean session dates without intraday clock suffixes", () => {
    const thuNyOpen = Date.UTC(2026, 11, 16, 22, 0, 0) / 1000; // Thu Dec 17 trading session
    const fmtUtc = buildTimeFormatters("UTC", "24h", "dd MMM yy", {
      hideTime: true,
      nyCloseDateShift: true,
    });
    const fmtNy = buildTimeFormatters("America/New_York", "24h", "dd MMM yy", {
      hideTime: true,
      nyCloseDateShift: true,
    });
    const fmtBkk = buildTimeFormatters("Asia/Bangkok", "24h", "dd MMM yy", {
      hideTime: true,
      nyCloseDateShift: true,
    });
    expect(fmtUtc.timeFormatter(thuNyOpen)).toBe("17 Dec 26");
    expect(fmtNy.timeFormatter(thuNyOpen)).toBe("17 Dec 26");
    expect(fmtBkk.timeFormatter(thuNyOpen)).toBe("17 Dec 26");
    expect(fmtUtc.tickMarkFormatter(thuNyOpen, 2 as TickMarkType)).toBe("17 Dec");
    expect(fmtUtc.tickMarkFormatter(thuNyOpen, 3 as TickMarkType)).toBe("17 Dec");
  });
});
