import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AttemptLimiter, AuthService } from "../services/auth.ts";
import { PLAN_LIMITS } from "../services/entitlements.ts";
import {
  checkStorageWriteEntitlement,
  countLayoutEntries,
  isLayoutStorageKey,
  SubscribeBudget,
} from "../services/security.ts";
import { SqliteStore } from "../store/sqliteStore.ts";

const tempDirs: string[] = [];
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-sec-b-"));
  tempDirs.push(d);
  return d;
}
afterEach(() => {
  while (tempDirs.length) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const free = PLAN_LIMITS.free;
const baseCtx = {
  limits: free,
  usage: { keyCount: 1, totalBytes: 100 },
  existingBytes: null,
};

describe("storage entitlement helper", () => {
  it("allows ordinary writes within quota", () => {
    expect(
      checkStorageWriteEntitlement({ ...baseCtx, key: "prefs:chart", value: "{}" }).allowed,
    ).toBe(true);
  });

  it("enforces template cap on legacy oc_chart_templates key (old route missed it)", () => {
    const two = JSON.stringify([{ id: "a" }, { id: "b" }, { id: "c" }]); // free cap = 2
    const verdict = checkStorageWriteEntitlement({
      ...baseCtx,
      key: "oc_chart_templates",
      value: two,
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.code).toBe("LAYOUT_SYNC_LIMIT");
    expect(verdict.limit).toBe(free.maxTemplates);
    expect(verdict.error).toContain("Template limit");
  });

  it("counts wrapped template shapes, not just bare arrays", () => {
    expect(countLayoutEntries(JSON.stringify({ templates: [1, 2, 3] }))).toBe(3);
    expect(countLayoutEntries(JSON.stringify({ layouts: [1] }))).toBe(1);
    expect(countLayoutEntries("not json")).toBeNull();
    const verdict = checkStorageWriteEntitlement({
      ...baseCtx,
      key: "chart_templates",
      value: JSON.stringify({ templates: [{}, {}, {}] }),
    });
    expect(verdict.allowed).toBe(false);
  });

  it("layout:multi single layout is not count-capped", () => {
    expect(isLayoutStorageKey("layout:multi")).toBe(true);
    expect(
      checkStorageWriteEntitlement({
        ...baseCtx,
        key: "layout:multi",
        value: JSON.stringify({ panes: [1, 2, 3, 4] }),
      }).allowed,
    ).toBe(true);
  });

  it("enforces per-tier byte/key quotas and per-value cap", () => {
    const overBytes = checkStorageWriteEntitlement({
      ...baseCtx,
      key: "k",
      value: "x".repeat(1000),
      usage: { keyCount: 1, totalBytes: 512 * 1024 },
    });
    expect(overBytes.code).toBe("STORAGE_QUOTA_EXCEEDED");
    const tooLarge = checkStorageWriteEntitlement({
      ...baseCtx,
      key: "k",
      value: "x".repeat(129 * 1024),
    });
    expect(tooLarge.status).toBe(413);
    // Paid tier gets the larger quota for the same write.
    expect(
      checkStorageWriteEntitlement({
        ...baseCtx,
        limits: PLAN_LIMITS.pro,
        key: "k",
        value: "x".repeat(1000),
        usage: { keyCount: 1, totalBytes: 512 * 1024 },
      }).allowed,
    ).toBe(true);
  });
});

describe("subscribe budget", () => {
  it("caps distinct new symbols per user per day, repeats free", () => {
    const budget = new SubscribeBudget(() => 1_700_000_000_000);
    expect(budget.consumeNewSymbol("u1", "AAA", 2).allowed).toBe(true);
    expect(budget.consumeNewSymbol("u1", "AAA", 2).allowed).toBe(true);
    expect(budget.consumeNewSymbol("u1", "BBB", 2).allowed).toBe(true);
    const denied = budget.consumeNewSymbol("u1", "CCC", 2);
    expect(denied.allowed).toBe(false);
    expect(denied.code).toBe("SUBSCRIBE_LIMIT");
    // Other users unaffected.
    expect(budget.consumeNewSymbol("u2", "CCC", 2).allowed).toBe(true);
  });

  it("resets on a new UTC day", () => {
    let now = Date.UTC(2026, 0, 1, 23, 0);
    const budget = new SubscribeBudget(() => now);
    expect(budget.consumeNewSymbol("u1", "AAA", 1).allowed).toBe(true);
    expect(budget.consumeNewSymbol("u1", "BBB", 1).allowed).toBe(false);
    now = Date.UTC(2026, 0, 2, 1, 0);
    expect(budget.consumeNewSymbol("u1", "BBB", 1).allowed).toBe(true);
  });
});

describe("credential stuffing / enumeration", () => {
  it("locks the ACCOUNT after failures across rotating IPs", async () => {
    const store = new SqliteStore(tmpDir());
    const auth = new AuthService(store, {
      emailVerificationRequired: false,
      loginFailureLimit: 100, // ip+email effectively off
      loginIpLimit: 100,
      loginAccountFailureLimit: 3,
    });
    await auth.register({ email: "victim@example.com", password: "password-123", ip: "1.1.1.1" });
    for (let i = 0; i < 3; i++) {
      await expect(
        auth.login({ email: "victim@example.com", password: "wrong-password", ip: `2.2.2.${i}` }),
      ).rejects.toMatchObject({ status: 401 });
    }
    // Fresh IP, correct password: still locked (account-wide).
    await expect(
      auth.login({ email: "victim@example.com", password: "password-123", ip: "9.9.9.9" }),
    ).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });
    store.close();
  });

  it("unknown email and wrong password are indistinguishable, both count", async () => {
    const store = new SqliteStore(tmpDir());
    const auth = new AuthService(store, { emailVerificationRequired: false, loginAccountFailureLimit: 2 });
    await auth.register({ email: "real@example.com", password: "password-123", ip: "1.1.1.1" });
    const wrong = await auth
      .login({ email: "real@example.com", password: "wrong-password", ip: "1.1.1.2" })
      .catch((e) => e);
    const unknown = await auth
      .login({ email: "ghost@example.com", password: "wrong-password", ip: "1.1.1.3" })
      .catch((e) => e);
    expect({ s: wrong.status, c: wrong.code, m: wrong.message }).toEqual({
      s: unknown.status,
      c: unknown.code,
      m: unknown.message,
    });
    // Unknown-email failures also trip the account limiter (429 confirms nothing).
    await auth.login({ email: "ghost@example.com", password: "wrong-password", ip: "1.1.1.4" }).catch(() => {});
    await expect(
      auth.login({ email: "ghost@example.com", password: "wrong-password", ip: "1.1.1.5" }),
    ).rejects.toMatchObject({ status: 429 });
    store.close();
  });

  it("successful login clears the account failure counter", async () => {
    const store = new SqliteStore(tmpDir());
    const auth = new AuthService(store, { emailVerificationRequired: false, loginAccountFailureLimit: 3 });
    await auth.register({ email: "ok@example.com", password: "password-123", ip: "1.1.1.1" });
    for (let i = 0; i < 2; i++) {
      await auth.login({ email: "ok@example.com", password: "wrong-password", ip: "1.1.1.2" }).catch(() => {});
    }
    const ok = await auth.login({ email: "ok@example.com", password: "password-123", ip: "1.1.1.2" });
    expect(ok.sessionPolicy).toEqual({ maxSessionsPerUser: 10, overflow: "oldest_revoked" });
    for (let i = 0; i < 2; i++) {
      await auth.login({ email: "ok@example.com", password: "wrong-password", ip: "1.1.1.2" }).catch(() => {});
    }
    // Counter was cleared: still able to log in.
    await expect(
      auth.login({ email: "ok@example.com", password: "password-123", ip: "1.1.1.2" }),
    ).resolves.toBeTruthy();
    store.close();
  });

  it("AttemptLimiter memory is hard-bounded under key spray", () => {
    const limiter = new AttemptLimiter(5, 60_000, () => 1_700_000_000_000, 100);
    for (let i = 0; i < 5_000; i++) limiter.record(`k${i}`);
    // Internal map must stay near the cap (white-box size check).
    const size = (limiter as unknown as { buckets: Map<string, unknown> }).buckets.size;
    expect(size).toBeLessThanOrEqual(101);
  });
});
