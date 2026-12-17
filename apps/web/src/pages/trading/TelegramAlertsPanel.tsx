import {
  Bell,
  CheckCircle2,
  Clock,
  ExternalLink,
  Link2,
  Megaphone,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
  Unlink,
  Volume2,
  VolumeX,
  Wifi,
} from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  ALERTS_CHANGED_EVENT,
  getHubFeedStatus,
  kandlAlertsApi,
  subscribeHubFeedStatus,
  type AlertLogItem,
  type PriceAlertItem,
  type TelegramLinkChallengeItem,
  type TelegramUserStatus,
} from "../../adapter/kandl-hub.ts";
import {
  ALERT_SOUND_OPTIONS,
  getAlertSoundPreference,
  getAlertSoundVolume,
  isAlertSoundMuted,
  playAlertSound,
  setAlertSoundMuted,
  setAlertSoundPreference,
  setAlertSoundVolume,
  type AlertSoundId,
} from "../../lib/alertSounds.ts";
import { toast } from "../../services/toast.ts";
import type { DrawingLine } from "./constants.ts";

export interface TelegramAlertsPanelProps {
  symbol: string;
  currentPrice?: number;
  pipDigits?: number;
  drawings: DrawingLine[];
  onOpenCreateModal?: () => void;
}

export function TelegramAlertsPanel({
  symbol,
  currentPrice,
  pipDigits = 2,
  drawings,
  onOpenCreateModal,
}: TelegramAlertsPanelProps) {
  const [subTab, setSubTab] = useState<"active" | "log">("active");
  const [alerts, setAlerts] = useState<PriceAlertItem[]>([]);
  const [logs, setLogs] = useState<AlertLogItem[]>([]);
  const feedStatus = useSyncExternalStore(subscribeHubFeedStatus, getHubFeedStatus);
  const [telegramReady, setTelegramReady] = useState<boolean | null>(null);
  const [tgStatus, setTgStatus] = useState<TelegramUserStatus | null>(null);
  const [tgHandleInput, setTgHandleInput] = useState("");
  const [tgChallenge, setTgChallenge] = useState<TelegramLinkChallengeItem | null>(null);
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastMsg, setBroadcastMsg] = useState("");
  const [broadcastTier, setBroadcastTier] = useState<"all" | "free" | "pro" | "premium">("all");
  const [broadcastPreviewCount, setBroadcastPreviewCount] = useState<number | null>(null);
  const [targetPrice, setTargetPrice] = useState("");
  const [condition, setCondition] = useState<"above" | "below" | "cross">("cross");
  const [oneShot, setOneShot] = useState(true);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const [soundId, setSoundId] = useState<AlertSoundId>(() => getAlertSoundPreference());
  const [muted, setMuted] = useState(() => isAlertSoundMuted());
  const [volume, setVolume] = useState(() => getAlertSoundVolume());

  const refreshData = useCallback(() => {
    Promise.all([
      kandlAlertsApi.list(),
      kandlAlertsApi.history(60).catch(() => [] as AlertLogItem[]),
      kandlAlertsApi.health(),
      kandlAlertsApi.telegramStatus().catch(() => null),
    ])
      .then(([list, hist, health, tg]) => {
        setAlerts(list);
        setLogs(hist);
        setTelegramReady(health.telegramConfigured);
        if (tg) {
          setTgStatus(tg);
          if (tg.verified) setTgChallenge(null);
        }
      })
      .catch(() => {
        /* hub offline */
      });
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      kandlAlertsApi.list(),
      kandlAlertsApi.history(60).catch(() => [] as AlertLogItem[]),
      kandlAlertsApi.health(),
      kandlAlertsApi.telegramStatus().catch(() => null),
    ])
      .then(([list, hist, health, tg]) => {
        if (!active) return;
        setAlerts(list);
        setLogs(hist);
        setTelegramReady(health.telegramConfigured);
        if (tg) {
          setTgStatus(tg);
          if (tg.verified) setTgChallenge(null);
        }
      })
      .catch(() => {
        /* hub offline */
      });

    const onChanged = () => refreshData();
    window.addEventListener(ALERTS_CHANGED_EVENT, onChanged);
    return () => {
      active = false;
      window.removeEventListener(ALERTS_CHANGED_EVENT, onChanged);
    };
  }, [refreshData]);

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
        sound: soundId,
        telegramEnabled: true,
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

  const handleToggleEnabled = async (alert: PriceAlertItem) => {
    try {
      const updated = await kandlAlertsApi.update(alert.id, { enabled: !alert.enabled });
      setAlerts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      toast.info(
        updated.enabled ? "Alert armed" : "Alert paused",
        `${updated.symbol} @ ${updated.targetPrice}`,
      );
    } catch {
      toast.error("Update failed", "Could not toggle alert state");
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
      playAlertSound(soundId, { force: true });
      const res = await kandlAlertsApi.sendTest();
      if (res.ok) toast.success("Telegram connected", "Test message sent only to your verified chat!");
      else toast.error("Telegram failed", res.error || "Telegram test failed");
    } catch (err) {
      toast.error("Telegram failed", err instanceof Error ? err.message : "Telegram test failed");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTelegramLink = async () => {
    setBusy(true);
    try {
      const challenge = await kandlAlertsApi.createTelegramLink(tgHandleInput.trim());
      setTgChallenge(challenge);
      toast.info(
        "Confirm in Telegram",
        `Open @${challenge.botUsername} and tap Start to verify your account.`,
      );
    } catch (err) {
      toast.error("Invalid Telegram handle", err instanceof Error ? err.message : "Could not create link");
    } finally {
      setBusy(false);
    }
  };

  const handleUnlinkTelegram = async () => {
    setBusy(true);
    try {
      await kandlAlertsApi.unlinkTelegram();
      setTgChallenge(null);
      refreshData();
      toast.info("Telegram unlinked", "Alerts will no longer be sent to Telegram.");
    } catch {
      toast.error("Unlink failed", "Could not unlink Telegram");
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewBroadcast = async () => {
    if (!broadcastMsg.trim()) {
      toast.error("Empty message", "Type an announcement message first.");
      return;
    }
    setBusy(true);
    try {
      const res = await kandlAlertsApi.sendBroadcast({
        message: broadcastMsg.trim(),
        targetTier: broadcastTier,
        dryRun: true,
      });
      setBroadcastPreviewCount(res.totalTargets);
    } catch (err) {
      toast.error("Preview failed", err instanceof Error ? err.message : "Broadcast preview failed");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmBroadcast = async () => {
    if (!broadcastMsg.trim()) return;
    setBusy(true);
    try {
      const res = await kandlAlertsApi.sendBroadcast({
        message: broadcastMsg.trim(),
        targetTier: broadcastTier,
        dryRun: false,
      });
      if (res.ok) {
        toast.success(
          "Broadcast sent",
          `Delivered to ${res.sentCount}/${res.totalTargets} subscribers (${res.failedCount} failed).`,
        );
        setBroadcastMsg("");
        setBroadcastPreviewCount(null);
        refreshData();
      } else {
        toast.error("Broadcast failed", res.error || "Could not send broadcast");
      }
    } catch (err) {
      toast.error("Broadcast failed", err instanceof Error ? err.message : "Could not send broadcast");
    } finally {
      setBusy(false);
    }
  };

  const drawingAlerts = drawings.filter((d) => d.alertEnabled);

  return (
    <div className="flex flex-col h-full text-xs">
      {/* Header + Feed Status */}
      <div className="p-3 border-b border-border space-y-2">
        <div className="flex items-center justify-between gap-1">
          <span className="font-semibold text-foreground flex items-center gap-1.5">
            <Bell className="h-3.5 w-3.5 text-primary" />
            Alerts
          </span>
          <div className="flex items-center gap-1">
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
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleTestTelegram()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-secondary hover:bg-secondary/80 text-[11px] font-medium"
            >
              <Send className="h-3 w-3" />
              Test
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px] text-muted-foreground bg-secondary/40 rounded px-2 py-1.5">
          <span className="flex items-center gap-1.5 truncate">
            <Wifi
              className={`h-3 w-3 shrink-0 ${
                feedStatus.feedSource === "live" ||
                feedStatus.feedSource === "exness-mt5" ||
                feedStatus.feedSource === "ctrader"
                  ? "text-emerald-400"
                  : feedStatus.feedSource === "simulated"
                    ? "text-amber-400"
                    : "text-rose-400"
              }`}
            />
            <span className="truncate">
              {feedStatus.feedSource === "live" ||
              feedStatus.feedSource === "ctrader" ||
              feedStatus.feedSource === "exness-mt5"
                ? "Market Stream Live"
                : feedStatus.feedSource === "simulated"
                  ? "Simulated Feed"
                  : "Waiting for Stream"}
            </span>
          </span>
          {telegramReady !== null && (
            <span
              className={
                telegramReady ? "text-emerald-400 font-medium shrink-0" : "text-amber-400 font-medium shrink-0"
              }
            >
              {telegramReady ? `@${tgStatus?.botUsername || "kandlchartsbot"}` : "No Bot"}
            </span>
          )}
        </div>

        {/* Per-User Verified Telegram Connection */}
        {tgStatus?.botConfigured && (
          <div className="rounded border border-border/70 bg-secondary/25 p-2 space-y-1.5">
            <div className="flex items-center justify-between gap-1">
              <span className="flex items-center gap-1 text-[11px] font-medium text-foreground">
                <ShieldCheck
                  className={`h-3.5 w-3.5 ${tgStatus.verified ? "text-emerald-400" : "text-amber-400"}`}
                />
                {tgStatus.verified
                  ? tgStatus.tgUsername
                    ? `Verified: @${tgStatus.tgUsername}`
                    : `Verified ID: ${tgStatus.tgChatId}`
                  : tgStatus.usingOwnerFallback
                    ? `Owner ID: ${tgStatus.tgChatId}`
                    : "Link Telegram for private alerts"}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={refreshData}
                  title="Refresh Telegram status"
                  className="p-0.5 text-muted-foreground hover:text-foreground"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>
                {tgStatus.verified && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleUnlinkTelegram()}
                    title="Unlink Telegram"
                    className="p-0.5 text-muted-foreground hover:text-destructive"
                  >
                    <Unlink className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            {!tgStatus.verified && (
              <div className="space-y-1.5">
                <div className="flex gap-1">
                  <input
                    type="text"
                    placeholder="@username or numeric TG ID"
                    value={tgHandleInput}
                    onChange={(e) => setTgHandleInput(e.target.value)}
                    className="flex-1 min-w-0 bg-background border border-border rounded px-1.5 py-1 text-[11px]"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCreateTelegramLink()}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-primary text-primary-foreground text-[11px] font-medium hover:opacity-90 shrink-0"
                  >
                    <Link2 className="h-3 w-3" />
                    Verify
                  </button>
                </div>
                {tgChallenge && (
                  <div className="rounded bg-background/80 border border-primary/40 p-1.5 space-y-1 text-[10px]">
                    <div className="text-muted-foreground">
                      Confirm in Telegram{tgChallenge.expectedHandle ? ` as ${tgChallenge.expectedHandle}` : ""}:
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <code className="font-mono text-foreground">/verify {tgChallenge.code}</code>
                      <a
                        href={tgChallenge.deepLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 text-primary hover:underline font-medium shrink-0"
                      >
                        Open Bot <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Owner-only Broadcast / Promo Drawer */}
            {tgStatus.isAdmin && (
              <div className="pt-1 border-t border-border/50 space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setBroadcastOpen((v) => !v);
                    setBroadcastPreviewCount(null);
                  }}
                  className="w-full flex items-center justify-between text-[11px] text-muted-foreground hover:text-foreground"
                >
                  <span className="flex items-center gap-1 font-medium">
                    <Megaphone className="h-3 w-3 text-primary" />
                    Admin Broadcast
                  </span>
                  <span className="text-[10px]">
                    {tgStatus.subscriberStats?.totalReachable ?? 0} subscribers
                  </span>
                </button>
                {broadcastOpen && (
                  <div className="space-y-1.5 pt-0.5">
                    <select
                      value={broadcastTier}
                      onChange={(e) => {
                        setBroadcastTier(e.target.value as "all" | "free" | "pro" | "premium");
                        setBroadcastPreviewCount(null);
                      }}
                      className="w-full bg-background border border-border rounded px-1.5 py-1 text-[11px]"
                    >
                      <option value="all">All opted-in subscribers</option>
                      <option value="free">Free tier only</option>
                      <option value="pro">Pro tier only</option>
                      <option value="premium">Premium tier only</option>
                    </select>
                    <textarea
                      rows={3}
                      placeholder="Promo or announcement text..."
                      value={broadcastMsg}
                      onChange={(e) => {
                        setBroadcastMsg(e.target.value);
                        setBroadcastPreviewCount(null);
                      }}
                      className="w-full bg-background border border-border rounded px-2 py-1 text-[11px] resize-none"
                    />
                    {broadcastPreviewCount === null ? (
                      <button
                        type="button"
                        disabled={busy || !broadcastMsg.trim()}
                        onClick={() => void handlePreviewBroadcast()}
                        className="w-full py-1 rounded bg-secondary hover:bg-secondary/80 text-[11px] font-medium"
                      >
                        Preview Recipients
                      </button>
                    ) : (
                      <div className="flex gap-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setBroadcastPreviewCount(null)}
                          className="px-2 py-1 rounded bg-secondary text-[11px]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleConfirmBroadcast()}
                          className="flex-1 py-1 rounded bg-primary text-primary-foreground text-[11px] font-medium hover:opacity-90"
                        >
                          Confirm & Send ({broadcastPreviewCount})
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* In-App Sound Controls */}
        <div className="flex items-center gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={() => {
              const next = !muted;
              setMuted(next);
              setAlertSoundMuted(next);
            }}
            title={muted ? "Unmute in-app alert sounds" : "Mute in-app alert sounds"}
            className="p-1 rounded border border-border bg-background text-muted-foreground hover:text-foreground"
          >
            {muted ? <VolumeX className="h-3.5 w-3.5 text-rose-400" /> : <Volume2 className="h-3.5 w-3.5 text-emerald-400" />}
          </button>
          <select
            value={soundId}
            onChange={(e) => {
              const next = e.target.value as AlertSoundId;
              setSoundId(next);
              setAlertSoundPreference(next);
              playAlertSound(next, { force: true });
            }}
            className="flex-1 min-w-0 rounded border border-border bg-background px-1.5 py-1 text-[11px]"
          >
            {ALERT_SOUND_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => {
              const v = Number(e.target.value);
              setVolume(v);
              setAlertSoundVolume(v);
            }}
            aria-label="Alert sound volume"
            className="w-12 accent-primary"
          />
          <button
            type="button"
            onClick={() => playAlertSound(soundId, { force: true })}
            className="px-1.5 py-1 rounded border border-border bg-background text-[10px] hover:bg-secondary"
            title="Preview sound"
          >
            <Play className="h-3 w-3" />
          </button>
        </div>

        {/* Sub-tabs: Active vs Log */}
        <div className="grid grid-cols-2 rounded bg-secondary/50 p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setSubTab("active")}
            className={`rounded py-1 font-medium transition-colors ${
              subTab === "active" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Active ({alerts.filter((a) => a.enabled).length + drawingAlerts.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab("log")}
            className={`rounded py-1 font-medium transition-colors ${
              subTab === "log" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Log ({logs.length})
          </button>
        </div>
      </div>

      {subTab === "active" ? (
        <>
          {/* Quick Inline Add */}
          <form onSubmit={(e) => void handleCreate(e)} className="p-3 border-b border-border space-y-2">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Quick Alert ({symbol})</span>
              {currentPrice != null && (
                <button
                  type="button"
                  onClick={() => setTargetPrice(currentPrice.toFixed(pipDigits))}
                  className="text-primary hover:underline font-mono"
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

          {/* Active Alerts List */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            <div>
              <div className="text-[11px] font-medium text-muted-foreground mb-1.5">
                Chart Line Alerts ({symbol}) · {drawingAlerts.length}
              </div>
              {drawingAlerts.length === 0 ? (
                <p className="text-[11px] text-muted-foreground/70">
                  Toggle the bell on any horizontal or trendline drawing — it syncs automatically to
                  Telegram 24/7 + plays in-app sound.
                </p>
              ) : (
                <div className="space-y-1">
                  {drawingAlerts.map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between px-2 py-1.5 rounded bg-secondary/40 border border-border/60"
                    >
                      <span className="truncate font-mono">
                        <span className="font-sans font-medium uppercase mr-1">{d.type}</span>@{" "}
                        {Number(d.price).toFixed(pipDigits)}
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
                <p className="text-[11px] text-muted-foreground/70">
                  Press <kbd className="px-1 py-0.5 rounded bg-secondary text-[10px]">Alt+A</kbd> or click{" "}
                  <strong>+</strong> on the price axis to add an alert.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {alerts.map((a) => (
                    <div
                      key={a.id}
                      className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded border ${
                        a.enabled
                          ? "bg-secondary/40 border-border/60"
                          : "bg-secondary/20 border-border/30 opacity-70"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-medium truncate flex items-center gap-1">
                          <span>{a.symbol}</span>
                          <span className="text-[10px] uppercase text-muted-foreground">
                            {a.condition}
                          </span>
                          <span className="font-mono text-amber-400">{a.targetPrice}</span>
                          <span className="text-[9px] px-1 rounded bg-secondary text-muted-foreground">
                            {a.oneShot ? "1×" : "∞"}
                          </span>
                        </div>
                        {a.note && (
                          <div className="text-[10px] text-muted-foreground truncate">{a.note}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleToggleEnabled(a)}
                          className="p-1 text-muted-foreground hover:text-foreground"
                          title={a.enabled ? "Pause alert" : "Re-arm alert"}
                        >
                          {a.enabled ? (
                            <Pause className="h-3 w-3" />
                          ) : (
                            <RotateCcw className="h-3 w-3 text-emerald-400" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(a.id)}
                          className="p-1 text-muted-foreground hover:text-destructive"
                          title="Delete alert"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      ) : (
        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          {logs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 text-center text-muted-foreground/70 gap-1.5">
              <Clock className="h-5 w-5 opacity-50" />
              <span>No triggered alerts recorded yet.</span>
            </div>
          ) : (
            logs.map((entry) => (
              <div
                key={entry.id}
                className="rounded border border-border/60 bg-secondary/30 px-2.5 py-2 space-y-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    {entry.symbol}{" "}
                    <span
                      className={
                        entry.direction === "above" ? "text-emerald-400" : "text-rose-400"
                      }
                    >
                      {entry.direction === "above" ? "▲" : "▼"} {entry.target}
                    </span>
                  </span>
                  <span className="text-[10px] text-muted-foreground font-mono">
                    {new Date(entry.timestamp).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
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
