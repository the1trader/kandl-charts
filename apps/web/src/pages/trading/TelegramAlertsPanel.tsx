import { Bell, CheckCircle2, Plus, Send, Trash2, Wifi } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getHubFeedStatus,
  kandlAlertsApi,
  subscribeHubFeedStatus,
  type PriceAlertItem,
} from "../../adapter/kandl-hub.ts";
import { toast } from "../../services/toast.ts";
import type { DrawingLine } from "./constants.ts";

export interface TelegramAlertsPanelProps {
  symbol: string;
  currentPrice?: number;
  drawings: DrawingLine[];
}

export function TelegramAlertsPanel({
  symbol,
  currentPrice,
  drawings,
}: TelegramAlertsPanelProps) {
  const [alerts, setAlerts] = useState<PriceAlertItem[]>([]);
  const feedStatus = useSyncExternalStore(subscribeHubFeedStatus, getHubFeedStatus);
  const [telegramReady, setTelegramReady] = useState<boolean | null>(null);
  const [targetPrice, setTargetPrice] = useState("");
  const [condition, setCondition] = useState<"above" | "below" | "cross">("cross");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([kandlAlertsApi.list(), kandlAlertsApi.health()])
      .then(([list, health]) => {
        if (!active) return;
        setAlerts(list);
        setTelegramReady(health.telegramConfigured);
      })
      .catch(() => {
        /* hub offline */
      });
    return () => {
      active = false;
    };
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const priceNum = Number(targetPrice);
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      toast.error("Invalid price", "Enter a valid target price");
      return;
    }
    setBusy(true);
    try {
      const created = await kandlAlertsApi.create({
        symbol,
        condition,
        targetPrice: priceNum,
        note: note.trim(),
        oneShot: true,
      });
      setAlerts((prev) => [created, ...prev]);
      setTargetPrice("");
      setNote("");
      toast.success("Alert added", `${symbol} @ ${priceNum} synced to Telegram`);
    } catch (err) {
      toast.error("Alert failed", err instanceof Error ? err.message : "Failed to create alert");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await kandlAlertsApi.remove(id);
      setAlerts((prev) => prev.filter((a) => a.id !== id));
    } catch {
      toast.error("Delete failed", "Failed to remove alert");
    }
  };

  const handleTestTelegram = async () => {
    setBusy(true);
    try {
      const res = await kandlAlertsApi.sendTest();
      if (res.ok) toast.success("Telegram connected", "Test message sent to your bot!");
      else toast.error("Telegram failed", res.error || "Telegram test failed");
    } catch (err) {
      toast.error("Telegram failed", err instanceof Error ? err.message : "Telegram test failed");
    } finally {
      setBusy(false);
    }
  };

  const drawingAlerts = drawings.filter((d) => d.alertEnabled);

  return (
    <div className="flex flex-col h-full text-xs">
      {/* Feed & Telegram Status */}
      <div className="p-3 border-b border-border space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-foreground flex items-center gap-1.5">
            <Bell className="h-3.5 w-3.5 text-primary" />
            Telegram Alerts
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleTestTelegram()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-secondary hover:bg-secondary/80 text-[11px] font-medium"
          >
            <Send className="h-3 w-3" />
            Test Bot
          </button>
        </div>

        <div className="flex items-center justify-between text-[11px] text-muted-foreground bg-secondary/40 rounded px-2 py-1.5">
          <span className="flex items-center gap-1.5">
            <Wifi
              className={`h-3 w-3 ${
                feedStatus.feedSource === "exness-mt5"
                  ? "text-emerald-400"
                  : feedStatus.feedSource === "simulated"
                    ? "text-amber-400"
                    : "text-rose-400"
              }`}
            />
            {feedStatus.feedSource === "exness-mt5"
              ? `Exness MT5 Live${feedStatus.server ? ` · ${feedStatus.server}` : ""}`
              : feedStatus.feedSource === "simulated"
                ? "Simulated Feed (MT5 offline)"
                : "Waiting for MT5 Bridge"}
          </span>
          {telegramReady !== null && (
            <span
              className={
                telegramReady ? "text-emerald-400 font-medium" : "text-amber-400 font-medium"
              }
            >
              {telegramReady ? "Bot Ready" : "No Bot Token"}
            </span>
          )}
        </div>
      </div>

      {/* Quick Create Price Alert */}
      <form onSubmit={(e) => void handleCreate(e)} className="p-3 border-b border-border space-y-2">
        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span>New Alert ({symbol})</span>
          {currentPrice != null && (
            <button
              type="button"
              onClick={() => setTargetPrice(String(currentPrice))}
              className="text-primary hover:underline"
            >
              Use {currentPrice}
            </button>
          )}
        </div>
        <div className="flex gap-1.5">
          <select
            value={condition}
            onChange={(e) => setCondition(e.target.value as "above" | "below" | "cross")}
            className="bg-background border border-border rounded px-2 py-1.5 text-xs"
          >
            <option value="cross">Cross</option>
            <option value="above">Above</option>
            <option value="below">Below</option>
          </select>
          <input
            type="number"
            step="any"
            placeholder="Price"
            value={targetPrice}
            onChange={(e) => setTargetPrice(e.target.value)}
            className="flex-1 min-w-0 bg-background border border-border rounded px-2 py-1.5 text-xs"
          />
        </div>
        <div className="flex gap-1.5">
          <input
            type="text"
            placeholder="Note (e.g. Asia High Sweep)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="flex-1 min-w-0 bg-background border border-border rounded px-2 py-1.5 text-xs"
          />
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-primary text-primary-foreground font-medium hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        </div>
      </form>

      {/* Active Alerts List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        <div>
          <div className="text-[11px] font-medium text-muted-foreground mb-1.5">
            Chart Line Alerts ({symbol}) · {drawingAlerts.length}
          </div>
          {drawingAlerts.length === 0 ? (
            <p className="text-[11px] text-muted-foreground/70">
              Enable the bell icon on any horizontal or trendline drawing on the chart — it syncs
              automatically to Telegram 24/7.
            </p>
          ) : (
            <div className="space-y-1">
              {drawingAlerts.map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between px-2 py-1.5 rounded bg-secondary/40 border border-border/60"
                >
                  <span className="truncate">
                    <span className="font-medium uppercase">{d.type}</span> @{" "}
                    {Number(d.price).toFixed(4).replace(/\.?0+$/, "")}
                  </span>
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <div className="text-[11px] font-medium text-muted-foreground mb-1.5">
            Price Alerts · {alerts.length}
          </div>
          {alerts.length === 0 ? (
            <p className="text-[11px] text-muted-foreground/70">No price alerts yet.</p>
          ) : (
            <div className="space-y-1.5">
              {alerts.map((a) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-secondary/40 border border-border/60"
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate">
                      {a.symbol} · {a.condition.toUpperCase()} {a.targetPrice}
                      {!a.enabled && (
                        <span className="ml-1.5 text-[10px] text-emerald-400">(Fired)</span>
                      )}
                    </div>
                    {a.note && (
                      <div className="text-[10px] text-muted-foreground truncate">{a.note}</div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDelete(a.id)}
                    className="p-1 text-muted-foreground hover:text-destructive"
                    title="Delete alert"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
