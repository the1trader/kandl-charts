import crypto from "node:crypto";
import type { HubConfig } from "../config.ts";
import type { SqliteStore } from "../store/sqliteStore.ts";
import type { TickData } from "./barAggregator.ts";
import { escapeHtml, TelegramBotService } from "./telegramBot.ts";

interface StoredDrawing {
  id: string;
  type: string;
  price: number;
  time?: number;
  time2?: number;
  price2?: number;
  label?: string;
  alertEnabled?: boolean;
}

export interface TriggeredAlertEvent {
  userId: string;
  source: "drawing" | "price_alert";
  symbol: string;
  price: number;
  target: number;
  direction: "above" | "below";
  label: string;
  sound: string;
  telegramEnabled: boolean;
  timestamp: number;
}

export function drawingLinePriceAt(d: StoredDrawing, nowSec: number): number | null {
  if (!d.alertEnabled) return null;
  if (d.type === "horizontal") return typeof d.price === "number" ? d.price : null;
  if (d.type === "horizontal-ray") {
    if (typeof d.price !== "number") return null;
    if (d.time != null && nowSec < d.time) return null;
    return d.price;
  }
  if (d.type === "trendline") {
    if (d.time == null || d.time2 == null || d.price2 == null) return null;
    const dt = d.time2 - d.time;
    if (dt === 0) return null;
    const slope = (d.price2 - d.price) / dt;
    return d.price + slope * (nowSec - d.time);
  }
  return null;
}

/** TradingView-style alert message placeholder interpolation ({{ticker}}, {{close}}, {{bid}}, {{ask}}, {{target}}, {{time}}). */
export function renderAlertMessage(
  template: string,
  ctx: {
    symbol: string;
    price: number;
    bid: number;
    ask: number;
    target: number;
    timestamp: number;
  },
): string {
  if (!template || !template.includes("{{")) return template;
  const fmt = (n: number) => Number(n.toFixed(5)).toString();
  const iso = new Date(ctx.timestamp).toISOString();
  const replacements: Record<string, string> = {
    ticker: ctx.symbol,
    symbol: ctx.symbol,
    close: fmt(ctx.price),
    price: fmt(ctx.price),
    bid: fmt(ctx.bid),
    ask: fmt(ctx.ask),
    target: fmt(ctx.target),
    time: iso,
    timenow: iso,
  };
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (full, key: string) => {
    const val = replacements[key.toLowerCase()];
    return val !== undefined ? val : full;
  });
}

export class AlertEngine {
  private readonly prevPrices = new Map<string, number>();
  private readonly drawingCooldowns = new Map<string, number>();
  private readonly listeners = new Set<(event: TriggeredAlertEvent) => void>();
  private readonly telegram: TelegramBotService;

  // Version-gated in-memory caches so tick evaluation does ZERO SQLite scans
  // and ZERO JSON.parse() calls on the hot path unless drawings/alerts changed.
  private cachedDrawingsVersion = -1;
  private readonly drawingsBySymbol = new Map<string, Array<{ userId: string; drawings: StoredDrawing[] }>>();
  private cachedAlertsVersion = -1;
  private readonly alertsBySymbol = new Map<string, ReturnType<SqliteStore["listActiveAlertsForSymbol"]>>();

  constructor(
    private readonly store: SqliteStore,
    private readonly config: HubConfig,
    telegram?: TelegramBotService,
  ) {
    this.telegram = telegram ?? new TelegramBotService(store, config);
  }

  private getCachedDrawings(sym: string): Array<{ userId: string; drawings: StoredDrawing[] }> {
    const ver = this.store.getDrawingsVersion();
    if (ver !== this.cachedDrawingsVersion) {
      this.drawingsBySymbol.clear();
      this.cachedDrawingsVersion = ver;
    }
    const existing = this.drawingsBySymbol.get(sym);
    if (existing) return existing;

    const rawRows = this.store.listDrawingStorageBySymbol(sym);
    const parsedRows: Array<{ userId: string; drawings: StoredDrawing[] }> = [];
    for (const row of rawRows) {
      try {
        const parsed = JSON.parse(row.value) as unknown;
        if (!Array.isArray(parsed)) continue;
        // Retain only alert-enabled drawings to keep tick evaluation O(active-alerts)
        const alertable = (parsed as StoredDrawing[]).filter((d) => Boolean(d?.alertEnabled));
        if (alertable.length > 0) {
          parsedRows.push({ userId: row.userId, drawings: alertable });
        }
      } catch {
        /* ignore malformed drawing JSON */
      }
    }
    this.drawingsBySymbol.set(sym, parsedRows);
    return parsedRows;
  }

  private getCachedActiveAlerts(sym: string) {
    const ver = this.store.getAlertsVersion();
    if (ver !== this.cachedAlertsVersion) {
      this.alertsBySymbol.clear();
      this.cachedAlertsVersion = ver;
    }
    const existing = this.alertsBySymbol.get(sym);
    if (existing) return existing;
    const loaded = this.store.listActiveAlertsForSymbol(sym);
    this.alertsBySymbol.set(sym, loaded);
    return loaded;
  }

