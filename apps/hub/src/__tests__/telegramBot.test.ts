import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { HubConfig } from "../config.ts";
import { AlertEngine } from "../services/alertEngine.ts";
import {
  matchesExpectedHandle,
  normalizeTelegramHandle,
  TelegramBotService,
  type TelegramTransport,
} from "../services/telegramBot.ts";
import { SqliteStore } from "../store/sqliteStore.ts";

function makeTempConfig(dir: string, overrides?: Partial<HubConfig>): HubConfig {
  return {
    brandName: "Kandl",
    port: 0,
    host: "127.0.0.1",
    bridgeHost: "127.0.0.1",
    bridgePort: 0,
    bridgeToken: "test-bridge",
    feedMode: "ctrader",
    candleSessionAlignment: "ny_close",
    ctrader: {
      env: "demo",
      clientId: "",
      clientSecret: "",
      accessToken: "",
      refreshToken: "",
    },
    simFallback: false,
    symbols: ["XAUUSD"],
    binanceCryptoEnabled: false,
    cryptoSymbols: [],
    dataDir: dir,
    webDistDir: path.join(dir, "dist"),
    bridgeFileDir: dir,
    bridgeTransport: "file",
    remoteHubUrl: "",
    allowedOrigins: [],
    accessTokens: new Map(),
    allowOpenAccess: false,
    fanoutCoalesceMs: 0,
    telegramBotToken: "123456:TEST_TOKEN",
    telegramBotUsername: "kandlchartsbot",
    telegramChatId: "999999",
    telegramCooldownSec: 5,
    telegramPollEnabled: false,
    adminUsers: new Set(["thomas", "owner"]),
    defaultPlanTier: "free",
    userTiers: { thomas: "premium", alice: "pro", bob: "free" },
    maxActiveTabsPerUser: 3,
    ...overrides,
  };
}

