import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");

export interface StoredCandle {
  time: number; // epoch seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface PriceAlert {
  id: string;
  userId: string;
  symbol: string;
  condition: "above" | "below" | "cross";
  targetPrice: number;
  note: string;
  enabled: boolean;
  oneShot: boolean;
  sound: string;
  telegramEnabled: boolean;
  lastFiredAt: number;
  createdAt: number;
}

export interface StoredUser {
  id: string;
  email: string; // normalized lowercase, unique
  name: string;
  /** `scrypt$N$r$p$saltB64$hashB64` — never a plaintext password. */
  passwordHash: string;
  createdAt: number;
  /** Chosen username, stored lowercase; unique case-insensitively. Null = not set yet. */
  username: string | null;
  /** Epoch ms when the current email was confirmed. Null = unconfirmed. */
  emailVerifiedAt: number | null;
  /** New email awaiting confirmation (change-email flow). Current email stays active until confirmed. */
  pendingEmail: string | null;
}

export type AuthTokenPurpose = "email_verify" | "email_change" | "password_reset";

export interface StoredAuthToken {
  /** SHA-256 hex of the raw token — the raw token is never stored. */
  tokenHash: string;
  userId: string;
  purpose: AuthTokenPurpose;
  /** Target address for email_verify / email_change; account email for reset. */
  email: string;
  createdAt: number;
  expiresAt: number;
  usedAt: number | null;
}

export interface StoredSession {
  /** SHA-256 hex of the bearer token — the raw token is never stored. */
  tokenHash: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
  lastSeenAt: number;
  /** Token family (one login/device). Null = legacy 30-day session issued
   *  before refresh tokens; those keep working until natural expiry. */
  familyId: string | null;
}

export interface StoredRefreshToken {
  /** SHA-256 hex of the refresh token — the raw token is never stored. */
  tokenHash: string;
  familyId: string;
  userId: string;
  createdAt: number;
  /** Absolute family expiry; rotation never extends past this. */
  expiresAt: number;
  /** Set when this token was exchanged for a successor. A rotated token
   *  presented again after the multi-tab grace window = theft signal. */
  rotatedAt: number | null;
}

export interface AlertLogEntry {
  id: string;
  userId: string;
  source: "drawing" | "price_alert";
  symbol: string;
  price: number;
  target: number;
  direction: "above" | "below";
  label: string;
  timestamp: number;
  /** True when a Telegram send was reserved for this firing (daily-cap accounting). */
  telegramSent?: boolean;
}

export interface TelegramLinkRecord {
  userId: string;
  chatId: string;
  tgUsername: string;
  tgFirstName: string;
  expectedHandle: string;
  verified: boolean;
  alertsEnabled: boolean;
  broadcastOptIn: boolean;
  isActive: boolean;
  deletedAt: number | null;
  verifiedAt: number | null;
  updatedAt: number;
}

export interface TelegramLinkCodeRecord {
  code: string;
  userId: string;
  expectedHandle: string;
  expiresAt: number;
  usedAt: number | null;
  createdAt: number;
}

export interface TelegramBotUserRecord {
  chatId: string;
  tgUsername: string;
  tgFirstName: string;
  broadcastOptIn: boolean;
  isActive: boolean;
  deletedAt: number | null;
  startedAt: number;
  updatedAt: number;
}

export interface StoredInvite {
  id: string;
  /** SHA-256 hex of the one-time code — plaintext is returned once, never stored. */
  codeHash: string;
  /** Bound email (lowercase) or null = any email may redeem. */
  email: string | null;
  note: string;
  createdBy: string;
  createdAt: number;
  expiresAt: number;
  usedAt: number | null;
  usedBy: string | null;
  revokedAt: number | null;
}

export interface AllowlistEntry {
  email: string; // lowercase PK
  note: string;
  addedBy: string;
  createdAt: number;
}

export type AccessRequestStatus = "pending" | "approved" | "rejected";

export interface StoredAccessRequest {
  id: string;
  name: string;
  /** Normalized lowercase. */
  email: string;
  /** Telegram handle without leading @, or null. */
  telegram: string | null;
  /** Capped at 500 chars by the service, or null. */
  note: string | null;
  status: AccessRequestStatus;
  createdAt: number;
  decidedAt: number | null;
  /** Invite issued on approval, or null. */
  inviteId: string | null;
}

export interface TelegramBroadcastRecord {
  id: string;
  senderUserId: string;
  targetTier: "all" | "free" | "pro" | "premium";
  message: string;
  totalTargets: number;
  sentCount: number;
  failedCount: number;
  createdAt: number;
}

/** Saved layout (workspace document) metadata — no state payload. */
export interface LayoutMeta {
  /** 10-char base62, server-generated; an address, not a permission. */
  id: string;
  ownerId: string;
  name: string;
  /** Optimistic-concurrency revision; starts at 1, +1 per state save. */
  rev: number;
  /** Phase 2 link sharing; always false until that ships. */
  sharing: boolean;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
}

export interface StoredLayout extends LayoutMeta {
  /** Versioned JSON document: {v:1, multi, prefs, indicators}. */
  stateJson: string;
}

const LAYOUT_ID_ALPHABET =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** Crypto-random 10-char base62 layout id (~59.5 bits, unguessable).
 *  Rejection sampling (bytes >= 248 discarded) avoids modulo bias. */
export function generateLayoutId(): string {
  let id = "";
  while (id.length < 10) {
    for (const byte of crypto.randomBytes(16)) {
      if (byte >= 248) continue; // 248 = 62 * 4, largest unbiased bound
      id += LAYOUT_ID_ALPHABET[byte % 62];
      if (id.length === 10) break;
    }
  }
  return id;
}

export class SqliteStore {
  private readonly db: DatabaseSyncType;
  private drawingsVersion = 1;
  private alertsVersion = 1;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = path.join(dataDir, "kandl.sqlite");
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS candles (
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        time INTEGER NOT NULL,
        open REAL NOT NULL,
        high REAL NOT NULL,
        low REAL NOT NULL,
        close REAL NOT NULL,
        volume REAL NOT NULL DEFAULT 0,
        PRIMARY KEY (symbol, timeframe, time)
      );

      CREATE INDEX IF NOT EXISTS idx_candles_lookup
        ON candles(symbol, timeframe, time DESC);

