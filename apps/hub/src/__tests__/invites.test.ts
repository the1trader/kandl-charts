import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { HubConfig } from "../config.ts";
import { InstrumentRegistry } from "../instruments.ts";
import { createHubServer } from "../server.ts";
import { AlertEngine } from "../services/alertEngine.ts";
import { AuthService } from "../services/auth.ts";
import { BarAggregator } from "../services/barAggregator.ts";
import { FanoutBus } from "../services/fanoutBus.ts";
import { hashInviteCode, InviteService } from "../services/invites.ts";
import type { Mailer, MailMessage } from "../services/mailer.ts";
import { TelegramBotService, type TelegramTransport } from "../services/telegramBot.ts";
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
    appBaseUrl: "https://kandl.one",
    signupMode: "invite",
    inviteAdminToken: "test-admin-token",
    ...overrides,
  };
}

const tempDirs: string[] = [];
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-invite-test-"));
  tempDirs.push(d);
  return d;
}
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
  countTo(email: string): number {
    return this.messages.filter((m) => m.to === email).length;
  }
}

async function startServer(overrides?: Partial<HubConfig>, mailer: Mailer = new FakeMailer()) {
  const dir = tmpDir();
  const cfg = makeConfig(dir, overrides);
  const store = new SqliteStore(dir);
  const agg = new BarAggregator(store);
  const srv = createHubServer({
    mailer,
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
    dir,
    stop: async () => {
      await srv.stop();
      agg.close();
      store.close();
    },
  };
}

const req = (base: string, method: string, pathname: string, body?: unknown, headers?: Record<string, string>) =>
  fetch(`${base}${pathname}`, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe("invite-only sign-up gate", () => {
  it("rejects registration without invite or allowlist (403 INVITE_REQUIRED)", async () => {
    const store = new SqliteStore(tmpDir());
    const auth = new AuthService(store, { mailer: new FakeMailer(), signupMode: "invite" });
    await expect(
      auth.register({ email: "outsider@example.com", password: "password-123", ip: "1.1.1.1" }),
    ).rejects.toMatchObject({ status: 403, code: "INVITE_REQUIRED" });
    expect(store.getUserByEmail("outsider@example.com")).toBeNull();
    store.close();
  });

  it("valid code registers once, reuse rejected, code hashed at rest", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    const auth = new AuthService(store, { mailer, signupMode: "invite" });
    const invites = new InviteService(store, "https://kandl.one");
    const created = invites.createInvite({ createdBy: "thomas" });
    expect(created.link).toContain("https://kandl.one/invite?code=");
    // Hashed at rest: stored row has no plaintext, lookup is by hash.
    const stored = store.getInviteByCodeHash(hashInviteCode(created.code));
    expect(stored).not.toBeNull();
    expect(JSON.stringify(stored)).not.toContain(created.code);

    await auth.register({
      email: "member@example.com",
      password: "password-123",
      inviteCode: created.code,
      ip: "1.1.1.2",
    });
    expect(store.getUserByEmail("member@example.com")).not.toBeNull();
    expect(store.getInviteByCodeHash(hashInviteCode(created.code))?.usedAt).not.toBeNull();

    await expect(
      auth.register({
        email: "second@example.com",
        password: "password-123",
        inviteCode: created.code,
        ip: "1.1.1.3",
      }),
    ).rejects.toMatchObject({ code: "INVITE_REQUIRED" });
    store.close();
  });

  it("email-bound invite rejects mismatch, accepts match case-insensitively", async () => {
    const store = new SqliteStore(tmpDir());
    const auth = new AuthService(store, { mailer: new FakeMailer(), signupMode: "invite" });
    const invites = new InviteService(store);
    const created = invites.createInvite({ email: "Club@Example.com", createdBy: "thomas" });
    await expect(
      auth.register({
        email: "other@example.com",
        password: "password-123",
        inviteCode: created.code,
        ip: "1.1.1.4",
      }),
    ).rejects.toMatchObject({ code: "INVITE_REQUIRED" });
    await auth.register({
      email: "CLUB@example.com",
      password: "password-123",
      inviteCode: created.code,
      ip: "1.1.1.4",
    });
    expect(store.getUserByEmail("club@example.com")).not.toBeNull();
    store.close();
  });

  it("expired and revoked invites are rejected", async () => {
    const store = new SqliteStore(tmpDir());
    let now = 1_700_000_000_000;
    const auth = new AuthService(store, {
      mailer: new FakeMailer(),
      signupMode: "invite",
      now: () => now,
    });
    const invites = new InviteService(store, "https://kandl.one", () => now);
    const expiring = invites.createInvite({ expiresDays: 1, createdBy: "thomas" });
    const revoked = invites.createInvite({ createdBy: "thomas" });
    expect(invites.revokeInvite(revoked.id)).toBe("revoked");
    await expect(
      auth.register({
        email: "a@example.com",
        password: "password-123",
        inviteCode: revoked.code,
        ip: "1.1.1.5",
      }),
    ).rejects.toMatchObject({ code: "INVITE_REQUIRED" });
    now += 2 * 24 * 60 * 60 * 1000;
    await expect(
      auth.register({
        email: "b@example.com",
        password: "password-123",
        inviteCode: expiring.code,
        ip: "1.1.1.5",
      }),
    ).rejects.toMatchObject({ code: "INVITE_REQUIRED" });
    store.close();
  });

  it("allowlisted email registers without a code; open mode bypasses gate", async () => {
    const store = new SqliteStore(tmpDir());
    const invites = new InviteService(store);
    invites.addAllowlist("Preset@Example.com", "club", "thomas");
    const auth = new AuthService(store, { mailer: new FakeMailer(), signupMode: "invite" });
    await auth.register({ email: "preset@example.com", password: "password-123", ip: "1.1.1.6" });
    expect(store.getUserByEmail("preset@example.com")).not.toBeNull();

    const open = new AuthService(store, { mailer: new FakeMailer(), signupMode: "open" });
    await open.register({ email: "anyone@example.com", password: "password-123", ip: "1.1.1.7" });
    expect(store.getUserByEmail("anyone@example.com")).not.toBeNull();
    store.close();
  });

  it("failed invite attempts rate-limited per IP and don't burn email quota", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    const auth = new AuthService(store, { mailer, signupMode: "invite" });
    for (let i = 0; i < 10; i++) {
      await expect(
        auth.register({
          email: "victim@example.com",
          password: "password-123",
          inviteCode: `bogus-${i}`,
          ip: "9.9.9.9",
        }),
      ).rejects.toMatchObject({ code: "INVITE_REQUIRED" });
    }
    await expect(
      auth.register({
        email: "victim@example.com",
        password: "password-123",
        inviteCode: "bogus-again",
        ip: "9.9.9.9",
      }),
    ).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });
    // Email quota untouched: a legit invite from another IP still mails.
    const invites = new InviteService(store);
    const created = invites.createInvite({ email: "victim@example.com", createdBy: "thomas" });
    await auth.register({
      email: "victim@example.com",
      password: "password-123",
      inviteCode: created.code,
      ip: "8.8.8.8",
    });
    expect(mailer.countTo("victim@example.com")).toBe(1);
    store.close();
  });
});

