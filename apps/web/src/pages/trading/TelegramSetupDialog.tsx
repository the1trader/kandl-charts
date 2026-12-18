import { Megaphone, Send, X } from "lucide-react";
import { useState } from "react";
import { kandlAlertsApi } from "../../adapter/kandl-hub.ts";
import { useTelegramAccount } from "../../hooks/useTelegramAccount.ts";
import { toast } from "../../services/toast.ts";
import { TelegramBotSetup } from "./TelegramBotSetup.tsx";

/**
 * Telegram setup + settings, opened from the top-of-chart Telegram button
 * (Thomas, 2026-12-19: "Top telegram is the set up and related settings.
 * The alert icon is the alert management."). The Alerts panel no longer
 * duplicates any of this.
 */
export function TelegramSetupDialog({ onClose }: { onClose: () => void }) {
  const { status: tgStatus } = useTelegramAccount();
  const [busy, setBusy] = useState(false);
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastMsg, setBroadcastMsg] = useState("");
  const [broadcastTier, setBroadcastTier] = useState<"all" | "free" | "pro" | "premium">("all");
  const [broadcastPreviewCount, setBroadcastPreviewCount] = useState<number | null>(null);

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
      } else {
        toast.error("Broadcast failed", res.error || "Could not send broadcast");
      }
    } catch (err) {
      toast.error("Broadcast failed", err instanceof Error ? err.message : "Could not send broadcast");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center bg-black/50 p-4 pt-[8vh]"
      onClick={onClose}
      role="dialog"
      aria-label="Telegram setup"
    >
      <div
        className="w-full max-w-md rounded-xl border border-border bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <span className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <Send className="h-3.5 w-3.5 text-muted-foreground" />
            Telegram setup
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Telegram setup"
            className="p-1 rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-4 space-y-3 max-h-[75vh] overflow-y-auto text-xs">
          <TelegramBotSetup variant="full" />

          {tgStatus?.botConfigured && tgStatus.isAdmin && (
            <div className="rounded-lg border border-border/70 bg-secondary/20 px-2.5 py-2 space-y-1.5">
              <button
                type="button"
                onClick={() => {
                  setBroadcastOpen((v) => !v);
                  setBroadcastPreviewCount(null);
                }}
                className="w-full flex items-center justify-between text-[11px] text-muted-foreground hover:text-foreground"
              >
                <span className="flex items-center gap-1 font-medium">
                  <Megaphone className="h-3 w-3" />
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
                        Confirm &amp; Send ({broadcastPreviewCount})
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
