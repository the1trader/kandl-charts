import crypto from "node:crypto";
import type { HubConfig } from "../config.ts";
import type { SqliteStore } from "../store/sqliteStore.ts";
import type { TickData } from "./barAggregator.ts";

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
  if (d.type === "trendline") {
    if (d.time == null || d.time2 == null || d.price2 == null) return null;
    const dt = d.time2 - d.time;
    if (dt === 0) return null;
    const slope = (d.price2 - d.price) / dt;
    return d.price + slope * (nowSec - d.time);
  }
  return null;
}

export class AlertEngine {
  private readonly prevPrices = new Map<string, number>();
  private readonly drawingCooldowns = new Map<string, number>();
  private readonly listeners = new Set<(event: TriggeredAlertEvent) => void>();

  constructor(
    private readonly store: SqliteStore,
    private readonly config: HubConfig,
  ) {}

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

    // 1. Evaluate synced chart drawing alerts (`oc_drawings_<SYMBOL>`)
    const drawingSets = this.store.listDrawingStorageBySymbol(sym);
    for (const row of drawingSets) {
      let drawings: StoredDrawing[] = [];
      try {
        const parsed = JSON.parse(row.value) as unknown;
        if (Array.isArray(parsed)) drawings = parsed as StoredDrawing[];
      } catch {
        continue;
      }

      for (const d of drawings) {
        const target = drawingLinePriceAt(d, nowSec);
        if (target == null) continue;
        // Straddle check (same logic as OpenCharts line-alerts.ts)
        if ((prev < target) === (price < target)) continue;

        const cooldownKey = `${row.userId}:${sym}:${d.id}`;
        const lastFired = this.drawingCooldowns.get(cooldownKey) ?? 0;
        if (nowMs - lastFired < this.config.telegramCooldownSec * 1000) continue;
        this.drawingCooldowns.set(cooldownKey, nowMs);

        const direction: "above" | "below" = price >= target ? "above" : "below";
        const label = d.label?.trim() || `${d.type} @ ${target.toFixed(5).replace(/\.?0+$/, "")}`;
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

    // 2. Evaluate explicit price alerts (`alerts` table)
    const alerts = this.store.listActiveAlertsForSymbol(sym);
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
      this.dispatch({
        userId: alert.userId,
        source: "price_alert",
        symbol: sym,
        price,
        target,
        direction: price >= target ? "above" : "below",
        label: alert.note || `${sym} ${alert.condition} ${target}`,
        sound: alert.sound || "chime",
        telegramEnabled: alert.telegramEnabled,
        timestamp: tick.timestamp,
      });
    }
  }

  async sendTelegramTest(message?: string): Promise<{ ok: boolean; error?: string }> {
    if (!this.config.telegramBotToken || !this.config.telegramChatId) {
      return {
        ok: false,
        error: "TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is not configured in .env",
      };
    }
    return this.postTelegram(
      message || `✅ *${this.config.brandName} Alerts Connected*\nLive Exness alert bridge is ready.`,
    );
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
    const text = [
      `*${this.config.brandName} Alert* — *${ev.symbol}*`,
      `${arrow} \`${ev.target}\``,
      `Current: \`${ev.price}\``,
      ev.label ? `Note: ${ev.label}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    void this.postTelegram(text);
  }

  private async postTelegram(text: string): Promise<{ ok: boolean; error?: string }> {
    if (!this.config.telegramBotToken || !this.config.telegramChatId) {
      return { ok: false, error: "Telegram not configured" };
    }
    try {
      const res = await fetch(
        `https://api.telegram.org/bot${this.config.telegramBotToken}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: this.config.telegramChatId,
            text,
            parse_mode: "Markdown",
            disable_web_page_preview: true,
          }),
        },
      );
      if (!res.ok) {
        const body = await res.text();
        console.error("[AlertEngine] Telegram send failed:", res.status, body);
        return { ok: false, error: `Telegram HTTP ${res.status}: ${body}` };
      }
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[AlertEngine] Telegram error:", msg);
      return { ok: false, error: msg };
    }
  }
}
