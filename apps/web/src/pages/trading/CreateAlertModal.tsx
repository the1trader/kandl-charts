import { Bell, CheckCircle2, Send, ShieldAlert, Volume2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { kandlAlertsApi, type PriceAlertItem } from "../../adapter/kandl-hub.ts";
import { useTelegramAccount } from "../../hooks/useTelegramAccount.ts";
import {
  ALERT_SOUND_OPTIONS,
  getAlertSoundPreference,
  playAlertSound,
  type AlertSoundId,
} from "../../lib/alertSounds.ts";
import { refreshPlanState, usePlanState } from "../../lib/planLimits.ts";
import { cn } from "../../lib/utils.ts";
import { toast } from "../../services/toast.ts";
import { TvCheckbox, TvSelect } from "./settings/SettingsControls.tsx";
import { TelegramBotSetup } from "./TelegramBotSetup.tsx";

export interface CreateAlertModalProps {
  open: boolean;
  onClose: () => void;
  symbol: string;
  symbols: Array<{ name: string }>;
  defaultPrice?: number;
  defaultNote?: string;
  pipDigits?: number;
  /** When set, the dialog edits this alert in place (never creates a copy). */
  editingAlert?: PriceAlertItem | null;
}

type AlertTab = "settings" | "notifications";

export function CreateAlertModal(props: CreateAlertModalProps) {
  if (!props.open) return null;
  return (
    <CreateAlertModalInner
      key={
        props.editingAlert
          ? `edit-${props.editingAlert.id}-${props.editingAlert.targetPrice}`
          : `${props.symbol}-${props.defaultPrice ?? ""}-${props.defaultNote ?? ""}`
      }
      {...props}
    />
  );
}

function CreateAlertModalInner({
  onClose,
  symbol,
  symbols,
  defaultPrice,
  defaultNote,
  pipDigits = 2,
  editingAlert = null,
}: CreateAlertModalProps) {
  const [tab, setTab] = useState<AlertTab>("settings");
  const [selectedSymbol, setSelectedSymbol] = useState(editingAlert?.symbol ?? symbol);
  const [condition, setCondition] = useState<"cross" | "above" | "below">(editingAlert?.condition ?? "cross");
  const [targetPrice, setTargetPrice] = useState(() =>
    editingAlert
      ? editingAlert.targetPrice.toFixed(pipDigits)
      : defaultPrice != null && Number.isFinite(defaultPrice)
        ? defaultPrice.toFixed(pipDigits)
        : "",
  );
  const [oneShot, setOneShot] = useState(editingAlert?.oneShot ?? true);
  const [note, setNote] = useState(editingAlert?.note ?? defaultNote ?? "");
  const [telegramEnabled, setTelegramEnabled] = useState(editingAlert?.telegramEnabled ?? true);
  const [sound, setSound] = useState<AlertSoundId>(
    () => (editingAlert?.sound as AlertSoundId | undefined) ?? getAlertSoundPreference(),
  );
  const [busy, setBusy] = useState(false);
  const [showTgSetup, setShowTgSetup] = useState(false);
  const plan = usePlanState();
  const tg = useTelegramAccount();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(targetPrice);
    if (!Number.isFinite(num) || num <= 0) {
      toast.error("Invalid price", "Enter a valid positive price level");
      return;
    }
    setBusy(true);
    try {
      if (editingAlert) {
        await kandlAlertsApi.update(editingAlert.id, {
          condition,
          targetPrice: num,
          note: note.trim(),
          oneShot,
          sound,
          telegramEnabled,
        });
        toast.success(
          "Alert updated",
          `${selectedSymbol} ${condition.toUpperCase()} ${num.toFixed(pipDigits)}`,
        );
      } else {
        await kandlAlertsApi.create({
          symbol: selectedSymbol,
          condition,
          targetPrice: num,
          note: note.trim(),
          oneShot,
          sound,
          telegramEnabled,
        });
        toast.success(
          "Alert created",
          `${selectedSymbol} ${condition.toUpperCase()} ${num.toFixed(pipDigits)}`,
        );
      }
      void refreshPlanState();
      onClose();
    } catch (err) {
      toast.error("Alert failed", err instanceof Error ? err.message : editingAlert ? "Could not update alert" : "Could not create alert");
    } finally {
      setBusy(false);
    }
  };

  const symbolOptions = (symbols.length > 0 ? symbols : [{ name: symbol }]).map((s) => ({
    value: s.name,
    label: s.name,
  }));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label={editingAlert ? "Edit Alert" : "Create Alert"}
        className="w-full max-w-[420px] rounded-xl border border-border/90 bg-card shadow-2xl overflow-hidden"
      >
        {/* Clean TradingView Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-2">
          <div className="flex items-center gap-2 min-w-0">
            <Bell className="h-4 w-4 shrink-0 text-muted-foreground" />
            <h2 className="truncate text-[15px] font-semibold tracking-tight text-foreground">
              {editingAlert ? "Edit Alert on" : "Create Alert on"} {selectedSymbol}
            </h2>
            <span
              title={`${plan.limits.label}: ${plan.limits.maxActiveAlerts} active alerts, ${plan.limits.telegramNotificationsPerDay} Telegram notifications/day, ${plan.limits.alertCooldownSec}s repeat cooldown`}
              className="shrink-0 rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
            >
              {plan.activeAlerts}/{plan.limits.maxActiveAlerts} active
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
            aria-label="Close alert dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Minimalist Tabs: Settings | Notifications */}
        <div className="flex gap-5 border-b border-border/80 px-5">
          {(
            [
              ["settings", "Settings"],
              ["notifications", "Notifications"],
            ] as const
          ).map(([id, label]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={cn(
                  "relative pb-2.5 pt-1 text-[12.5px] font-medium transition-colors",
                  active
                    ? "text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            );
          })}
        </div>

        <form onSubmit={(e) => void handleSubmit(e)}>
          <div className="px-5 py-4 space-y-3 min-h-[250px]">
            {tab === "settings" ? (
              <>
                <div className="grid grid-cols-[100px_1fr] items-center gap-3">
                  <span className="text-[12.5px] text-muted-foreground">Symbol</span>
                  {editingAlert ? (
                    <div className="flex h-8 items-center rounded-md border border-border/60 bg-background/40 px-2.5 text-xs font-medium text-muted-foreground">
                      {selectedSymbol}
                    </div>
                  ) : (
                    <TvSelect
                      value={selectedSymbol}
                      options={symbolOptions}
                      onChange={setSelectedSymbol}
                      className="w-full h-8"
                    />
                  )}
                </div>

                <div className="grid grid-cols-[100px_1fr] items-center gap-3">
                  <span className="text-[12.5px] text-muted-foreground">Condition</span>
                  <TvSelect
                    value={condition}
                    options={[
                      { value: "cross", label: "Crossing" },
                      { value: "above", label: "Crossing Up" },
                      { value: "below", label: "Crossing Down" },
                    ]}
                    onChange={setCondition}
                    className="w-full h-8"
                  />
                </div>

                <div className="grid grid-cols-[100px_1fr] items-center gap-3">
                  <span className="text-[12.5px] text-muted-foreground">Value</span>
                  <input
                    type="number"
                    step="any"
                    autoFocus
                    required
                    value={targetPrice}
                    onChange={(e) => setTargetPrice(e.target.value)}
                    className="h-8 w-full rounded-md border border-border/90 bg-background/80 px-2.5 font-mono text-xs text-foreground tabular-nums focus:border-primary focus:outline-none"
                    placeholder="Target price"
                  />
                </div>

                <div className="grid grid-cols-[100px_1fr] items-center gap-3">
                  <span className="text-[12.5px] text-muted-foreground">Trigger</span>
                  <div className="grid grid-cols-2 rounded-md border border-border/90 bg-background/60 p-0.5">
                    <button
                      type="button"
                      onClick={() => setOneShot(true)}
                      className={cn(
                        "rounded-[5px] py-1 text-xs font-medium transition-colors",
                        oneShot
                          ? "bg-secondary text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      Only once
                    </button>
                    <button
                      type="button"
                      onClick={() => setOneShot(false)}
                      className={cn(
                        "rounded-[5px] py-1 text-xs font-medium transition-colors",
                        !oneShot
                          ? "bg-secondary text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      Every time
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-[100px_1fr] items-start gap-3 pt-1">
                  <span className="pt-1.5 text-[12.5px] text-muted-foreground">Message</span>
                  <div className="space-y-1.5 min-w-0">
                    <textarea
                      rows={3}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder={`${selectedSymbol} crossing {{target}} (price {{close}})`}
                      className="w-full resize-none rounded-md border border-border/90 bg-background/80 px-2.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        [
                          ["{{ticker}}", "Symbol ticker"],
                          ["{{close}}", "Current price"],
                          ["{{bid}}", "Live bid"],
                          ["{{ask}}", "Live ask"],
                          ["{{target}}", "Trigger level"],
                          ["{{time}}", "UTC timestamp"],
                        ] as const
                      ).map(([token, hint]) => (
                        <button
                          key={token}
                          type="button"
                          title={`Insert ${hint}`}
                          onClick={() =>
                            setNote((prev) =>
                              prev && !prev.endsWith(" ") ? `${prev} ${token}` : `${prev}${token}`,
                            )
                          }
                          className="rounded border border-border/70 bg-secondary/40 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
                        >
                          {token}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <TvCheckbox
                  label="Telegram Bot notification"
                  hint={`24/7 server-side delivery even when browser is closed · ${plan.telegramToday}/${plan.limits.telegramNotificationsPerDay} Telegram notifications today on ${plan.limits.label}`}
                  checked={telegramEnabled}
                  onChange={setTelegramEnabled}
                  right={<Send className="h-3.5 w-3.5 text-sky-400" />}
                />

                {telegramEnabled && (
                  <div className="space-y-2">
                    {tg.status?.verified ? (
                      <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px]">
                        <span className="flex items-center gap-1.5 text-emerald-300 min-w-0 truncate">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          <span className="truncate">
                            Delivering privately to{" "}
                            <strong className="text-foreground">
                              {tg.status.tgUsername
                                ? `@${tg.status.tgUsername}`
                                : `ID ${tg.status.tgChatId}`}
                            </strong>
                            {!tg.status.alertsEnabled && " (Paused)"}
                          </span>
                        </span>
                        {!tg.status.alertsEnabled && (
                          <button
                            type="button"
                            onClick={() => void tg.updatePrefs({ alertsEnabled: true })}
                            className="shrink-0 rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/30"
                          >
                            Resume
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px]">
                          <span className="flex items-center gap-1.5 text-amber-200 min-w-0">
                            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                            <span className="truncate">
                              {tg.challenge
                                ? "Waiting for Telegram confirmation…"
                                : "Telegram not verified yet — connect to receive alerts"}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowTgSetup((v) => !v)}
                            className="shrink-0 rounded bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground hover:opacity-90"
                          >
                            {showTgSetup ? "Hide" : tg.challenge ? "Show Link" : "Connect"}
                          </button>
                        </div>
                        {(showTgSetup || Boolean(tg.challenge)) && (
                          <TelegramBotSetup variant="compact" />
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="border-t border-border/60 pt-3">
                  <div className="grid grid-cols-[100px_1fr] items-center gap-3">
                    <span className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
                      <Volume2 className="h-3.5 w-3.5" />
                      Sound
                    </span>
                    <div className="flex items-center gap-2">
                      <TvSelect
                        value={sound}
                        options={ALERT_SOUND_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
                        onChange={(v) => setSound(v as AlertSoundId)}
                        className="flex-1 h-8"
                      />
                      <button
                        type="button"
                        onClick={() => playAlertSound(sound, { force: true })}
                        className="h-8 rounded-md border border-border px-3 text-xs text-foreground hover:bg-secondary transition-colors"
                      >
                        Play
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Clean TradingView Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-border/80 px-5 py-3">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-md border border-border px-4 text-xs font-medium text-foreground hover:bg-secondary transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-8 rounded-md bg-foreground px-5 text-xs font-semibold text-background hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              {busy ? (editingAlert ? "Saving…" : "Creating…") : editingAlert ? "Save" : "Create"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
