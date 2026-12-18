import { Bell, CheckCircle2, Clock, Pause, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ALERTS_CHANGED_EVENT,
  kandlAlertsApi,
  type AlertLogItem,
  type PriceAlertItem,
} from "../../adapter/kandl-hub.ts";
import { getAlertSoundPreference } from "../../lib/alertSounds.ts";
import { toast } from "../../services/toast.ts";
import { alertsPanelCache } from "./alertsPanelCache.ts";
import type { DrawingLine } from "./constants.ts";

/**
 * Alerts panel = alert MANAGEMENT only (Thomas, 2026-12-19).
 * Telegram setup/settings live behind the top-of-chart Telegram button;
 * sound preferences live in Chart Settings → Alerts (per-alert sound in
 * the create/edit modal). This panel is just: Active / Paused / Done.
 */

export interface TelegramAlertsPanelProps {
  symbol: string;
  currentPrice?: number;
  pipDigits?: number;
  drawings: DrawingLine[];
  onOpenCreateModal?: () => void;
  onEditAlert?: (alert: PriceAlertItem) => void;
}

type AlertsTab = "active" | "paused" | "done";


function distanceLabel(alert: PriceAlertItem, symbol: string, currentPrice?: number): string | null {
  if (alert.symbol !== symbol || currentPrice == null || !(currentPrice > 0)) return null;
  const diff = alert.targetPrice - currentPrice;
  const pct = (diff / currentPrice) * 100;
  const sign = diff > 0 ? "+" : "";
  return `${sign}${diff.toFixed(2)} (${sign}${pct.toFixed(2)}%) away`;
}