describe("admin invite API", () => {
  it("token header generates, lists metadata only, revokes; non-admin rejected", async () => {
    // Access tokens configured (prod shape) so loopback-owner trust is off.
    const { base, stop } = await startServer({
      accessTokens: new Map([["owner-secret", "owner"]]),
    });
    try {
      const noAuth = await req(base, "POST", "/api/admin/invites", {});
      expect(noAuth.status).toBe(403);
      const badToken = await req(base, "POST", "/api/admin/invites", {}, { "x-admin-token": "wrong" });
      expect(badToken.status).toBe(403);

      const created = await req(
        base,
        "POST",
        "/api/admin/invites",
        { email: "member@example.com", note: "club" },
        { "x-admin-token": "test-admin-token" },
      );
      expect(created.status).toBe(201);
      const body = (await created.json()) as { id: string; code: string; link: string };
      expect(body.link).toContain("/invite?code=");

      const list = await req(base, "GET", "/api/admin/invites", undefined, {
        "x-admin-token": "test-admin-token",
      });
      const listBody = (await list.json()) as { invites: Array<Record<string, unknown>> };
      expect(listBody.invites).toHaveLength(1);
      expect(JSON.stringify(listBody)).not.toContain(body.code);
      expect(listBody.invites[0]).not.toHaveProperty("codeHash");

      const revoke = await req(base, "DELETE", `/api/admin/invites/${body.id}`, undefined, {
        "x-admin-token": "test-admin-token",
      });
      expect(revoke.status).toBe(200);

      const allow = await req(
        base,
        "POST",
        "/api/admin/allowlist",
        { email: "preset@example.com" },
        { "x-admin-token": "test-admin-token" },
      );
      expect(allow.status).toBe(201);
      const reg = await req(base, "POST", "/api/auth/register", {
        email: "preset@example.com",
        password: "password-123",
      });
      expect(reg.status).toBe(201);
      const del = await req(base, "DELETE", "/api/admin/allowlist/preset%40example.com", undefined, {
        "x-admin-token": "test-admin-token",
      });
      expect(del.status).toBe(200);
    } finally {
      await stop();
    }
  });

  it("admin account session can generate; regular member cannot", async () => {
    const mailer = new FakeMailer();
    const { base, store, stop } = await startServer({}, mailer);
    try {
      // Seed verified admin (username the1trader) + member directly.
      const invites = new InviteService(store);
      invites.addAllowlist("boss@example.com", "", "test");
      invites.addAllowlist("member2@example.com", "", "test");
      for (const [email, username] of [
        ["boss@example.com", "the1trader"],
        ["member2@example.com", "member2"],
      ] as const) {
        const reg = await req(base, "POST", "/api/auth/register", {
          email,
          password: "password-123",
          username,
        });
        expect(reg.status).toBe(201);
        const msg = mailer.messages.filter((m) => m.to === email).at(-1)!;
        const token = msg.text.match(/[?&]token=([A-Za-z0-9_-]+)/)![1]!;
        const verify = await req(base, "POST", "/api/auth/verify-email", { token });
        expect(verify.status).toBe(200);
      }
      const login = async (email: string) => {
        const res = await req(base, "POST", "/api/auth/login", { email, password: "password-123" });
        expect(res.status).toBe(200);
        return ((await res.json()) as { token: string }).token;
      };
      const adminToken = await login("boss@example.com");
      const memberToken = await login("member2@example.com");

      const me = await req(base, "GET", "/api/auth/me", undefined, {
        Authorization: `Bearer ${adminToken}`,
      });
      expect(((await me.json()) as { isAdmin: boolean }).isAdmin).toBe(true);

      const asAdmin = await req(base, "POST", "/api/admin/invites", {}, {
        Authorization: `Bearer ${adminToken}`,
      });
      expect(asAdmin.status).toBe(201);
      const asMember = await req(base, "POST", "/api/admin/invites", {}, {
        Authorization: `Bearer ${memberToken}`,
      });
      expect(asMember.status).toBe(403);
    } finally {
      await stop();
    }
  });
});

