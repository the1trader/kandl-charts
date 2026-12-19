import { describe, expect, it } from "vitest";
import { barCloseCountdownText, formatCountdown } from "../utils.ts";
import { isMarketOpenNow, msUntilNextOpen } from "../marketHours.ts";
import { snapshotBarCloseCountdown } from "../../../lib/chartSnapshot.ts";

/**
 * Fixed-clock regression suite for the weekend countdown bug: on
 * Saturday (D timeframe) the price-axis badge ticked ~12:21 to a phantom
 * Saturday daily bar while the banner said "Market closed · Opens in
 * 1d 12h". Bucket math was always NY-17:00 correct; nothing checked
 * whether a forming bar exists. All times UTC; winter NY close = 22:00
 * UTC (EST), summer = 21:00 UTC (EDT).
 */
const FX = { category: "Forex" };
const CRYPTO = { category: "Crypto" };
const utc = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) =>
  Date.UTC(y, mo - 1, d, h, mi, s);

/** Countdown exactly as ChartPanel computes it (badge + status line). */
function badge(tf: string, nowMs: number, symbol = FX, lastTickMs?: number) {
  return barCloseCountdownText(
    nowMs,
    tf,
    "ny_close",
    isMarketOpenNow(symbol, nowMs, lastTickMs),
  );
}

describe("market closed: no phantom-bar countdown", () => {
  it("Saturday hides the countdown on every timeframe (the reported bug)", () => {
    const sat = utc(2026, 12, 19, 5, 0); // Sat 12:00 ICT, Thomas's screenshot
    expect(isMarketOpenNow(FX, sat)).toBe(false);
    for (const tf of ["1m", "15m", "1h", "4h", "1d", "1w", "1M"]) {
      expect(badge(tf, sat), tf).toBeNull();
    }
    // Banner opens-in agrees: Sunday 17:00 NY = 22:00 UTC, 41h away.
    expect(msUntilNextOpen(FX, new Date(sat))).toBe(41 * 3600_000);
  });

  it("Friday NY close ends the countdown (winter 22:00 UTC)", () => {
    expect(badge("1d", utc(2026, 12, 18, 21, 0))).toBe("1:00:00");
    expect(badge("1d", utc(2026, 12, 18, 21, 59, 30))).toBe("0:30");
    expect(badge("1d", utc(2026, 12, 18, 22, 0, 30))).toBeNull();
    expect(badge("15m", utc(2026, 12, 18, 22, 0, 30))).toBeNull();
  });

  it("Friday NY close ends the countdown (summer 21:00 UTC, no phantom hour)", () => {
    expect(badge("1d", utc(2026, 7, 17, 20, 0))).toBe("1:00:00");
    // The old banner schedule (fixed 22:00 UTC) read open here.
    expect(isMarketOpenNow(FX, utc(2026, 7, 17, 21, 30))).toBe(false);
    expect(badge("1d", utc(2026, 7, 17, 21, 30))).toBeNull();
  });

  it("Sunday reopen starts a fresh daily countdown", () => {
    expect(badge("1d", utc(2026, 12, 20, 21, 59))).toBeNull(); // winter, pre-open
    expect(badge("1d", utc(2026, 12, 20, 22, 30))).toBe("23:30:00");
    expect(badge("1d", utc(2026, 7, 19, 21, 30))).toBe("23:30:00"); // summer 21:00 UTC open
  });

  it("a fresh tick proves open; a stale tick does not (banner parity)", () => {
    const sat = utc(2026, 12, 19, 5, 0);
    expect(isMarketOpenNow(FX, sat, sat - 60_000)).toBe(true);
    expect(isMarketOpenNow(FX, sat, sat - 10 * 60_000)).toBe(false);
  });

  it("crypto counts down through the weekend", () => {
    const sat = utc(2026, 12, 19, 5, 0);
    expect(isMarketOpenNow(CRYPTO, sat)).toBe(true);
    expect(
      barCloseCountdownText(sat, "1d", "crypto_utc", isMarketOpenNow(CRYPTO, sat)),
    ).toBe("19:00:00"); // to Sunday 00:00 UTC
    expect(msUntilNextOpen(CRYPTO, new Date(sat))).toBeNull();
  });

  it("configured tradingHours windows gate the countdown (US stocks)", () => {
    const stock = {
      category: "Stocks",
      sessionTimezone: "America/New_York",
      tradingHours: [1, 2, 3, 4, 5].map((dayOfWeek) => ({
        dayOfWeek,
        openTime: "09:30",
        closeTime: "16:00",
      })),
    };
    expect(isMarketOpenNow(stock, utc(2026, 12, 16, 15, 0))).toBe(true); // Wed 10:00 EST
    expect(isMarketOpenNow(stock, utc(2026, 12, 16, 22, 0))).toBe(false); // Wed 17:00 EST
    expect(badge("15m", utc(2026, 12, 19, 15, 0), stock)).toBeNull(); // Saturday
    // Sat 15:00 UTC → Mon 09:30 EST = 14:30 UTC.
    expect(msUntilNextOpen(stock, new Date(utc(2026, 12, 19, 15, 0)))).toBe(
      (2 * 24 - 0.5) * 3600_000,
    );
  });
});