export function TelegramAlertsPanel({
  symbol,
  currentPrice,
  pipDigits = 2,
  drawings,
  onOpenCreateModal,
  onEditAlert,
}: TelegramAlertsPanelProps) {
  const [tab, setTab] = useState<AlertsTab>("active");
  const [alerts, setAlerts] = useState<PriceAlertItem[]>(() => alertsPanelCache.alerts ?? []);
  const [logs, setLogs] = useState<AlertLogItem[]>(() => alertsPanelCache.logs ?? []);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [targetPrice, setTargetPrice] = useState("");
  const [condition, setCondition] = useState<"above" | "below" | "cross">("cross");
  const [oneShot, setOneShot] = useState(true);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const retryTimer = useRef<number | null>(null);
  const refreshRef = useRef<() => void>(() => {});

  const refreshData = useCallback(() => {
    void Promise.allSettled([kandlAlertsApi.list(), kandlAlertsApi.history(60)]).then(
      ([listRes, histRes]) => {
        let failed = false;
        if (listRes.status === "fulfilled") {
          alertsPanelCache.alerts = listRes.value;
          setAlerts(listRes.value);
        } else {
          failed = true; // keep last-known alerts on screen
        }
        if (histRes.status === "fulfilled") {
          alertsPanelCache.logs = histRes.value;
          setLogs(histRes.value);
        } else {
          failed = true;
        }
        if (failed) {
          setLoadError("Couldn't refresh alerts — showing last known. Retrying…");
          if (retryTimer.current != null) window.clearTimeout(retryTimer.current);
          retryTimer.current = window.setTimeout(() => refreshRef.current(), 6000);
        } else {
          setLoadError(null);
        }
      },
    );
  }, []);

  useEffect(() => {
    refreshRef.current = refreshData;
  }, [refreshData]);

  useEffect(() => {
    refreshData();
    const onChanged = () => refreshData();
    window.addEventListener(ALERTS_CHANGED_EVENT, onChanged);
    return () => {
      window.removeEventListener(ALERTS_CHANGED_EVENT, onChanged);
      if (retryTimer.current != null) window.clearTimeout(retryTimer.current);
    };
  }, [refreshData]);

  const applyAlerts = (next: PriceAlertItem[]) => {
    alertsPanelCache.alerts = next;
    setAlerts(next);
  };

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
        oneShot,
        sound: getAlertSoundPreference(),
        telegramEnabled: true,
      });
      applyAlerts([created, ...alerts]);
      setTargetPrice("");
      setNote("");
      setTab("active");
      toast.success("Alert added", `${symbol} @ ${priceNum}`);
    } catch (err) {
      toast.error("Alert failed", err instanceof Error ? err.message : "Failed to create alert");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleEnabled = async (alert: PriceAlertItem) => {
    try {
      const updated = await kandlAlertsApi.update(alert.id, { enabled: !alert.enabled });
      applyAlerts(alerts.map((a) => (a.id === updated.id ? updated : a)));
      toast.info(
        updated.enabled ? "Alert armed" : "Alert paused",
        `${updated.symbol} @ ${updated.targetPrice}`,
      );
    } catch {
      toast.error("Update failed", "Could not toggle alert state");
    }
  };

  const handleDelete = async (alert: PriceAlertItem) => {
    try {
      await kandlAlertsApi.remove(alert.id);
      applyAlerts(alerts.filter((a) => a.id !== alert.id));
      toast.withAction(
        "info",
        "Alert deleted",
        `${alert.symbol} @ ${alert.targetPrice}`,
        {
          label: "Undo",
          onAction: () => {
            void kandlAlertsApi
              .create({
                symbol: alert.symbol,
                condition: alert.condition,
                targetPrice: alert.targetPrice,
                note: alert.note,
                oneShot: alert.oneShot,
                sound: alert.sound,
                telegramEnabled: alert.telegramEnabled !== false,
              })
              .then(async (created) => {
                const restored = alert.enabled
                  ? created
                  : await kandlAlertsApi.update(created.id, { enabled: false });
                applyAlerts([restored, ...alerts.filter((a) => a.id !== alert.id)]);
              })
              .catch(() => toast.error("Undo failed", "Could not restore the alert"));
          },
        },
      );
    } catch {
      toast.error("Delete failed", "Failed to remove alert");
    }
  };

  const drawingAlerts = drawings.filter((d) => d.alertEnabled);
  const activeAlerts = alerts.filter((a) => a.enabled);
  const pausedAlerts = alerts.filter((a) => !a.enabled);

  const tabs: Array<{ id: AlertsTab; label: string; count: number }> = [
    { id: "active", label: "Active", count: activeAlerts.length + drawingAlerts.length },
    { id: "paused", label: "Paused", count: pausedAlerts.length },
    { id: "done", label: "Done", count: logs.length },
  ];

  const renderAlertRow = (a: PriceAlertItem) => {
    const dist = distanceLabel(a, symbol, currentPrice);
    return (
      <div
        key={a.id}
        className="flex items-center justify-between gap-2 px-2 py-1.5 rounded border bg-secondary/30 border-border/50"
      >
        <div className="min-w-0">
          <div className="font-medium truncate flex items-center gap-1.5">
            <span>{a.symbol}</span>
            <span className="text-[10px] uppercase text-muted-foreground">{a.condition}</span>
            <span className="font-mono">{a.targetPrice.toFixed(pipDigits)}</span>
            <span className="text-[9px] px-1 rounded bg-secondary text-muted-foreground">
              {a.oneShot ? "1×" : "∞"}
            </span>
          </div>
          <div className="text-[10px] text-muted-foreground truncate">
            {[a.note, dist].filter(Boolean).join(" · ") || (a.enabled ? "Active" : "Paused")}
          </div>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          {onEditAlert && (
            <button
              type="button"
              onClick={() => onEditAlert(a)}
              className="p-1 text-muted-foreground hover:text-foreground"
              title="Edit alert"
            >
              <Pencil className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleToggleEnabled(a)}
            className="p-1 text-muted-foreground hover:text-foreground"
            title={a.enabled ? "Pause alert" : "Resume alert"}
          >
            {a.enabled ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          </button>
          <button
            type="button"
            onClick={() => void handleDelete(a)}
            className="p-1 text-muted-foreground hover:text-destructive"
            title="Delete alert"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full text-xs">
      <div className="p-3 border-b border-border space-y-2.5">
        <div className="flex items-center justify-between gap-1">
          <span className="font-semibold text-foreground flex items-center gap-1.5">
            <Bell className="h-3.5 w-3.5 text-muted-foreground" />
            Alerts
          </span>
          {onOpenCreateModal && (
            <button
              type="button"
              onClick={onOpenCreateModal}
              title="Create alert (Alt+A)"
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-primary text-primary-foreground text-[11px] font-medium hover:opacity-90"
            >
              <Plus className="h-3 w-3" />
              New
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 rounded bg-secondary/50 p-0.5 text-[11px]" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`rounded py-1 font-medium transition-colors ${
                tab === t.id
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label} ({t.count})
            </button>
          ))}
        </div>

        {loadError && (
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={refreshData}
              className="shrink-0 text-foreground hover:underline"
            >
              Retry now
            </button>
          </div>
        )}
      </div>

      {tab === "active" && (
        <>
          <form onSubmit={(e) => void handleCreate(e)} className="p-3 border-b border-border space-y-2">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Quick Alert ({symbol})</span>
              {currentPrice != null && (
                <button
                  type="button"
                  onClick={() => setTargetPrice(currentPrice.toFixed(pipDigits))}
                  className="hover:underline font-mono"
                >
                  Use {currentPrice.toFixed(pipDigits)}
                </button>
              )}
            </div>
            <div className="flex gap-1.5">
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value as "above" | "below" | "cross")}
                className="bg-background border border-border rounded px-1.5 py-1.5 text-[11px]"
                aria-label="Condition"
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
                className="flex-1 min-w-0 bg-background border border-border rounded px-2 py-1.5 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => setOneShot((v) => !v)}
                title={oneShot ? "Triggers once" : "Triggers every cross"}
                className="px-2 py-1 rounded border border-border bg-background text-[10px] text-muted-foreground hover:text-foreground whitespace-nowrap"
              >
                {oneShot ? "1×" : "∞"}
              </button>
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

          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {drawingAlerts.length > 0 && (
              <div>
                <div className="text-[11px] font-medium text-muted-foreground mb-1.5">
                  Chart line alerts ({symbol}) · {drawingAlerts.length}
                </div>
                <div className="space-y-1">
                  {drawingAlerts.map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between px-2 py-1.5 rounded bg-secondary/30 border border-border/50"
                    >
                      <span className="truncate font-mono">
                        <span className="font-sans font-medium uppercase mr-1">{d.type}</span>@{" "}
                        {Number(d.price).toFixed(pipDigits)}
                      </span>
                      <CheckCircle2 className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div>
              <div className="text-[11px] font-medium text-muted-foreground mb-1.5">
                Price alerts · {activeAlerts.length}
              </div>
              {activeAlerts.length === 0 ? (
                <p className="text-[11px] text-muted-foreground/70">
                  No active alerts. Press{" "}
                  <kbd className="px-1 py-0.5 rounded bg-secondary text-[10px]">Alt+A</kbd> or click{" "}
                  <strong>+</strong> on the price axis.
                </p>
              ) : (
                <div className="space-y-1.5">{activeAlerts.map(renderAlertRow)}</div>
              )}
            </div>
          </div>
        </>
      )}

      {tab === "paused" && (
        <div className="flex-1 overflow-y-auto p-3">
          {pausedAlerts.length === 0 ? (
            <p className="text-[11px] text-muted-foreground/70">
              No paused alerts. Pause an active alert and it waits here — resume it any time.
            </p>
          ) : (
            <div className="space-y-1.5">{pausedAlerts.map(renderAlertRow)}</div>
          )}
        </div>
      )}

      {tab === "done" && (
        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          {logs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 text-center text-muted-foreground/70 gap-1.5">
              <Clock className="h-5 w-5 opacity-50" />
              <span>No triggered alerts yet.</span>
            </div>
          ) : (
            logs.map((entry) => (
              <div
                key={entry.id}
                className="rounded border border-border/50 bg-secondary/30 px-2.5 py-2 space-y-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">
                    {entry.symbol}{" "}
                    <span className="text-muted-foreground">
                      {entry.direction === "above" ? "▲" : "▼"} {entry.target}
                    </span>
                  </span>
                  <span className="text-[10px] text-muted-foreground font-mono">
                    {new Date(entry.timestamp).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                {entry.label && (
                  <div className="text-[10px] text-muted-foreground truncate">{entry.label}</div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
