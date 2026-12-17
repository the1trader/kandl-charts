import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import type { HubConfig } from "../config.ts";
import { InstrumentRegistry } from "../instruments.ts";
import { createHubServer } from "../server.ts";
import { AlertEngine } from "../services/alertEngine.ts";
import {
  AuthError,
  AuthService,
  hashPassword,
  hashSessionToken,
  isSessionToken,
  verifyPassword,
} from "../services/auth.ts";
import { BarAggregator } from "../services/barAggregator.ts";
import { FanoutBus } from "../services/fanoutBus.ts";
import { SqliteStore } from "../store/sqliteStore.ts";

function makeConfig(dataDir: string, overrides?: Partial<HubConfig>): HubConfig {
  return {
    brandName: "Kandl",
    port: 0,
    host: "127.0.0.1",
    bridgeHost: "127.0.0.1",
    bridgePort: 0,
    bridgeToken: "secret-bridge",
    feedMode: "mt5",
    candleSessionAlignment: "utc",
    ctrader: { env: "demo", clientId: "", clientSecret: "", accessToken: "", refreshToken: "" },
    simFallback: false,
    symbols: ["XAUUSD", "EURUSD"],
    dataDir,
    webDistDir: path.join(dataDir, "dist"),
    bridgeFileDir: path.join(dataDir, "mt5-files"),
    bridgeTransport: "tcp",
    remoteHubUrl: "",
    allowedOrigins: [],
    accessTokens: new Map(),
    allowOpenAccess: false,
    fanoutCoalesceMs: 0,
    telegramBotToken: "",
    telegramBotUsername: "kandlchartsbot",
    telegramChatId: "",
    telegramCooldownSec: 60,
    binanceCryptoEnabled: false,
    cryptoSymbols: [],
    telegramPollEnabled: false,
    adminUsers: new Set(["owner", "thomas"]),
    ...overrides,
  };
}

const tempDirs: string[] = [];
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-auth-test-"));
  tempDirs.push(d);
  return d;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function startServer(overrides?: Partial<HubConfig>) {
  const dir = tmpDir();
  const cfg = makeConfig(dir, overrides);
  const store = new SqliteStore(dir);
  const agg = new BarAggregator(store);
  const srv = createHubServer({
    config: cfg,
    registry: new InstrumentRegistry(cfg.symbols),
    store,
    aggregator: agg,
    bus: new FanoutBus({ coalesceMs: 0 }),
    alerts: new AlertEngine(store, cfg),
    bridge: {
      getStatus: () => ({ connected: true, lastTickAt: Date.now(), lastHeartbeatAt: Date.now() }),
      requestHistory: () => false,
    },
    getFeedSource: () => "exness-mt5",
  });
  await srv.start();
  const addr = srv.server.address() as net.AddressInfo;
  return {
    base: `http://127.0.0.1:${addr.port}`,
    port: addr.port,
    store,
    stop: async () => {
      await srv.stop();
      agg.close();
      store.close();
    },
  };
}