describe("persisted anti-spam limits", () => {
  async function verifiedUser(store: SqliteStore, mailer: FakeMailer, email: string, now: () => number) {
    const invites = new InviteService(store, "https://kandl.one", now);
    invites.addAllowlist(email, "", "test");
    const auth = new AuthService(store, { mailer, signupMode: "invite", now });
    await auth.register({ email, password: "password-123", ip: "2.2.2.2" });
    const msg = mailer.messages.filter((m) => m.to === email).at(-1)!;
    const token = msg.text.match(/[?&]token=([A-Za-z0-9_-]+)/)![1]!;
    await auth.verifyEmail({ token });
    return auth;
  }

  it("forgot: cooldown + per-email cap silent-drop with identical response", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    let now = 1_700_000_000_000;
    const auth = await verifiedUser(store, mailer, "fred2@example.com", () => now);
    const before = mailer.messages.length;

    const first = await auth.forgotPassword({ email: "fred2@example.com", ip: "3.3.3.3" });
    expect(mailer.messages.length).toBe(before + 1);
    // Immediate repeat: 60s cooldown, same response, no email.
    const second = await auth.forgotPassword({ email: "fred2@example.com", ip: "3.3.3.3" });
    expect(second).toEqual(first);
    expect(mailer.messages.length).toBe(before + 1);
    // Unknown email: identical response shape (enumeration-safe).
    const ghost = await auth.forgotPassword({ email: "ghost@example.com", ip: "3.3.3.3" });
    expect(ghost).toEqual(first);
    expect(mailer.countTo("ghost@example.com")).toBe(0);

    // 3/hour/email: two more spaced past cooldown send, fourth drops.
    now += 61_000;
    await auth.forgotPassword({ email: "fred2@example.com", ip: "3.3.3.3" });
    now += 61_000;
    await auth.forgotPassword({ email: "fred2@example.com", ip: "3.3.3.3" });
    expect(mailer.messages.length).toBe(before + 3);
    now += 61_000;
    const capped = await auth.forgotPassword({ email: "fred2@example.com", ip: "3.3.3.3" });
    expect(capped).toEqual(first);
    expect(mailer.messages.length).toBe(before + 3);
    store.close();
  });

  it("forgot: per-IP cap drops even for fresh emails", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    let now = 1_700_000_000_000;
    const auth = await verifiedUser(store, mailer, "gina2@example.com", () => now);
    // Burn 5/hour IP budget on unknown emails (recorded regardless).
    for (let i = 0; i < 5; i++) {
      now += 61_000;
      await auth.forgotPassword({ email: `nobody${i}@example.com`, ip: "4.4.4.4" });
    }
    const before = mailer.messages.length;
    now += 61_000;
    await auth.forgotPassword({ email: "gina2@example.com", ip: "4.4.4.4" });
    expect(mailer.messages.length).toBe(before); // IP-capped, silent
    // Different IP still works.
    await auth.forgotPassword({ email: "gina2@example.com", ip: "5.5.5.5" });
    expect(mailer.messages.length).toBe(before + 1);
    store.close();
  });

  it("counters persist across restart (new store+service on same dir)", async () => {
    const dir = tmpDir();
    const mailer = new FakeMailer();
    let now = 1_700_000_000_000;
    const store1 = new SqliteStore(dir);
    const auth1 = await verifiedUser(store1, mailer, "hank3@example.com", () => now);
    await auth1.forgotPassword({ email: "hank3@example.com", ip: "6.6.6.6" });
    const sentBefore = mailer.messages.length;
    store1.close();

    // Simulated hub restart: fresh store + service, same SQLite file.
    const store2 = new SqliteStore(dir);
    const auth2 = new AuthService(store2, { mailer, signupMode: "invite", now: () => now });
    await auth2.forgotPassword({ email: "hank3@example.com", ip: "6.6.6.6" });
    expect(mailer.messages.length).toBe(sentBefore); // cooldown survived restart
    now += 61_000;
    await auth2.forgotPassword({ email: "hank3@example.com", ip: "6.6.6.6" });
    expect(mailer.messages.length).toBe(sentBefore + 1);
    store2.close();
  });

  it("global email budget: non-confirmation capped at 60, confirmation reserve to 80", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    const now = 1_700_000_000_000;
    // Pre-fill budget buckets directly (hashed bucket names mirror auth.ts).
    const { createHash } = await import("node:crypto");
    const bucket = (key: string) =>
      createHash("sha256").update(key, "utf8").digest("hex").slice(0, 32);
    for (let i = 0; i < 60; i++) store.recordRateEvent(bucket("auth-email:other"), now);
    for (let i = 0; i < 60; i++) store.recordRateEvent(bucket("auth-email:all"), now);

    const auth = await verifiedUser(store, mailer, "ivan3@example.com", () => now);
    // Confirmation mail used the reserve (all=61 now, other still 60).
    expect(mailer.countTo("ivan3@example.com")).toBe(1);
    // Forgot (non-confirmation) is budget-capped: silent, no email.
    const before = mailer.messages.length;
    await auth.forgotPassword({ email: "ivan3@example.com", ip: "7.7.7.7" });
    expect(mailer.messages.length).toBe(before);
    store.close();
  });

  it("resend-confirmation: 3/day/email with cooldown, silent over-limit", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    let now = 1_700_000_000_000;
    const invites = new InviteService(store, "https://kandl.one", () => now);
    invites.addAllowlist("judy@example.com", "", "test");
    const auth = new AuthService(store, { mailer, signupMode: "invite", now: () => now });
    await auth.register({ email: "judy@example.com", password: "password-123", ip: "2.2.2.9" });
    expect(mailer.countTo("judy@example.com")).toBe(1);
    // Immediate resend: cooldown drops it.
    await auth.resendConfirmation({ email: "judy@example.com", ip: "2.2.2.9" });
    expect(mailer.countTo("judy@example.com")).toBe(1);
    for (let i = 0; i < 3; i++) {
      now += 61_000;
      await auth.resendConfirmation({ email: "judy@example.com", ip: "2.2.2.9" });
    }
    // verify-mail cap is 3/day total including the register send.
    expect(mailer.countTo("judy@example.com")).toBe(3);
    store.close();
  });
});

