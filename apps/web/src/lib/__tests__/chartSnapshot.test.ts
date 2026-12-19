import { describe, expect, it } from "vitest";
import {
  drawKandlMark,
  normalizeSnapshotUsername,
  resolveSnapshotUsername,
  SNAPSHOT_ADDED_HEIGHT,
  SNAPSHOT_CHIP_TEXT_PX,
  SNAPSHOT_PILL_INSET,
  SNAPSHOT_PILL_RADIUS,
  SNAPSHOT_PILL_TEXT_PX,
  SNAPSHOT_OVERLAY_BOTTOM_OFFSET,
  SNAPSHOT_OVERLAY_MARK_SIZE,
  SNAPSHOT_OVERLAY_WORDMARK_PX,
  snapshotBarCloseCountdown,
  snapshotCreatorLine,
  snapshotOverlayLayout,
  snapshotCountdownChipLayout,
  snapshotPillLayout,
  snapshotPillText,
  snapshotScale,
  snapshotTimestampLabel,
  snapshotUsernameLabel,
  truncateToWidth,
} from "../chartSnapshot.ts";

describe("resolveSnapshotUsername", () => {
  it("prefers the username over name and email", () => {
    expect(
      resolveSnapshotUsername({
        username: "the1trader",
        name: "Thomas",
        email: "myominkhant5776@gmail.com",
      }),
    ).toBe("the1trader");
  });

  it("falls back to display name, then email local part", () => {
    expect(
      resolveSnapshotUsername({ username: null, name: "Thomas", email: "a@b.com" }),
    ).toBe("Thomas");
    expect(
      resolveSnapshotUsername({ username: "  ", name: "", email: "trader99@b.com" }),
    ).toBe("trader99");
  });

  it("returns undefined for anonymous or empty users (logo-only stamp)", () => {
    expect(resolveSnapshotUsername(null)).toBeUndefined();
    expect(resolveSnapshotUsername(undefined)).toBeUndefined();
    expect(resolveSnapshotUsername({ username: null, name: null, email: null })).toBeUndefined();
    expect(resolveSnapshotUsername({ email: "@b.com" })).toBeUndefined();
  });
});

describe("normalizeSnapshotUsername / snapshotUsernameLabel", () => {
  it("strips a leading @ and collapses whitespace", () => {
    expect(normalizeSnapshotUsername("  @the1trader ")).toBe("the1trader");
    expect(normalizeSnapshotUsername("Tho  mas")).toBe("Tho mas");
    expect(normalizeSnapshotUsername("@")).toBeUndefined();
    expect(normalizeSnapshotUsername("")).toBeUndefined();
  });

  it("labels signed-in users with @ and anonymous with null", () => {
    expect(snapshotUsernameLabel("the1trader")).toBe("@the1trader");
    expect(snapshotUsernameLabel("@the1trader")).toBe("@the1trader");
    expect(snapshotUsernameLabel(undefined)).toBeNull();
    expect(snapshotUsernameLabel(null)).toBeNull();
    expect(snapshotUsernameLabel("   ")).toBeNull();
  });
});

describe("snapshotCreatorLine", () => {
  it("credits the user and kandl.one", () => {
    expect(snapshotCreatorLine("ThomasK")).toBe("@ThomasK · kandl.one");
    expect(snapshotCreatorLine("@ThomasK")).toBe("@ThomasK · kandl.one");
  });

  it("falls back to kandl.one only when signed out", () => {
    expect(snapshotCreatorLine(undefined)).toBe("kandl.one");
    expect(snapshotCreatorLine(null)).toBe("kandl.one");
  });
});

describe("snapshotBarCloseCountdown", () => {
  // 2026-12-18T19:07:27Z — inside the 19:00-19:15 UTC 15m bar.
  const captured = Date.UTC(2026, 11, 18, 19, 7, 27);

  it("counts down to the intraday bar close", () => {
    expect(snapshotBarCloseCountdown("15m", captured, "utc")).toBe("7:33");
    expect(snapshotBarCloseCountdown("1h", captured, "utc")).toBe("52:33");
    expect(snapshotBarCloseCountdown("5m", captured, "utc")).toBe("2:33");
  });

  it("omits the countdown on D/W/M and invalid timeframes", () => {
    expect(snapshotBarCloseCountdown("1d", captured)).toBeNull();
    expect(snapshotBarCloseCountdown("1w", captured)).toBeNull();
    expect(snapshotBarCloseCountdown("1M", captured)).toBeNull();
    expect(snapshotBarCloseCountdown("bogus", captured)).toBeNull();
  });
});

