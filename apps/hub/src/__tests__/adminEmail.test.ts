import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { HubConfig } from "../config.ts";
import { InstrumentRegistry } from "../instruments.ts";
import { createHubServer } from "../server.ts";
import { AlertEngine } from "../services/alertEngine.ts";
import { BarAggregator } from "../services/barAggregator.ts";
import { FanoutBus } from "../services/fanoutBus.ts";
import type { Mailer, MailMessage } from "../services/mailer.ts";
import { SqliteStore } from "../store/sqliteStore.ts";

function makeConfig(dataDir: string): HubConfig {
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
    symbols: ["XAUUSD"],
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
    adminUsers: new Set(["owner", "thomas", "the1trader"]),
    adminEmails: new Set(["kogg4321@gmail.com"]),
    signupAllowlistEmails: new Set(["kogg4321@gmail.com"]),
    appBaseUrl: "https://kandl.one",
    signupMode: "invite",
    inviteAdminToken: "test-admin-token",
    emailVerificationRequired: false,
  };
}

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

class FakeMailer implements Mailer {
  readonly configured = true;
  messages: MailMessage[] = [];
  async send(message: MailMessage) {
    this.messages.push(message);
    return { sent: true };
  }
}

async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-admin-email-test-"));
  tempDirs.push(dir);
  const cfg = makeConfig(dir);
  const store = new SqliteStore(dir);
  const agg = new BarAggregator(store);
  const srv = createHubServer({
    mailer: new FakeMailer(),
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
    store,
    stop: async () => {
      await srv.stop();
      agg.close();
      store.close();
    },
  };
}

const req = (
  base: string,
  method: string,
  pathname: string,
  body?: unknown,
  headers?: Record<string, string>,
) =>
  fetch(`${base}${pathname}`, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe("email-based admin (ADMIN_EMAILS) + preset allowlist", () => {
  it("preset-allowlisted email registers without invite, is admin + premium under any username", async () => {
    const { base, stop } = await startServer();
    try {
      const reg = await req(base, "POST", "/api/auth/register", {
        email: "Kogg4321@Gmail.com",
        password: "password-123",
        username: "thomask",
        name: "Thomas",
      });
      expect(reg.status).toBe(201);

      const login = await req(base, "POST", "/api/auth/login", {
        email: "kogg4321@gmail.com",
        password: "password-123",
      });
      expect(login.status).toBe(200);
      const token = ((await login.json()) as { token: string }).token;
      const auth = { Authorization: `Bearer ${token}` };

      const me = await req(base, "GET", "/api/auth/me", undefined, auth);
      expect(((await me.json()) as { isAdmin: boolean }).isAdmin).toBe(true);

      const plan = await req(base, "GET", "/api/plan", undefined, auth);
      const planBody = (await plan.json()) as { tier: string; isAdmin: boolean };
      expect(planBody.tier).toBe("premium");
      expect(planBody.isAdmin).toBe(true);

      const users = await req(base, "GET", "/api/admin/users", undefined, auth);
      expect(users.status).toBe(200);
      const usersBody = (await users.json()) as {
        users: Array<{ email: string; username: string | null; isAdmin: boolean }>;
        adminEmails: string[];
      };
      expect(usersBody.adminEmails).toContain("kogg4321@gmail.com");
      expect(usersBody.users.find((u) => u.email === "kogg4321@gmail.com")?.isAdmin).toBe(true);
    } finally {
      await stop();
    }
  });

  it("non-allowlisted email still needs an invite; admin users endpoint is 403 unauthenticated", async () => {
    const { base, stop } = await startServer();
    try {
      const reg = await req(base, "POST", "/api/auth/register", {
        email: "outsider@example.com",
        password: "password-123",
        username: "outsider",
      });
      expect(reg.status).toBe(403);
      // Loopback is owner-trusted in local dev, so prove 403 with a real
      // non-admin member session instead of no credentials.
      const invite = await req(base, "POST", "/api/admin/invites", { email: "member@example.com" }, { "x-admin-token": "test-admin-token" });
      const inviteBody = (await invite.json()) as { code?: string; inviteCode?: string; url?: string };
      const code = inviteBody.code ?? inviteBody.inviteCode ?? new URL(inviteBody.url ?? "").searchParams.get("code") ?? "";
      const memberReg = await req(base, "POST", "/api/auth/register", {
        email: "member@example.com",
        password: "password-123",
        username: "member1",
        inviteCode: code,
      });
      expect(memberReg.status).toBe(201);
      const memberLogin = await req(base, "POST", "/api/auth/login", {
        email: "member@example.com",
        password: "password-123",
      });
      const memberToken = ((await memberLogin.json()) as { token: string }).token;
      const users = await req(base, "GET", "/api/admin/users", undefined, {
        Authorization: `Bearer ${memberToken}`,
      });
      expect(users.status).toBe(403);
    } finally {
      await stop();
    }
  });
});

describe("admin username rename by email", () => {
  it("renames target, blocks on verified holder, releases holder only when explicit", async () => {
    const { base, store, stop } = await startServer();
    try {
      await req(base, "POST", "/api/auth/register", {
        email: "kogg4321@gmail.com",
        password: "password-123",
        username: "thomask",
      });
      // Verified holder squatting the wanted name (test-account stand-in).
      store.createUser({
        id: "usr_holder",
        email: "holder@example.com",
        name: "Holder",
        passwordHash: "scrypt$unused",
        createdAt: Date.now(),
        username: "the1trader",
        emailVerifiedAt: Date.now(),
        pendingEmail: null,
      });
      const admin = { "x-admin-token": "test-admin-token" };

      const blocked = await req(
        base,
        "POST",
        "/api/admin/users/rename",
        { email: "kogg4321@gmail.com", username: "the1trader" },
        admin,
      );
      expect(blocked.status).toBe(409);

      const renamed = await req(
        base,
        "POST",
        "/api/admin/users/rename",
        { email: "kogg4321@gmail.com", username: "the1trader", releaseHolder: true },
        admin,
      );
      expect(renamed.status).toBe(200);
      const body = (await renamed.json()) as {
        user: { email: string; username: string };
        releasedHolderEmail: string | null;
      };
      expect(body.user).toMatchObject({ email: "kogg4321@gmail.com", username: "the1trader" });
      expect(body.releasedHolderEmail).toBe("holder@example.com");
      // Release, not delete: holder account survives with no username.
      expect(store.getUserByEmail("holder@example.com")?.username).toBeNull();
      expect(store.getUserByUsername("the1trader")?.email).toBe("kogg4321@gmail.com");

      const missing = await req(
        base,
        "POST",
        "/api/admin/users/rename",
        { email: "nobody@example.com", username: "whatever1" },
        admin,
      );
      expect(missing.status).toBe(404);
    } finally {
      await stop();
    }
  });
});