describe("TelegramBotService — verified linking, per-user isolation & broadcasts", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it("validates Telegram @usernames and numeric user IDs", () => {
    expect(normalizeTelegramHandle("@Trader_Alex")).toBe("trader_alex");
    expect(normalizeTelegramHandle("7959300177")).toBe("7959300177");
    expect(normalizeTelegramHandle("")).toBe("");
    expect(() => normalizeTelegramHandle("ab")).toThrow();
    expect(() => normalizeTelegramHandle("bad handle!")).toThrow();

    expect(matchesExpectedHandle("trader_alex", { id: 1001, username: "Trader_Alex" })).toBe(true);
    expect(matchesExpectedHandle("trader_alex", { id: 1001, username: "other_user" })).toBe(false);
    expect(matchesExpectedHandle("7959300177", { id: 7959300177, username: "anything" })).toBe(true);
    expect(matchesExpectedHandle("7959300177", { id: 1111111111, username: "anything" })).toBe(false);
  });

  it("rejects mismatched username/ID during verification and links only exact owner", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-tg-"));
    dirs.push(dir);
    const store = new SqliteStore(dir);
    const sent: Array<{ chat_id: string; text: string }> = [];
    const transport: TelegramTransport = async (method, payload) => {
      if (method === "sendMessage" && payload) {
        sent.push({ chat_id: String(payload.chat_id), text: String(payload.text) });
      }
      return { ok: true, status: 200, result: {} };
    };

    const bot = new TelegramBotService(store, makeTempConfig(dir), { transport });
    const challenge = bot.createLinkChallenge("alice", "@alice_fx");
    expect(challenge.deepLink).toBe(`https://t.me/kandlchartsbot?start=verify_${challenge.code}`);

    // Imposter tries to claim Alice's code
    await bot.processUpdate({
      update_id: 1,
      message: {
        message_id: 1,
        text: `/start verify_${challenge.code}`,
        chat: { id: 22222, type: "private" },
        from: { id: 22222, username: "imposter", first_name: "Mallory" },
      },
    });
    expect(store.getTelegramLink("alice")).toBeNull();
    expect(sent[sent.length - 1]?.text).toContain("Verification rejected");

    // Real Alice verifies with matching username
    await bot.processUpdate({
      update_id: 2,
      message: {
        message_id: 2,
        text: `/start verify_${challenge.code}`,
        chat: { id: 11111, type: "private" },
        from: { id: 11111, username: "Alice_FX", first_name: "Alice" },
      },
    });
    const link = store.getTelegramLink("alice");
    expect(link).not.toBeNull();
    expect(link?.chatId).toBe("11111");
    expect(link?.verified).toBe(true);
    expect(sent[sent.length - 1]?.text).toContain("Verified & Connected");
    store.close();
  });

  it("delivers alerts strictly to the alert owner's verified chat (zero cross-user spam)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-tg-iso-"));
    dirs.push(dir);
    const store = new SqliteStore(dir);
    const sent: Array<{ chat_id: string; text: string }> = [];
    const transport: TelegramTransport = async (method, payload) => {
      if (method === "sendMessage" && payload) {
        sent.push({ chat_id: String(payload.chat_id), text: String(payload.text) });
      }
      return { ok: true, status: 200, result: {} };
    };

    const cfg = makeTempConfig(dir);
    const bot = new TelegramBotService(store, cfg, { transport });
    const engine = new AlertEngine(store, cfg, bot);

    // Link Alice only; Bob has NOT verified Telegram
    store.upsertVerifiedTelegramLink({
      userId: "alice",
      chatId: "11111",
      tgUsername: "alice_fx",
      tgFirstName: "Alice",
      expectedHandle: "alice_fx",
    });

    store.createAlert({
      id: "a1",
      userId: "alice",
      symbol: "XAUUSD",
      condition: "above",
      targetPrice: 3000,
      note: "Alice_breakout <test>",
      enabled: true,
      oneShot: true,
    });
    store.createAlert({
      id: "b1",
      userId: "bob",
      symbol: "XAUUSD",
      condition: "above",
      targetPrice: 3000,
      note: "Bob_alert_should_not_spam_owner_or_alice",
      enabled: true,
      oneShot: true,
    });

    engine.evaluateTick({ symbol: "XAUUSD", bid: 2999, ask: 2999, timestamp: 1_700_000_000_000 });
    engine.evaluateTick({ symbol: "XAUUSD", bid: 3001, ask: 3001, timestamp: 1_700_000_001_000 });
    await new Promise((r) => setTimeout(r, 20));

    // Only Alice's verified chat_id received a message — Bob's alert NEVER went to Alice or owner fallback (999999)
    expect(sent).toHaveLength(1);
    expect(sent[0]?.chat_id).toBe("11111");
    expect(sent[0]?.text).toContain("Alice_breakout &lt;test&gt;");
    store.close();
  });

  it("supports owner broadcasts with dryRun preview, tier filtering, opt-out respect, and 403 auto-deactivation", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-tg-bc-"));
    dirs.push(dir);
    const store = new SqliteStore(dir);
    const sent: Array<{ chat_id: string; text: string }> = [];
    const transport: TelegramTransport = async (method, payload) => {
      if (method === "sendMessage" && payload) {
        const cid = String(payload.chat_id);
        if (cid === "33333") {
          return { ok: false, status: 403, description: "Forbidden: bot was blocked by the user" };
        }
        sent.push({ chat_id: cid, text: String(payload.text) });
      }
      return { ok: true, status: 200, result: {} };
    };

    const cfg = makeTempConfig(dir);
    const bot = new TelegramBotService(store, cfg, { transport });

    store.upsertVerifiedTelegramLink({
      userId: "alice",
      chatId: "11111",
      tgUsername: "alice_fx",
      tgFirstName: "Alice",
      expectedHandle: "alice_fx",
    });
    store.upsertVerifiedTelegramLink({
      userId: "bob",
      chatId: "22222",
      tgUsername: "bob_fx",
      tgFirstName: "Bob",
      expectedHandle: "bob_fx",
    });
    store.upsertTelegramBotUser({
      chatId: "33333",
      tgUsername: "blocked_user",
      tgFirstName: "Blocked",
    });

    // Bob opts out of promos
    store.setTelegramBotUserBroadcastOptIn("22222", false);

    // Dry-run preview for "all" should count Alice (11111) + Blocked (33333) = 2 (Bob opted out)
    const preview = await bot.sendBroadcast({
      senderUserId: "thomas",
      message: "50% off Kandl Pro this week!",
      targetTier: "all",
      dryRun: true,
    });
    expect(preview.ok).toBe(true);
    expect(preview.totalTargets).toBe(2);
    expect(sent).toHaveLength(0);

    // Real broadcast sends to Alice, fails with 403 on 33333 and soft-deactivates 33333
    const res = await bot.sendBroadcast({
      senderUserId: "thomas",
      message: "50% off Kandl Pro this week!",
      targetTier: "all",
      dryRun: false,
      delayMs: 0,
    });
    expect(res.ok).toBe(true);
    expect(res.sentCount).toBe(1);
    expect(res.failedCount).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.chat_id).toBe("11111");
    expect(store.listTelegramBroadcasts(10)).toHaveLength(1);

    // Next preview should only have 1 target because 33333 was auto-deactivated on 403
    const after = await bot.sendBroadcast({
      senderUserId: "thomas",
      message: "Follow-up",
      targetTier: "all",
      dryRun: true,
    });
    expect(after.totalTargets).toBe(1);

    // Tier-filtered broadcast for "pro" targets Alice (1) and not "free" (0)
    const proPreview = await bot.sendBroadcast({
      senderUserId: "thomas",
      message: "Pro feature drop",
      targetTier: "pro",
      dryRun: true,
    });
    expect(proPreview.totalTargets).toBe(1);
    store.close();
  });

  it("persists pendingChallenge in getUserStatus, invalidates prior codes, and clears after verification", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-tg-status-"));
    dirs.push(dir);
    const store = new SqliteStore(dir);
    const transport: TelegramTransport = async () => ({ ok: true, status: 200, result: {} });
    const bot = new TelegramBotService(store, makeTempConfig(dir), { transport });

    const before = bot.getUserStatus("alice");
    expect(before.userId).toBe("alice");
    expect(before.verified).toBe(false);
    expect(before.pendingChallenge).toBeNull();

    const first = bot.createLinkChallenge("alice", "@alice_fx");
    const afterFirst = bot.getUserStatus("alice");
    expect(afterFirst.pendingChallenge?.code).toBe(first.code);
    expect(afterFirst.pendingChallenge?.expectedHandle).toBe("alice_fx");

    // Creating a second code replaces/invalidates the first
    const second = bot.createLinkChallenge("alice", "7959300177");
    const afterSecond = bot.getUserStatus("alice");
    expect(afterSecond.pendingChallenge?.code).toBe(second.code);
    expect(afterSecond.pendingChallenge?.expectedHandle).toBe("7959300177");

    // First code is no longer valid
    await bot.processUpdate({
      update_id: 10,
      message: {
        message_id: 10,
        text: `/verify ${first.code}`,
        chat: { id: 7959300177, type: "private" },
        from: { id: 7959300177, username: "alice_fx", first_name: "Alice" },
      },
    });
    expect(bot.getUserStatus("alice").verified).toBe(false);

    // Second code succeeds and clears pendingChallenge
    await bot.processUpdate({
      update_id: 11,
      message: {
        message_id: 11,
        text: `/verify ${second.code}`,
        chat: { id: 7959300177, type: "private" },
        from: { id: 7959300177, username: "alice_fx", first_name: "Alice" },
      },
    });
    const verifiedStatus = bot.getUserStatus("alice");
    expect(verifiedStatus.verified).toBe(true);
    expect(verifiedStatus.verifiedAt).not.toBeNull();
    expect(verifiedStatus.pendingChallenge).toBeNull();
    expect(verifiedStatus.tgChatId).toBe("7959300177");
    expect(verifiedStatus.alertsEnabled).toBe(true);
    expect(verifiedStatus.broadcastOptIn).toBe(true);

    // Per-user preferences persist cleanly
    store.updateTelegramLinkPrefs("alice", { alertsEnabled: false, broadcastOptIn: false });
    const mutedStatus = bot.getUserStatus("alice");
    expect(mutedStatus.alertsEnabled).toBe(false);
    expect(mutedStatus.broadcastOptIn).toBe(false);
    store.close();
  });
});