describe("snapshotTimestampLabel", () => {
  // 2026-12-18T19:43:05Z = 02:43 ICT next day in Bangkok.
  const captured = Date.UTC(2026, 11, 18, 19, 43, 5);

  it("stamps capture time in the chart timezone with its zone label", () => {
    expect(snapshotTimestampLabel(captured, "Asia/Bangkok")).toBe(
      "19 Dec 2026, 02:43 ICT",
    );
    expect(snapshotTimestampLabel(captured, "America/New_York")).toBe(
      "18 Dec 2026, 14:43 EST",
    );
  });

  it("keeps UTC only when the chart is set to UTC", () => {
    expect(snapshotTimestampLabel(captured, "UTC")).toBe(
      "18 Dec 2026, 19:43 UTC",
    );
  });

  it("falls back to local time for local/invalid zones", () => {
    const local = snapshotTimestampLabel(captured, "local");
    expect(local).toMatch(/^\d{1,2} Dec 2026, \d{2}:\d{2} \S+$/);
    expect(snapshotTimestampLabel(captured, "Not/AZone")).toBe(local);
    expect(snapshotTimestampLabel(captured, undefined)).toBe(local);
  });
});

describe("snapshot glass-pill branding geometry", () => {
  it("adds zero height — image is exactly the chart canvas", () => {
    // Regression: 36px header still too big (Thomas, 2026-12-19).
    // Glass pill floats on canvas; nothing is appended.
    expect(SNAPSHOT_ADDED_HEIGHT).toBe(0);
    expect(SNAPSHOT_PILL_TEXT_PX).toBe(12.5);
    expect(SNAPSHOT_PILL_RADIUS).toBe(11);
    expect(SNAPSHOT_OVERLAY_MARK_SIZE).toBe(20);
    expect(SNAPSHOT_OVERLAY_WORDMARK_PX).toBe(14);
  });

  it("pill text has no KANDL word and carries creator + chart time", () => {
    const captured = Date.UTC(2026, 11, 18, 19, 43, 5); // 02:43 ICT
    const text = snapshotPillText({
      symbol: "XAUUSD",
      timeframe: "15m",
      priceText: "3655.96",
      username: "ThomasK",
      capturedAtMs: captured,
      timezone: "Asia/Bangkok",
    });
    expect(text.primary).toBe("XAUUSD · 15m · 3655.96");
    expect(text.primary).not.toContain("KANDL");
    expect(text.secondary).toBe("@ThomasK · kandl.one · 19 Dec 02:43 ICT");
    const anon = snapshotPillText({
      symbol: "XAUUSD",
      timeframe: "15m",
      capturedAtMs: captured,
      timezone: "Asia/Bangkok",
    });
    expect(anon.secondary).toBe("kandl.one · 19 Dec 02:43 ICT");
  });

  it("pill floats inset top-left and clamps to canvas width", () => {
    const pill = snapshotPillLayout({ outWidth: 1200, scale: 1, textWidth: 420 });
    expect(pill.x).toBe(SNAPSHOT_PILL_INSET);
    expect(pill.y).toBe(SNAPSHOT_PILL_INSET);
    expect(pill.width).toBe(444);
    expect(pill.height).toBe(26.5);
    const narrow = snapshotPillLayout({ outWidth: 300, scale: 1, textWidth: 420 });
    expect(narrow.x + narrow.width).toBeLessThanOrEqual(300 - SNAPSHOT_PILL_INSET);
    const retina = snapshotPillLayout({ outWidth: 2400, scale: 2, textWidth: 840 });
    expect(retina.x).toBe(SNAPSHOT_PILL_INSET * 2);
    expect(retina.height).toBe(53);
  });

  it("places the mark on-canvas bottom-left, above the time axis", () => {
    const overlay = snapshotOverlayLayout(900, 1, 44);
    expect(overlay.x).toBe(12);
    expect(overlay.markSize).toBe(SNAPSHOT_OVERLAY_MARK_SIZE);
    expect(overlay.y + overlay.height).toBe(
      900 - SNAPSHOT_OVERLAY_BOTTOM_OFFSET,
    );
    expect(overlay.wordmarkX).toBeGreaterThan(overlay.markX + overlay.markSize);
    expect(overlay.x + overlay.width).toBeLessThan(200);
  });

  it("scales overlay placement with pixel ratio", () => {
    const overlay = snapshotOverlayLayout(1800, 2, 88);
    expect(overlay.markSize).toBe(SNAPSHOT_OVERLAY_MARK_SIZE * 2);
    expect(overlay.y + overlay.height).toBe(
      1800 - SNAPSHOT_OVERLAY_BOTTOM_OFFSET * 2,
    );
  });
});

