import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HubConfig } from "../config.ts";
import { InstrumentRegistry } from "../instruments.ts";
import { createHubServer } from "../server.ts";
import {
  AccessRequestService,
  parseAccessRequestInput,
  startOfBangkokDayMs,
} from "../services/accessRequests.ts";
import { AlertEngine } from "../services/alertEngine.ts";
import { BarAggregator } from "../services/barAggregator.ts";
import { FanoutBus } from "../services/fanoutBus.ts";
import { InviteService } from "../services/invites.ts";
import type { Mailer, MailMessage } from "../services/mailer.ts";
import { TelegramBotService, type TelegramTransport } from "../services/telegramBot.ts";
import { SqliteStore } from "../store/sqliteStore.ts";

function makeConfig(dataDir: string, overrides?: Partial<HubConfig>): HubConfig {
  // signupMode/inviteAdminToken: config.ts on main lost both fields in
  // the security-batch merge (restore pending); server.ts reads them via
  // a cast/env fallback, so keep setting them here through a variable.
  const cfg = {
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
    // Security batch made email verification opt-in (default off); this
    // suite exercises the confirmation-mail flow, so opt in explicitly.
    emailVerificationRequired: true,
    ...overrides,
  };
  return cfg as HubConfig;
}

const tempDirs: string[] = [];
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-access-test-"));
  tempDirs.push(d);
  return d;
}
afterEach(() => {
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

class FakeMailer implements Mailer {
  messages: MailMessage[] = [];
  constructor(readonly configured = true) {}
  async send(message: MailMessage) {
    this.messages.push(message);
    return { sent: true };
  }
}

async function startServer(opts?: {
  overrides?: Partial<HubConfig>;
  mailer?: Mailer;
  telegramTransport?: TelegramTransport;
}) {
  const dir = tmpDir();
  const cfg = makeConfig(dir, opts?.overrides);
  const store = new SqliteStore(dir);
  const agg = new BarAggregator(store);
  const bus = new FanoutBus({ coalesceMs: 0 });
  const srv = createHubServer({
    mailer: opts?.mailer ?? new FakeMailer(),
    telegramBot: opts?.telegramTransport
      ? new TelegramBotService(store, cfg, { transport: opts.telegramTransport })
      : undefined,
    config: cfg,
    registry: new InstrumentRegistry(cfg.symbols),
    store,
    aggregator: agg,
    bus,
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
    bus,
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

const ADMIN = { "x-admin-token": "test-admin-token" };

function seedUser(store: SqliteStore, email: string, createdAt = Date.now(), verified = true) {
  store.createUser({
    id: `usr_${email}`,
    email,
    name: "Seed",
    passwordHash: "scrypt$unused",
    createdAt,
    username: null,
    emailVerifiedAt: verified ? createdAt : null,
    pendingEmail: null,
  });
}

describe("access request validation", () => {
  it("normalizes email/telegram, caps note, rejects bad input", () => {
    const parsed = parseAccessRequestInput({
      name: "  Ada  ",
      email: " ADA@Example.COM ",
      telegram: "@ada_trades",
      note: "x".repeat(600),
    });
    expect(parsed).toMatchObject({ name: "Ada", email: "ada@example.com", telegram: "ada_trades" });
    expect(parsed.note).toHaveLength(500);

    expect(parseAccessRequestInput({ name: "Ada", email: "ada@example.com" })).toMatchObject({
      telegram: null,
      note: null,
    });
    for (const bad of [
      { email: "ada@example.com" },
      { name: "", email: "ada@example.com" },
      { name: "n".repeat(81), email: "ada@example.com" },
      { name: "Ada", email: "not-an-email" },
      { name: "Ada", email: "ada@example.com", telegram: "bad handle!" },
      { name: "Ada", email: "ada@example.com", telegram: "t".repeat(65) },
      { name: "Ada", email: "ada@example.com", note: 42 },
    ]) {
      expect(() => parseAccessRequestInput(bad)).toThrowError(
        expect.objectContaining({ status: 400 }),
      );
    }
  });

  it("HTTP validation errors are 400 {error}", async () => {
    const { base, stop } = await startServer();
    try {
      const bad = await req(base, "POST", "/api/access-requests", { name: "Ada", email: "nope" });
      expect(bad.status).toBe(400);
      expect(((await bad.json()) as { error: string }).error).toContain("valid email");
    } finally {
      await stop();
    }
  });
});

describe("public submission is enumeration-safe", () => {
  it("identical success for new/duplicate/member/allowlisted/honeypot; one row, one notify", async () => {
    const sent: string[] = [];
    const transport: TelegramTransport = async (method, payload) => {
      if (method === "sendMessage" && payload) sent.push(String(payload.text));
      return { ok: true, status: 200, result: {} };
    };
    const { base, store, stop } = await startServer({
      overrides: { telegramBotToken: "x", telegramChatId: "11111" },
      telegramTransport: transport,
    });
    try {
      seedUser(store, "member@example.com");
      new InviteService(store).addAllowlist("preset@example.com", "", "test");

      const bodies: unknown[] = [];
      for (const payload of [
        { name: "New", email: "new@example.com", telegram: "@newbie" },
        { name: "New Again", email: "NEW@example.com" }, // duplicate pending
        { name: "Member", email: "member@example.com" }, // already a member
        { name: "Preset", email: "preset@example.com" }, // allowlisted
        { name: "Bot", email: "bot@example.com", website: "https://spam.example" }, // honeypot
      ]) {
        const res = await req(base, "POST", "/api/access-requests", payload);
        expect(res.status).toBe(200);
        bodies.push(await res.json());
      }
      for (const body of bodies) expect(body).toEqual({ ok: true, message: "Request received." });

      const list = await req(base, "GET", "/api/admin/access-requests", undefined, ADMIN);
      const { requests } = (await list.json()) as { requests: Array<Record<string, unknown>> };
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({
        name: "New",
        email: "new@example.com",
        telegram: "newbie",
        note: null,
        status: "pending",
        decidedAt: null,
      });

      // Owner notified exactly once (new pending only), with the details.
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]).toContain("new@example.com");
      expect(sent[0]).toContain("@newbie");
    } finally {
      await stop();
    }
  });

  it("per-IP cap: 5/hour then 429 with retryAfterSec", async () => {
    const { base, stop } = await startServer();
    try {
      for (let i = 0; i < 5; i++) {
        const res = await req(base, "POST", "/api/access-requests", {
          name: `P${i}`,
          email: `p${i}@example.com`,
        });
        expect(res.status).toBe(200);
      }
      const sixth = await req(base, "POST", "/api/access-requests", {
        name: "P6",
        email: "p6@example.com",
      });
      expect(sixth.status).toBe(429);
      const body = (await sixth.json()) as { error: string; retryAfterSec: number };
      expect(body.retryAfterSec).toBeGreaterThan(0);
      expect(sixth.headers.get("retry-after")).toBe(String(body.retryAfterSec));
    } finally {
      await stop();
    }
  });

  it("per-email cap 3/day applies identically to member and non-member (no leak)", () => {
    const store = new SqliteStore(tmpDir());
    let now = 1_700_000_000_000;
    const svc = new AccessRequestService(store, new InviteService(store), { now: () => now });
    seedUser(store, "member@example.com", now);

    for (const email of ["fresh@example.com", "member@example.com"]) {
      for (let i = 0; i < 3; i++) {
        expect(() =>
          svc.submit({ name: "X", email }, `10.0.0.${i}`),
        ).not.toThrow();
      }
      expect(() => svc.submit({ name: "X", email }, "10.0.0.9")).toThrowError(
        expect.objectContaining({ status: 429 }),
      );
    }
    // Window passes: submissions accepted again (still no duplicate row).
    now += 25 * 60 * 60 * 1000;
    expect(svc.submit({ name: "X", email: "fresh@example.com" }, "10.0.0.1")).toEqual({
      created: false,
    });
    expect(store.listAccessRequests()).toHaveLength(1);
    store.close();
  });
});

describe("admin access-request API", () => {
  it("authz: no auth / bad token 403 on list, approve, stats; admin token ok", async () => {
    const { base, stop } = await startServer({
      overrides: { accessTokens: new Map([["owner-secret", "owner"]]) },
    });
    try {
      for (const [method, pathname] of [
        ["GET", "/api/admin/access-requests"],
        ["POST", "/api/admin/access-requests/req_x/approve"],
        ["POST", "/api/admin/access-requests/req_x/reject"],
        ["GET", "/api/admin/stats"],
      ] as const) {
        expect((await req(base, method, pathname, method === "POST" ? {} : undefined)).status).toBe(403);
        expect(
          (await req(base, method, pathname, method === "POST" ? {} : undefined, {
            "x-admin-token": "wrong",
          })).status,
        ).toBe(403);
      }
      expect((await req(base, "GET", "/api/admin/access-requests", undefined, ADMIN)).status).toBe(200);
      expect((await req(base, "GET", "/api/admin/stats", undefined, ADMIN)).status).toBe(200);
    } finally {
      await stop();
    }
  });

  it("authz: non-admin member session rejected", async () => {
    const mailer = new FakeMailer();
    const { base, store, stop } = await startServer({ mailer });
    try {
      new InviteService(store).addAllowlist("member2@example.com", "", "test");
      const reg = await req(base, "POST", "/api/auth/register", {
        email: "member2@example.com",
        password: "password-123",
        username: "member2",
      });
      expect(reg.status).toBe(201);
      const confirmMail = mailer.messages.find((m) => m.to === "member2@example.com");
      const token = confirmMail!.text.match(/[?&](?:token|verify)=([A-Za-z0-9_-]+)/)![1]!; // main auth.ts still mints /chart?verify= links (restore pending);
      expect((await req(base, "POST", "/api/auth/verify-email", { token })).status).toBe(200);
      const login = await req(base, "POST", "/api/auth/login", {
        email: "member2@example.com",
        password: "password-123",
      });
      const session = ((await login.json()) as { token: string }).token;
      const auth = { Authorization: `Bearer ${session}` };
      expect((await req(base, "GET", "/api/admin/access-requests", undefined, auth)).status).toBe(403);
      expect((await req(base, "GET", "/api/admin/stats", undefined, auth)).status).toBe(403);
    } finally {
      await stop();
    }
  });

  it("approve creates email-bound invite, emails link, marks approved; second approve 409", async () => {
    const mailer = new FakeMailer();
    const { base, store, stop } = await startServer({ mailer });
    try {
      await req(base, "POST", "/api/access-requests", { name: "Ada", email: "ada@example.com" });
      const { requests } = (await (
        await req(base, "GET", "/api/admin/access-requests", undefined, ADMIN)
      ).json()) as { requests: Array<{ id: string }> };
      const id = requests[0]!.id;

      const before = Date.now();
      const approve = await req(base, "POST", `/api/admin/access-requests/${id}/approve`, {}, ADMIN);
      expect(approve.status).toBe(200);
      const body = (await approve.json()) as {
        ok: boolean;
        invite: { id: string; url: string; email: string; expiresAt: number };
        emailSent: boolean;
      };
      expect(body.ok).toBe(true);
      expect(body.emailSent).toBe(true);
      expect(body.invite.email).toBe("ada@example.com");
      expect(body.invite.url).toContain("https://kandl.one/invite?code=");
      expect(body.invite.expiresAt).toBeGreaterThan(before + 13.9 * 24 * 3600 * 1000);
      expect(body.invite.expiresAt).toBeLessThan(before + 14.1 * 24 * 3600 * 1000);

      // Invite email went to the requester with the same link.
      const inviteMail = mailer.messages.find((m) => m.to === "ada@example.com");
      expect(inviteMail?.text).toContain(body.invite.url);
      // Stored invite is email-bound.
      expect(store.listInvites()[0]?.email).toBe("ada@example.com");

      const after = (await (
        await req(base, "GET", "/api/admin/access-requests", undefined, ADMIN)
      ).json()) as { requests: Array<{ status: string; decidedAt: number | null }> };
      expect(after.requests[0]?.status).toBe("approved");
      expect(after.requests[0]?.decidedAt).not.toBeNull();

      expect(
        (await req(base, "POST", `/api/admin/access-requests/${id}/approve`, {}, ADMIN)).status,
      ).toBe(409);
      expect(
        (await req(base, "POST", `/api/admin/access-requests/${id}/reject`, {}, ADMIN)).status,
      ).toBe(409);
      expect(
        (await req(base, "POST", "/api/admin/access-requests/req_nope/approve", {}, ADMIN)).status,
      ).toBe(404);
      expect(
        (await req(base, "POST", "/api/admin/access-requests/req_nope/reject", {}, ADMIN)).status,
      ).toBe(404);
      // Double-approve minted no second invite.
      expect(store.listInvites()).toHaveLength(1);

      // The emailed code actually registers the bound email.
      const code = body.invite.url.split("code=")[1]!;
      const reg = await req(base, "POST", "/api/auth/register", {
        email: "ada@example.com",
        password: "password-123",
        inviteCode: decodeURIComponent(code),
      });
      expect(reg.status).toBe(201);
    } finally {
      await stop();
    }
  });

  it("reject marks rejected, no email, second decision 409", async () => {
    const mailer = new FakeMailer();
    const { base, stop } = await startServer({ mailer });
    try {
      await req(base, "POST", "/api/access-requests", { name: "Bob", email: "bob@example.com" });
      const { requests } = (await (
        await req(base, "GET", "/api/admin/access-requests", undefined, ADMIN)
      ).json()) as { requests: Array<{ id: string }> };
      const id = requests[0]!.id;
      const reject = await req(base, "POST", `/api/admin/access-requests/${id}/reject`, {}, ADMIN);
      expect(reject.status).toBe(200);
      expect(await reject.json()).toEqual({ ok: true });
      expect(mailer.messages).toHaveLength(0);
      expect(
        (await req(base, "POST", `/api/admin/access-requests/${id}/reject`, {}, ADMIN)).status,
      ).toBe(409);
      expect(
        (await req(base, "POST", `/api/admin/access-requests/${id}/approve`, {}, ADMIN)).status,
      ).toBe(409);
    } finally {
      await stop();
    }
  });

  it("approve with unconfigured mailer: emailSent false, invite URL still returned", async () => {
    const { base, stop } = await startServer({ mailer: new FakeMailer(false) });
    try {
      await req(base, "POST", "/api/access-requests", { name: "Cat", email: "cat@example.com" });
      const { requests } = (await (
        await req(base, "GET", "/api/admin/access-requests", undefined, ADMIN)
      ).json()) as { requests: Array<{ id: string }> };
      const approve = await req(
        base,
        "POST",
        `/api/admin/access-requests/${requests[0]!.id}/approve`,
        {},
        ADMIN,
      );
      const body = (await approve.json()) as { emailSent: boolean; invite: { url: string } };
      expect(body.emailSent).toBe(false);
      expect(body.invite.url).toContain("/invite?code=");
    } finally {
      await stop();
    }
  });

  it("invite email draws on the shared daily budget (non-confirmation cap)", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    const now = 1_700_000_000_000;
    const svc = new AccessRequestService(store, new InviteService(store, "https://kandl.one", () => now), {
      mailer,
      now: () => now,
    });
    const bucket = (key: string) =>
      createHash("sha256").update(key, "utf8").digest("hex").slice(0, 32);

    svc.submit({ name: "A", email: "a@example.com" }, "1.1.1.1");
    svc.submit({ name: "B", email: "b@example.com" }, "1.1.1.2");
    const [first, second] = store.listAccessRequests();
    // list is pending oldest-first.
    const ok = await svc.approve(first!.id, "thomas");
    expect(ok.emailSent).toBe(true);
    expect(store.countRateEvents(bucket("auth-email:all"), 0)).toBe(1);
    expect(store.countRateEvents(bucket("auth-email:other"), 0)).toBe(1);

    // Exhaust the 60/day non-confirmation budget: approval still issues
    // the invite, email is skipped.
    for (let i = 0; i < 59; i++) store.recordRateEvent(bucket("auth-email:other"), now);
    const capped = await svc.approve(second!.id, "thomas");
    expect(capped.emailSent).toBe(false);
    expect(capped.invite.url).toContain("/invite?code=");
    expect(mailer.messages).toHaveLength(1);
    expect(store.listInvites()).toHaveLength(2);
    store.close();
  });
});

describe("admin stats", () => {
  it("Bangkok day boundary helper", () => {
    // 2026-12-18T16:59:59Z = 23:59:59 Bangkok (Dec 18) → start Dec 17 17:00Z.
    expect(startOfBangkokDayMs(Date.UTC(2026, 11, 18, 16, 59, 59))).toBe(
      Date.UTC(2026, 11, 17, 17, 0, 0),
    );
    // 2026-12-18T17:00:00Z = 00:00 Bangkok (Dec 19) → start is itself.
    expect(startOfBangkokDayMs(Date.UTC(2026, 11, 18, 17, 0, 0))).toBe(
      Date.UTC(2026, 11, 18, 17, 0, 0),
    );
    const start = startOfBangkokDayMs(Date.UTC(2026, 11, 18, 20, 30));
    expect(startOfBangkokDayMs(start)).toBe(start);
    expect(startOfBangkokDayMs(start + 24 * 3600 * 1000 - 1)).toBe(start);
  });

  it("today counts use the Bangkok calendar day", () => {
    const store = new SqliteStore(tmpDir());
    // Bangkok Dec 19, 00:30 (2026-12-18T17:30Z).
    const now = Date.UTC(2026, 11, 18, 17, 30);
    const yesterdayBangkok = Date.UTC(2026, 11, 18, 16, 30); // Dec 18 23:30 Bangkok
    const todayBangkok = Date.UTC(2026, 11, 18, 17, 15); // Dec 19 00:15 Bangkok
    seedUser(store, "old@example.com", yesterdayBangkok);
    seedUser(store, "new@example.com", todayBangkok, false);
    for (const [id, at] of [
      ["req_old", yesterdayBangkok],
      ["req_new", todayBangkok],
    ] as const) {
      store.createAccessRequest({
        id,
        name: "X",
        email: `${id}@example.com`,
        telegram: null,
        note: null,
        status: "pending",
        createdAt: at,
        decidedAt: null,
        inviteId: null,
      });
    }
    const svc = new AccessRequestService(store, new InviteService(store), { now: () => now });
    const stats = svc.stats({
      online: { connections: 0, users: 0 },
      hub: { uptimeSec: 1, memoryRssBytes: 2 },
    });
    expect(stats.users).toEqual({ total: 2, verified: 1, signupsToday: 1 });
    expect(stats.requests).toEqual({ pending: 2, today: 1, total: 2, approved: 0, rejected: 0 });
    expect(stats.hub).not.toHaveProperty("bridgeConnected");
    store.close();
  });

  it("stats shape + counts + online users; 5s polling doesn't self-lock admin limiter", async () => {
    const { base, store, bus, stop } = await startServer();
    try {
      seedUser(store, "one@example.com");
      seedUser(store, "two@example.com", Date.now() - 3 * 24 * 3600 * 1000, false);
      await req(base, "POST", "/api/access-requests", { name: "Pend", email: "pend@example.com" });
      await req(base, "POST", "/api/access-requests", { name: "Rej", email: "rej@example.com" });
      const { requests } = (await (
        await req(base, "GET", "/api/admin/access-requests", undefined, ADMIN)
      ).json()) as { requests: Array<{ id: string; email: string }> };
      const rejId = requests.find((r) => r.email === "rej@example.com")!.id;
      await req(base, "POST", `/api/admin/access-requests/${rejId}/reject`, {}, ADMIN);

      // Invites: 1 used, 1 unused, 1 expired (+1 revoked, issued only).
      const invites = new InviteService(store);
      invites.createInvite({ createdBy: "test" });
      const now = Date.now();
      store.createInvite({
        id: "inv_used", codeHash: "h1", email: null, note: "", createdBy: "test",
        createdAt: now - 1000, expiresAt: now + 100_000, usedAt: now, usedBy: "usr_one@example.com", revokedAt: null,
      });
      store.createInvite({
        id: "inv_expired", codeHash: "h2", email: null, note: "", createdBy: "test",
        createdAt: now - 100_000, expiresAt: now - 1000, usedAt: null, usedBy: null, revokedAt: null,
      });
      store.createInvite({
        id: "inv_revoked", codeHash: "h3", email: null, note: "", createdBy: "test",
        createdAt: now - 1000, expiresAt: now + 100_000, usedAt: null, usedBy: null, revokedAt: now,
      });
      store.createAlert({
        id: "al1", userId: "usr_one@example.com", symbol: "XAUUSD", condition: "above",
        targetPrice: 3000, note: "", enabled: true, oneShot: false,
      });
      store.createAlert({
        id: "al2", userId: "usr_one@example.com", symbol: "XAUUSD", condition: "below",
        targetPrice: 2900, note: "", enabled: false, oneShot: false,
      });

      const fakeWs = { close() {}, terminate() {} } as never;
      bus.add(fakeWs, "user-a", "tab1", "dev", { ip: "1.1.1.1", isAnonymous: false });
      bus.add(fakeWs, "user-a", "tab2", "dev", { ip: "1.1.1.1", isAnonymous: false });
      bus.add(fakeWs, "user-b", "tab1", "dev", { ip: "1.1.1.2", isAnonymous: false });
      bus.add(fakeWs, "anon:1.1.1.3", "tab1", "dev", { ip: "1.1.1.3", isAnonymous: true });

      // 35 polls > adminLimiter's 30/min: stats GET is exempt, and a
      // following admin list call still works.
      let stats: Record<string, any> | null = null;
      for (let i = 0; i < 35; i++) {
        const res = await req(base, "GET", "/api/admin/stats", undefined, ADMIN);
        expect(res.status).toBe(200);
        stats = (await res.json()) as Record<string, any>;
      }
      expect(
        (await req(base, "GET", "/api/admin/access-requests", undefined, ADMIN)).status,
      ).toBe(200);

      expect(stats!.generatedAt).toBeGreaterThan(0);
      expect(stats!.users).toEqual({ total: 2, verified: 1, signupsToday: 1 });
      expect(stats!.requests).toEqual({ pending: 1, today: 2, total: 2, approved: 0, rejected: 1 });
      expect(stats!.invites).toEqual({ issued: 4, used: 1, unused: 1, expired: 1 });
      expect(stats!.online).toEqual({ connections: 4, users: 2 });
      expect(stats!.alerts).toEqual({ active: 1 });
      expect(stats!.hub.uptimeSec).toBeGreaterThanOrEqual(0);
      expect(stats!.hub.memoryRssBytes).toBeGreaterThan(0);
      expect(stats!.hub.bridgeConnected).toBe(true);
      expect(stats!.recentSignups[0]).toMatchObject({ email: "one@example.com", verified: true });
      expect(stats!.recentSignups).toHaveLength(2);
      expect(stats!.recentRequests).toHaveLength(2);
      expect(stats!.recentRequests[0]).toHaveProperty("status");
    } finally {
      await stop();
    }
  });
});