describe("live market: counts to the real bar close and rolls", () => {
  it("intraday 15m / 4h on NY-anchored buckets", () => {
    const wed = utc(2026, 12, 16, 21, 7, 27);
    expect(badge("15m", wed)).toBe("7:33");
    // 4H NY-close bars close 18/22/02/06/10/14 UTC in winter.
    expect(badge("4h", utc(2026, 12, 16, 21, 0))).toBe("1:00:00");
    expect(badge("4h", utc(2026, 7, 15, 20, 0))).toBe("1:00:00"); // summer close 21:00 UTC
  });

  it("rolls to the next bar at the boundary", () => {
    expect(badge("15m", utc(2026, 12, 16, 21, 14, 59))).toBe("0:01");
    expect(badge("15m", utc(2026, 12, 16, 21, 15, 0))).toBe("15:00");
    expect(badge("1d", utc(2026, 12, 16, 22, 0, 0))).toBe("1d 0:00");
  });

  it("weekly and monthly count to the period close", () => {
    const wed = utc(2026, 12, 16, 12, 0);
    expect(badge("1w", wed)).toBe("4d 10:00"); // Sun 17:00 NY = 22:00 UTC (7-day period)
    expect(badge("1M", wed)).toBe("15d 10:00"); // Dec 31 17:00 EST = 22:00 UTC
    expect(barCloseCountdownText(wed, "1M", "utc", true)).toBe("15d 12:00"); // Jan 1 00:00 UTC
  });

  it("invalid timeframe shows nothing", () => {
    expect(barCloseCountdownText(utc(2026, 12, 16, 12, 0), "bogus", "ny_close", true)).toBeNull();
  });
});

describe("DST transition weeks (America/New_York)", () => {
  it("spring forward: Fri EST close 22:00 UTC, Mon EDT close 21:00 UTC", () => {
    expect(badge("1d", utc(2026, 3, 6, 21, 0))).toBe("1:00:00"); // Fri, EST
    expect(badge("1d", utc(2026, 3, 9, 20, 0))).toBe("1:00:00"); // Mon, EDT
    expect(isMarketOpenNow(FX, utc(2026, 3, 8, 20, 30))).toBe(false); // Sun pre-open
    expect(isMarketOpenNow(FX, utc(2026, 3, 8, 21, 30))).toBe(true); // Sun 17:30 EDT
    // Weekly bar that week closes Sun 17:00 EDT = 21:00 UTC.
    expect(badge("1w", utc(2026, 3, 9, 20, 0))).toBe("6d 1:00");
    // 4H bucket on reopen night: 21:00–01:00 UTC.
    expect(badge("4h", utc(2026, 3, 8, 23, 0))).toBe("2:00:00");
  });

  it("fall back: Fri EDT close 21:00 UTC, Mon EST close 22:00 UTC", () => {
    expect(badge("1d", utc(2026, 10, 30, 20, 0))).toBe("1:00:00"); // Fri, EDT
    expect(isMarketOpenNow(FX, utc(2026, 10, 30, 21, 30))).toBe(false);
    expect(badge("1d", utc(2026, 11, 2, 21, 0))).toBe("1:00:00"); // Mon, EST
    expect(isMarketOpenNow(FX, utc(2026, 11, 1, 21, 30))).toBe(false); // Sun pre-open EST
    expect(isMarketOpenNow(FX, utc(2026, 11, 1, 22, 30))).toBe(true);
  });
});

describe("snapshot countdown shares the helper", () => {
  it("hides on a closed market, counts when open, still omits D/W/M", () => {
    const sat = utc(2026, 12, 19, 5, 7, 27);
    expect(snapshotBarCloseCountdown("15m", sat, "ny_close", false)).toBeNull();
    expect(snapshotBarCloseCountdown("15m", sat, "ny_close", true)).toBe("7:33");
    expect(snapshotBarCloseCountdown("1d", utc(2026, 12, 16, 12, 0), "ny_close", true)).toBeNull();
  });
});

describe("formatCountdown", () => {
  it("formats m:ss, h:mm:ss and Xd h:mm", () => {
    expect(formatCountdown(0)).toBe("0:00");
    expect(formatCountdown(453)).toBe("7:33");
    expect(formatCountdown(3600)).toBe("1:00:00");
    expect(formatCountdown(86400)).toBe("1d 0:00");
    expect(formatCountdown(15 * 86400 + 10 * 3600)).toBe("15d 10:00");
  });
});
