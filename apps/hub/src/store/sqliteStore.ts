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
  lastFiredAt: number;
  createdAt: number;
}

export class SqliteStore {
  private readonly db: DatabaseSyncType;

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

      CREATE TABLE IF NOT EXISTS alerts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        condition TEXT NOT NULL,
        target_price REAL NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        one_shot INTEGER NOT NULL DEFAULT 1,
        last_fired_at INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_alerts_symbol
        ON alerts(symbol, enabled);
    `);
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
    const limit = Math.min(2000, Math.max(1, Math.floor(opts?.limit ?? 500)));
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

  getStorage(userId: string, key: string): string | null {
    const row = this.db
      .prepare(`SELECT value FROM kv_storage WHERE user_id = ? AND key = ?`)
      .get(userId, key) as { value: string } | undefined;
    return row?.value ?? null;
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
  }

  removeStorage(userId: string, key: string): void {
    this.db
      .prepare(`DELETE FROM kv_storage WHERE user_id = ? AND key = ?`)
      .run(userId, key);
  }

  listDrawingStorageBySymbol(symbol: string): Array<{ userId: string; value: string }> {
    const key = `oc_drawings_${symbol.toUpperCase()}`;
    return this.db
      .prepare(`SELECT user_id AS userId, value FROM kv_storage WHERE key = ?`)
      .all(key) as Array<{ userId: string; value: string }>;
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

  createAlert(alert: Omit<PriceAlert, "lastFiredAt" | "createdAt">): PriceAlert {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO alerts (id, user_id, symbol, condition, target_price, note, enabled, one_shot, last_fired_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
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
        now,
      );
    return { ...alert, symbol: alert.symbol.toUpperCase(), lastFiredAt: 0, createdAt: now };
  }

  markAlertFired(id: string, disable: boolean): void {
    this.db
      .prepare(`UPDATE alerts SET last_fired_at = ?, enabled = ? WHERE id = ?`)
      .run(Date.now(), disable ? 0 : 1, id);
  }

  deleteAlert(id: string, userId: string): boolean {
    const res = this.db
      .prepare(`DELETE FROM alerts WHERE id = ? AND user_id = ?`)
      .run(id, userId);
    return res.changes > 0;
  }

  close(): void {
    this.db.close();
  }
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
    lastFiredAt: Number(r.last_fired_at ?? 0),
    createdAt: Number(r.created_at ?? 0),
  };
}