  private pruneCooldowns(nowMs: number): void {
    if (this.drawingCooldowns.size <= 2048) return;
    const ttlMs = this.config.telegramCooldownSec * 1000;
    for (const [k, at] of this.drawingCooldowns) {
      if (nowMs - at >= ttlMs) this.drawingCooldowns.delete(k);
    }
  }

  onAlert(listener: (event: TriggeredAlertEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  evaluateTick(tick: TickData): void {
    const sym = tick.symbol.toUpperCase();
    const price = (tick.bid + tick.ask) / 2;
    const prev = this.prevPrices.get(sym);
    this.prevPrices.set(sym, price);

    if (prev == null || prev === price) return;
    const nowSec = Math.floor(tick.timestamp / 1000);
    const nowMs = Date.now();

    // 1. Evaluate synced chart drawing alerts (`oc_drawings_<SYMBOL>`) from in-memory cache
    this.pruneCooldowns(nowMs);
    const drawingSets = this.getCachedDrawings(sym);
    for (const row of drawingSets) {
      for (const d of row.drawings) {
        const target = drawingLinePriceAt(d, nowSec);
        if (target == null) continue;
        // Straddle check (same logic as OpenCharts line-alerts.ts)
        if ((prev < target) === (price < target)) continue;

        const cooldownKey = `${row.userId}:${sym}:${d.id}`;
        const lastFired = this.drawingCooldowns.get(cooldownKey) ?? 0;
        if (nowMs - lastFired < this.config.telegramCooldownSec * 1000) continue;
        this.drawingCooldowns.set(cooldownKey, nowMs);

        const direction: "above" | "below" = price >= target ? "above" : "below";
        const rawLabel =
          d.label?.trim() || `${d.type} @ ${target.toFixed(5).replace(/\.?0+$/, "")}`;
        const label = renderAlertMessage(rawLabel, {
          symbol: sym,
          price,
          bid: tick.bid,
          ask: tick.ask,
          target,
          timestamp: tick.timestamp,
        });
        this.dispatch({
          userId: row.userId,
          source: "drawing",
          symbol: sym,
          price,
          target,
          direction,
          label,
          sound: "chime",
          telegramEnabled: true,
          timestamp: tick.timestamp,
        });
      }
    }

    // 2. Evaluate explicit price alerts (`alerts` table) from in-memory cache
    const alerts = this.getCachedActiveAlerts(sym);
    for (const alert of alerts) {
      const target = alert.targetPrice;
      const crossedUp = prev < target && price >= target;
      const crossedDown = prev > target && price <= target;
      const hit =
        (alert.condition === "above" && crossedUp) ||
        (alert.condition === "below" && crossedDown) ||
        (alert.condition === "cross" && (crossedUp || crossedDown));

      if (!hit) continue;
      if (!alert.oneShot && nowMs - alert.lastFiredAt < this.config.telegramCooldownSec * 1000) {
        continue;
      }

      this.store.markAlertFired(alert.id, alert.oneShot);
      const rawLabel = alert.note || `${sym} ${alert.condition} ${target}`;
      const label = renderAlertMessage(rawLabel, {
        symbol: sym,
        price,
        bid: tick.bid,
        ask: tick.ask,
        target,
        timestamp: tick.timestamp,
      });
      this.dispatch({
        userId: alert.userId,
        source: "price_alert",
        symbol: sym,
        price,
        target,
        direction: price >= target ? "above" : "below",
        label,
        sound: alert.sound || "chime",
        telegramEnabled: alert.telegramEnabled,
        timestamp: tick.timestamp,
      });
    }
  }

  async sendTelegramTest(userId = "owner", message?: string): Promise<{ ok: boolean; error?: string }> {
    return this.telegram.sendTestAlert(userId, message);
  }

  private dispatch(ev: TriggeredAlertEvent): void {
    try {
      this.store.recordAlertLog({
        id: crypto.randomUUID(),
        userId: ev.userId,
        source: ev.source,
        symbol: ev.symbol,
        price: ev.price,
        target: ev.target,
        direction: ev.direction,
        label: ev.label,
        timestamp: ev.timestamp,
      });
    } catch {
      /* non-fatal log failure */
    }

    for (const listener of this.listeners) {
      try {
        listener(ev);
      } catch {
        /* ignore subscriber errors */
      }
    }

    if (!ev.telegramEnabled) return;

    const arrow = ev.direction === "above" ? "🟢 Crossed Above" : "🔴 Crossed Below";
    const html = [
      `<b>${escapeHtml(this.config.brandName)} Alert</b> — <b>${escapeHtml(ev.symbol)}</b>`,
      `${arrow} <code>${escapeHtml(String(ev.target))}</code>`,
      `Current: <code>${escapeHtml(String(ev.price))}</code>`,
      ev.label ? `Note: ${escapeHtml(ev.label)}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    void this.telegram.sendAlertToUser(ev.userId, html);
  }
}
