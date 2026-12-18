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
import type { Mailer, MailMessage } from "../services/mailer.ts";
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
    emailVerificationRequired: true,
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

/** Captures account mail instead of sending; tokens are read from links. */
class FakeMailer implements Mailer {
  readonly configured = true;
  messages: MailMessage[] = [];
  async send(message: MailMessage) {
    this.messages.push(message);
    return { sent: true };
  }
  lastTo(email: string): MailMessage | undefined {
    return [...this.messages].reverse().find((m) => m.to === email);
  }
  tokenFrom(email: string, param: "verify" | "reset"): string {
    const msg = this.lastTo(email);
    // Confirmation links land on /verify-email?token=…; reset links on
    // /reset-password?token=… (old /chart?reset= links still redeem).
    const match = msg?.text.match(/[?&]token=([A-Za-z0-9_-]+)/);
    if (!match) throw new Error(`no ${param} link mailed to ${email}`);
    return match[1]!;
  }
}

async function registerAndVerify(
  auth: AuthService,
  mailer: FakeMailer,
  email: string,
  password = "password-123",
  extra: Record<string, unknown> = {},
) {
  const res = await auth.register({ email, password, ...extra });
  expect(res).toMatchObject({ ok: true, emailVerificationRequired: true, confirmationEmailSent: true });
  const { user } = await auth.verifyEmail({ token: mailer.tokenFrom(email.toLowerCase(), "verify") });
  return user;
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
  it("registers unverified, blocks login, verifies via mailed token, then logs in", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    const auth = new AuthService(store, { mailer, emailVerificationRequired: true });

    const reg = await auth.register({
      email: "  Alice@Example.com ",
      password: "password-123",
      name: "Alice L",
      username: "Alice_Trades",
    });
    // Generic enumeration-safe response, NO session before confirmation.
    expect(reg).toMatchObject({ ok: true, emailVerificationRequired: true, confirmationEmailSent: true, mailerConfigured: true });
    expect(reg).not.toHaveProperty("token");
    const stored = store.getUserByEmail("alice@example.com")!;
    expect(stored.username).toBe("alice_trades");
    expect(stored.emailVerifiedAt).toBeNull();
    expect(stored.passwordHash).not.toContain("password-123");

    // Login blocked until confirmed (password proven first).
    await expect(auth.login({ email: "alice@example.com", password: "password-123" })).rejects.toMatchObject({
      status: 403,
      code: "EMAIL_NOT_VERIFIED",
    });
    await expect(auth.login({ email: "alice@example.com", password: "wrong-password" })).rejects.toMatchObject({
      status: 401,
      code: "INVALID_CREDENTIALS",
    });

    // Raw token never at rest; link token verifies exactly once.
    const token = mailer.tokenFrom("alice@example.com", "verify");
    expect(store.getAuthToken(token)).toBeNull();
    const { user } = await auth.verifyEmail({ token });
    expect(user).toMatchObject({
      email: "alice@example.com",
      username: "alice_trades",
      emailVerified: true,
      name: "Alice L",
      firstName: "Alice",
      lastName: "L",
    });
    expect(user.id.startsWith("usr_")).toBe(true);
    // Second click (or mail-scanner prefetch + human click): already
    // verified, not an error. The mailed link lands on /verify-email.
    expect(mailer.lastTo("alice@example.com")?.text).toContain(
      "https://kandl.one/verify-email?token=",
    );
    const again = await auth.verifyEmail({ token });
    expect(again.alreadyVerified).toBe(true);
    expect(again.user.emailVerified).toBe(true);

    const login = await auth.login({ email: "alice@example.com", password: "password-123" });
    expect(isSessionToken(login.token)).toBe(true);
    expect(store.getSessionByTokenHash(login.token)).toBeNull();
    expect(store.getSessionByTokenHash(hashSessionToken(login.token))?.userId).toBe(user.id);
    expect(auth.resolveSession(login.token)?.user.email).toBe("alice@example.com");

    const login2 = await auth.login({ email: "alice@example.com", password: "password-123" });
    expect(login2.token).not.toBe(login.token);
    auth.logout(login2.token);
    expect(auth.resolveSession(login2.token)).toBeNull();
    auth.logout(login2.token); // idempotent
    expect(auth.resolveSession(login.token)).not.toBeNull(); // other session untouched
    store.close();
  });

  it("register/resend/forgot are enumeration-safe; bad input still rejected", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    const auth = new AuthService(store, { mailer, emailVerificationRequired: true });
    await registerAndVerify(auth, mailer, "bob@example.com");
    mailer.messages = [];

    // Existing verified email: identical generic response to a fresh
    // sign-up, account untouched, owner notified by email instead.
    const dup = await auth.register({ email: "BOB@example.com", password: "password-456" });
    const fresh = await auth.register({ email: "new@example.com", password: "password-456" });
    expect(dup).toEqual(fresh);
    expect(mailer.lastTo("bob@example.com")?.subject).toContain("already have a Kandl account");
    await expect(auth.login({ email: "bob@example.com", password: "password-456" })).rejects.toMatchObject({
      code: "INVALID_CREDENTIALS",
    });
    expect((await auth.login({ email: "bob@example.com", password: "password-123" })).user.email).toBe(
      "bob@example.com",
    );

    // Resend/forgot: same response for known, unknown, unverified.
    const resendKnown = await auth.resendConfirmation({ email: "bob@example.com" });
    const resendUnknown = await auth.resendConfirmation({ email: "ghost@example.com" });
    expect(resendKnown).toEqual(resendUnknown);
    const forgotKnown = await auth.forgotPassword({ email: "bob@example.com" });
    const forgotUnknown = await auth.forgotPassword({ email: "ghost@example.com" });
    const forgotUnverified = await auth.forgotPassword({ email: "new@example.com" });
    expect(forgotKnown).toEqual(forgotUnknown);
    expect(forgotKnown).toEqual(forgotUnverified);
    // Anti-spam: reset mail ONLY to the verified address.
    expect(mailer.messages.filter((m) => m.subject.includes("Reset"))).toHaveLength(1);
    expect(mailer.lastTo("new@example.com")?.subject).not.toContain("Reset");
    // Reset mail lands on the dedicated page, with the full link visible
    // in both text and HTML (fallback under the button).
    const resetMail = mailer.lastTo("bob@example.com")!;
    expect(resetMail.text).toContain("https://kandl.one/reset-password?token=");
    expect(resetMail.html).toContain("https://kandl.one/reset-password?token=");
    expect(resetMail.html).toContain("Copy this link into your browser");
    expect(resetMail.text).not.toContain("/chart?reset=");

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

  it("username validation, reserved names, case-insensitive uniqueness, profile set", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    const auth = new AuthService(store, { mailer, emailVerificationRequired: true });

    for (const bad of ["ab", "a".repeat(21), "has space", "dash-name", "admin", "Kandl", "support"]) {
      await expect(
        auth.register({ email: "u@example.com", password: "password-123", username: bad }),
      ).rejects.toMatchObject({ status: 400, code: "INVALID_USERNAME" });
    }
    const carol = await registerAndVerify(auth, mailer, "carol@example.com", "password-123", {
      username: "CarolFX",
    });
    expect(carol.username).toBe("carolfx");
    await expect(
      auth.register({ email: "dave@example.com", password: "password-123", username: "CAROLFX" }),
    ).rejects.toMatchObject({ status: 409, code: "USERNAME_TAKEN" });

    // Existing user without a username can claim one via profile.
    const erin = await registerAndVerify(auth, mailer, "erin@example.com");
    expect(erin.username).toBeNull();
    expect(auth.updateProfile(erin.id, { username: "Erin_1", name: "Erin" })).toMatchObject({
      username: "erin_1",
      name: "Erin",
    });
    expect(() => auth.updateProfile(erin.id, { username: "carolfx" })).toThrowError(
      expect.objectContaining({ code: "USERNAME_TAKEN" }),
    );
    expect(auth.getProfile(erin.id).username).toBe("erin_1");
    store.close();
  });

  it("stale unverified username squat expires; fresh unverified and verified holders block", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    let now = 1_700_000_000_000;
    const auth = new AuthService(store, { mailer, now: () => now });

    // Squatter signs up unverified and never confirms.
    await auth.register({
      email: "squatter@example.com",
      password: "password-123",
      username: "gold_trader",
    });
    // Fresh unverified holder still blocks (confirmation link live).
    await expect(
      auth.register({
        email: "claimer@example.com",
        password: "password-123",
        username: "GOLD_TRADER",
      }),
    ).rejects.toMatchObject({ status: 409, code: "USERNAME_TAKEN" });

    // Past the 24h confirmation window the squat is released and the
    // claim succeeds; the stale account survives without the username.
    now += 24 * 60 * 60 * 1000 + 1;
    await auth.register({
      email: "claimer@example.com",
      password: "password-123",
      username: "gold_trader",
    });
    expect(store.getUserByEmail("claimer@example.com")?.username).toBe("gold_trader");
    expect(store.getUserByEmail("squatter@example.com")?.username).toBeNull();

    // Profile claim releases a stale squat too.
    await auth.register({
      email: "squatter2@example.com",
      password: "password-123",
      username: "silver_fx",
    });
    const heidi = await registerAndVerify(auth, mailer, "heidi@example.com");
    await expect(
      Promise.resolve().then(() => auth.updateProfile(heidi.id, { username: "silver_fx" })),
    ).rejects.toMatchObject({ code: "USERNAME_TAKEN" });
    now += 24 * 60 * 60 * 1000 + 1;
    expect(auth.updateProfile(heidi.id, { username: "silver_fx" }).username).toBe("silver_fx");
    expect(store.getUserByEmail("squatter2@example.com")?.username).toBeNull();

    // Verified holder blocks forever, however old the account is.
    now += 365 * 24 * 60 * 60 * 1000;
    await expect(
      auth.register({
        email: "late@example.com",
        password: "password-123",
        username: "silver_fx",
      }),
    ).rejects.toMatchObject({ status: 409, code: "USERNAME_TAKEN" });
    expect(store.getUserByEmail("heidi@example.com")?.username).toBe("silver_fx");
    store.close();
  });

  it("confirmation and reset tokens expire and are single-use", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    let now = 1_700_000_000_000;
    const auth = new AuthService(store, { mailer, emailVerificationRequired: true, now: () => now });

    await auth.register({ email: "fred@example.com", password: "password-123" });
    const verifyToken = mailer.tokenFrom("fred@example.com", "verify");
    now += 24 * 60 * 60 * 1000 + 1; // past 24h confirm TTL
    await expect(auth.verifyEmail({ token: verifyToken })).rejects.toMatchObject({ code: "INVALID_TOKEN" });

    // Resend issues a fresh token (old one invalidated), then verify.
    await auth.resendConfirmation({ email: "fred@example.com" });
    const freshToken = mailer.tokenFrom("fred@example.com", "verify");
    expect(freshToken).not.toBe(verifyToken);
    await auth.verifyEmail({ token: freshToken });

    await auth.forgotPassword({ email: "fred@example.com" });
    const resetToken = mailer.tokenFrom("fred@example.com", "reset");
    now += 60 * 60 * 1000 + 1; // past 1h reset TTL
    await expect(
      auth.resetPassword({ token: resetToken, newPassword: "password-999" }),
    ).rejects.toMatchObject({ code: "INVALID_TOKEN" });
    store.close();
  });

  it("reset revokes all sessions; change-password revokes other sessions only", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    const auth = new AuthService(store, { mailer, emailVerificationRequired: true });
    const user = await registerAndVerify(auth, mailer, "gina@example.com");
    const s1 = await auth.login({ email: "gina@example.com", password: "password-123" });
    const s2 = await auth.login({ email: "gina@example.com", password: "password-123" });

    await expect(
      auth.changePassword({
        userId: user.id,
        currentSessionToken: s1.token,
        currentPassword: "wrong-password",
        newPassword: "password-456",
      }),
    ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    await auth.changePassword({
      userId: user.id,
      currentSessionToken: s1.token,
      currentPassword: "password-123",
      newPassword: "password-456",
    });
    expect(auth.resolveSession(s1.token)).not.toBeNull(); // current kept
    expect(auth.resolveSession(s2.token)).toBeNull(); // other revoked

    const s3 = await auth.login({ email: "gina@example.com", password: "password-456" });
    await auth.forgotPassword({ email: "gina@example.com" });
    const resetToken = mailer.tokenFrom("gina@example.com", "reset");
    await auth.resetPassword({ token: resetToken, newPassword: "password-789" });
    expect(auth.resolveSession(s1.token)).toBeNull();
    expect(auth.resolveSession(s3.token)).toBeNull();
    await expect(
      auth.resetPassword({ token: resetToken, newPassword: "password-000" }),
    ).rejects.toMatchObject({ code: "INVALID_TOKEN" }); // single-use
    expect((await auth.login({ email: "gina@example.com", password: "password-789" })).user.id).toBe(user.id);
    store.close();
  });

  it("change email parks pending address until new address confirms", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    const auth = new AuthService(store, { mailer, emailVerificationRequired: true });
    const user = await registerAndVerify(auth, mailer, "hank@example.com");
    await registerAndVerify(auth, mailer, "taken@example.com");

    await expect(
      auth.changeEmail({ userId: user.id, newEmail: "hank2@example.com", password: "wrong-password" }),
    ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    await expect(
      auth.changeEmail({ userId: user.id, newEmail: "taken@example.com", password: "password-123" }),
    ).rejects.toMatchObject({ status: 409, code: "EMAIL_UNAVAILABLE" });

    const res = await auth.changeEmail({
      userId: user.id,
      newEmail: "Hank2@Example.com",
      password: "password-123",
    });
    expect(res).toMatchObject({ pendingEmail: "hank2@example.com", confirmationEmailSent: true });
    // Old email still active + login-able; new one not yet.
    expect(auth.getProfile(user.id)).toMatchObject({ email: "hank@example.com", pendingEmail: "hank2@example.com" });
    expect((await auth.login({ email: "hank@example.com", password: "password-123" })).user.id).toBe(user.id);
    await expect(auth.login({ email: "hank2@example.com", password: "password-123" })).rejects.toMatchObject({
      code: "INVALID_CREDENTIALS",
    });

    const { user: updated } = await auth.verifyEmail({ token: mailer.tokenFrom("hank2@example.com", "verify") });
    expect(updated).toMatchObject({ email: "hank2@example.com", pendingEmail: null, emailVerified: true });
    expect((await auth.login({ email: "hank2@example.com", password: "password-123" })).user.id).toBe(user.id);
    store.close();
  });

  it("unconfigured mailer: register is honest, account saved, resend works once configured", async () => {
    const store = new SqliteStore(tmpDir());
    const auth = new AuthService(store, { emailVerificationRequired: true }); // no mailer => not configured
    expect(auth.mailerConfigured).toBe(false);
    const res = await auth.register({ email: "ivan@example.com", password: "password-123" });
    expect(res).toMatchObject({ ok: true, confirmationEmailSent: false, mailerConfigured: false });
    expect(res.message).toContain("could not be sent");
    expect(store.getUserByEmail("ivan@example.com")?.emailVerifiedAt).toBeNull();

    const mailer = new FakeMailer();
    const auth2 = new AuthService(store, { mailer, emailVerificationRequired: true });
    await auth2.resendConfirmation({ email: "ivan@example.com" });
    await auth2.verifyEmail({ token: mailer.tokenFrom("ivan@example.com", "verify") });
    expect((await auth2.login({ email: "ivan@example.com", password: "password-123" })).user.email).toBe(
      "ivan@example.com",
    );
    store.close();
  });

  it("expires sessions and locks out after repeated login failures", async () => {
    const store = new SqliteStore(tmpDir());
    let now = 1_700_000_000_000;
    const mailer = new FakeMailer();
    const auth = new AuthService(store, {
      mailer,
      emailVerificationRequired: true,
      sessionTtlMs: 60_000,
      loginFailureLimit: 3,
      now: () => now,
    });
    await registerAndVerify(auth, mailer, "carol@example.com");
    const reg = await auth.login({ email: "carol@example.com", password: "password-123", ip: "1.2.3.4" });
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

describe("email verification gate OFF (explicit flag)", () => {
  it("register auto-verifies, returns session immediately, sends no mail", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    const auth = new AuthService(store, { mailer, emailVerificationRequired: false });
    expect(auth.emailVerificationRequired).toBe(false);

    const reg = await auth.register({
      email: "demo@kandl.one",
      password: "password-123",
      username: "demo",
    });
    expect(reg).toMatchObject({
      ok: true,
      emailVerificationRequired: false,
      confirmationEmailSent: false,
    });
    if (!("token" in reg)) throw new Error("expected session token");
    expect(isSessionToken(reg.token)).toBe(true);
    expect(reg.user).toMatchObject({ email: "demo@kandl.one", emailVerified: true });
    expect(store.getUserByEmail("demo@kandl.one")?.emailVerifiedAt).not.toBeNull();
    expect(auth.resolveSession(reg.token)?.user.email).toBe("demo@kandl.one");
    expect(mailer.messages).toHaveLength(0);

    // Existing email: plain EMAIL_TAKEN (web routes to login), no mail.
    await expect(
      auth.register({ email: "demo@kandl.one", password: "password-456" }),
    ).rejects.toMatchObject({ status: 409, code: "EMAIL_TAKEN" });
    expect(mailer.messages).toHaveLength(0);

    // Resend is a no-op generic; forgot still works for the verified account.
    const resend = await auth.resendConfirmation({ email: "demo@kandl.one" });
    expect(resend).toMatchObject({ emailVerificationRequired: false, confirmationEmailSent: false });
    expect(mailer.messages).toHaveLength(0);
    await auth.forgotPassword({ email: "demo@kandl.one" });
    expect(mailer.lastTo("demo@kandl.one")?.subject).toContain("Reset");
    store.close();
  });

  it("unverified account from gate-on era auto-verifies on correct-password login", async () => {
    const store = new SqliteStore(tmpDir());
    const mailer = new FakeMailer();
    const gateOn = new AuthService(store, { mailer, emailVerificationRequired: true });
    await gateOn.register({ email: "demo@kandl.one", password: "password-123" });
    expect(store.getUserByEmail("demo@kandl.one")?.emailVerifiedAt).toBeNull();
    await expect(
      gateOn.login({ email: "demo@kandl.one", password: "password-123" }),
    ).rejects.toMatchObject({ status: 403, code: "EMAIL_NOT_VERIFIED" });

    const gateOff = new AuthService(store, { mailer, emailVerificationRequired: false });
    // Wrong password still rejected and does NOT verify.
    await expect(
      gateOff.login({ email: "demo@kandl.one", password: "wrong-password" }),
    ).rejects.toMatchObject({ status: 401, code: "INVALID_CREDENTIALS" });
    expect(store.getUserByEmail("demo@kandl.one")?.emailVerifiedAt).toBeNull();

    const login = await gateOff.login({ email: "demo@kandl.one", password: "password-123" });
    expect(isSessionToken(login.token)).toBe(true);
    expect(login.user.emailVerified).toBe(true);
    expect(store.getUserByEmail("demo@kandl.one")?.emailVerifiedAt).not.toBeNull();
    store.close();
  });

  it("HTTP: health exposes flag, register signs in, unverified login self-heals", async () => {
    const mailer = new FakeMailer();
    const { base, store, stop } = await startServer(
      { emailVerificationRequired: false },
      mailer,
    );
    try {
      const health = (await fetch(`${base}/api/health`).then((r) => r.json())) as {
        mailerConfigured: boolean;
        emailVerificationRequired: boolean;
      };
      expect(health.emailVerificationRequired).toBe(false);

      const regRes = await post(base, "/api/auth/register", {
        email: "new@example.com",
        password: "password-123",
        username: "newfx",
      });
      expect(regRes.status).toBe(201);
      const reg = (await regRes.json()) as {
        token: string;
        emailVerificationRequired: boolean;
        user: { email: string; emailVerified: boolean };
      };
      expect(reg.emailVerificationRequired).toBe(false);
      expect(reg.user).toMatchObject({ email: "new@example.com", emailVerified: true });
      const me = (await fetch(`${base}/api/auth/me`, {
        headers: { Authorization: `Bearer ${reg.token}` },
      }).then((r) => r.json())) as { via: string; emailVerificationRequired: boolean };
      expect(me).toMatchObject({ via: "session", emailVerificationRequired: false });
      expect(mailer.messages).toHaveLength(0);

      // Pre-existing unverified row (registered live under gate-on).
      const gateOn = new AuthService(store, { mailer, emailVerificationRequired: true });
      await gateOn.register({ email: "demo@kandl.one", password: "password-123" });
      expect(store.getUserByEmail("demo@kandl.one")?.emailVerifiedAt).toBeNull();
      const loginRes = await post(base, "/api/auth/login", {
        email: "demo@kandl.one",
        password: "password-123",
      });
      expect(loginRes.status).toBe(200);
      const login = (await loginRes.json()) as {
        token: string;
        emailVerificationRequired: boolean;
        user: { emailVerified: boolean };
      };
      expect(login.emailVerificationRequired).toBe(false);
      expect(login.user.emailVerified).toBe(true);
      expect(store.getUserByEmail("demo@kandl.one")?.emailVerifiedAt).not.toBeNull();
    } finally {
      await stop();
    }
  });
});

describe("store migration", () => {
  it("grandfathers pre-confirmation accounts as verified, new sign-ups stay unverified across restart", async () => {
    const dir = tmpDir();
    // Simulate a pre-existing DB: old users schema, one account.
    const { createRequire } = await import("node:module");
    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
    const raw = new DatabaseSync(path.join(dir, "kandl.sqlite"));
    raw.exec(`CREATE TABLE users (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL, created_at INTEGER NOT NULL)`);
    raw
      .prepare(`INSERT INTO users VALUES (?, ?, ?, ?, ?)`)
      .run("usr_old", "old@example.com", "Old", await hashPassword("password-123"), 1_600_000_000_000);
    raw.close();

    const mailer = new FakeMailer();
    let store = new SqliteStore(dir);
    expect(store.getUserByEmail("old@example.com")?.emailVerifiedAt).toBe(1_600_000_000_000);
    const auth = new AuthService(store, { mailer, emailVerificationRequired: true });
    expect((await auth.login({ email: "old@example.com", password: "password-123" })).user.email).toBe(
      "old@example.com",
    );
    await auth.register({ email: "newbie@example.com", password: "password-123" });
    store.close();

    // Restart must NOT auto-verify the pending sign-up.
    store = new SqliteStore(dir);
    expect(store.getUserByEmail("newbie@example.com")?.emailVerifiedAt).toBeNull();
    expect(store.getUserByEmail("old@example.com")?.emailVerifiedAt).toBe(1_600_000_000_000);
    store.close();
  });
});

describe("hub auth routes", () => {
  it("register/login/me/logout over HTTP; session unlocks gated APIs and WS", async () => {
    // ACCESS_TOKENS configured: anonymous stays locked out of market data,
    // but sign-up itself is public and the session then works everywhere.
    const mailer = new FakeMailer();
    const { base, port, stop } = await startServer(
      { accessTokens: new Map([["owner-secret", "owner"]]) },
      mailer,
    );
    const health = (await fetch(`${base}/api/health`).then((r) => r.json())) as {
      mailerConfigured: boolean;
      emailVerificationRequired: boolean;
    };
    expect(health.mailerConfigured).toBe(true);
    expect(health.emailVerificationRequired).toBe(true);

    expect((await fetch(`${base}/api/plan`)).status).toBe(401);
    expect((await fetch(`${base}/api/candles?symbol=XAUUSD&timeframe=15m`)).status).toBe(401);
    expect((await fetch(`${base}/api/auth/me`)).status).toBe(401);

    const regRes = await post(base, "/api/auth/register", {
      email: "dave@example.com",
      password: "password-123",
      name: "Dave",
      username: "davefx",
    });
    expect(regRes.status).toBe(201);
    const reg = (await regRes.json()) as Record<string, unknown>;
    // No session until the confirmation link is clicked.
    expect(reg).toMatchObject({ ok: true, emailVerificationRequired: true, confirmationEmailSent: true });
    expect(reg.token).toBeUndefined();

    // Duplicate register: same generic 201, no enumeration.
    const dup = await post(base, "/api/auth/register", { email: "dave@example.com", password: "password-999" });
    expect(dup.status).toBe(201);
    expect(await dup.json()).toEqual(reg);

    // Login blocked pre-verification, then verify via mailed link.
    const earlyLogin = await post(base, "/api/auth/login", { email: "dave@example.com", password: "password-123" });
    expect(earlyLogin.status).toBe(403);
    expect(((await earlyLogin.json()) as { code: string }).code).toBe("EMAIL_NOT_VERIFIED");
    const verifyRes = await post(base, "/api/auth/verify-email", {
      token: mailer.tokenFrom("dave@example.com", "verify"),
    });
    expect(verifyRes.status).toBe(200);
    const verified = (await verifyRes.json()) as { user: { id: string; email: string; username: string } };
    expect(verified.user).toMatchObject({ email: "dave@example.com", username: "davefx" });
    const regUserId = verified.user.id;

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

    const profile = (await fetch(`${base}/api/auth/profile`, { headers: authHeaders }).then((r) =>
      r.json(),
    )) as { user: { username: string } };
    expect(profile.user.username).toBe("davefx");
    const patched = (await fetch(`${base}/api/auth/profile`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ name: "Dave FX" }),
    }).then((r) => r.json())) as { user: { name: string } };
    expect(patched.user.name).toBe("Dave FX");
    // Owner token has no account profile.
    expect(
      (await fetch(`${base}/api/auth/profile`, { headers: { Authorization: "Bearer owner-secret" } })).status,
    ).toBe(401);

    const plan = (await fetch(`${base}/api/plan`, { headers: authHeaders }).then((r) => r.json())) as {
      userId: string;
    };
    expect(plan.userId).toBe(regUserId);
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
