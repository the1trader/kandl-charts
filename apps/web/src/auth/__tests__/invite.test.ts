import { beforeEach, describe, expect, it } from "vitest";
import { isUnknownPath, resolveRoute } from "../../landing/route.ts";
import {
  captureInviteCode,
  clearStoredInviteCode,
  getStoredInviteCode,
  INVITE_CODE_KEY,
} from "../invite.ts";

describe("club invite capture", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("captures ?code= into sessionStorage and reads it back", () => {
    expect(captureInviteCode("?code=abc123_-XYZ")).toBe("abc123_-XYZ");
    expect(window.sessionStorage.getItem(INVITE_CODE_KEY)).toBe("abc123_-XYZ");
    expect(getStoredInviteCode()).toBe("abc123_-XYZ");
    clearStoredInviteCode();
    expect(getStoredInviteCode()).toBe("");
  });

  it("ignores missing or oversized codes", () => {
    expect(captureInviteCode("")).toBeNull();
    expect(captureInviteCode("?auth=signup")).toBeNull();
    expect(captureInviteCode(`?code=${"x".repeat(300)}`)).toBeNull();
    expect(getStoredInviteCode()).toBe("");
  });

  it("/invite is a known route", () => {
    expect(resolveRoute("/invite")).toBe("invite");
    expect(isUnknownPath("/invite")).toBe(false);
  });
});