const post = (base: string, pathname: string, body: unknown, headers?: Record<string, string>) =>
  fetch(`${base}${pathname}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

describe("password hashing", () => {
  it("scrypt-hashes with a salt and verifies timing-safely", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash.startsWith("scrypt$16384$8$1$")).toBe(true);
    expect(hash).not.toContain("correct horse");
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("wrong horse", hash)).toBe(false);
    const hash2 = await hashPassword("correct horse battery");
    expect(hash2).not.toBe(hash); // per-password salt
    expect(await verifyPassword("x", "not-a-hash")).toBe(false);
    expect(await verifyPassword("x", "scrypt$999999999$8$1$AAAA$AAAA")).toBe(false);
  });
});

describe("AuthService", () => {
  it("registers, logs in, resolves and revokes sessions", async () => {
    const store = new SqliteStore(tmpDir());
    const auth = new AuthService(store);

    const reg = await auth.register({ email: "  Alice@Example.com ", password: "password-123", name: "Alice L" });
    expect(reg.user).toMatchObject({ email: "alice@example.com", name: "Alice L", firstName: "Alice", lastName: "L" });
    expect(reg.user.id.startsWith("usr_")).toBe(true);
    expect(isSessionToken(reg.token)).toBe(true);

    // Raw token is never at rest — only its hash.
    expect(store.getSessionByTokenHash(reg.token)).toBeNull();
    expect(store.getSessionByTokenHash(hashSessionToken(reg.token))?.userId).toBe(reg.user.id);
    expect(store.getUserByEmail("alice@example.com")?.passwordHash).not.toContain("password-123");

    expect(auth.resolveSession(reg.token)?.user.email).toBe("alice@example.com");

    const login = await auth.login({ email: "alice@example.com", password: "password-123" });
    expect(login.token).not.toBe(reg.token);
    expect(auth.resolveSession(login.token)?.user.id).toBe(reg.user.id);

    auth.logout(login.token);
    expect(auth.resolveSession(login.token)).toBeNull();
    auth.logout(login.token); // idempotent
    expect(auth.resolveSession(reg.token)).not.toBeNull(); // other session untouched
    store.close();
  });

  it("rejects duplicate email, bad input, and wrong password without enumeration leak", async () => {
    const store = new SqliteStore(tmpDir());
    const auth = new AuthService(store);
    await auth.register({ email: "bob@example.com", password: "password-123" });

    await expect(auth.register({ email: "BOB@example.com", password: "password-456" })).rejects.toMatchObject({
      status: 409,
      code: "EMAIL_TAKEN",
    });
    await expect(auth.register({ email: "not-an-email", password: "password-123" })).rejects.toMatchObject({
      status: 400,
      code: "INVALID_EMAIL",
    });
    await expect(auth.register({ email: "c@example.com", password: "short" })).rejects.toMatchObject({
      status: 400,
      code: "INVALID_PASSWORD",
    });

    const wrongPassword = await auth
      .login({ email: "bob@example.com", password: "nope-nope-nope" })
      .catch((e: AuthError) => e);
    const unknownEmail = await auth
      .login({ email: "ghost@example.com", password: "nope-nope-nope" })
      .catch((e: AuthError) => e);
    expect(wrongPassword).toMatchObject({ status: 401, code: "INVALID_CREDENTIALS" });
    expect(unknownEmail).toMatchObject({ status: 401, code: "INVALID_CREDENTIALS" });
    expect((wrongPassword as AuthError).message).toBe((unknownEmail as AuthError).message);
    store.close();
  });

  it("expires sessions and locks out after repeated login failures", async () => {
    const store = new SqliteStore(tmpDir());
    let now = 1_700_000_000_000;
    const auth = new AuthService(store, {
      sessionTtlMs: 60_000,
      loginFailureLimit: 3,
      now: () => now,
    });
    const reg = await auth.register({ email: "carol@example.com", password: "password-123", ip: "1.2.3.4" });
    expect(auth.resolveSession(reg.token)).not.toBeNull();
    now += 61_000;
    expect(auth.resolveSession(reg.token)).toBeNull(); // expired + deleted
    expect(store.getSessionByTokenHash(hashSessionToken(reg.token))).toBeNull();

    for (let i = 0; i < 3; i++) {
      await expect(
        auth.login({ email: "carol@example.com", password: "wrong-password", ip: "1.2.3.4" }),
      ).rejects.toMatchObject({ status: 401 });
    }
    // Even the correct password is locked out from that ip+email now.
    await expect(
      auth.login({ email: "carol@example.com", password: "password-123", ip: "1.2.3.4" }),
    ).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });
    // A different ip is unaffected.
    const ok = await auth.login({ email: "carol@example.com", password: "password-123", ip: "5.6.7.8" });
    expect(ok.user.email).toBe("carol@example.com");
    store.close();
  });
});

describe("hub auth routes", () => {
  it("register/login/me/logout over HTTP; session unlocks gated APIs and WS", async () => {
    // ACCESS_TOKENS configured: anonymous stays locked out of market data,
    // but sign-up itself is public and the session then works everywhere.
    const { base, port, stop } = await startServer({
      accessTokens: new Map([["owner-secret", "owner"]]),
    });

    expect((await fetch(`${base}/api/plan`)).status).toBe(401);
    expect((await fetch(`${base}/api/candles?symbol=XAUUSD&timeframe=15m`)).status).toBe(401);
    expect((await fetch(`${base}/api/auth/me`)).status).toBe(401);

    const regRes = await post(base, "/api/auth/register", {
      email: "dave@example.com",
      password: "password-123",
      name: "Dave",
    });
    expect(regRes.status).toBe(201);
    const reg = (await regRes.json()) as { token: string; accessToken: string; user: { id: string; email: string } };
    expect(reg.accessToken).toBe(reg.token);
    expect(reg.user.email).toBe("dave@example.com");

    const dup = await post(base, "/api/auth/register", { email: "dave@example.com", password: "password-999" });
    expect(dup.status).toBe(409);

    const badLogin = await post(base, "/api/auth/login", { email: "dave@example.com", password: "wrong-password" });
    expect(badLogin.status).toBe(401);
    expect(((await badLogin.json()) as { code: string }).code).toBe("INVALID_CREDENTIALS");

    const loginRes = await post(base, "/api/auth/login", { email: "dave@example.com", password: "password-123" });
    expect(loginRes.status).toBe(200);
    const login = (await loginRes.json()) as { token: string };
    const authHeaders = { Authorization: `Bearer ${login.token}` };

    const me = (await fetch(`${base}/api/auth/me`, { headers: authHeaders }).then((r) => r.json())) as {
      user: { email: string };
      via: string;
    };
    expect(me).toMatchObject({ via: "session", user: { email: "dave@example.com" } });

    const plan = (await fetch(`${base}/api/plan`, { headers: authHeaders }).then((r) => r.json())) as {
      userId: string;
    };
    expect(plan.userId).toBe(reg.user.id);
    expect((await fetch(`${base}/api/candles?symbol=XAUUSD&timeframe=15m`, { headers: authHeaders })).status).toBe(200);

    // Per-user storage scoping comes free via the session identity.
    await fetch(`${base}/api/storage/oc_drawings_XAUUSD`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ value: "[]" }),
    });
    const ownerView = (await fetch(`${base}/api/storage/oc_drawings_XAUUSD`, {
      headers: { Authorization: "Bearer owner-secret" },
    }).then((r) => r.json())) as { value: string | null };
    expect(ownerView.value).toBeNull();

    // WS market stream accepts the session token too.
    const snapshot = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/market?token=${login.token}&tabId=t1`);
      ws.on("message", (raw) => {
        const msg = JSON.parse(String(raw)) as Record<string, unknown>;
        ws.close();
        resolve(msg);
      });
      ws.on("error", reject);
    });
    expect(snapshot.type).toBe("snapshot");

    // Owner access-token path is untouched.
    const ownerMe = (await fetch(`${base}/api/auth/me`, {
      headers: { Authorization: "Bearer owner-secret" },
    }).then((r) => r.json())) as { user: unknown; identity: string; via: string };
    expect(ownerMe).toMatchObject({ user: null, identity: "owner", via: "access-token" });

    // Forged/expired-shaped session token fails closed.
    expect(
      (await fetch(`${base}/api/plan`, { headers: { Authorization: "Bearer ks1_forgedforgedforged" } })).status,
    ).toBe(401);

    const logout = await post(base, "/api/auth/logout", {}, authHeaders);
    expect(logout.status).toBe(200);
    expect((await fetch(`${base}/api/auth/me`, { headers: authHeaders })).status).toBe(401);
    expect((await fetch(`${base}/api/plan`, { headers: authHeaders })).status).toBe(401);

    await stop();
  });

  it("loopback owner is never locked out; forged session token does not inherit loopback trust", async () => {
    const { base, stop } = await startServer();
    const me = (await fetch(`${base}/api/auth/me`).then((r) => r.json())) as {
      user: unknown;
      identity: string;
      via: string;
    };
    expect(me).toMatchObject({ user: null, identity: "owner", via: "loopback" });
    expect((await fetch(`${base}/api/plan`)).status).toBe(200);
    // Forwarded (tunnel) anonymous stays locked out, as before.
    expect((await fetch(`${base}/api/plan`, { headers: { "X-Forwarded-For": "203.0.113.9" } })).status).toBe(401);
    // A bogus session token on loopback must not silently become owner.
    expect(
      (await fetch(`${base}/api/plan`, { headers: { Authorization: "Bearer ks1_forgedforgedforged" } })).status,
    ).toBe(401);
    await stop();
  });
});
