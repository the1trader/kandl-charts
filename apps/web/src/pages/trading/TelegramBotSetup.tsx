import {
  AlertCircle,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Megaphone,
  RefreshCw,
  Send,
  ShieldCheck,
  Unlink,
  UserCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTelegramAccount } from "../../hooks/useTelegramAccount.ts";
import { cn } from "../../lib/utils.ts";
import { toast } from "../../services/toast.ts";

export interface TelegramBotSetupProps {
  /** "compact" for Alerts sidebar & CreateAlertModal, "full" for Settings -> Alerts */
  variant?: "compact" | "full";
  className?: string;
}

function formatCountdown(expiresAt: number, now: number): string {
  const remSec = Math.max(0, Math.floor((expiresAt - now) / 1000));
  const min = Math.floor(remSec / 60);
  const sec = remSec % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

export function TelegramBotSetup({ variant = "compact", className }: TelegramBotSetupProps) {
  const {
    status,
    loading,
    busy,
    error,
    challenge,
    refresh,
    connect,
    cancelPending,
    unlink,
    updatePrefs,
    sendTest,
  } = useTelegramAccount();

  const [handleInput, setHandleInput] = useState("");
  const [switchStartVerifiedAt, setSwitchStartVerifiedAt] = useState<number | null | undefined>(
    undefined,
  );
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [showCommands, setShowCommands] = useState(false);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const isFull = variant === "full";
  const botUsername = status?.botUsername || "kandlchartsbot";
  const switchingAccount =
    switchStartVerifiedAt !== undefined &&
    (status?.verifiedAt ?? null) === switchStartVerifiedAt;

  // Live countdown ticker while waiting for confirmation
  useEffect(() => {
    if (!challenge) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [challenge]);

  const handleCopyVerifyCmd = async () => {
    if (!challenge) return;
    const cmd = `/verify ${challenge.code}`;
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
      toast.success("Copied command", `Send "${cmd}" to @${botUsername}`);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.info("Copy manually", cmd);
    }
  };

  const handleSubmitConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await connect(handleInput);
    if (res) {
      setNow(Date.now());
    }
  };

  // 1. Loading skeleton (only on initial fetch)
  if (loading && !status) {
    return (
      <div
        className={cn(
          "rounded-lg border border-border/70 bg-secondary/25 flex items-center gap-2 text-muted-foreground",
          isFull ? "p-4 text-xs" : "p-2.5 text-[11px]",
          className,
        )}
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0 text-primary" />
        <span>Checking Telegram Bot status…</span>
      </div>
    );
  }

  // 2. Hub unreachable / auth error (never disappear silently!)
  if (!status) {
    return (
      <div
        className={cn(
          "rounded-lg border border-amber-500/35 bg-amber-500/5 space-y-2",
          isFull ? "p-4 text-xs" : "p-2.5 text-[11px]",
          className,
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-medium text-amber-400">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            Telegram status unavailable
          </span>
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[10px] text-foreground hover:bg-secondary"
          >
            <RefreshCw className="h-2.5 w-2.5" />
            Retry
          </button>
        </div>
        <p className="text-[11px] text-muted-foreground leading-relaxed">
          {error || "Sign in with your Kandl access key and ensure the Hub is online to link your personal Telegram account."}
        </p>
      </div>
    );
  }

  // 3. Server bot token not configured
  if (!status.botConfigured) {
    return (
      <div
        className={cn(
          "rounded-lg border border-border/70 bg-secondary/20 space-y-1",
          isFull ? "p-4 text-xs" : "p-2.5 text-[11px]",
          className,
        )}
      >
        <div className="flex items-center gap-1.5 font-medium text-amber-400">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          Telegram Bot not configured on Hub
        </div>
        <p className="text-[11px] text-muted-foreground">
          Set <code className="font-mono text-foreground">TELEGRAM_BOT_TOKEN</code> on the Hub server to enable per-user 24/7 Telegram alerts.
        </p>
      </div>
    );
  }

  const showLinkForm = !status.verified || switchingAccount || Boolean(challenge);
  const verifiedIdentity = status.tgUsername
    ? `@${status.tgUsername}`
    : status.tgChatId
      ? `ID ${status.tgChatId}`
      : "Connected";

  return (
    <div
      className={cn(
        "rounded-lg border bg-secondary/20 space-y-2.5",
        status.verified && !challenge
          ? "border-emerald-500/35"
          : challenge
            ? "border-primary/50"
            : "border-border/80",
        isFull ? "p-4 text-xs" : "p-2.5 text-[11px]",
        className,
      )}
    >
      {/* Header Row: Status Badge + Account Identity + Refresh */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <ShieldCheck
              className={cn(
                "h-3.5 w-3.5 shrink-0",
                status.verified
                  ? "text-emerald-400"
                  : challenge
                    ? "text-primary"
                    : "text-amber-400",
              )}
            />
            <span className="font-semibold text-foreground">
              {status.verified
                ? `Telegram Verified`
                : challenge
                  ? "Awaiting Telegram Confirmation"
                  : `Connect @${botUsername}`}
            </span>
            {status.verified && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                <CheckCircle2 className="h-2.5 w-2.5" />
                {status.alertsEnabled ? "Active" : "Paused"}
              </span>
            )}
          </div>
          <div className="text-[10px] text-muted-foreground flex items-center gap-1.5 flex-wrap">
            {status.userId && (
              <span>
                Account: <code className="font-mono text-foreground/90">{status.userId}</code>
              </span>
            )}
            {status.verified && (
              <>
                <span>·</span>
                <span className="text-foreground/90 font-medium">{verifiedIdentity}</span>
                {status.tgUsername && status.tgChatId && (
                  <span className="font-mono text-muted-foreground/80">
                    (ID: {status.tgChatId})
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading || busy}
          title="Refresh Telegram verification status"
          className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-secondary/70 transition-colors shrink-0"
        >
          <RefreshCw className={cn("h-3 w-3", loading && "animate-spin")} />
        </button>
      </div>

      {/* Owner fallback hint (when admin hasn't completed per-user verification yet) */}
      {!status.verified && status.usingOwnerFallback && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[10.5px] text-amber-200/90 leading-relaxed">
          Using server fallback chat (<code className="font-mono">{status.tgChatId}</code>). Complete verification below to bind your Telegram account directly and unlock per-user preferences.
        </div>
      )}

      {/* Step-by-Step Verification Flow */}
      {showLinkForm && (
        <div className="space-y-2">
          {!challenge ? (
            <form onSubmit={(e) => void handleSubmitConnect(e)} className="space-y-2">
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                {switchingAccount
                  ? `Enter the new Telegram @username or numeric ID you want to link to ${status.userId || "this account"}.`
                  : "Enter your Telegram @username or numeric ID (from @kandlchartsbot) to receive private 24/7 alerts:"}
              </p>
              <div className={cn("flex gap-1.5", !isFull && "flex-col sm:flex-row")}>
                <input
                  type="text"
                  placeholder="@username or numeric ID (e.g. 7959300177)"
                  value={handleInput}
                  onChange={(e) => setHandleInput(e.target.value)}
                  className="flex-1 min-w-0 h-8 bg-background border border-border rounded-md px-2 text-[11px] text-foreground placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex h-8 items-center justify-center gap-1.5 px-3 rounded-md bg-primary text-primary-foreground text-[11px] font-semibold hover:opacity-90 disabled:opacity-50 shrink-0 whitespace-nowrap"
                >
                  {busy ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Link2 className="h-3 w-3" />
                  )}
                  Connect @{botUsername}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground/80">
                <span>Leave blank to verify whichever Telegram chat taps the link.</span>
                {switchingAccount && (
                  <button
                    type="button"
                    onClick={() => setSwitchStartVerifiedAt(undefined)}
                    className="text-foreground hover:underline shrink-0"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          ) : (
            /* Active Confirmation Challenge with Auto-Polling */
            <div className="rounded-md border border-primary/45 bg-background/90 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-primary">
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75" />
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-primary" />
                  </span>
                  Waiting for confirmation in Telegram…
                </span>
                <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                  {formatCountdown(challenge.expiresAt, now)}
                </span>
              </div>

              {challenge.expectedHandle && (
                <div className="text-[10.5px] text-muted-foreground">
                  Locked to:{" "}
                  <code className="font-mono text-foreground font-medium">
                    {/^\d+$/.test(challenge.expectedHandle)
                      ? `ID ${challenge.expectedHandle}`
                      : `@${challenge.expectedHandle}`}
                  </code>
                </div>
              )}

              {/* Primary 1-Tap Deep Link */}
              <a
                href={challenge.deepLink}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold py-2 px-3 text-[11.5px] transition-colors"
              >
                <Send className="h-3.5 w-3.5" />
                Open @{challenge.botUsername} &amp; Confirm
                <ExternalLink className="h-3 w-3" />
              </a>

              {/* Manual /verify CODE fallback */}
              <div className="space-y-1">
                <div className="text-[10px] text-muted-foreground">
                  Or copy &amp; send this command directly inside @{challenge.botUsername}:
                </div>
                <div className="flex items-center gap-1.5 rounded border border-border/80 bg-secondary/40 px-2 py-1">
                  <code className="flex-1 min-w-0 truncate font-mono text-[11px] text-foreground select-all">
                    /verify {challenge.code}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyVerifyCmd()}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium bg-background border border-border hover:bg-secondary text-foreground shrink-0"
                  >
                    {copied ? (
                      <>
                        <Check className="h-2.5 w-2.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-2.5 w-2.5" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5 text-[10.5px]">
                <span className="text-muted-foreground">Auto-checks every 2.5s</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void refresh()}
                    className="text-primary hover:underline font-medium"
                  >
                    Check Now
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void cancelPending()}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Per-User Bot Configuration Controls (shown once verified) */}
      {status.verified && !switchingAccount && !challenge && (
        <div className="space-y-2 pt-1 border-t border-border/60">
          {/* Toggle 1: 24/7 Price & Drawing Alerts */}
          <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
            <span className="flex items-center gap-1.5 min-w-0">
              {status.alertsEnabled ? (
                <Bell className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              ) : (
                <BellOff className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              )}
              <span className="min-w-0">
                <span className="block text-foreground font-medium leading-tight">
                  24/7 Price &amp; Drawing Alerts
                </span>
                {isFull && (
                  <span className="block text-[10.5px] text-muted-foreground mt-0.5">
                    Deliver triggered alerts privately to {verifiedIdentity} even when Kandl is closed (synced with /mute &amp; /unmute)
                  </span>
                )}
              </span>
            </span>
            <input
              type="checkbox"
              disabled={busy}
              checked={status.alertsEnabled}
              onChange={(e) => void updatePrefs({ alertsEnabled: e.target.checked })}
              className="h-4 w-4 rounded accent-primary shrink-0 cursor-pointer"
            />
          </label>

          {/* Toggle 2: Announcements & Updates */}
          <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
            <span className="flex items-center gap-1.5 min-w-0">
              <Megaphone
                className={cn(
                  "h-3.5 w-3.5 shrink-0",
                  status.broadcastOptIn ? "text-sky-400" : "text-muted-foreground",
                )}
              />
              <span className="min-w-0">
                <span className="block text-foreground font-medium leading-tight">
                  Announcements &amp; Updates
                </span>
                {isFull && (
                  <span className="block text-[10.5px] text-muted-foreground mt-0.5">
                    Receive occasional Kandl product releases &amp; promos (synced with /promo on &amp; /promo off)
                  </span>
                )}
              </span>
            </span>
            <input
              type="checkbox"
              disabled={busy}
              checked={status.broadcastOptIn}
              onChange={(e) => void updatePrefs({ broadcastOptIn: e.target.checked })}
              className="h-4 w-4 rounded accent-primary shrink-0 cursor-pointer"
            />
          </label>

          {/* Quick Per-User Actions */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => void sendTest()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-secondary hover:bg-secondary/80 text-foreground text-[11px] font-medium transition-colors"
            >
              <Send className="h-3 w-3 text-sky-400" />
              Send Test
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setHandleInput(status.tgUsername ? `@${status.tgUsername}` : status.tgChatId);
                setSwitchStartVerifiedAt(status.verifiedAt ?? null);
                setConfirmUnlink(false);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-border/80 bg-background hover:bg-secondary text-muted-foreground hover:text-foreground text-[11px] transition-colors"
            >
              <UserCheck className="h-3 w-3" />
              Switch
            </button>

            {!confirmUnlink ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmUnlink(true)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-border/80 bg-background hover:border-destructive/50 hover:text-destructive text-muted-foreground text-[11px] transition-colors ml-auto"
              >
                <Unlink className="h-3 w-3" />
                Disconnect
              </button>
            ) : (
              <div className="flex items-center gap-1 ml-auto">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmUnlink(false)}
                  className="px-2 py-1 rounded bg-secondary text-[10.5px] text-foreground"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setConfirmUnlink(false);
                    void unlink();
                  }}
                  className="px-2 py-1 rounded bg-destructive text-destructive-foreground text-[10.5px] font-medium"
                >
                  Confirm Unlink
                </button>
              </div>
            )}
          </div>

          {/* Bot Commands Cheat-Sheet */}
          <div className="pt-1 border-t border-border/40">
            <button
              type="button"
              onClick={() => setShowCommands((v) => !v)}
              className="w-full flex items-center justify-between text-[10.5px] text-muted-foreground hover:text-foreground"
            >
              <span>Bot commands in @{botUsername}</span>
              {showCommands ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
            {showCommands && (
              <div className="mt-1.5 grid grid-cols-2 gap-1 text-[10px] text-muted-foreground font-mono bg-background/60 rounded p-2 border border-border/50">
                <span>/status — check link</span>
                <span>/mute — pause alerts</span>
                <span>/unmute — resume</span>
                <span>/promo off — mute promos</span>
                <span className="col-span-2">/stop — unlink &amp; unsubscribe</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
