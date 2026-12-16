import { Bell, Send, Volume2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { kandlAlertsApi } from "../../adapter/kandl-hub.ts";
import {
  ALERT_SOUND_OPTIONS,
  getAlertSoundPreference,
  playAlertSound,
  type AlertSoundId,
} from "../../lib/alertSounds.ts";
import { toast } from "../../services/toast.ts";

export interface CreateAlertModalProps {
  open: boolean;
  onClose: () => void;
  symbol: string;
  symbols: Array<{ name: string }>;
  defaultPrice?: number;
  pipDigits?: number;
}

export function CreateAlertModal({
  open,
  onClose,
  symbol,
  symbols,
  defaultPrice,
  pipDigits = 2,
}: CreateAlertModalProps) {
  const [selectedSymbol, setSelectedSymbol] = useState(symbol);
  const [condition, setCondition] = useState<"cross" | "above" | "below">("cross");
  const [targetPrice, setTargetPrice] = useState(() =>
    defaultPrice != null && Number.isFinite(defaultPrice)
      ? defaultPrice.toFixed(pipDigits)
      : "",
  );
  const [oneShot, setOneShot] = useState(true);
  const [note, setNote] = useState("");
  const [telegramEnabled, setTelegramEnabled] = useState(true);
  const [sound, setSound] = useState<AlertSoundId>(() => getAlertSoundPreference());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(targetPrice);
    if (!Number.isFinite(num) || num <= 0) {
      toast.error("Invalid price", "Enter a valid positive price level");
      return;
    }
    setBusy(true);
    try {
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
      onClose();
    } catch (err) {
      toast.error("Alert failed", err instanceof Error ? err.message : "Could not create alert");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-lg border border-border bg-card shadow-2xl text-xs">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2 font-semibold text-sm text-foreground">
            <Bell className="h-4 w-4 text-primary" />
            Create Alert
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
            aria-label="Close alert dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5 p-4">
          <div className="grid grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Symbol</span>
              <select
                value={selectedSymbol}
                onChange={(e) => setSelectedSymbol(e.target.value)}
                className="w-full rounded border border-border bg-background px-2.5 py-1.5 text-xs font-medium"
              >
                {(symbols.length > 0 ? symbols : [{ name: symbol }]).map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Condition</span>
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value as "cross" | "above" | "below")}
                className="w-full rounded border border-border bg-background px-2.5 py-1.5 text-xs"
              >
                <option value="cross">Crossing</option>
                <option value="above">Crossing Up (Above)</option>
                <option value="below">Crossing Down (Below)</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Price</span>
              <input
                type="number"
                step="any"
                autoFocus
                required
                value={targetPrice}
                onChange={(e) => setTargetPrice(e.target.value)}
                className="w-full rounded border border-border bg-background px-2.5 py-1.5 font-mono text-xs"
                placeholder="Target price"
              />
            </label>

            <div className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Trigger</span>
              <div className="grid grid-cols-2 rounded border border-border bg-background p-0.5">
                <button
                  type="button"
                  onClick={() => setOneShot(true)}
                  className={`rounded py-1 text-[11px] font-medium transition-colors ${
                    oneShot ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Only Once
                </button>
                <button
                  type="button"
                  onClick={() => setOneShot(false)}
                  className={`rounded py-1 text-[11px] font-medium transition-colors ${
                    !oneShot ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Every Time
                </button>
              </div>
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-muted-foreground">Message / Note</span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. NY Killzone Liquidity Sweep"
              className="w-full rounded border border-border bg-background px-2.5 py-1.5 text-xs"
            />
          </label>

          {/* Notifications: Telegram + In-App Sound */}
          <div className="space-y-2 rounded-md border border-border/70 bg-secondary/30 p-3">
            <div className="text-[11px] font-semibold text-foreground">Notifications</div>

            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <Send className="h-3.5 w-3.5 text-sky-400" />
                Send Telegram Bot notification (24/7 server-side)
              </span>
              <input
                type="checkbox"
                checked={telegramEnabled}
                onChange={(e) => setTelegramEnabled(e.target.checked)}
                className="accent-primary"
              />
            </label>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="flex items-center gap-1.5 text-muted-foreground shrink-0">
                <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                In-app sound
              </span>
              <div className="flex items-center gap-1.5">
                <select
                  value={sound}
                  onChange={(e) => setSound(e.target.value as AlertSoundId)}
                  className="rounded border border-border bg-background px-2 py-1 text-[11px]"
                >
                  {ALERT_SOUND_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => playAlertSound(sound, { force: true })}
                  className="rounded border border-border bg-background px-2 py-1 text-[11px] hover:bg-secondary"
                >
                  Play
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-border px-3 py-1.5 text-xs hover:bg-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              {busy ? "Creating…" : "Create Alert"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
