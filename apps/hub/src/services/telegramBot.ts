import crypto from "node:crypto";
import type { HubConfig } from "../config.ts";
import type { PlanTier } from "./entitlements.ts";
import { InviteService } from "./invites.ts";
import type {
  SqliteStore,
  TelegramBroadcastRecord,
  TelegramLinkRecord,
} from "../store/sqliteStore.ts";

export type BroadcastTargetTier = "all" | PlanTier;

export interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    text?: string;
    chat: { id: number; type?: string };
    from?: {
      id: number;
      username?: string;
      first_name?: string;
      is_bot?: boolean;
    };
  };
}

export interface TelegramSendResult {
  ok: boolean;
  status?: number;
  error?: string;
  blocked?: boolean;
}

export interface TelegramLinkChallenge {
  code: string;
  deepLink: string;
  botUsername: string;
  expectedHandle: string;
  expiresAt: number;
}

export interface BroadcastResult {
  ok: boolean;
  dryRun?: boolean;
  id?: string;
  targetTier: BroadcastTargetTier;
  totalTargets: number;
  sentCount: number;
  failedCount: number;
  error?: string;
}

export type TelegramTransport = (
  method: string,
  payload?: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<{ ok: boolean; status: number; result?: unknown; description?: string }>;

const LINK_CODE_TTL_MS = 15 * 60 * 1000;
const USERNAME_RE = /^[a-zA-Z0-9_]{5,32}$/;
const NUMERIC_ID_RE = /^\d{5,20}$/;

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Normalize and validate an optional Telegram @username or numeric user ID.
 * Returns normalized string (without `@`, lowercased for usernames) or throws on invalid input.
 */
export function normalizeTelegramHandle(raw?: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  if (NUMERIC_ID_RE.test(trimmed)) return trimmed;
  const noAt = trimmed.replace(/^@/, "");
  if (USERNAME_RE.test(noAt)) return noAt.toLowerCase();
  throw new Error(
    "Enter a valid Telegram @username (5–32 letters/numbers/underscores) or numeric Telegram user ID.",
  );
}

/** Verify whether a Telegram sender matches the user-declared handle or ID. */
export function matchesExpectedHandle(
  expectedHandle: string,
  from: { id: number; username?: string },
): boolean {
  if (!expectedHandle) return true;
  if (NUMERIC_ID_RE.test(expectedHandle)) {
    return String(from.id) === expectedHandle;
  }
  const actual = (from.username || "").trim().toLowerCase().replace(/^@/, "");
  return actual.length > 0 && actual === expectedHandle.toLowerCase();
}

export class TelegramBotService {
  private botUsername: string;
  private readonly transport: TelegramTransport;
  private readonly resolveUserTier: (userId: string) => PlanTier;
  private pollAbort: AbortController | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private polling = false;
  private lastUpdateId = 0;

  constructor(
    private readonly store: SqliteStore,
    private readonly config: HubConfig,
    opts?: {
      transport?: TelegramTransport;
      resolveUserTier?: (userId: string) => PlanTier;
    },
  ) {
    this.botUsername = config.telegramBotUsername || "kandlchartsbot";
    this.resolveUserTier = opts?.resolveUserTier ?? ((userId) => config.userTiers?.[userId] ?? config.defaultPlanTier ?? "free");
    this.transport =
      opts?.transport ??
      (async (method, payload, signal) => {
        if (!this.config.telegramBotToken) {
          return { ok: false, status: 0, description: "TELEGRAM_BOT_TOKEN not configured" };
        }
        const res = await fetch(
          `https://api.telegram.org/bot${this.config.telegramBotToken}/${method}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload ?? {}),
            signal,
          },
        );
        const data = (await res.json().catch(() => null)) as
          | { ok?: boolean; result?: unknown; description?: string }
          | null;
        return {
          ok: res.ok && Boolean(data?.ok),
          status: res.status,
          result: data?.result,
          description: data?.description || `Telegram HTTP ${res.status}`,
        };
      });
  }

  getBotUsername(): string {
    return this.botUsername;
  }

  isConfigured(): boolean {
    return Boolean(this.config.telegramBotToken);
  }

  isAdminUser(userId: string): boolean {
    return this.config.adminUsers.has(userId);
  }

  /**
   * Resolve the ONLY chat_id allowed to receive alerts for `userId`.
   * Never delivers a user's alerts to another user's chat.
   */
  resolveAlertChatId(userId: string): { chatId: string | null; reason?: string } {
    const link = this.store.getTelegramLink(userId);
    if (link && link.verified && link.isActive) {
      if (!link.alertsEnabled) {
        return { chatId: null, reason: "Telegram alerts are paused (/unmute in @kandlchartsbot or re-enable in Alerts)." };
      }
      return { chatId: link.chatId };
    }
    // Owner-only fallback to env TELEGRAM_CHAT_ID before owner runs /start verification
    if (this.isAdminUser(userId) && this.config.telegramChatId) {
      return { chatId: this.config.telegramChatId };
    }
    return {
      chatId: null,
      reason: `Connect & verify your Telegram account with @${this.botUsername} first.`,
    };
  }

  getUserStatus(userId: string) {
    const link = this.store.getTelegramLink(userId);
    const isAdmin = this.isAdminUser(userId);
    const hasOwnerEnvFallback = !link && isAdmin && Boolean(this.config.telegramChatId);
    const subscriberStats = isAdmin ? this.getSubscriberStats() : undefined;
    const activeCode = this.store.getActiveTelegramLinkCode(userId);
    const pendingChallenge: TelegramLinkChallenge | null = activeCode
      ? {
          code: activeCode.code,
          deepLink: `https://t.me/${this.botUsername}?start=verify_${activeCode.code}`,
          botUsername: this.botUsername,
          expectedHandle: activeCode.expectedHandle,
          expiresAt: activeCode.expiresAt,
        }
      : null;
    return {
      userId,
      botConfigured: this.isConfigured(),
      botUsername: this.botUsername,
      linked: Boolean((link && link.verified && link.isActive) || hasOwnerEnvFallback),
      verified: Boolean(link && link.verified && link.isActive),
      verifiedAt: link?.verifiedAt ?? null,
      usingOwnerFallback: hasOwnerEnvFallback,
      tgUsername: link?.tgUsername || "",
      tgFirstName: link?.tgFirstName || "",
      tgChatId: link?.chatId || (hasOwnerEnvFallback ? this.config.telegramChatId : ""),
      expectedHandle: link?.expectedHandle || "",
      alertsEnabled: link ? link.alertsEnabled : hasOwnerEnvFallback,
      broadcastOptIn: link ? link.broadcastOptIn : true,
      pendingChallenge,
      isAdmin,
      subscriberStats,
    };
  }

  getSubscriberStats(): {
    totalReachable: number;
    verifiedLinked: number;
    byTier: Record<PlanTier, number>;
  } {
    const links = this.store.listActiveVerifiedTelegramLinks();
    const botUsers = this.store.listActiveBroadcastBotUsers();
    const byTier: Record<PlanTier, number> = { free: 0, pro: 0, premium: 0 };
    const reachableChats = new Set<string>();

    for (const l of links) {
      const tier = this.resolveUserTier(l.userId);
      if (l.broadcastOptIn) {
        byTier[tier] += 1;
        reachableChats.add(l.chatId);
      }
    }
    for (const u of botUsers) {
      if (u.broadcastOptIn) reachableChats.add(u.chatId);
    }
    return {
      totalReachable: reachableChats.size,
      verifiedLinked: links.length,
      byTier,
    };
  }

  createLinkChallenge(userId: string, rawHandle?: string): TelegramLinkChallenge {
    const expectedHandle = normalizeTelegramHandle(rawHandle);
    const code = crypto.randomBytes(6).toString("hex").toUpperCase();
    const now = Date.now();
    const expiresAt = now + LINK_CODE_TTL_MS;
    this.store.expireUnusedTelegramLinkCodes(userId);
    this.store.createTelegramLinkCode({
      code,
      userId,
      expectedHandle,
      expiresAt,
      createdAt: now,
    });
    return {
      code,
      deepLink: `https://t.me/${this.botUsername}?start=verify_${code}`,
      botUsername: this.botUsername,
      expectedHandle,
      expiresAt,
    };
  }

  async sendMessage(chatId: string, htmlText: string): Promise<TelegramSendResult> {
    if (!this.isConfigured()) {
      return { ok: false, error: "TELEGRAM_BOT_TOKEN is not configured" };
    }
    try {
      const res = await this.transport("sendMessage", {
        chat_id: chatId,
        text: htmlText,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      });
      if (!res.ok) {
        const blocked = res.status === 403;
        if (blocked) {
          this.store.softDeactivateTelegramChat(chatId);
        }
        return {
          ok: false,
          status: res.status,
          error: res.description || `Telegram HTTP ${res.status}`,
          blocked,
        };
      }
      return { ok: true, status: res.status };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Owner notification (e.g. new access request). Delivers ONLY to the
   * owner's chat: env TELEGRAM_CHAT_ID, else a verified link belonging
   * to an ADMIN_USERS identity. Never broadcasts.
   */
  async notifyOwner(htmlText: string): Promise<TelegramSendResult> {
    if (!this.isConfigured()) {
      return { ok: false, error: "TELEGRAM_BOT_TOKEN is not configured" };
    }
    let chatId = this.config.telegramChatId;
    if (!chatId) {
      for (const adminId of this.config.adminUsers) {
        const link = this.store.getTelegramLink(adminId);
        if (link && link.verified && link.isActive) {
          chatId = link.chatId;
          break;
        }
      }
    }
    if (!chatId) return { ok: false, error: "Owner Telegram chat not configured" };
    return this.sendMessage(chatId, htmlText);
  }

  async sendAlertToUser(userId: string, htmlText: string): Promise<TelegramSendResult> {
    const resolved = this.resolveAlertChatId(userId);
    if (!resolved.chatId) {
      return { ok: false, error: resolved.reason || "Telegram not linked for this user" };
    }
    return this.sendMessage(resolved.chatId, htmlText);
  }

  async sendTestAlert(userId: string, customMessage?: string): Promise<TelegramSendResult> {
    const html =
      customMessage
        ? escapeHtml(customMessage)
        : `✅ <b>${escapeHtml(this.config.brandName)} Alerts Verified</b>\nYour personal alert stream for account <code>${escapeHtml(userId)}</code> is connected strictly to this chat.`;
    return this.sendAlertToUser(userId, html);
  }

  /**
   * Owner-only announcement/promo broadcast with optional dry-run preview & tier filter.
   * Deduplicates chat_ids, respects opt-outs, and rate-limits delivery (~25 msg/s).
   */
  async sendBroadcast(opts: {
    senderUserId: string;
    message: string;
    targetTier?: BroadcastTargetTier;
    dryRun?: boolean;
    delayMs?: number;
  }): Promise<BroadcastResult> {
    const targetTier: BroadcastTargetTier = opts.targetTier ?? "all";
    const text = opts.message.trim();
    if (!text) {
      return { ok: false, targetTier, totalTargets: 0, sentCount: 0, failedCount: 0, error: "Broadcast message cannot be empty." };
    }
    if (text.length > 3500) {
      return { ok: false, targetTier, totalTargets: 0, sentCount: 0, failedCount: 0, error: "Broadcast message exceeds 3,500 character limit." };
    }

    const targets = this.collectBroadcastTargets(targetTier);
    if (opts.dryRun) {
      return {
        ok: true,
        dryRun: true,
        targetTier,
        totalTargets: targets.length,
        sentCount: 0,
        failedCount: 0,
      };
    }

    const formatted =
      `📢 <b>${escapeHtml(this.config.brandName)} Announcement</b>\n\n` +
      `${escapeHtml(text)}\n\n` +
      `<i>Manage notifications anytime with /promo off or /stop</i>`;

    let sentCount = 0;
    let failedCount = 0;
    const delayMs = opts.delayMs ?? 40;

    for (let i = 0; i < targets.length; i++) {
      const chatId = targets[i]!;
      const res = await this.sendMessage(chatId, formatted);
      if (res.ok) sentCount += 1;
      else failedCount += 1;
      if (delayMs > 0 && i + 1 < targets.length) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }

    const rec: TelegramBroadcastRecord = {
      id: crypto.randomUUID(),
      senderUserId: opts.senderUserId,
      targetTier,
      message: text,
      totalTargets: targets.length,
      sentCount,
      failedCount,
      createdAt: Date.now(),
    };
    this.store.recordTelegramBroadcast(rec);

    return {
      ok: true,
      id: rec.id,
      targetTier,
      totalTargets: targets.length,
      sentCount,
      failedCount,
    };
  }

  private collectBroadcastTargets(targetTier: BroadcastTargetTier): string[] {
    const chatIds = new Set<string>();
    const links = this.store.listActiveVerifiedTelegramLinks();

    if (targetTier === "all") {
      for (const l of links) {
        if (l.broadcastOptIn) chatIds.add(l.chatId);
      }
      for (const u of this.store.listActiveBroadcastBotUsers()) {
        if (u.broadcastOptIn) chatIds.add(u.chatId);
      }
    } else {
      for (const l of links) {
        if (!l.broadcastOptIn) continue;
        if (this.resolveUserTier(l.userId) === targetTier) {
          chatIds.add(l.chatId);
        }
      }
    }
    return [...chatIds];
  }

  /** Process one incoming Telegram update (used by long-poller and unit tests). */
  async processUpdate(update: TelegramUpdate): Promise<void> {
    const msg = update.message;
    if (!msg || !msg.from || msg.from.is_bot) return;
    // Security: only accept direct private DMs for verification/commands (prevent group spam/leaks)
    if (msg.chat.type && msg.chat.type !== "private") return;

    const chatId = String(msg.chat.id);
    const from = msg.from;
    const text = (msg.text || "").trim();
    if (!text) return;

    const tgUsername = (from.username || "").trim().replace(/^@/, "");
    const tgFirstName = (from.first_name || "").trim();

    // Always register active private DM user on /start so owner broadcasts can reach opt-in users
    if (text.startsWith("/start")) {
      this.store.upsertTelegramBotUser({ chatId, tgUsername, tgFirstName });
      const arg = text.slice("/start".length).trim();
      if (arg.startsWith("verify_")) {
        const code = arg.slice("verify_".length).trim().toUpperCase();
        await this.handleVerifyCode(chatId, from, code);
        return;
      }
      const existing = this.store.getTelegramLinkByChatId(chatId);
      const idInfo = tgUsername
        ? `@${escapeHtml(tgUsername)} (ID: <code>${chatId}</code>)`
        : `ID: <code>${chatId}</code>`;
      const reply = existing
        ? `👋 Welcome back to <b>${escapeHtml(this.config.brandName)} Charts</b>!\n\n` +
          `Your Telegram (${idInfo}) is verified and linked to account <code>${escapeHtml(existing.userId)}</code>.\n` +
          `Alerts: <b>${existing.alertsEnabled ? "ON" : "PAUSED"}</b> · Announcements: <b>${existing.broadcastOptIn ? "ON" : "OFF"}</b>\n\n` +
          `Commands: /status · /mute · /unmute · /promo off · /stop`
        : `👋 Welcome to <b>${escapeHtml(this.config.brandName)} Charts Bot</b>!\n\n` +
          `Your Telegram identity: ${idInfo}\n\n` +
          `To receive private 24/7 price & drawing alerts:\n` +
          `1. Open Kandl Charts → <b>Alerts</b> panel\n` +
          `2. Enter <code>${tgUsername ? `@${escapeHtml(tgUsername)}` : chatId}</code> and click <b>Connect @${escapeHtml(this.botUsername)}</b>\n` +
          `3. Tap the verification link (or send <code>/verify CODE</code> here)\n\n` +
          `Alerts are strictly private to your verified chat. Use /stop anytime to unsubscribe.`;
      await this.sendMessage(chatId, reply);
      return;
    }

    if (text.startsWith("/verify")) {
      const code = text.slice("/verify".length).trim().toUpperCase();
      if (!code) {
        await this.sendMessage(chatId, "Usage: <code>/verify YOUR_CODE</code> (generate a code in Kandl Charts → Alerts).");
        return;
      }
      await this.handleVerifyCode(chatId, from, code);
      return;
    }

    if (text === "/status") {
      const existing = this.store.getTelegramLinkByChatId(chatId);
      if (!existing) {
        await this.sendMessage(
          chatId,
          `ℹ️ Not linked to a Kandl Charts account yet.\nYour Telegram ID: <code>${chatId}</code>${tgUsername ? ` · @${escapeHtml(tgUsername)}` : ""}`,
        );
        return;
      }
      await this.sendMessage(
        chatId,
        `✅ Linked account: <code>${escapeHtml(existing.userId)}</code>\n` +
          `Alerts: <b>${existing.alertsEnabled ? "ON" : "PAUSED"}</b>\n` +
          `Announcements: <b>${existing.broadcastOptIn ? "ON" : "OFF"}</b>\n` +
          `Telegram ID: <code>${chatId}</code>`,
      );
      return;
    }

    if (text === "/mute") {
      const existing = this.store.getTelegramLinkByChatId(chatId);
      if (existing) this.store.updateTelegramLinkPrefs(existing.userId, { alertsEnabled: false });
      await this.sendMessage(chatId, "🔕 Price alerts paused. Send /unmute anytime to resume.");
      return;
    }

    if (text === "/unmute") {
      const existing = this.store.getTelegramLinkByChatId(chatId);
      if (existing) this.store.updateTelegramLinkPrefs(existing.userId, { alertsEnabled: true });
      await this.sendMessage(chatId, "🔔 Price alerts resumed.");
      return;
    }

    if (text === "/promo off" || text === "/unsubscribe") {
      this.store.setTelegramBotUserBroadcastOptIn(chatId, false);
      await this.sendMessage(chatId, "✅ Announcements & promos muted. Your private chart alerts remain unchanged.");
      return;
    }

    if (text === "/promo on") {
      this.store.setTelegramBotUserBroadcastOptIn(chatId, true);
      await this.sendMessage(chatId, "✅ Announcements & promos re-enabled.");
      return;
    }

    if (text === "/stop") {
      this.store.softDeactivateTelegramChat(chatId);
      await this.sendMessage(chatId, "🛑 Unlinked & unsubscribed from all alerts and announcements. Send /start anytime to reconnect.");
      return;
    }

    // Owner-only Telegram commands from configured TELEGRAM_CHAT_ID
    const isOwnerChat = Boolean(this.config.telegramChatId && chatId === this.config.telegramChatId);

    // Club invite generation (owner chat only): /invite [email], /allow <email>, /invites
    if (isOwnerChat && (text === "/invite" || text.startsWith("/invite "))) {
      const arg = text.slice("/invite".length).trim().toLowerCase();
      const email = arg || null;
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        await this.sendMessage(chatId, "Usage: <code>/invite</code> or <code>/invite member@email.com</code>");
        return;
      }
      const created = new InviteService(this.store, this.config.appBaseUrl).createInvite({
        email,
        createdBy: "telegram-owner",
      });
      const expiry = new Date(created.expiresAt).toISOString().slice(0, 10);
      await this.sendMessage(
        chatId,
        `🎟️ One-time club invite${email ? ` for <code>${escapeHtml(email)}</code>` : ""} (expires ${expiry}):\n${created.link}`,
      );
      return;
    }

    if (isOwnerChat && text.startsWith("/allow ")) {
      const email = text.slice("/allow ".length).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        await this.sendMessage(chatId, "Usage: <code>/allow member@email.com</code>");
        return;
      }
      new InviteService(this.store, this.config.appBaseUrl).addAllowlist(email, "", "telegram-owner");
      await this.sendMessage(
        chatId,
        `✅ <code>${escapeHtml(email)}</code> can now sign up directly at kandl.one — no invite link needed.`,
      );
      return;
    }

    if (isOwnerChat && text === "/invites") {
      const svc = new InviteService(this.store, this.config.appBaseUrl);
      const c = svc.counts();
      const recent = svc
        .listInvites(5)
        .map(
          (i) =>
            `• ${i.status}${i.email ? ` · ${escapeHtml(i.email)}` : ""} · by ${escapeHtml(i.createdBy)} · ${new Date(i.createdAt).toISOString().slice(0, 10)}`,
        )
        .join("\n");
      await this.sendMessage(
        chatId,
        `🎟️ Invites — active ${c.active} · used ${c.used} · revoked ${c.revoked} · expired ${c.expired} · allowlisted emails ${c.allowlisted}` +
          (recent ? `\nRecent:\n${recent}` : ""),
      );
      return;
    }
    if (isOwnerChat && text.startsWith("/broadcast_preview")) {
      const body = text.slice("/broadcast_preview".length).trim();
      const res = await this.sendBroadcast({
        senderUserId: "telegram-owner",
        message: body || "(preview)",
        targetTier: "all",
        dryRun: true,
      });
      await this.sendMessage(
        chatId,
        `📊 Broadcast preview: <b>${res.totalTargets}</b> opted-in subscriber(s) would receive this message.\nSend <code>/broadcast your message</code> to deliver.`,
      );
      return;
    }

    if (isOwnerChat && text.startsWith("/broadcast ")) {
      const body = text.slice("/broadcast ".length).trim();
      const res = await this.sendBroadcast({
        senderUserId: "telegram-owner",
        message: body,
        targetTier: "all",
        dryRun: false,
      });
      await this.sendMessage(
        chatId,
        res.ok
          ? `✅ Broadcast complete.\nTargets: <b>${res.totalTargets}</b> · Sent: <b>${res.sentCount}</b> · Failed: <b>${res.failedCount}</b>`
          : `❌ Broadcast failed: ${escapeHtml(res.error || "Unknown error")}`,
      );
      return;
    }
  }

  private async handleVerifyCode(
    chatId: string,
    from: { id: number; username?: string; first_name?: string },
    code: string,
  ): Promise<TelegramLinkRecord | null> {
    const rec = this.store.getTelegramLinkCode(code);
    if (!rec) {
      await this.sendMessage(chatId, "❌ Invalid verification code. Please generate a fresh link inside Kandl Charts → Alerts.");
      return null;
    }
    if (rec.usedAt != null) {
      await this.sendMessage(chatId, "❌ This verification code was already used. Generate a new code in Kandl Charts if needed.");
      return null;
    }
    if (Date.now() > rec.expiresAt) {
      await this.sendMessage(chatId, "⏰ This verification code expired (15 min limit). Please generate a new one in Kandl Charts.");
      return null;
    }
    if (!matchesExpectedHandle(rec.expectedHandle, from)) {
      const actualLabel = from.username ? `@${from.username}` : `ID ${from.id}`;
      await this.sendMessage(
        chatId,
        `🚫 Verification rejected: this code was created for <code>${escapeHtml(rec.expectedHandle)}</code>, ` +
          `but you messaged from <code>${escapeHtml(actualLabel)}</code>.\n\n` +
          `Double-check your Telegram username/ID in Kandl Charts and try again.`,
      );
      return null;
    }

    this.store.markTelegramLinkCodeUsed(code);
    this.store.expireUnusedTelegramLinkCodes(rec.userId);
    const linked = this.store.upsertVerifiedTelegramLink({
      userId: rec.userId,
      chatId,
      tgUsername: from.username || "",
      tgFirstName: from.first_name || "",
      expectedHandle: rec.expectedHandle,
    });

    const handleLabel = linked.tgUsername ? `@${escapeHtml(linked.tgUsername)}` : `ID <code>${chatId}</code>`;
    await this.sendMessage(
      chatId,
      `✅ <b>Verified & Connected!</b>\n\n` +
        `Account: <code>${escapeHtml(linked.userId)}</code>\n` +
        `Target: ${handleLabel}\n\n` +
        `Your 24/7 price & drawing alerts will be delivered <b>only to this chat</b>.\n` +
        `Commands: /status · /mute · /unmute · /promo off · /stop`,
    );
    return linked;
  }

  /** Start background getUpdates polling on the single production Hub. */
  async start(): Promise<void> {
    if (!this.isConfigured() || !this.config.telegramPollEnabled) return;
    if (this.polling) return;
    this.polling = true;

    // Fetch live bot username from Telegram so deep links always match the token
    try {
      const me = await this.transport("getMe");
      const uname = (me.result as { username?: string } | undefined)?.username;
      if (me.ok && uname) {
        this.botUsername = uname.replace(/^@/, "");
        console.log(`[TelegramBot] Connected as @${this.botUsername}`);
      } else {
        console.warn(`[TelegramBot] getMe failed: ${me.description}`);
      }
    } catch (err) {
      console.warn("[TelegramBot] getMe error:", err instanceof Error ? err.message : String(err));
    }

    this.schedulePoll(200);
  }

  stop(): void {
    this.polling = false;
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.pollAbort?.abort();
    this.pollAbort = null;
  }

  private schedulePoll(delayMs: number): void {
    if (!this.polling) return;
    this.pollTimer = setTimeout(() => void this.pollOnce(), delayMs);
    this.pollTimer.unref();
  }

  private async pollOnce(): Promise<void> {
    if (!this.polling) return;
    const ctrl = new AbortController();
    this.pollAbort = ctrl;
    try {
      const res = await this.transport(
        "getUpdates",
        {
          offset: this.lastUpdateId > 0 ? this.lastUpdateId + 1 : undefined,
          timeout: 25,
          allowed_updates: ["message"],
        },
        ctrl.signal,
      );
      if (res.ok && Array.isArray(res.result)) {
        for (const u of res.result as TelegramUpdate[]) {
          if (typeof u.update_id === "number" && u.update_id > this.lastUpdateId) {
            this.lastUpdateId = u.update_id;
          }
          try {
            await this.processUpdate(u);
          } catch (err) {
            console.error("[TelegramBot] Update handler error:", err);
          }
        }
        this.schedulePoll(250);
        return;
      }
      if (res.status === 409) {
        console.warn("[TelegramBot] 409 Conflict (another instance is polling this bot token); backing off 15s");
        this.schedulePoll(15_000);
        return;
      }
      this.schedulePoll(5_000);
    } catch {
      if (this.polling) this.schedulePoll(5_000);
    }
  }
}