describe("snapshotCountdownChipLayout", () => {
  const base = {
    outWidth: 1200,
    outHeight: 800,
    countdownWidth: 30,
    side: "right" as const,
    scale: 1,
  };

  it("is a compact countdown-only chip flush right on the price line", () => {
    const chip = snapshotCountdownChipLayout({ ...base, priceY: 400 });
    expect(chip.width).toBe(46);
    expect(chip.height).toBe(20);
    // Roughly half the old 68x30 two-line tag area; no dot, no price.
    expect(chip.width * chip.height).toBeLessThan((68 * 30) / 2);
    expect(SNAPSHOT_CHIP_TEXT_PX).toBe(11);
    expect(chip.x + chip.width).toBe(1200);
    expect(chip.y + chip.height / 2).toBe(400);
  });

  it("clamps inside the canvas at both extremes", () => {
    const top = snapshotCountdownChipLayout({ ...base, priceY: 2 });
    expect(top.y).toBe(8);
    const bottom = snapshotCountdownChipLayout({ ...base, priceY: 900 });
    expect(bottom.y + bottom.height).toBe(
      800 - SNAPSHOT_OVERLAY_BOTTOM_OFFSET,
    );
  });

  it("left scale flushes left; retina scales", () => {
    const chip = snapshotCountdownChipLayout({
      ...base,
      priceY: 400,
      countdownWidth: 60,
      side: "left",
      scale: 2,
    });
    expect(chip.x).toBe(0);
    expect(chip.height).toBe(40);
    expect(chip.width).toBe(92);
  });
});

describe("snapshotScale", () => {
  it("defaults to 1 and clamps to [1, 3]", () => {
    expect(snapshotScale(undefined)).toBe(1);
    expect(snapshotScale(null)).toBe(1);
    expect(snapshotScale(Number.NaN)).toBe(1);
    expect(snapshotScale(0.5)).toBe(1);
    expect(snapshotScale(2)).toBe(2);
    expect(snapshotScale(4)).toBe(3);
  });
});

describe("truncateToWidth", () => {
  const measure = (v: string) => v.length * 6;

  it("keeps text that fits and ellipsizes text that does not", () => {
    expect(truncateToWidth("@the1trader", 200, measure)).toBe("@the1trader");
    const truncated = truncateToWidth("@a-very-long-username-here", 60, measure);
    expect(truncated.endsWith("…")).toBe(true);
    expect(measure(truncated)).toBeLessThanOrEqual(60);
  });

  it("returns empty when there is no room", () => {
    expect(truncateToWidth("@the1trader", 0, measure)).toBe("");
  });
});

describe("drawKandlMark", () => {
  it("draws the K-candle geometry: stem, arms, green breakout candle", () => {
    const strokes: Array<{ style: unknown; width: number }> = [];
    const fills: unknown[] = [];
    const ctx = {
      save() {},
      restore() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      roundRect() {},
      rect() {},
      stroke() {
        strokes.push({ style: this.strokeStyle, width: this.lineWidth });
      },
      fill() {
        fills.push(this.fillStyle);
      },
      globalAlpha: 1,
      strokeStyle: "",
      fillStyle: "",
      lineWidth: 0,
      lineCap: "",
    };
    drawKandlMark(ctx as unknown as CanvasRenderingContext2D, 0, 0, 24, "#f5f7fa");
    // 4 strokes: stem wick, upper arm, lower leg, breakout wick.
    expect(strokes).toHaveLength(4);
    expect(strokes.filter((s) => s.style === "#f5f7fa")).toHaveLength(3);
    expect(strokes.filter((s) => s.style === "#089981")).toHaveLength(1);
    // 2 fills: stem body (ink) + breakout candle (brand green).
    expect(fills).toEqual(["#f5f7fa", "#089981"]);
  });
});
