import { describe, expect, it } from "vitest";
import {
  normalizeSnapshotUsername,
  resolveSnapshotUsername,
  snapshotScale,
  snapshotStampWidth,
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

describe("snapshotStampWidth", () => {
  it("grows the box when a username is present", () => {
    const logoOnly = snapshotStampWidth(38, 0, 1);
    const withUser = snapshotStampWidth(38, 62, 1);
    // pad 8 + bar 3 + gap 6 + brand 38 + pad 8
    expect(logoOnly).toBe(63);
    // + gap 6 + username 62
    expect(withUser).toBe(131);
    expect(withUser).toBeGreaterThan(logoOnly);
  });

  it("scales geometry with pixel ratio but keeps measured text as-is", () => {
    expect(snapshotStampWidth(76, 124, 2)).toBe(262);
    expect(snapshotStampWidth(76, 0, 2)).toBe(126);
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
