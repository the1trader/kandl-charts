import { describe, expect, it } from "vitest";
import {
  drawKandlMark,
  normalizeSnapshotUsername,
  resolveSnapshotUsername,
  SNAPSHOT_FOOTER_HEIGHT,
  SNAPSHOT_FOOTER_MARK_SIZE,
  SNAPSHOT_HEADER_HEIGHT,
  SNAPSHOT_HEADER_MARK_SIZE,
  SNAPSHOT_HEADER_TITLE_PX,
  snapshotBarCloseCountdown,
  snapshotCreatorLine,
  snapshotFooterLayout,
  snapshotLiveLabel,
  snapshotScale,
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
    expect(snapshotCreatorLine("ThomasK")).toBe("@ThomasK · created with kandl.one");
    expect(snapshotCreatorLine("@ThomasK")).toBe("@ThomasK · created with kandl.one");
  });

  it("falls back to kandl.one only when signed out", () => {
    expect(snapshotCreatorLine(undefined)).toBe("created with kandl.one");
    expect(snapshotCreatorLine(null)).toBe("created with kandl.one");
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

describe("snapshotLiveLabel", () => {
  const captured = Date.UTC(2026, 11, 18, 19, 7, 27);

  it("shows Live + countdown intraday, plain Live on D/W", () => {
    expect(snapshotLiveLabel("15m", captured, true, "utc")).toBe("Live · closes in 7:33");
    expect(snapshotLiveLabel("1d", captured, true)).toBe("Live");
    expect(snapshotLiveLabel("1w", captured, true)).toBe("Live");
  });

  it("shows nothing when the feed is not live", () => {
    expect(snapshotLiveLabel("15m", captured, false)).toBeNull();
    expect(snapshotLiveLabel("15m", captured, undefined)).toBeNull();
  });
});

describe("snapshot branding size and placement", () => {
  it("keeps the mark and header text readable at 1x", () => {
    // Regression: generic 3-bar glyph at ~14px + 10px stamp text read as
    // a wrong, almost-invisible logo in shared images (2026-12-19).
    expect(SNAPSHOT_HEADER_MARK_SIZE).toBeGreaterThanOrEqual(30);
    expect(SNAPSHOT_FOOTER_MARK_SIZE).toBeGreaterThanOrEqual(24);
    expect(SNAPSHOT_HEADER_TITLE_PX).toBeGreaterThanOrEqual(15);
    expect(SNAPSHOT_HEADER_HEIGHT).toBeGreaterThanOrEqual(60);
  });

  it("puts branding in a footer strip below the chart, not over the axis", () => {
    const footer = snapshotFooterLayout(900, 1);
    expect(footer.height).toBe(SNAPSHOT_FOOTER_HEIGHT);
    expect(footer.y + footer.height).toBe(900);
    expect(footer.markSize).toBe(SNAPSHOT_FOOTER_MARK_SIZE);
    expect(footer.wordmarkX).toBeGreaterThan(footer.markX + footer.markSize);
  });

  it("scales footer placement with pixel ratio", () => {
    const footer = snapshotFooterLayout(1800, 2);
    expect(footer.height).toBe(SNAPSHOT_FOOTER_HEIGHT * 2);
    expect(footer.markSize).toBe(SNAPSHOT_FOOTER_MARK_SIZE * 2);
    expect(footer.y + footer.height).toBe(1800);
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
