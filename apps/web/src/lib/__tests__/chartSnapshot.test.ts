import { describe, expect, it } from "vitest";
import {
  AXIS_BADGE_COUNTDOWN_HEIGHT,
  AXIS_BADGE_COUNTDOWN_PX,
  AXIS_BADGE_MIN_WIDTH,
  AXIS_BADGE_PRICE_PX,
  AXIS_BADGE_RADIUS,
  AXIS_BADGE_STACKED_HEIGHT,
  drawKandlMark,
  drawSnapshotAxisBadge,
  normalizeSnapshotUsername,
  resolveSnapshotUsername,
  SNAPSHOT_ADDED_HEIGHT,
  SNAPSHOT_PILL_INSET,
  SNAPSHOT_PILL_PAD_X,
  SNAPSHOT_PILL_PAD_Y,
  SNAPSHOT_PILL_RADIUS,
  SNAPSHOT_PILL_TEXT_PX,
  SNAPSHOT_OVERLAY_BOTTOM_OFFSET,
  SNAPSHOT_OVERLAY_MARK_SIZE,
  SNAPSHOT_OVERLAY_WORDMARK_PX,
  snapshotAxisBadgeLayout,
  snapshotCreatorLine,
  snapshotOverlayLayout,
  snapshotPillLayout,
  snapshotPillText,
  snapshotPixelRatio,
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
    // v4 fine-tune: smaller than v3 (12.5px text, 12x7 pad, r11).
    expect(SNAPSHOT_PILL_TEXT_PX).toBe(11);
    expect(SNAPSHOT_PILL_PAD_X).toBe(9);
    expect(SNAPSHOT_PILL_PAD_Y).toBe(5);
    expect(SNAPSHOT_PILL_RADIUS).toBe(8);
    expect(SNAPSHOT_OVERLAY_MARK_SIZE).toBe(20);
    expect(SNAPSHOT_OVERLAY_WORDMARK_PX).toBe(14);
  });

  it("pill text has no KANDL word and carries creator + chart time", () => {
    const captured = Date.UTC(2026, 11, 18, 19, 43, 5); // 02:43 ICT
    const text = snapshotPillText({
      symbol: "XAUUSD",
      timeframe: "15m",
      username: "ThomasK",
      capturedAtMs: captured,
      timezone: "Asia/Bangkok",
    });
    // No price in the pill (axis carries it), no KANDL word.
    expect(text.primary).toBe("XAUUSD 15m");
    expect(text.primary).not.toContain("KANDL");
    expect(`${text.primary} ${text.secondary}`).toBe(
      "XAUUSD 15m · @ThomasK · kandl.one · 19 Dec 02:43 ICT",
    );
    const anon = snapshotPillText({
      symbol: "XAUUSD",
      timeframe: "15m",
      capturedAtMs: captured,
      timezone: "Asia/Bangkok",
    });
    expect(anon.secondary).toBe("· kandl.one · 19 Dec 02:43 ICT");
  });

  it("pill floats inset top-left and clamps to canvas width", () => {
    const pill = snapshotPillLayout({ outWidth: 1200, scale: 1, textWidth: 420 });
    expect(pill.x).toBe(SNAPSHOT_PILL_INSET);
    expect(pill.y).toBe(SNAPSHOT_PILL_INSET);
    expect(pill.width).toBe(438);
    expect(pill.height).toBe(21);
    // Smaller than v3 in both dimensions for the same text.
    expect(pill.height).toBeLessThan(26.5);
    expect(pill.width).toBeLessThan(444);
    const narrow = snapshotPillLayout({ outWidth: 300, scale: 1, textWidth: 420 });
    expect(narrow.x + narrow.width).toBeLessThanOrEqual(300 - SNAPSHOT_PILL_INSET);
    const retina = snapshotPillLayout({ outWidth: 2400, scale: 2, textWidth: 840 });
    expect(retina.x).toBe(SNAPSHOT_PILL_INSET * 2);
    expect(retina.height).toBe(42);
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

describe("snapshot axis badge (photo = chart as rendered)", () => {
  const badge = {
    y: 400,
    priceText: "3655.96",
    countdownText: "7:33",
    color: "#089981",
    scaleWidth: 68,
    side: "right" as const,
  };

  it("replicates the on-chart stacked badge geometry as-is", () => {
    const layout = snapshotAxisBadgeLayout(badge, 1200);
    // PriceAxisCountdownBadge: width = scale width, top max(4, y-10), h30.
    expect(layout).toEqual({
      x: 1200 - 68,
      y: 390,
      width: 68,
      height: 30,
      hasPrice: true,
    });
  });

  it("countdown-only when price label hidden in settings", () => {
    const layout = snapshotAxisBadgeLayout(
      { ...badge, priceText: undefined },
      1200,
    );
    // On-chart fallback: top max(12, y+9), h16.
    expect(layout).toEqual({
      x: 1200 - 68,
      y: 409,
      width: 68,
      height: 16,
      hasPrice: false,
    });
  });

  it("absent when hidden by user settings — no invented chip/tag", () => {
    expect(snapshotAxisBadgeLayout(null, 1200)).toBeNull();
    expect(snapshotAxisBadgeLayout(undefined, 1200)).toBeNull();
    expect(
      snapshotAxisBadgeLayout({ ...badge, countdownText: "" }, 1200),
    ).toBeNull();
    expect(
      snapshotAxisBadgeLayout({ ...badge, y: Number.NaN }, 1200),
    ).toBeNull();
  });

  it("left scale flushes left; narrow scale falls back to min width", () => {
    const left = snapshotAxisBadgeLayout(
      { ...badge, side: "left" as const, scaleWidth: 30 },
      1200,
    );
    expect(left?.x).toBe(0);
    expect(left?.width).toBe(58);
  });

  it("draws price over countdown; draws nothing when hidden", () => {
    const texts: string[] = [];
    const ctx = {
      save() {},
      restore() {},
      beginPath() {},
      roundRect() {},
      rect() {},
      fill() {},
      fillText(text: string) {
        texts.push(text);
      },
      fillStyle: "",
      font: "",
      globalAlpha: 1,
      textAlign: "",
      textBaseline: "",
    } as unknown as CanvasRenderingContext2D;
    drawSnapshotAxisBadge(ctx, badge, 1200, 1);
    expect(texts).toEqual(["3655.96", "7:33"]);
    texts.length = 0;
    drawSnapshotAxisBadge(ctx, { ...badge, priceText: undefined }, 1200, 1);
    expect(texts).toEqual(["7:33"]);
    texts.length = 0;
    drawSnapshotAxisBadge(ctx, null, 1200, 1);
    expect(texts).toEqual([]);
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

describe("axis badge parity with on-chart PriceAxisCountdownBadge", () => {
  it("constants match the overlay classes (min-w-58, 30/16px, 11/10px, r2)", () => {
    expect(AXIS_BADGE_MIN_WIDTH).toBe(58);
    expect(AXIS_BADGE_STACKED_HEIGHT).toBe(2 + 14 + 12 + 2);
    expect(AXIS_BADGE_COUNTDOWN_HEIGHT).toBe(1 + 14 + 1);
    expect(AXIS_BADGE_PRICE_PX).toBe(11);
    expect(AXIS_BADGE_COUNTDOWN_PX).toBe(10);
    expect(AXIS_BADGE_RADIUS).toBe(2);
  });

  it("snapshotPixelRatio derives scale from canvas vs CSS width, never assumes DPR", () => {
    expect(snapshotPixelRatio(3696, 1848, 2)).toBe(2);
    // CSS-sized canvas on a retina display must NOT double-scale overlays.
    expect(snapshotPixelRatio(1848, 1848, 2)).toBe(1);
    expect(snapshotPixelRatio(0, 1848, 2)).toBe(2);
    expect(snapshotPixelRatio(1848, 0, undefined)).toBe(1);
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