      CREATE TABLE IF NOT EXISTS kv_storage (
        user_id TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, key)
      );

      CREATE INDEX IF NOT EXISTS idx_kv_storage_key
        ON kv_storage(key);

      CREATE TABLE IF NOT EXISTS alerts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        condition TEXT NOT NULL,
        target_price REAL NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        one_shot INTEGER NOT NULL DEFAULT 1,
        sound TEXT NOT NULL DEFAULT 'chime',
        telegram_enabled INTEGER NOT NULL DEFAULT 1,
        last_fired_at INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_alerts_symbol
        ON alerts(symbol, enabled);

      CREATE TABLE IF NOT EXISTS alert_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        source TEXT NOT NULL,
        symbol TEXT NOT NULL,
        price REAL NOT NULL,
        target REAL NOT NULL,
        direction TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        timestamp INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_alert_logs_user
        ON alert_logs(user_id, timestamp DESC);

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL DEFAULT '',
        password_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS auth_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_auth_sessions_user
        ON auth_sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry
        ON auth_sessions(expires_at);

      CREATE TABLE IF NOT EXISTS refresh_tokens (
        token_hash TEXT PRIMARY KEY,
        family_id TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        rotated_at INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family
        ON refresh_tokens(family_id);
      CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user
        ON refresh_tokens(user_id);
      CREATE INDEX IF NOT EXISTS idx_refresh_tokens_expiry
        ON refresh_tokens(expires_at);

      CREATE TABLE IF NOT EXISTS auth_tokens (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        purpose TEXT NOT NULL,
        email TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_auth_tokens_user
        ON auth_tokens(user_id, purpose);

      CREATE TABLE IF NOT EXISTS telegram_links (
        user_id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL,
        tg_username TEXT NOT NULL DEFAULT '',
        tg_first_name TEXT NOT NULL DEFAULT '',
        expected_handle TEXT NOT NULL DEFAULT '',
        verified INTEGER NOT NULL DEFAULT 0,
        alerts_enabled INTEGER NOT NULL DEFAULT 1,
        broadcast_opt_in INTEGER NOT NULL DEFAULT 1,
        is_active INTEGER NOT NULL DEFAULT 1,
        deleted_at INTEGER,
        verified_at INTEGER,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_telegram_links_chat
        ON telegram_links(chat_id, is_active);

      CREATE TABLE IF NOT EXISTS telegram_link_codes (
        code TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expected_handle TEXT NOT NULL DEFAULT '',
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS telegram_bot_users (
        chat_id TEXT PRIMARY KEY,
        tg_username TEXT NOT NULL DEFAULT '',
        tg_first_name TEXT NOT NULL DEFAULT '',
        broadcast_opt_in INTEGER NOT NULL DEFAULT 1,
        is_active INTEGER NOT NULL DEFAULT 1,
        deleted_at INTEGER,
        started_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS invites (
        id TEXT PRIMARY KEY,
        code_hash TEXT NOT NULL UNIQUE,
        email TEXT,
        note TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        used_by TEXT,
        revoked_at INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_invites_created
        ON invites(created_at DESC);

      CREATE TABLE IF NOT EXISTS signup_allowlist (
        email TEXT PRIMARY KEY,
        note TEXT NOT NULL DEFAULT '',
        added_by TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS auth_rate_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bucket TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_auth_rate_bucket
        ON auth_rate_events(bucket, created_at);
      CREATE INDEX IF NOT EXISTS idx_auth_rate_created
        ON auth_rate_events(created_at);

      CREATE TABLE IF NOT EXISTS access_requests (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        telegram TEXT,
        note TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL,
        decided_at INTEGER,
        invite_id TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_access_requests_status
        ON access_requests(status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_access_requests_email
        ON access_requests(email, status);

      CREATE TABLE IF NOT EXISTS layouts (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT 'My layout',
        state_json TEXT NOT NULL,
        rev INTEGER NOT NULL DEFAULT 1,
        sharing INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_opened_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_layouts_owner
        ON layouts(owner_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS telegram_broadcasts (
        id TEXT PRIMARY KEY,
        sender_user_id TEXT NOT NULL,
        target_tier TEXT NOT NULL DEFAULT 'all',
        message TEXT NOT NULL,
        total_targets INTEGER NOT NULL,
        sent_count INTEGER NOT NULL,
        failed_count INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);

    // Safe forward migrations for existing SQLite files
    try {
      this.db.exec(`ALTER TABLE alerts ADD COLUMN sound TEXT NOT NULL DEFAULT 'chime'`);
    } catch {
      /* already migrated */
    }
    try {
      this.db.exec(`ALTER TABLE alerts ADD COLUMN telegram_enabled INTEGER NOT NULL DEFAULT 1`);
    } catch {
      /* already migrated */
    }
    // Account columns (username / email confirmation / pending email).
    // Grandfather rule: accounts that existed BEFORE email confirmation
    // shipped are marked verified at their creation time — they must not
    // be locked out by a feature that didn't exist when they signed up.
    // The backfill runs only in the same boot that adds the column, so
    // later unconfirmed sign-ups are never auto-verified by a restart.
    const addedVerifiedAt = this.addColumnIfMissing("users", "email_verified_at", "INTEGER");
    this.addColumnIfMissing("users", "username", "TEXT");
    this.addColumnIfMissing("users", "pending_email", "TEXT");
    if (addedVerifiedAt) {
      this.db.exec(
        `UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL`,
      );
    }
    // Refresh-token upgrade: access sessions gain a family id. Legacy
    // rows stay NULL and remain valid until their 30-day expiry.
    this.addColumnIfMissing("auth_sessions", "family_id", "TEXT");
    // Telegram daily-cap accounting: persisted so the cap survives restarts.
    this.addColumnIfMissing("alert_logs", "telegram_sent", "INTEGER NOT NULL DEFAULT 0");
    this.db.exec(
      `CREATE INDEX IF NOT EXISTS idx_auth_sessions_family ON auth_sessions(family_id)`,
    );
    this.db.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username
         ON users(username COLLATE NOCASE) WHERE username IS NOT NULL`,
    );
  }

  /** Additive column migration. Returns true when the column was added now. */
  private addColumnIfMissing(table: string, column: string, decl: string): boolean {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name?: unknown;
    }>;
    if (cols.some((c) => String(c.name) === column)) return false;
    this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`);
    return true;
  }

  upsertCandles(symbol: string, timeframe: string, bars: readonly StoredCandle[]): void {
    if (bars.length === 0) return;
    const sym = symbol.toUpperCase();
    const stmt = this.db.prepare(`
      INSERT INTO candles (symbol, timeframe, time, open, high, low, close, volume)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(symbol, timeframe, time) DO UPDATE SET
        open = excluded.open,
        high = excluded.high,
        low = excluded.low,
        close = excluded.close,
        volume = excluded.volume
    `);

    this.db.exec("BEGIN");
    try {
      for (const b of bars) {
        stmt.run(sym, timeframe, Math.floor(b.time), b.open, b.high, b.low, b.close, b.volume ?? 0);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  getCandles(
    symbol: string,
    timeframe: string,
    opts?: { limit?: number; fromMs?: number; toMs?: number },
  ): StoredCandle[] {
    const sym = symbol.toUpperCase();
    const limit = Math.min(10_000, Math.max(1, Math.floor(opts?.limit ?? 500)));
    const clauses = ["symbol = ?", "timeframe = ?"];
    const params: Array<string | number> = [sym, timeframe];

    if (opts?.fromMs != null) {
      clauses.push("time >= ?");
      params.push(Math.floor(opts.fromMs / 1000));
    }
    if (opts?.toMs != null) {
      // toMs is exclusive in the OpenCharts adapter contract
      clauses.push("time < ?");
      params.push(Math.ceil(opts.toMs / 1000));
    }

    const sql = `
      SELECT time, open, high, low, close, volume
      FROM candles
      WHERE ${clauses.join(" AND ")}
      ORDER BY time DESC
      LIMIT ?
    `;
    params.push(limit);

    const rows = this.db.prepare(sql).all(...params) as Array<{
      time: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
    }>;
    // Return oldest-first
    rows.reverse();
    return rows;
  }

  getLatestCandle(symbol: string, timeframe: string): StoredCandle | null {
    const row = this.db
      .prepare(
        `SELECT time, open, high, low, close, volume
         FROM candles
         WHERE symbol = ? AND timeframe = ?
         ORDER BY time DESC
         LIMIT 1`,
      )
      .get(symbol.toUpperCase(), timeframe) as StoredCandle | undefined;
    return row ?? null;
  }

  clearCandlesForTimeframes(timeframes: readonly string[]): void {
    if (timeframes.length === 0) return;
    const placeholders = timeframes.map(() => "?").join(", ");
    this.db.prepare(`DELETE FROM candles WHERE timeframe IN (${placeholders})`).run(...timeframes);
  }

  getStorage(userId: string, key: string): string | null {
    const row = this.db
      .prepare(`SELECT value FROM kv_storage WHERE user_id = ? AND key = ?`)
      .get(userId, key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  getDrawingsVersion(): number {
    return this.drawingsVersion;
  }

  getAlertsVersion(): number {
    return this.alertsVersion;
  }

  getUserStorageUsage(userId: string): { keyCount: number; totalBytes: number } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(LENGTH(CAST(value AS BLOB))), 0) AS total_bytes
         FROM kv_storage
         WHERE user_id = ?`,
      )
      .get(userId) as { cnt?: number; total_bytes?: number } | undefined;
    return {
      keyCount: Number(row?.cnt ?? 0),
      totalBytes: Number(row?.total_bytes ?? 0),
    };
  }

  getStorageKeyBytes(userId: string, key: string): number | null {
    const row = this.db
      .prepare(`SELECT LENGTH(CAST(value AS BLOB)) AS bytes FROM kv_storage WHERE user_id = ? AND key = ?`)
      .get(userId, key) as { bytes?: number } | undefined;
    return row ? Number(row.bytes ?? 0) : null;
  }

  setStorage(userId: string, key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO kv_storage (user_id, key, value, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, key) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at`,
      )
      .run(userId, key, value, Date.now());
    if (key.startsWith("oc_drawings_")) this.drawingsVersion += 1;
  }

  removeStorage(userId: string, key: string): void {
    this.db
      .prepare(`DELETE FROM kv_storage WHERE user_id = ? AND key = ?`)
      .run(userId, key);
    if (key.startsWith("oc_drawings_")) this.drawingsVersion += 1;
  }

  /** Layout metadata for one owner, most recently updated first. */
  listLayouts(ownerId: string): LayoutMeta[] {
    const rows = this.db
      .prepare(
        `SELECT id, owner_id, name, rev, sharing, created_at, updated_at, last_opened_at
         FROM layouts
         WHERE owner_id = ?
         ORDER BY updated_at DESC, created_at DESC`,
      )
      .all(ownerId) as Array<Record<string, unknown>>;
    return rows.map(mapLayoutRow);
  }

  countLayouts(ownerId: string): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM layouts WHERE owner_id = ?`)
      .get(ownerId) as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  /** Full layout by id regardless of owner — callers MUST owner-check
   *  (unknown id and another owner's id both surface as 404). */
  getLayout(id: string): StoredLayout | null {
    const row = this.db
      .prepare(`SELECT * FROM layouts WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? { ...mapLayoutRow(row), stateJson: String(row.state_json) } : null;
  }

  /** Insert a layout with a fresh server-generated id, retrying on the
   *  (astronomically unlikely) primary-key collision. */
  createLayout(input: { ownerId: string; name: string; stateJson: string }): StoredLayout {
    const now = Date.now();
    for (let attempt = 0; attempt < 10; attempt++) {
      const id = generateLayoutId();
      try {
        this.db
          .prepare(
            `INSERT INTO layouts
               (id, owner_id, name, state_json, rev, sharing, created_at, updated_at, last_opened_at)
             VALUES (?, ?, ?, ?, 1, 0, ?, ?, ?)`,
          )
          .run(id, input.ownerId, input.name, input.stateJson, now, now, now);
        return {
          id,
          ownerId: input.ownerId,
          name: input.name,
          stateJson: input.stateJson,
          rev: 1,
          sharing: false,
          createdAt: now,
          updatedAt: now,
          lastOpenedAt: now,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!/UNIQUE constraint failed: layouts\.id/.test(message)) throw err;
        // id collision — draw a new one
      }
    }
    throw new Error("Could not allocate a unique layout id");
  }

  /**
   * Optimistic-concurrency state save: succeeds only when the row is
   * owned by ownerId AND still at expectedRev. A zero-change update is
   * disambiguated by re-reading: missing/other-owner = not_found (the
   * route 404s both identically), rev moved = rev_conflict.
   */
  updateLayoutState(
    id: string,
    ownerId: string,
    stateJson: string,
    expectedRev: number,
  ):
    | { ok: true; rev: number; updatedAt: number }
    | { ok: false; reason: "not_found" }
    | { ok: false; reason: "rev_conflict"; currentRev: number } {
    const now = Date.now();
    const res = this.db
      .prepare(
        `UPDATE layouts
         SET state_json = ?, rev = rev + 1, updated_at = ?
         WHERE id = ? AND owner_id = ? AND rev = ?`,
      )
      .run(stateJson, now, id, ownerId, expectedRev);
    if (Number(res.changes) === 1) {
      return { ok: true, rev: expectedRev + 1, updatedAt: now };
    }
    const current = this.getLayout(id);
    if (!current || current.ownerId !== ownerId) return { ok: false, reason: "not_found" };
    return { ok: false, reason: "rev_conflict", currentRev: current.rev };
  }

  /** Rename (owner-scoped). Null = unknown id or another owner's layout. */
  renameLayout(id: string, ownerId: string, name: string): LayoutMeta | null {
    const res = this.db
      .prepare(
        `UPDATE layouts SET name = ?, updated_at = ? WHERE id = ? AND owner_id = ?`,
      )
      .run(name, Date.now(), id, ownerId);
    if (Number(res.changes) !== 1) return null;
    const updated = this.getLayout(id);
    if (!updated) return null;
    const { stateJson: _stateJson, ...meta } = updated;
    return meta;
  }

  /** Delete (owner-scoped). False = unknown id or another owner's layout. */
  deleteLayout(id: string, ownerId: string): boolean {
    const res = this.db
      .prepare(`DELETE FROM layouts WHERE id = ? AND owner_id = ?`)
      .run(id, ownerId);
    return Number(res.changes) === 1;
  }

  /** Stamp last_opened_at (owner-scoped; updated_at untouched so opening
   *  a layout never reorders the list). Returns the stamp, null if the
   *  layout is unknown or another owner's. */
  touchLayoutOpened(id: string, ownerId: string, now = Date.now()): number | null {
    const res = this.db
      .prepare(
        `UPDATE layouts SET last_opened_at = ? WHERE id = ? AND owner_id = ?`,
      )
      .run(now, id, ownerId);
    return Number(res.changes) === 1 ? now : null;
  }

  listDrawingStorageBySymbol(symbol: string): Array<{ userId: string; value: string }> {
    const key = `oc_drawings_${symbol.toUpperCase()}`;
    return this.db
      .prepare(`SELECT user_id AS userId, value FROM kv_storage WHERE key = ?`)
      .all(key) as Array<{ userId: string; value: string }>;
  }

  /** All synced drawing blobs (for per-user alert-enabled drawing caps). */
  listAllDrawingStorage(): Array<{ userId: string; key: string; value: string }> {
    return this.db
      .prepare(
        `SELECT user_id AS userId, key, value FROM kv_storage WHERE key LIKE 'oc_drawings_%' ORDER BY user_id, key`,
      )
      .all() as Array<{ userId: string; key: string; value: string }>;
  }

  listAlerts(userId?: string): PriceAlert[] {
    const sql = userId
      ? `SELECT * FROM alerts WHERE user_id = ? ORDER BY created_at DESC`
      : `SELECT * FROM alerts ORDER BY created_at DESC`;
    const rows = (userId ? this.db.prepare(sql).all(userId) : this.db.prepare(sql).all()) as Array<
      Record<string, unknown>
    >;
    return rows.map(mapAlertRow);
  }

  listActiveAlertsForSymbol(symbol: string): PriceAlert[] {
    const rows = this.db
      .prepare(`SELECT * FROM alerts WHERE symbol = ? AND enabled = 1`)
      .all(symbol.toUpperCase()) as Array<Record<string, unknown>>;
    return rows.map(mapAlertRow);
  }

  createAlert(
    alert: Omit<PriceAlert, "lastFiredAt" | "createdAt" | "sound" | "telegramEnabled"> & {
      sound?: string;
      telegramEnabled?: boolean;
    },
  ): PriceAlert {
    const now = Date.now();
    const sound = alert.sound?.trim() || "chime";
    const telegramEnabled = alert.telegramEnabled !== false;
    this.db
      .prepare(
        `INSERT INTO alerts (id, user_id, symbol, condition, target_price, note, enabled, one_shot, sound, telegram_enabled, last_fired_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(
        alert.id,
        alert.userId,
        alert.symbol.toUpperCase(),
        alert.condition,
        alert.targetPrice,
        alert.note,
        alert.enabled ? 1 : 0,
        alert.oneShot ? 1 : 0,
        sound,
        telegramEnabled ? 1 : 0,
        now,
      );
    this.alertsVersion += 1;
    return {
      ...alert,
      symbol: alert.symbol.toUpperCase(),
      sound,
      telegramEnabled,
      lastFiredAt: 0,
      createdAt: now,
    };
  }

  updateAlert(
    id: string,
    userId: string,
    patch: Partial<
      Pick<PriceAlert, "condition" | "targetPrice" | "note" | "enabled" | "oneShot" | "sound" | "telegramEnabled">
    >,
  ): PriceAlert | null {
    const existing = this.db
      .prepare(`SELECT * FROM alerts WHERE id = ? AND user_id = ?`)
      .get(id, userId) as Record<string, unknown> | undefined;
    if (!existing) return null;
    const cur = mapAlertRow(existing);
    const next: PriceAlert = {
      ...cur,
      ...(patch.condition !== undefined ? { condition: patch.condition } : {}),
      ...(patch.targetPrice !== undefined ? { targetPrice: patch.targetPrice } : {}),
      ...(patch.note !== undefined ? { note: patch.note } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.oneShot !== undefined ? { oneShot: patch.oneShot } : {}),
      ...(patch.sound !== undefined ? { sound: patch.sound } : {}),
      ...(patch.telegramEnabled !== undefined ? { telegramEnabled: patch.telegramEnabled } : {}),
    };
    this.db
      .prepare(
        `UPDATE alerts
         SET condition = ?, target_price = ?, note = ?, enabled = ?, one_shot = ?, sound = ?, telegram_enabled = ?
         WHERE id = ? AND user_id = ?`,
      )
      .run(
        next.condition,
        next.targetPrice,
        next.note,
        next.enabled ? 1 : 0,
        next.oneShot ? 1 : 0,
        next.sound,
        next.telegramEnabled ? 1 : 0,
        id,
        userId,
      );
    this.alertsVersion += 1;
    return next;
  }

  recordAlertLog(entry: AlertLogEntry): void {
    this.db
      .prepare(
        `INSERT INTO alert_logs (id, user_id, source, symbol, price, target, direction, label, timestamp, telegram_sent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        entry.userId,
        entry.source,
        entry.symbol.toUpperCase(),
        entry.price,
        entry.target,
        entry.direction,
        entry.label,
        entry.timestamp,
        entry.telegramSent ? 1 : 0,
      );
  }

  listAlertLogs(userId: string, limit = 100): AlertLogEntry[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM alert_logs WHERE user_id = ? ORDER BY timestamp DESC LIMIT ?`,
      )
      .all(userId, Math.min(500, Math.max(1, limit))) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      source: String(r.source) as AlertLogEntry["source"],
      symbol: String(r.symbol),
      price: Number(r.price),
      target: Number(r.target),
      direction: String(r.direction) as AlertLogEntry["direction"],
      label: String(r.label ?? ""),
      timestamp: Number(r.timestamp),
      telegramSent: Number(r.telegram_sent ?? 0) === 1,
    }));
  }

  markAlertFired(id: string, disable: boolean): void {
    this.db
      .prepare(`UPDATE alerts SET last_fired_at = ?, enabled = ? WHERE id = ?`)
      .run(Date.now(), disable ? 0 : 1, id);
    this.alertsVersion += 1;
  }

  deleteAlert(id: string, userId: string): boolean {
    const res = this.db
      .prepare(`DELETE FROM alerts WHERE id = ? AND user_id = ?`)
      .run(id, userId);
    if (res.changes > 0) this.alertsVersion += 1;
    return res.changes > 0;
  }

  countAlertsCreatedSince(userId: string, sinceMs: number): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM alerts WHERE user_id = ? AND created_at >= ?`)
      .get(userId, sinceMs) as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  /** Concurrently enabled price alerts (one-shot fired/disabled excluded). */
  countActiveAlerts(userId: string): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM alerts WHERE user_id = ? AND enabled = 1`)
      .get(userId) as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  getAlert(id: string, userId: string): PriceAlert | null {
    const row = this.db
      .prepare(`SELECT * FROM alerts WHERE id = ? AND user_id = ?`)
      .get(id, userId) as Record<string, unknown> | undefined;
    return row ? mapAlertRow(row) : null;
  }

  /** Telegram alert sends reserved since `sinceMs` (restart-safe daily cap). */
  countTelegramSendsSince(userId: string, sinceMs: number): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM alert_logs
         WHERE user_id = ? AND telegram_sent = 1 AND timestamp >= ?`,
      )
      .get(userId, sinceMs) as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  // ── Accounts + sessions (auth) ──────────────────────────────

  createUser(user: StoredUser): void {
    this.db
      .prepare(
        `INSERT INTO users (id, email, name, password_hash, created_at, username, email_verified_at, pending_email)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        user.id,
        user.email,
        user.name,
        user.passwordHash,
        user.createdAt,
        user.username,
        user.emailVerifiedAt,
        user.pendingEmail,
      );
  }

  /**
   * Create a user and consume a one-time invite in ONE transaction.
   * The invite UPDATE is conditional (unused, unrevoked, unexpired,
   * email-bound match), so a race for the same code has exactly one
   * winner. Returns false when the invite could not be consumed
   * (nothing is written); throws on user uniqueness conflicts.
   */
  createUserWithInvite(user: StoredUser, codeHash: string, nowMs: number): boolean {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const res = this.db
        .prepare(
          `UPDATE invites SET used_at = ?, used_by = ?
           WHERE code_hash = ? AND used_at IS NULL AND revoked_at IS NULL
             AND expires_at > ? AND (email IS NULL OR email = ?)`,
        )
        .run(nowMs, user.id, codeHash, nowMs, user.email);
      if (res.changes !== 1) {
        this.db.exec("ROLLBACK");
        return false;
      }
      this.createUser(user);
      this.db.exec("COMMIT");
      return true;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        /* transaction already closed */
      }
      throw err;
    }
  }

  // ── Invites + sign-up allowlist (club-members gate) ───────

  createInvite(invite: StoredInvite): void {
    this.db
      .prepare(
        `INSERT INTO invites (id, code_hash, email, note, created_by, created_at, expires_at, used_at, used_by, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        invite.id,
        invite.codeHash,
        invite.email,
        invite.note,
        invite.createdBy,
        invite.createdAt,
        invite.expiresAt,
        invite.usedAt,
        invite.usedBy,
        invite.revokedAt,
      );
  }

  getInviteByCodeHash(codeHash: string): StoredInvite | null {
    const row = this.db
      .prepare(`SELECT * FROM invites WHERE code_hash = ?`)
      .get(codeHash) as Record<string, unknown> | undefined;
    return row ? mapInviteRow(row) : null;
  }

  listInvites(limit = 100): StoredInvite[] {
    const rows = this.db
      .prepare(`SELECT * FROM invites ORDER BY created_at DESC LIMIT ?`)
      .all(Math.max(1, Math.min(500, limit))) as Array<Record<string, unknown>>;
    return rows.map(mapInviteRow);
  }

  revokeInvite(id: string, nowMs: number): "revoked" | "not-found" | "used" {
    const row = this.db
      .prepare(`SELECT used_at, revoked_at FROM invites WHERE id = ?`)
      .get(id) as { used_at?: number | null; revoked_at?: number | null } | undefined;
    if (!row) return "not-found";
    if (row.used_at != null) return "used";
    if (row.revoked_at == null) {
      this.db.prepare(`UPDATE invites SET revoked_at = ? WHERE id = ?`).run(nowMs, id);
    }
    return "revoked";
  }

  addAllowlist(entry: AllowlistEntry): void {
    this.db
      .prepare(
        `INSERT INTO signup_allowlist (email, note, added_by, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(email) DO UPDATE SET note = excluded.note, added_by = excluded.added_by`,
      )
      .run(entry.email, entry.note, entry.addedBy, entry.createdAt);
  }

  isAllowlisted(email: string): boolean {
    const row = this.db
      .prepare(`SELECT email FROM signup_allowlist WHERE email = ?`)
      .get(email) as { email?: string } | undefined;
    return Boolean(row);
  }

  listAllowlist(): AllowlistEntry[] {
    const rows = this.db
      .prepare(`SELECT * FROM signup_allowlist ORDER BY created_at DESC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      email: String(row.email),
      note: String(row.note ?? ""),
      addedBy: String(row.added_by ?? ""),
      createdAt: Number(row.created_at),
    }));
  }

  removeAllowlist(email: string): boolean {
    const res = this.db.prepare(`DELETE FROM signup_allowlist WHERE email = ?`).run(email);
    return res.changes > 0;
  }

  // ── Access requests (request-access queue for the club gate) ──

  createAccessRequest(rec: StoredAccessRequest): void {
    this.db
      .prepare(
        `INSERT INTO access_requests (id, name, email, telegram, note, status, created_at, decided_at, invite_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        rec.id,
        rec.name,
        rec.email,
        rec.telegram,
        rec.note,
        rec.status,
        rec.createdAt,
        rec.decidedAt,
        rec.inviteId,
      );
  }

  getAccessRequest(id: string): StoredAccessRequest | null {
    const row = this.db
      .prepare(`SELECT * FROM access_requests WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapAccessRequestRow(row) : null;
  }

  getPendingAccessRequestByEmail(email: string): StoredAccessRequest | null {
    const row = this.db
      .prepare(
        `SELECT * FROM access_requests WHERE email = ? AND status = 'pending'
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(email) as Record<string, unknown> | undefined;
    return row ? mapAccessRequestRow(row) : null;
  }

  /** Pending first (oldest waiting first), then decided (most recent first). */
  listAccessRequests(limit = 200): StoredAccessRequest[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM access_requests
         ORDER BY (status != 'pending') ASC,
           CASE WHEN status = 'pending' THEN created_at
                ELSE -COALESCE(decided_at, created_at) END ASC
         LIMIT ?`,
      )
      .all(Math.max(1, Math.min(500, limit))) as Array<Record<string, unknown>>;
    return rows.map(mapAccessRequestRow);
  }

  listRecentAccessRequests(limit = 10): StoredAccessRequest[] {
    const rows = this.db
      .prepare(`SELECT * FROM access_requests ORDER BY created_at DESC LIMIT ?`)
      .all(Math.max(1, Math.min(100, limit))) as Array<Record<string, unknown>>;
    return rows.map(mapAccessRequestRow);
  }

  /**
   * Approve a pending request and insert its invite in ONE transaction —
   * a race (double approve) has exactly one winner and never leaves an
   * orphan invite behind.
   */
  approveAccessRequestWithInvite(
    id: string,
    invite: StoredInvite,
    decidedAtMs: number,
  ): "approved" | "not-found" | "not-pending" {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare(`SELECT status FROM access_requests WHERE id = ?`)
        .get(id) as { status?: string } | undefined;
      if (!row) {
        this.db.exec("ROLLBACK");
        return "not-found";
      }
      if (row.status !== "pending") {
        this.db.exec("ROLLBACK");
        return "not-pending";
      }
      this.createInvite(invite);
      this.db
        .prepare(
          `UPDATE access_requests SET status = 'approved', decided_at = ?, invite_id = ?
           WHERE id = ? AND status = 'pending'`,
        )
        .run(decidedAtMs, invite.id, id);
      this.db.exec("COMMIT");
      return "approved";
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        /* transaction already closed */
      }
      throw err;
    }
  }

  rejectAccessRequest(
    id: string,
    decidedAtMs: number,
  ): "rejected" | "not-found" | "not-pending" {
    const row = this.db
      .prepare(`SELECT status FROM access_requests WHERE id = ?`)
      .get(id) as { status?: string } | undefined;
    if (!row) return "not-found";
    if (row.status !== "pending") return "not-pending";
    const res = this.db
      .prepare(
        `UPDATE access_requests SET status = 'rejected', decided_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(decidedAtMs, id);
    return res.changes === 1 ? "rejected" : "not-pending";
  }

  // ── Admin stats aggregates (exact SQL counts, no list caps) ──

  countUsers(): { total: number; verified: number } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(email_verified_at IS NOT NULL), 0) AS verified
         FROM users`,
      )
      .get() as { total?: number; verified?: number } | undefined;
    return { total: Number(row?.total ?? 0), verified: Number(row?.verified ?? 0) };
  }

  countUsersCreatedSince(sinceMs: number): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE created_at >= ?`)
      .get(sinceMs) as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  listRecentUsers(
    limit = 10,
  ): Array<{ username: string | null; email: string; createdAt: number; verified: boolean }> {
    const rows = this.db
      .prepare(
        `SELECT username, email, created_at, email_verified_at
         FROM users ORDER BY created_at DESC LIMIT ?`,
      )
      .all(Math.max(1, Math.min(100, limit))) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      username: r.username != null ? String(r.username) : null,
      email: String(r.email),
      createdAt: Number(r.created_at ?? 0),
      verified: r.email_verified_at != null,
    }));
  }

  countAccessRequests(): {
    pending: number;
    approved: number;
    rejected: number;
    total: number;
  } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(status = 'pending'), 0) AS pending,
                COALESCE(SUM(status = 'approved'), 0) AS approved,
                COALESCE(SUM(status = 'rejected'), 0) AS rejected
         FROM access_requests`,
      )
      .get() as Record<string, number> | undefined;
    return {
      pending: Number(row?.pending ?? 0),
      approved: Number(row?.approved ?? 0),
      rejected: Number(row?.rejected ?? 0),
      total: Number(row?.total ?? 0),
    };
  }

  countAccessRequestsSince(sinceMs: number): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM access_requests WHERE created_at >= ?`)
      .get(sinceMs) as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  /** issued = all rows; unused = still redeemable; expired = lapsed unused/unrevoked. */
  countInvites(nowMs: number): {
    issued: number;
    used: number;
    unused: number;
    expired: number;
  } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS issued,
                COALESCE(SUM(used_at IS NOT NULL), 0) AS used,
                COALESCE(SUM(used_at IS NULL AND revoked_at IS NULL AND expires_at > ?), 0) AS unused,
                COALESCE(SUM(used_at IS NULL AND revoked_at IS NULL AND expires_at <= ?), 0) AS expired
         FROM invites`,
      )
      .get(nowMs, nowMs) as Record<string, number> | undefined;
    return {
      issued: Number(row?.issued ?? 0),
      used: Number(row?.used ?? 0),
      unused: Number(row?.unused ?? 0),
      expired: Number(row?.expired ?? 0),
    };
  }

  /** Enabled price alerts across all users. */
  countAllActiveAlerts(): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM alerts WHERE enabled = 1`)
      .get() as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  // ── Persisted auth rate-limit events (survive hub restart) ──
  // Buckets arrive pre-hashed from AuthService (no raw email/IP at rest).

  countRateEvents(bucket: string, sinceMs: number): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM auth_rate_events WHERE bucket = ? AND created_at > ?`)
      .get(bucket, sinceMs) as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  oldestRateEventAt(bucket: string, sinceMs: number): number | null {
    const row = this.db
      .prepare(
        `SELECT MIN(created_at) AS at FROM auth_rate_events WHERE bucket = ? AND created_at > ?`,
      )
      .get(bucket, sinceMs) as { at?: number | null } | undefined;
    return row?.at != null ? Number(row.at) : null;
  }

  lastRateEventAt(bucket: string): number | null {
    const row = this.db
      .prepare(`SELECT MAX(created_at) AS at FROM auth_rate_events WHERE bucket = ?`)
      .get(bucket) as { at?: number | null } | undefined;
    return row?.at != null ? Number(row.at) : null;
  }

  recordRateEvent(bucket: string, nowMs: number): void {
    this.db
      .prepare(`INSERT INTO auth_rate_events (bucket, created_at) VALUES (?, ?)`)
      .run(bucket, nowMs);
    // Opportunistic prune: windows never exceed 24h.
    this.db
      .prepare(`DELETE FROM auth_rate_events WHERE created_at <= ?`)
      .run(nowMs - 25 * 60 * 60 * 1000);
  }

  clearRateEvents(bucket: string): void {
    this.db.prepare(`DELETE FROM auth_rate_events WHERE bucket = ?`).run(bucket);
  }

  getUserByEmail(email: string): StoredUser | null {
    const row = this.db
      .prepare(`SELECT * FROM users WHERE email = ?`)
      .get(email) as Record<string, unknown> | undefined;
    return row ? mapUserRow(row) : null;
  }

  getUserById(id: string): StoredUser | null {
    const row = this.db
      .prepare(`SELECT * FROM users WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapUserRow(row) : null;
  }

  createSession(session: StoredSession): void {
    this.db
      .prepare(
        `INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at, last_seen_at, family_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        session.tokenHash,
        session.userId,
        session.createdAt,
        session.expiresAt,
        session.lastSeenAt,
        session.familyId,
      );
  }

  getSessionByTokenHash(tokenHash: string): StoredSession | null {
    const row = this.db
      .prepare(`SELECT * FROM auth_sessions WHERE token_hash = ?`)
      .get(tokenHash) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      tokenHash: String(row.token_hash),
      userId: String(row.user_id),
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
      lastSeenAt: Number(row.last_seen_at),
      familyId: row.family_id != null ? String(row.family_id) : null,
    };
  }

  touchSession(tokenHash: string, nowMs: number): void {
    this.db
      .prepare(`UPDATE auth_sessions SET last_seen_at = ? WHERE token_hash = ?`)
      .run(nowMs, tokenHash);
  }

  deleteSession(tokenHash: string): boolean {
    const res = this.db
      .prepare(`DELETE FROM auth_sessions WHERE token_hash = ?`)
      .run(tokenHash);
    return res.changes > 0;
  }

  deleteExpiredSessions(nowMs: number): number {
    const res = this.db
      .prepare(`DELETE FROM auth_sessions WHERE expires_at <= ?`)
      .run(nowMs);
    return Number(res.changes);
  }

  getUserByUsername(username: string): StoredUser | null {
    const row = this.db
      .prepare(`SELECT * FROM users WHERE username = ? COLLATE NOCASE`)
      .get(username) as Record<string, unknown> | undefined;
    return row ? mapUserRow(row) : null;
  }

  updateUserProfile(userId: string, patch: { username?: string | null; name?: string }): void {
    if (patch.username !== undefined) {
      this.db.prepare(`UPDATE users SET username = ? WHERE id = ?`).run(patch.username, userId);
    }
    if (patch.name !== undefined) {
      this.db.prepare(`UPDATE users SET name = ? WHERE id = ?`).run(patch.name, userId);
    }
  }

  markEmailVerified(userId: string, verifiedAt: number): void {
    this.db
      .prepare(`UPDATE users SET email_verified_at = ? WHERE id = ?`)
      .run(verifiedAt, userId);
  }

  setPendingEmail(userId: string, pendingEmail: string | null): void {
    this.db.prepare(`UPDATE users SET pending_email = ? WHERE id = ?`).run(pendingEmail, userId);
  }

  /** Promote pending_email to the active email and mark it verified. */
  applyEmailChange(userId: string, newEmail: string, verifiedAt: number): void {
    this.db
      .prepare(
        `UPDATE users SET email = ?, email_verified_at = ?, pending_email = NULL WHERE id = ?`,
      )
      .run(newEmail, verifiedAt, userId);
  }

  updatePasswordHash(userId: string, passwordHash: string): void {
    this.db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(passwordHash, userId);
  }

  /**
   * Revoke sessions for a user, optionally keeping one (current device).
   * Refresh tokens follow the same rule: keeping an access token keeps
   * its whole family; everything else (other families + legacy rows)
   * loses access AND refresh, so a revoked device cannot refresh back in.
   */
  deleteSessionsForUser(userId: string, exceptTokenHash?: string): number {
    let keepFamilyId: string | null = null;
    if (exceptTokenHash) {
      const row = this.db
        .prepare(`SELECT family_id FROM auth_sessions WHERE token_hash = ? AND user_id = ?`)
        .get(exceptTokenHash, userId) as { family_id?: unknown } | undefined;
      keepFamilyId = row?.family_id != null ? String(row.family_id) : null;
    }
    if (keepFamilyId) {
      this.db
        .prepare(`DELETE FROM refresh_tokens WHERE user_id = ? AND family_id != ?`)
        .run(userId, keepFamilyId);
    } else {
      this.db.prepare(`DELETE FROM refresh_tokens WHERE user_id = ?`).run(userId);
    }
    const res = exceptTokenHash
      ? this.db
          .prepare(
            keepFamilyId
              ? `DELETE FROM auth_sessions WHERE user_id = ? AND (family_id IS NULL OR family_id != ?)`
              : `DELETE FROM auth_sessions WHERE user_id = ? AND token_hash != ?`,
          )
          .run(userId, keepFamilyId ?? exceptTokenHash)
      : this.db.prepare(`DELETE FROM auth_sessions WHERE user_id = ?`).run(userId);
    return Number(res.changes);
  }

  createRefreshToken(token: StoredRefreshToken): void {
    this.db
      .prepare(
        `INSERT INTO refresh_tokens (token_hash, family_id, user_id, created_at, expires_at, rotated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(token.tokenHash, token.familyId, token.userId, token.createdAt, token.expiresAt, token.rotatedAt);
  }

  getRefreshToken(tokenHash: string): StoredRefreshToken | null {
    const row = this.db
      .prepare(`SELECT * FROM refresh_tokens WHERE token_hash = ?`)
      .get(tokenHash) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      tokenHash: String(row.token_hash),
      familyId: String(row.family_id),
      userId: String(row.user_id),
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
      rotatedAt: row.rotated_at != null ? Number(row.rotated_at) : null,
    };
  }

  /** Mark a refresh token rotated. Only succeeds once (active -> rotated). */
  markRefreshTokenRotated(tokenHash: string, rotatedAt: number): boolean {
    const res = this.db
      .prepare(`UPDATE refresh_tokens SET rotated_at = ? WHERE token_hash = ? AND rotated_at IS NULL`)
      .run(rotatedAt, tokenHash);
    return res.changes > 0;
  }

  /** Revoke a whole token family: every access + refresh token in it. */
  deleteTokenFamily(familyId: string): void {
    this.db.prepare(`DELETE FROM refresh_tokens WHERE family_id = ?`).run(familyId);
    this.db.prepare(`DELETE FROM auth_sessions WHERE family_id = ?`).run(familyId);
  }

  deleteExpiredRefreshTokens(nowMs: number): number {
    const res = this.db.prepare(`DELETE FROM refresh_tokens WHERE expires_at <= ?`).run(nowMs);
    return Number(res.changes);
  }

  createAuthToken(token: StoredAuthToken): void {
    this.db
      .prepare(
        `INSERT INTO auth_tokens (token_hash, user_id, purpose, email, created_at, expires_at, used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        token.tokenHash,
        token.userId,
        token.purpose,
        token.email,
        token.createdAt,
        token.expiresAt,
        token.usedAt,
      );
  }

  getAuthToken(tokenHash: string): StoredAuthToken | null {
    const row = this.db
      .prepare(`SELECT * FROM auth_tokens WHERE token_hash = ?`)
      .get(tokenHash) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      tokenHash: String(row.token_hash),
      userId: String(row.user_id),
      purpose: String(row.purpose) as AuthTokenPurpose,
      email: String(row.email),
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
      usedAt: row.used_at != null ? Number(row.used_at) : null,
    };
  }

  /** Single-use consumption: only succeeds if unused. Returns false on replay. */
  consumeAuthToken(tokenHash: string, usedAt: number): boolean {
    const res = this.db
      .prepare(`UPDATE auth_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL`)
      .run(usedAt, tokenHash);
    return res.changes > 0;
  }

  /** Invalidate outstanding tokens (e.g. older confirmation links when a new one is issued). */
  deleteAuthTokensForUser(userId: string, purpose?: AuthTokenPurpose): number {
    const res = purpose
      ? this.db
          .prepare(`DELETE FROM auth_tokens WHERE user_id = ? AND purpose = ? AND used_at IS NULL`)
          .run(userId, purpose)
      : this.db.prepare(`DELETE FROM auth_tokens WHERE user_id = ? AND used_at IS NULL`).run(userId);
    return Number(res.changes);
  }

  deleteExpiredAuthTokens(nowMs: number): number {
    const res = this.db.prepare(`DELETE FROM auth_tokens WHERE expires_at <= ?`).run(nowMs);
    return Number(res.changes);
  }

  /**
   * Session cap: a token family counts as ONE session (its many rotated
   * access rows must not evict other devices), a legacy row counts as
   * one. Oldest units by last activity are revoked whole.
   */
  pruneExcessUserSessions(userId: string, maxSessions: number): void {
    if (maxSessions <= 0) return;
    const units = this.db
      .prepare(
        `SELECT COALESCE(family_id, token_hash) AS unit,
                MAX(last_seen_at) AS seen
           FROM auth_sessions WHERE user_id = ?
          GROUP BY unit ORDER BY seen DESC`,
      )
      .all(userId) as Array<{ unit?: unknown }>;
    for (const row of units.slice(maxSessions)) {
      const unit = String(row.unit);
      // Family ids are uuids; legacy units are token hashes. Deleting by
      // both keys is safe: a hash never equals a family id.
      this.deleteTokenFamily(unit);
      this.db
        .prepare(`DELETE FROM auth_sessions WHERE user_id = ? AND token_hash = ?`)
        .run(userId, unit);
    }
  }

  // ── Verified Telegram user bindings, bot subscribers & broadcast audit ──

  createTelegramLinkCode(record: Omit<TelegramLinkCodeRecord, "usedAt">): void {
    this.db
      .prepare(
        `INSERT INTO telegram_link_codes (code, user_id, expected_handle, expires_at, used_at, created_at)
         VALUES (?, ?, ?, ?, NULL, ?)`,
      )
      .run(record.code, record.userId, record.expectedHandle, record.expiresAt, record.createdAt);
  }

  getTelegramLinkCode(code: string): TelegramLinkCodeRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM telegram_link_codes WHERE code = ?`)
      .get(code) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      code: String(row.code),
      userId: String(row.user_id),
      expectedHandle: String(row.expected_handle ?? ""),
      expiresAt: Number(row.expires_at),
      usedAt: row.used_at != null ? Number(row.used_at) : null,
      createdAt: Number(row.created_at),
    };
  }

  getActiveTelegramLinkCode(userId: string): TelegramLinkCodeRecord | null {
    const now = Date.now();
    const row = this.db
      .prepare(
        `SELECT * FROM telegram_link_codes
         WHERE user_id = ? AND used_at IS NULL AND expires_at > ?
         ORDER BY created_at DESC
         LIMIT 1`,
      )
      .get(userId, now) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      code: String(row.code),
      userId: String(row.user_id),
      expectedHandle: String(row.expected_handle ?? ""),
      expiresAt: Number(row.expires_at),
      usedAt: row.used_at != null ? Number(row.used_at) : null,
      createdAt: Number(row.created_at),
    };
  }

  expireUnusedTelegramLinkCodes(userId: string): void {
    this.db
      .prepare(
        `UPDATE telegram_link_codes SET used_at = ? WHERE user_id = ? AND used_at IS NULL`,
      )
      .run(Date.now(), userId);
  }

  markTelegramLinkCodeUsed(code: string): void {
    this.db
      .prepare(`UPDATE telegram_link_codes SET used_at = ? WHERE code = ?`)
      .run(Date.now(), code);
  }

  upsertVerifiedTelegramLink(input: {
    userId: string;
    chatId: string;
    tgUsername: string;
    tgFirstName: string;
    expectedHandle: string;
  }): TelegramLinkRecord {
    const now = Date.now();
    // Ensure a Telegram chat_id belongs to only one active Kandl account (soft-deactivate prior binding)
    this.db
      .prepare(
        `UPDATE telegram_links
         SET is_active = 0, deleted_at = ?, updated_at = ?
         WHERE chat_id = ? AND user_id != ? AND is_active = 1`,
      )
      .run(now, now, input.chatId, input.userId);

    this.db
      .prepare(
        `INSERT INTO telegram_links (
           user_id, chat_id, tg_username, tg_first_name, expected_handle,
           verified, alerts_enabled, broadcast_opt_in, is_active, deleted_at, verified_at, updated_at
         )
         VALUES (?, ?, ?, ?, ?, 1, 1, 1, 1, NULL, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           chat_id = excluded.chat_id,
           tg_username = excluded.tg_username,
           tg_first_name = excluded.tg_first_name,
           expected_handle = excluded.expected_handle,
           verified = 1,
           alerts_enabled = 1,
           broadcast_opt_in = 1,
           is_active = 1,
           deleted_at = NULL,
           verified_at = excluded.verified_at,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.userId,
        input.chatId,
        input.tgUsername.toLowerCase().replace(/^@/, ""),
        input.tgFirstName,
        input.expectedHandle,
        now,
        now,
      );

    this.upsertTelegramBotUser({
      chatId: input.chatId,
      tgUsername: input.tgUsername,
      tgFirstName: input.tgFirstName,
    });

    return this.getTelegramLink(input.userId)!;
  }

  getTelegramLink(userId: string): TelegramLinkRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM telegram_links WHERE user_id = ? AND is_active = 1`)
      .get(userId) as Record<string, unknown> | undefined;
    return row ? mapTelegramLinkRow(row) : null;
  }

  getTelegramLinkByChatId(chatId: string): TelegramLinkRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM telegram_links WHERE chat_id = ? AND is_active = 1`)
      .get(chatId) as Record<string, unknown> | undefined;
    return row ? mapTelegramLinkRow(row) : null;
  }

  updateTelegramLinkPrefs(
    userId: string,
    patch: { alertsEnabled?: boolean; broadcastOptIn?: boolean },
  ): TelegramLinkRecord | null {
    const cur = this.getTelegramLink(userId);
    if (!cur) return null;
    const alertsEnabled = patch.alertsEnabled ?? cur.alertsEnabled;
    const broadcastOptIn = patch.broadcastOptIn ?? cur.broadcastOptIn;
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE telegram_links
         SET alerts_enabled = ?, broadcast_opt_in = ?, updated_at = ?
         WHERE user_id = ? AND is_active = 1`,
      )
      .run(alertsEnabled ? 1 : 0, broadcastOptIn ? 1 : 0, now, userId);

    if (patch.broadcastOptIn !== undefined) {
      this.db
        .prepare(
          `UPDATE telegram_bot_users
           SET broadcast_opt_in = ?, updated_at = ?
           WHERE chat_id = ?`,
        )
        .run(broadcastOptIn ? 1 : 0, now, cur.chatId);
    }
    return this.getTelegramLink(userId);
  }

  softUnlinkTelegram(userId: string): boolean {
    const now = Date.now();
    const res = this.db
      .prepare(
        `UPDATE telegram_links
         SET is_active = 0, alerts_enabled = 0, deleted_at = ?, updated_at = ?
         WHERE user_id = ? AND is_active = 1`,
      )
      .run(now, now, userId);
    return res.changes > 0;
  }

  softDeactivateTelegramChat(chatId: string): void {
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE telegram_links
         SET is_active = 0, alerts_enabled = 0, broadcast_opt_in = 0, deleted_at = ?, updated_at = ?
         WHERE chat_id = ? AND is_active = 1`,
      )
      .run(now, now, chatId);
    this.db
      .prepare(
        `UPDATE telegram_bot_users
         SET is_active = 0, broadcast_opt_in = 0, deleted_at = ?, updated_at = ?
         WHERE chat_id = ? AND is_active = 1`,
      )
      .run(now, now, chatId);
  }

  upsertTelegramBotUser(input: {
    chatId: string;
    tgUsername: string;
    tgFirstName: string;
  }): void {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO telegram_bot_users (
           chat_id, tg_username, tg_first_name, broadcast_opt_in, is_active, deleted_at, started_at, updated_at
         )
         VALUES (?, ?, ?, 1, 1, NULL, ?, ?)
         ON CONFLICT(chat_id) DO UPDATE SET
           tg_username = excluded.tg_username,
           tg_first_name = excluded.tg_first_name,
           is_active = 1,
           deleted_at = NULL,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.chatId,
        input.tgUsername.toLowerCase().replace(/^@/, ""),
        input.tgFirstName,
        now,
        now,
      );
  }

  setTelegramBotUserBroadcastOptIn(chatId: string, optIn: boolean): void {
    const now = Date.now();
    this.db
      .prepare(`UPDATE telegram_bot_users SET broadcast_opt_in = ?, updated_at = ? WHERE chat_id = ?`)
      .run(optIn ? 1 : 0, now, chatId);
    this.db
      .prepare(`UPDATE telegram_links SET broadcast_opt_in = ?, updated_at = ? WHERE chat_id = ? AND is_active = 1`)
      .run(optIn ? 1 : 0, now, chatId);
  }

  listActiveVerifiedTelegramLinks(): TelegramLinkRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM telegram_links WHERE verified = 1 AND is_active = 1`)
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapTelegramLinkRow);
  }

  listActiveBroadcastBotUsers(): TelegramBotUserRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM telegram_bot_users WHERE is_active = 1 AND broadcast_opt_in = 1`)
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      chatId: String(r.chat_id),
      tgUsername: String(r.tg_username ?? ""),
      tgFirstName: String(r.tg_first_name ?? ""),
      broadcastOptIn: Number(r.broadcast_opt_in) === 1,
      isActive: Number(r.is_active) === 1,
      deletedAt: r.deleted_at != null ? Number(r.deleted_at) : null,
      startedAt: Number(r.started_at),
      updatedAt: Number(r.updated_at),
    }));
  }

  recordTelegramBroadcast(rec: TelegramBroadcastRecord): void {
    this.db
      .prepare(
        `INSERT INTO telegram_broadcasts (id, sender_user_id, target_tier, message, total_targets, sent_count, failed_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        rec.id,
        rec.senderUserId,
        rec.targetTier,
        rec.message,
        rec.totalTargets,
        rec.sentCount,
        rec.failedCount,
        rec.createdAt,
      );
  }

  listTelegramBroadcasts(limit = 30): TelegramBroadcastRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM telegram_broadcasts ORDER BY created_at DESC LIMIT ?`)
      .all(Math.min(100, Math.max(1, limit))) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      senderUserId: String(r.sender_user_id),
      targetTier: String(r.target_tier) as TelegramBroadcastRecord["targetTier"],
      message: String(r.message),
      totalTargets: Number(r.total_targets),
      sentCount: Number(r.sent_count),
      failedCount: Number(r.failed_count),
      createdAt: Number(r.created_at),
    }));
  }

  close(): void {
    this.db.close();
  }
}

function mapUserRow(r: Record<string, unknown>): StoredUser {
  return {
    id: String(r.id),
    email: String(r.email),
    name: String(r.name ?? ""),
    passwordHash: String(r.password_hash),
    createdAt: Number(r.created_at ?? 0),
    username: r.username != null ? String(r.username) : null,
    emailVerifiedAt: r.email_verified_at != null ? Number(r.email_verified_at) : null,
    pendingEmail: r.pending_email != null ? String(r.pending_email) : null,
  };
}

function mapInviteRow(r: Record<string, unknown>): StoredInvite {
  return {
    id: String(r.id),
    codeHash: String(r.code_hash),
    email: r.email != null ? String(r.email) : null,
    note: String(r.note ?? ""),
    createdBy: String(r.created_by ?? ""),
    createdAt: Number(r.created_at ?? 0),
    expiresAt: Number(r.expires_at ?? 0),
    usedAt: r.used_at != null ? Number(r.used_at) : null,
    usedBy: r.used_by != null ? String(r.used_by) : null,
    revokedAt: r.revoked_at != null ? Number(r.revoked_at) : null,
  };
}

function mapAccessRequestRow(r: Record<string, unknown>): StoredAccessRequest {
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    email: String(r.email),
    telegram: r.telegram != null ? String(r.telegram) : null,
    note: r.note != null ? String(r.note) : null,
    status: String(r.status) as AccessRequestStatus,
    createdAt: Number(r.created_at ?? 0),
    decidedAt: r.decided_at != null ? Number(r.decided_at) : null,
    inviteId: r.invite_id != null ? String(r.invite_id) : null,
  };
}

function mapTelegramLinkRow(r: Record<string, unknown>): TelegramLinkRecord {
  return {
    userId: String(r.user_id),
    chatId: String(r.chat_id),
    tgUsername: String(r.tg_username ?? ""),
    tgFirstName: String(r.tg_first_name ?? ""),
    expectedHandle: String(r.expected_handle ?? ""),
    verified: Number(r.verified) === 1,
    alertsEnabled: Number(r.alerts_enabled) === 1,
    broadcastOptIn: Number(r.broadcast_opt_in) === 1,
    isActive: Number(r.is_active) === 1,
    deletedAt: r.deleted_at != null ? Number(r.deleted_at) : null,
    verifiedAt: r.verified_at != null ? Number(r.verified_at) : null,
    updatedAt: Number(r.updated_at),
  };
}

function mapLayoutRow(r: Record<string, unknown>): LayoutMeta {
  return {
    id: String(r.id),
    ownerId: String(r.owner_id),
    name: String(r.name ?? "My layout"),
    rev: Number(r.rev ?? 1),
    sharing: Number(r.sharing ?? 0) === 1,
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
    lastOpenedAt: Number(r.last_opened_at ?? 0),
  };
}

function mapAlertRow(r: Record<string, unknown>): PriceAlert {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    symbol: String(r.symbol),
    condition: String(r.condition) as PriceAlert["condition"],
    targetPrice: Number(r.target_price),
    note: String(r.note ?? ""),
    enabled: Number(r.enabled) === 1,
    oneShot: Number(r.one_shot) === 1,
    sound: String(r.sound ?? "chime"),
    telegramEnabled: r.telegram_enabled === undefined ? true : Number(r.telegram_enabled) === 1,
    lastFiredAt: Number(r.last_fired_at ?? 0),
    createdAt: Number(r.created_at ?? 0),
  };
}
