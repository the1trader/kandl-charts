import { BadgeCheck, Check, Copy, Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  authClient,
  type AccessRequest,
  type AdminStats,
  type HubTimestamp,
} from "./authClient.ts";
import { getSessionToken } from "./authStore.ts";
import { Notice, errorMessage } from "./fields.tsx";

/**
 * Admin-only live stats + access-request review, rendered above the invite
 * tools in ProfileDialog's Club invites section. Polls the hub every 5s
 * while mounted and the tab is visible; numbers update in place. A failed
 * poll keeps the last data and says so instead of blanking the panel.
 */

const POLL_MS = 5_000;

function timestampMs(ts: HubTimestamp | null): number {
  if (ts == null) return 0;
  if (typeof ts === "number") return ts < 1e12 ? ts * 1000 : ts;
  const parsed = Date.parse(ts);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatTime(ts: HubTimestamp | null): string {
  const ms = timestampMs(ts);
  if (!ms) return "";
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatUptime(uptimeSec: number): string {
  const sec = Math.max(0, Math.floor(uptimeSec));
  const days = Math.floor(sec / 86_400);
  const hours = Math.floor((sec % 86_400) / 3_600);
  const mins = Math.floor((sec % 3_600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m`;
  return `${sec}s`;
}

function StatTile({
  label,
  value,
  sub,
}: {
  label: string;
  value: string | number;
  sub?: string;
}) {
  return (
    <div className="rounded-md border border-border bg-secondary/50 px-2.5 py-2">
      <p className="text-base font-semibold leading-tight tabular-nums text-foreground">
        {value}
      </p>
      <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">{label}</p>
      {sub && <p className="text-[11px] leading-tight text-muted-foreground/80">{sub}</p>}
    </div>
  );
}

interface DecideResult {
  tone: "error" | "success";
  text: string;
  /** Invite URL to copy when approval could not email it. */
  url?: string;
}

export function AdminStatsSection() {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [confirm, setConfirm] = useState<{
    id: string;
    action: "approve" | "reject";
  } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [result, setResult] = useState<DecideResult | null>(null);
  const [copied, setCopied] = useState(false);
  const inFlightRef = useRef(false);
  const hasDataRef = useRef(false);

  const load = useCallback((): Promise<void> => {
    const token = getSessionToken();
    if (!token || inFlightRef.current) return Promise.resolve();
    inFlightRef.current = true;
    return Promise.all([
      authClient.getAdminStats(token),
      authClient.listAccessRequests(token),
    ])
      .then(([nextStats, nextRequests]) => {
        setStats(nextStats);
        setRequests(nextRequests.requests);
        hasDataRef.current = true;
        setStale(false);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (hasDataRef.current) {
          setStale(true);
        } else {
          setLoadError(errorMessage(err));
        }
      })
      .finally(() => {
        inFlightRef.current = false;
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, POLL_MS);
    const onVisibility = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [load]);

  const decide = async (request: AccessRequest, action: "approve" | "reject") => {
    if (busyId) return;
    setBusyId(request.id);
    setResult(null);
    setCopied(false);
    try {
      if (action === "approve") {
        const res = await authClient.approveAccessRequest(getSessionToken(), request.id);
        setResult(
          res.emailSent
            ? { tone: "success", text: `Invite emailed to ${res.invite.email}.` }
            : {
                tone: "success",
                text: `Invite link (email not sent) for ${res.invite.email}:`,
                url: res.invite.url,
              },
        );
      } else {
        await authClient.rejectAccessRequest(getSessionToken(), request.id);
        setResult({
          tone: "success",
          text: `Rejected ${request.name} (${request.email}).`,
        });
      }
      setRequests((prev) => prev.filter((r) => r.id !== request.id));
    } catch (err) {
      setResult({ tone: "error", text: errorMessage(err) });
    } finally {
      setBusyId(null);
      setConfirm(null);
      // Refresh counts either way: on 409 someone already decided it.
      void load();
    }
  };

  const copyUrl = async () => {
    if (!result?.url) return;
    try {
      await navigator.clipboard.writeText(result.url);
      setCopied(true);
    } catch {
      setResult({
        tone: "error",
        text: "Copy failed — select the link and copy it manually.",
        url: result.url,
      });
    }
  };

  const pending = requests
    .filter((r) => r.status === "pending")
    .sort((a, b) => timestampMs(a.createdAt) - timestampMs(b.createdAt));

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          Live stats
        </h4>
        {stale && (
          <p className="text-xs text-amber-600 dark:text-amber-400">
            Couldn&apos;t refresh — showing last numbers.
          </p>
        )}
      </div>

      {loading && !stats && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading live stats…
        </p>
      )}

      {!loading && !stats && loadError && (
        <div className="space-y-2">
          <Notice tone="error">{loadError}</Notice>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void load();
            }}
            className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-secondary"
          >
            Retry
          </button>
        </div>
      )}

      {stats && (
        <>
          <div className="grid grid-cols-4 gap-2">
            <StatTile
              label="Members"
              value={stats.users.total}
              sub={`${stats.users.verified} verified`}
            />
            <StatTile label="Sign-ups today" value={stats.users.signupsToday} />
            <StatTile
              label="Online now"
              value={stats.online.users}
              sub={`${stats.online.connections} connection${stats.online.connections === 1 ? "" : "s"}`}
            />
            <StatTile label="Pending requests" value={stats.requests.pending} />
            <StatTile label="Requests today" value={stats.requests.today} />
            <StatTile
              label="Invites used / unused"
              value={`${stats.invites.used} / ${stats.invites.unused}`}
            />
            <StatTile label="Active alerts" value={stats.alerts.active} />
            <StatTile label="Hub uptime" value={formatUptime(stats.hub.uptimeSec)} />
          </div>
          {stats.hub.bridgeConnected !== undefined && (
            <p className="text-xs text-muted-foreground">
              Price bridge {stats.hub.bridgeConnected ? "connected" : "disconnected"}.
            </p>
          )}

          <div className="space-y-1.5">
            <h5 className="text-xs font-medium text-muted-foreground">Recent sign-ups</h5>
            {stats.recentSignups.length === 0 ? (
              <p className="text-xs text-muted-foreground">No sign-ups yet.</p>
            ) : (
              <ul className="space-y-1 text-xs text-muted-foreground">
                {stats.recentSignups.slice(0, 5).map((signup, i) => (
                  <li
                    key={`${signup.email}-${timestampMs(signup.createdAt)}-${i}`}
                    className="flex items-center gap-1.5"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {signup.username ? (
                        <span className="font-medium text-foreground">{signup.username}</span>
                      ) : null}
                      {signup.username ? " · " : ""}
                      {signup.email}
                    </span>
                    {signup.verified && (
                      <>
                        <BadgeCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="sr-only">verified</span>
                      </>
                    )}
                    <span className="shrink-0">{formatTime(signup.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {(stats || pending.length > 0) && (
        <div className="space-y-2">
          <h5 className="text-xs font-medium text-muted-foreground">
            Access requests{pending.length > 0 ? ` (${pending.length} pending)` : ""}
          </h5>

          {result && (
            <div className="space-y-2">
              <Notice tone={result.tone}>{result.text}</Notice>
              {result.url && (
                <div className="flex items-center gap-2 rounded-md border border-border bg-secondary/50 px-3 py-2">
                  <span className="min-w-0 flex-1 truncate text-xs text-foreground">
                    {result.url}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyUrl()}
                    aria-label="Copy invite link"
                    className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  >
                    {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  </button>
                </div>
              )}
            </div>
          )}

          {pending.length === 0 ? (
            <p className="text-xs text-muted-foreground">No pending requests.</p>
          ) : (
            <ul className="space-y-2">
              {pending.map((request) => {
                const confirming = confirm?.id === request.id ? confirm.action : null;
                const busy = busyId === request.id;
                return (
                  <li
                    key={request.id}
                    className="rounded-md border border-border px-3 py-2.5 text-sm"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="min-w-0 truncate font-medium text-foreground">
                        {request.name}
                      </p>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {formatTime(request.createdAt)}
                      </span>
                    </div>
                    <p className="truncate text-xs text-muted-foreground">{request.email}</p>
                    {request.telegram && (
                      <p className="truncate text-xs text-muted-foreground">
                        Telegram: {request.telegram}
                      </p>
                    )}
                    {request.note && (
                      <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                        {request.note}
                      </p>
                    )}

                    {confirming ? (
                      <div className="mt-2.5 space-y-2">
                        <p className="text-xs text-muted-foreground">
                          {confirming === "approve"
                            ? `Approve ${request.name}? An invite will be emailed to ${request.email}.`
                            : `Reject ${request.name}'s request?`}
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void decide(request, confirming)}
                            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                          >
                            {busy && (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            )}
                            {confirming === "approve" ? "Confirm approve" : "Confirm reject"}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirm(null)}
                            className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-2.5 flex gap-2">
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => setConfirm({ id: request.id, action: "approve" })}
                          className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => setConfirm({ id: request.id, action: "reject" })}
                          className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
