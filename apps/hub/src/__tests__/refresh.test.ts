import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AuthService,
  type AuthSuccess,
  hashSessionToken,
  isRefreshToken,
  isSessionToken,
} from "../services/auth.ts";
import { SqliteStore } from "../store/sqliteStore.ts";

const tempDirs: string[] = [];
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-refresh-test-"));
  tempDirs.push(d);
  return d;
}
afterEach(() => {
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

function setup(opts: Record<string, unknown> = {}) {
  const store = new SqliteStore(tmpDir());
  let now = 1_700_000_000_000;
  const events: Array<{ type: string; userId: string; familyId: string }> = [];
  const auth = new AuthService(store, {
    emailVerificationRequired: false, // session mechanics; gate tested in auth.test.ts
    now: () => now,
    onSecurityEvent: (e) => events.push(e),
    ...opts,
  });
  return {
    store,
    auth,
    events,
    advance: (ms: number) => {
      now += ms;
    },
    now: () => now,
  };
}

async function register(auth: AuthService, email = "alice@example.com") {
  const res = await auth.register({ email, password: "password-123" });
  if (!("token" in res)) throw new Error("expected session");
  return res;
}

describe("refresh-token families", () => {
  it("login/register issue 45m access + 30d refresh, hashed at rest only", async () => {
    const { store, auth, now } = setup();
    const res = await register(auth);
    expect(isSessionToken(res.token)).toBe(true);
    expect(res.accessToken).toBe(res.token);
    expect(isRefreshToken(res.refreshToken)).toBe(true);
    expect(res.accessExpiresAt - now()).toBe(45 * MIN);
    expect(res.expiresAt).toBe(res.accessExpiresAt);
    expect(res.refreshExpiresAt - now()).toBe(30 * DAY);
    // Raw tokens never at rest.
    expect(store.getSessionByTokenHash(res.token)).toBeNull();
    expect(store.getRefreshToken(res.refreshToken)).toBeNull();
    expect(store.getSessionByTokenHash(hashSessionToken(res.token))?.familyId).toBeTruthy();
    expect(store.getRefreshToken(hashSessionToken(res.refreshToken))?.rotatedAt).toBeNull();
    // Refresh token is not an access credential.
    expect(auth.resolveSession(res.refreshToken)).toBeNull();
    store.close();
  });

  it("rotates on every refresh; family expiry never extends", async () => {
    const { store, auth, advance } = setup();
    const first = await register(auth);
    advance(40 * MIN);
    const second = auth.refresh({ refreshToken: first.refreshToken });
    expect(second.token).not.toBe(first.token);
    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(second.refreshExpiresAt).toBe(first.refreshExpiresAt);
    expect(auth.resolveSession(second.token)?.user.email).toBe("alice@example.com");
    advance(40 * MIN);
    const third = auth.refresh({ refreshToken: second.refreshToken });
    expect(third.refreshToken).not.toBe(second.refreshToken);
    store.close();
  });

  it("access expires at 45m while refresh still works", async () => {
    const { store, auth, advance } = setup();
    const first = await register(auth);
    advance(46 * MIN);
    expect(auth.resolveSession(first.token)).toBeNull();
    const second = auth.refresh({ refreshToken: first.refreshToken });
    expect(auth.resolveSession(second.token)).not.toBeNull();
    store.close();
  });

  it("reuse of rotated token after grace revokes whole family + logs event", async () => {
    const { store, auth, advance, events } = setup();
    const first = await register(auth);
    const second = auth.refresh({ refreshToken: first.refreshToken });
    advance(31_000); // past 30s multi-tab grace
    expect(() => auth.refresh({ refreshToken: first.refreshToken })).toThrowError(
      expect.objectContaining({ status: 401, code: "REFRESH_TOKEN_REUSE" }),
    );
    // Whole family dead: current access + current refresh too.
    expect(auth.resolveSession(second.token)).toBeNull();
    expect(() => auth.refresh({ refreshToken: second.refreshToken })).toThrowError(
      expect.objectContaining({ code: "INVALID_REFRESH_TOKEN" }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]!.type).toBe("refresh_token_reuse");
    expect(JSON.stringify(events)).not.toContain(first.refreshToken);
    store.close();
  });

  it("concurrent multi-tab refresh within grace does not trigger theft", async () => {
    const { store, auth, advance, events } = setup();
    const first = await register(auth);
    // Two tabs held the same refresh token and both refresh.
    const tabA = auth.refresh({ refreshToken: first.refreshToken });
    advance(2_000);
    const tabB = auth.refresh({ refreshToken: first.refreshToken });
    expect(tabB.token).not.toBe(tabA.token);
    expect(auth.resolveSession(tabA.token)).not.toBeNull();
    expect(auth.resolveSession(tabB.token)).not.toBeNull();
    // Both successors remain usable.
    expect(auth.refresh({ refreshToken: tabA.refreshToken }).token).toBeTruthy();
    expect(auth.refresh({ refreshToken: tabB.refreshToken }).token).toBeTruthy();
    expect(events).toHaveLength(0);
    store.close();
  });

  it("refresh expiry at 30 days ends the family", async () => {
    const { store, auth, advance } = setup();
    const first = await register(auth);
    advance(29 * DAY);
    const second = auth.refresh({ refreshToken: first.refreshToken });
    advance(2 * DAY);
    expect(() => auth.refresh({ refreshToken: second.refreshToken })).toThrowError(
      expect.objectContaining({ code: "INVALID_REFRESH_TOKEN" }),
    );
    expect(auth.resolveSession(second.token)).toBeNull();
    store.close();
  });

  it("logout revokes family via access or refresh token; other devices untouched", async () => {
    const { store, auth } = setup();
    const device1 = await register(auth);
    const device2 = await auth.login({ email: "alice@example.com", password: "password-123" });
    auth.logout(device1.token);
    expect(auth.resolveSession(device1.token)).toBeNull();
    expect(() => auth.refresh({ refreshToken: device1.refreshToken })).toThrow();
    expect(auth.resolveSession(device2.token)).not.toBeNull();
    // Access expired but refresh presented at logout still revokes.
    auth.logout("ks1_expired-or-unknown-token-value", device2.refreshToken);
    expect(auth.resolveSession(device2.token)).toBeNull();
    auth.logout(device2.token); // idempotent
    store.close();
  });

  it("change-password revokes other families, keeps current; reset revokes all", async () => {
    const { store, auth } = setup();
    const current = await register(auth);
    const other = await auth.login({ email: "alice@example.com", password: "password-123" });
    await auth.changePassword({
      userId: current.user.id,
      currentSessionToken: current.token,
      currentPassword: "password-123",
      newPassword: "password-456",
    });
    expect(auth.resolveSession(current.token)).not.toBeNull();
    expect(auth.refresh({ refreshToken: current.refreshToken }).token).toBeTruthy();
    expect(auth.resolveSession(other.token)).toBeNull();
    expect(() => auth.refresh({ refreshToken: other.refreshToken })).toThrow();
    store.close();
  });

  it("password reset revokes all families", async () => {
    const messages: Array<{ text: string }> = [];
    const mailer = {
      configured: true,
      send: async (m: { text: string }) => {
        messages.push(m);
        return { sent: true };
      },
    };
    const { store, auth } = setup({ mailer });
    const s1 = await register(auth);
    const s2 = await auth.login({ email: "alice@example.com", password: "password-123" });
    await auth.forgotPassword({ email: "alice@example.com" });
    const token = messages.at(-1)!.text.match(/[?&](?:reset|token)=([A-Za-z0-9_-]+)/)![1]!;
    await auth.resetPassword({ token, newPassword: "password-789" });
    expect(auth.resolveSession(s1.token)).toBeNull();
    expect(auth.resolveSession(s2.token)).toBeNull();
    expect(() => auth.refresh({ refreshToken: s1.refreshToken })).toThrow();
    expect(() => auth.refresh({ refreshToken: s2.refreshToken })).toThrow();
    store.close();
  });

  it("legacy 30-day session still authenticates and migrates on refresh", async () => {
    const { store, auth, now } = setup();
    const user = (await register(auth)).user;
    const legacyToken = "ks1_" + "L".repeat(43);
    store.createSession({
      tokenHash: hashSessionToken(legacyToken),
      userId: user.id,
      createdAt: now(),
      expiresAt: now() + 20 * DAY,
      lastSeenAt: now(),
      familyId: null,
    });
    expect(auth.resolveSession(legacyToken)?.user.id).toBe(user.id);
    const migrated = auth.refresh({ refreshToken: legacyToken });
    expect(isRefreshToken(migrated.refreshToken)).toBe(true);
    // Migration inherits the legacy expiry, never extends it.
    expect(migrated.refreshExpiresAt).toBe(now() + 20 * DAY);
    expect(auth.resolveSession(legacyToken)).toBeNull(); // legacy revoked
    expect(auth.resolveSession(migrated.token)?.user.id).toBe(user.id);
    // A family access token cannot be used as a refresh token.
    expect(() => auth.refresh({ refreshToken: migrated.token })).toThrowError(
      expect.objectContaining({ code: "INVALID_REFRESH_TOKEN" }),
    );
    store.close();
  });

  it("session cap counts families, not rotated access rows", async () => {
    const { store, auth } = setup({ maxSessionsPerUser: 2 });
    const d1 = await register(auth);
    // Rotate d1 several times: still one session unit.
    let cur: AuthSuccess = d1;
    for (let i = 0; i < 5; i++) cur = auth.refresh({ refreshToken: cur.refreshToken });
    const d2 = await auth.login({ email: "alice@example.com", password: "password-123" });
    expect(auth.resolveSession(cur.token)).not.toBeNull();
    expect(auth.resolveSession(d2.token)).not.toBeNull();
    // Third device evicts the oldest family whole.
    const d3 = await auth.login({ email: "alice@example.com", password: "password-123" });
    expect(auth.resolveSession(d3.token)).not.toBeNull();
    const survivors = [cur, d2].filter((s) => auth.resolveSession(s.token));
    expect(survivors).toHaveLength(1);
    store.close();
  });

  it("garbage refresh tokens fail uniformly and rate-limit", async () => {
    const { store, auth } = setup();
    await register(auth);
    for (let i = 0; i < 10; i++) {
      expect(() => auth.refresh({ refreshToken: "kr1_" + "x".repeat(43), ip: "1.2.3.4" })).toThrowError(
        expect.objectContaining({ code: "INVALID_REFRESH_TOKEN" }),
      );
    }
    expect(() => auth.refresh({ refreshToken: "kr1_" + "x".repeat(43), ip: "1.2.3.4" })).toThrowError(
      expect.objectContaining({ status: 429 }),
    );
    store.close();
  });
});