describe("telegram owner invite commands", () => {
  it("/invite and /allow work for owner chat only", async () => {
    const dir = tmpDir();
    const store = new SqliteStore(dir);
    const sent: string[] = [];
    const transport: TelegramTransport = async (method, payload) => {
      if (method === "sendMessage" && payload) sent.push(String(payload.text));
      return { ok: true, status: 200, result: {} };
    };
    const cfg = makeConfig(dir, { telegramChatId: "11111", telegramBotToken: "x" });
    const bot = new TelegramBotService(store, cfg, { transport });
    const update = (chatId: number, text: string) => ({
      update_id: Math.floor(Math.random() * 1e9),
      message: {
        message_id: 1,
        text,
        chat: { id: chatId, type: "private" },
        from: { id: chatId, username: "someone", first_name: "S" },
      },
    });

    await bot.processUpdate(update(22222, "/invite"));
    expect(sent.join("\n")).not.toContain("/invite?code=");

    await bot.processUpdate(update(11111, "/invite member@example.com"));
    expect(sent.at(-1)).toContain("https://kandl.one/invite?code=");
    expect(store.listInvites()).toHaveLength(1);
    expect(store.listInvites()[0]?.email).toBe("member@example.com");

    await bot.processUpdate(update(11111, "/allow preset2@example.com"));
    expect(store.isAllowlisted("preset2@example.com")).toBe(true);

    await bot.processUpdate(update(11111, "/invites"));
    expect(sent.at(-1)).toContain("active 1");
    store.close();
  });
});
