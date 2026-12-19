import {
  ArrowLeft,
  BadgeCheck,
  Check,
  Copy,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { KandlMark } from "../components/KandlLogo.tsx";
import {
  AuthApiError,
  authClient,
  getStoredAccessToken,
  type AccessRequest,
  type AdminStats,
  type AdminUser,
  type AllowlistEntry,
  type CreatedInvite,
  type HubTimestamp,
  type InviteMetadata,
} from "./authClient.ts";
import { getSessionToken, useKandlAuthStore } from "./authStore.ts";
import { errorMessage } from "./fields.tsx";

/**
 * Kandl Admin — a real page at /admin (Thomas 2026-12-19: the Club
 * invites modal "looks bad"). Live stats, access-request review,
 * members + username rename, invites and allowlist, full width with
 * readable type. Admin session only: the hub decides via /api/auth/me
 * isAdmin; unauthenticated and non-admin states show no data.
 *
 * Surfaces use the readability tokens (solid card #16181d, elevated
 * #1c1f26, input #232730, border #2e333f, text #e8eaef, secondary
 * #b8bdc9, muted #9aa1b1) as literals so this page does not depend on
 * the unmerged readability branch.
 */

const POLL_MS = 5_000;

const page = "h-full overflow-y-auto bg-[#101216] text-[14px] leading-relaxed text-[#e8eaef]";
const card = "rounded-xl border border-[#2e333f] bg-[#16181d] p-5 sm:p-6";
const input =
  "w-full min-w-0 rounded-lg border border-[#2e333f] bg-[#232730] px-3 py-2.5 text-[14px] text-[#e8eaef] placeholder:text-[#9aa1b1] focus:border-[#0fbfa8] focus:outline-none";
const btnPrimary =
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#0fbfa8] px-4 py-2.5 text-[14px] font-semibold text-[#06231e] transition-opacity hover:opacity-90 disabled:opacity-50";
const btnGhost =
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#2e333f] bg-[#1c1f26] px-4 py-2.5 text-[14px] font-medium text-[#e8eaef] transition-colors hover:bg-[#232730] disabled:opacity-50";
const btnDanger =
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#5b2d33] bg-[#2a1a1e] px-4 py-2.5 text-[14px] font-medium text-[#f0a3ad] transition-colors hover:bg-[#382025] disabled:opacity-50";
const label = "mb-1.5 block text-[13.5px] font-medium text-[#b8bdc9]";

function timestampMs(ts: HubTimestamp | null | undefined): number {
  if (ts == null) return 0;
  if (typeof ts === "number") return ts < 1e12 ? ts * 1000 : ts;
  const parsed = Date.parse(ts);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatTime(ts: HubTimestamp | null | undefined): string {
  const ms = timestampMs(ts);
  if (!ms) return "—";
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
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

function adminToken(): string {
  return getSessionToken() || getStoredAccessToken();
}

type Gate = "loading" | "unauthenticated" | "non-admin" | "admin" | "error";

interface NoticeState {
  tone: "error" | "success";
  text: string;
  url?: string;
}

function NoticeBox({ notice }: { notice: NoticeState }) {
  const [copied, setCopied] = useState(false);
  return (
    <div
      role={notice.tone === "error" ? "alert" : "status"}
      className={`rounded-lg border px-4 py-3 text-[14px] ${
        notice.tone === "error"
          ? "border-[#5b2d33] bg-[#2a1a1e] text-[#f3c2c9]"
          : "border-[#14532d] bg-[#12241a] text-[#a7e8c5]"
      }`}
    >
      <p className="break-words">{notice.text}</p>
      {notice.url && (
        <div className="mt-2 flex items-center gap-2 rounded-md border border-[#2e333f] bg-[#101216] px-3 py-2">
          <span className="min-w-0 flex-1 break-all text-[13px] text-[#e8eaef]">
            {notice.url}
          </span>
          <button
            type="button"
            aria-label="Copy invite link"
            className="shrink-0 rounded-md p-1.5 text-[#b8bdc9] hover:bg-[#232730] hover:text-[#e8eaef]"
            onClick={() => {
              void navigator.clipboard
                .writeText(notice.url ?? "")
                .then(() => setCopied(true))
                .catch(() => setCopied(false));
            }}
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          </button>
        </div>
      )}
    </div>
  );
}

function SectionTitle({ children, sub }: { children: string; sub?: string }) {
  return (
    <div className="mb-4">
      <h2 className="text-[17px] font-semibold tracking-tight text-[#e8eaef]">{children}</h2>
      {sub && <p className="mt-0.5 text-[13.5px] text-[#9aa1b1]">{sub}</p>}
    </div>
  );
}

function StatTile({ label: tileLabel, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-xl border border-[#2e333f] bg-[#1c1f26] px-4 py-4">
      <p className="text-[26px] font-semibold leading-none tabular-nums text-[#e8eaef]">{value}</p>
      <p className="mt-2 text-[13.5px] font-medium text-[#b8bdc9]">{tileLabel}</p>
      {sub && <p className="mt-0.5 text-[13px] text-[#9aa1b1]">{sub}</p>}
    </div>
  );
}

export function AdminPage({ onNavigate }: { onNavigate?: (href: string) => void }) {
  const logout = useKandlAuthStore((s) => s.logout);
  const [gate, setGate] = useState<Gate>("loading");
  const [gateError, setGateError] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);

  const [stats, setStats] = useState<AdminStats | null>(null);
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [invites, setInvites] = useState<InviteMetadata[]>([]);
  const [allowlist, setAllowlist] = useState<AllowlistEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [confirm, setConfirm] = useState<{ id: string; action: "approve" | "reject" } | null>(
    null,
  );
  const [inviteEmail, setInviteEmail] = useState("");
  const [allowEmail, setAllowEmail] = useState("");
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [renameEmail, setRenameEmail] = useState("");
  const [renameUsername, setRenameUsername] = useState("");
  const [renameHolder, setRenameHolder] = useState<AdminUser | null>(null);

  const inFlightRef = useRef(false);
  const hasDataRef = useRef(false);

  const go = useCallback(
    (href: string) => {
      if (onNavigate) onNavigate(href);
      else window.location.assign(href);
    },
    [onNavigate],
  );

  // Gate: the hub decides. No token / 401 = sign-in prompt; signed-in
  // non-admin = no-access; hub unreachable = honest error with retry.
  useEffect(() => {
    let cancelled = false;
    authClient
      .me(adminToken() || undefined)
      .then((me) => {
        if (cancelled) return;
        if (!me.isAdmin) {
          setGate(me.user ? "non-admin" : "unauthenticated");
          return;
        }
        setAdminEmail(me.user?.email ?? null);
        setGate("admin");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof AuthApiError && err.status === 401) {
          setGate("unauthenticated");
        } else {
          setGateError(errorMessage(err));
          setGate("error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadStats = useCallback((): Promise<void> => {
    if (inFlightRef.current) return Promise.resolve();
    inFlightRef.current = true;
    return authClient
      .getAdminStats(adminToken())
      .then((next) => {
        setStats(next);
        setLastUpdated(Date.now());
        hasDataRef.current = true;
        setStale(false);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (hasDataRef.current) setStale(true);
        else setLoadError(errorMessage(err));
      })
      .finally(() => {
        inFlightRef.current = false;
        setLoading(false);
      });
  }, []);

  const loadLists = useCallback(async (): Promise<void> => {
    const token = adminToken();
    const [req, usr, inv, allow] = await Promise.allSettled([
      authClient.listAccessRequests(token),
      authClient.listAdminUsers(token),
      authClient.listInvites(token),
      authClient.listAllowlist(token),
    ]);
    if (req.status === "fulfilled") setRequests(req.value.requests);
    if (usr.status === "fulfilled") setUsers(usr.value.users);
    if (inv.status === "fulfilled") setInvites(inv.value.invites);
    if (allow.status === "fulfilled") setAllowlist(allow.value.allowlist);
  }, []);

  useEffect(() => {
    if (gate !== "admin") return;
    void loadStats();
    // Lists load once (not polled — admin limiter); refresh after actions.
    void Promise.resolve().then(loadLists);
    const timer = setInterval(() => {
      if (!document.hidden) void loadStats();
    }, POLL_MS);
    const onVisibility = () => {
      if (!document.hidden) void loadStats();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [gate, loadStats, loadLists]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadStats(), loadLists()]);
  }, [loadStats, loadLists]);

  const decide = async (request: AccessRequest, action: "approve" | "reject") => {
    if (busy) return;
    setBusy(request.id);
    setNotice(null);
    try {
      if (action === "approve") {
        const res = await authClient.approveAccessRequest(adminToken(), request.id);
        setNotice(
          res.emailSent
            ? { tone: "success", text: `Approved — invite emailed to ${res.invite.email}.` }
            : {
                tone: "success",
                text: `Approved — email not sent, copy the invite link for ${res.invite.email}:`,
                url: res.invite.url,
              },
        );
      } else {
        await authClient.rejectAccessRequest(adminToken(), request.id);
        setNotice({ tone: "success", text: `Rejected ${request.name} (${request.email}).` });
      }
    } catch (err) {
      setNotice({ tone: "error", text: errorMessage(err) });
    } finally {
      setBusy(null);
      setConfirm(null);
      void refreshAll();
    }
  };

  const generateInvite = async () => {
    if (busy) return;
    setBusy("invite");
    setNotice(null);
    try {
      const res = await authClient.createInvite(adminToken(), {
        email: inviteEmail.trim() || undefined,
      });
      setCreated(res);
      setInviteEmail("");
      await loadLists();
    } catch (err) {
      setNotice({ tone: "error", text: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const addAllow = async () => {
    const email = allowEmail.trim();
    if (!email || busy) return;
    setBusy("allow");
    setNotice(null);
    try {
      await authClient.addAllowlist(adminToken(), { email });
      setAllowEmail("");
      setNotice({ tone: "success", text: `${email} can sign up directly now.` });
      await loadLists();
    } catch (err) {
      setNotice({ tone: "error", text: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const submitRename = async (releaseHolder: boolean) => {
    const email = renameEmail.trim().toLowerCase();
    const username = renameUsername.trim().toLowerCase().replace(/^@/, "");
    if (!email || !username || busy) return;
    setBusy("rename");
    setNotice(null);
    try {
      const res = await authClient.renameAdminUser(adminToken(), {
        email,
        username,
        releaseHolder: releaseHolder || undefined,
      });
      setRenameHolder(null);
      setNotice({
        tone: "success",
        text: `${email} is now @${res.user.username ?? username}.${
          res.releasedHolderEmail
            ? ` The name was released from ${res.releasedHolderEmail} (that account keeps its data and login).`
            : ""
        }`,
      });
      await refreshAll();
    } catch (err) {
      if (err instanceof AuthApiError && err.code === "USERNAME_TAKEN" && !releaseHolder) {
        const holder =
          users.find((u) => u.username?.toLowerCase() === username) ?? null;
        setRenameHolder(holder ?? { username, email: "another account", createdAt: 0, verified: true, isAdmin: false });
        setNotice({
          tone: "error",
          text: holder
            ? `@${username} is held by ${holder.email}. Release it to give the name to ${email}? The holder account keeps its data and login — only the username is removed.`
            : `@${username} is taken by another account. Release it to give the name to ${email}? The holder keeps its data and login.`,
        });
      } else {
        setNotice({ tone: "error", text: errorMessage(err) });
      }
    } finally {
      setBusy(null);
    }
  };

  const header = (
    <header className="sticky top-0 z-10 border-b border-[#2e333f] bg-[#101216]/95 backdrop-blur">
      <div className="mx-auto flex w-full max-w-[1100px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-2.5">
          <KandlMark className="h-6 w-6" />
          <span className="text-[16px] font-semibold tracking-tight">Kandl Admin</span>
        </div>
        {gate === "admin" && (
          <span className="inline-flex items-center gap-1.5 text-[13px] text-[#9aa1b1]">
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${stale ? "bg-amber-400" : "bg-emerald-400"}`}
            />
            {stale
              ? "Couldn't refresh — showing last numbers"
              : lastUpdated
                ? `Live · updated ${new Date(lastUpdated).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" })}`
                : "Live"}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {adminEmail && (
            <span className="hidden max-w-[240px] truncate text-[13px] text-[#9aa1b1] sm:block">
              {adminEmail}
            </span>
          )}
          <button type="button" className={btnGhost} onClick={() => go("/chart")}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to chart
          </button>
          {gate === "admin" && (
            <button
              type="button"
              className={btnGhost}
              onClick={() => {
                void logout().finally(() => go("/chart"));
              }}
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Log out
            </button>
          )}
        </div>
      </div>
    </header>
  );

  if (gate !== "admin") {
    return (
      <div className={page}>
        {header}
        <main className="mx-auto w-full max-w-[1100px] px-4 py-10 sm:px-6">
          <div className={`${card} mx-auto max-w-lg text-center`}>
            {gate === "loading" && (
              <p className="flex items-center justify-center gap-2 text-[#b8bdc9]">
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                Checking your session…
              </p>
            )}
            {gate === "unauthenticated" && (
              <>
                <ShieldAlert className="mx-auto h-8 w-8 text-[#9aa1b1]" aria-hidden="true" />
                <h1 className="mt-3 text-[20px] font-semibold">Sign in to view Kandl Admin</h1>
                <p className="mt-2 text-[#b8bdc9]">
                  This page is for the club admin account. Sign in on the chart first, then come
                  back to /admin.
                </p>
                <button type="button" className={`${btnPrimary} mt-5`} onClick={() => go("/chart")}>
                  Go to chart sign-in
                </button>
              </>
            )}
            {gate === "non-admin" && (
              <>
                <ShieldAlert className="mx-auto h-8 w-8 text-[#9aa1b1]" aria-hidden="true" />
                <h1 className="mt-3 text-[20px] font-semibold">No admin access</h1>
                <p className="mt-2 text-[#b8bdc9]">
                  You&apos;re signed in, but this account isn&apos;t a Kandl admin, so there&apos;s
                  nothing to show here.
                </p>
                <button type="button" className={`${btnGhost} mt-5`} onClick={() => go("/chart")}>
                  Back to chart
                </button>
              </>
            )}
            {gate === "error" && (
              <>
                <ShieldAlert className="mx-auto h-8 w-8 text-[#f0a3ad]" aria-hidden="true" />
                <h1 className="mt-3 text-[20px] font-semibold">Couldn&apos;t reach the hub</h1>
                <p className="mt-2 break-words text-[#b8bdc9]">{gateError}</p>
                <button
                  type="button"
                  className={`${btnPrimary} mt-5`}
                  onClick={() => window.location.reload()}
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Retry
                </button>
              </>
            )}
          </div>
        </main>
      </div>
    );
  }

  const pending = requests
    .filter((r) => r.status === "pending")
    .sort((a, b) => timestampMs(a.createdAt) - timestampMs(b.createdAt));
  const decided = requests
    .filter((r) => r.status !== "pending")
    .sort((a, b) => timestampMs(b.decidedAt ?? b.createdAt) - timestampMs(a.decidedAt ?? a.createdAt))
    .slice(0, 10);

  return (
    <div className={page}>
      {header}
      <main className="mx-auto w-full max-w-[1100px] space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        {notice && <NoticeBox notice={notice} />}

        <section aria-label="Overview">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h1 className="text-[22px] font-semibold tracking-tight">Overview</h1>
              <p className="mt-0.5 text-[13.5px] text-[#9aa1b1]">
                {stats?.hub.bridgeConnected !== undefined
                  ? `Price bridge ${stats.hub.bridgeConnected ? "connected" : "disconnected"} · refreshes every 5 seconds`
                  : "Refreshes every 5 seconds"}
              </p>
            </div>
            <button type="button" className={btnGhost} onClick={() => void refreshAll()}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Refresh
            </button>
          </div>
          {loading && !stats && (
            <p className="flex items-center gap-2 text-[#b8bdc9]">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              Loading live stats…
            </p>
          )}
          {!loading && !stats && loadError && (
            <NoticeBox notice={{ tone: "error", text: loadError }} />
          )}
          {stats && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatTile label="Members" value={stats.users.total} sub={`${stats.users.verified} verified`} />
              <StatTile label="Sign-ups today" value={stats.users.signupsToday} />
              <StatTile
                label="Online now"
                value={stats.online.users}
                sub={`${stats.online.connections} connection${stats.online.connections === 1 ? "" : "s"}`}
              />
              <StatTile label="Pending requests" value={stats.requests.pending} />
              <StatTile label="Requests today" value={stats.requests.today} />
              <StatTile label="Invites used / unused" value={`${stats.invites.used} / ${stats.invites.unused}`} />
              <StatTile label="Active alerts" value={stats.alerts.active} />
              <StatTile label="Hub uptime" value={formatUptime(stats.hub.uptimeSec)} />
            </div>
          )}
        </section>

        <section className={card} aria-label="Access requests">
          <SectionTitle sub="People asking to join the club. Approve emails them a one-time invite.">
            {`Access requests${pending.length ? ` (${pending.length} pending)` : ""}`}
          </SectionTitle>
          {pending.length === 0 ? (
            <p className="text-[#b8bdc9]">No pending requests.</p>
          ) : (
            <ul className="space-y-3">
              {pending.map((request) => {
                const confirming = confirm?.id === request.id ? confirm.action : null;
                const isBusy = busy === request.id;
                return (
                  <li key={request.id} className="rounded-xl border border-[#2e333f] bg-[#1c1f26] p-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      <p className="text-[15px] font-semibold text-[#e8eaef]">{request.name}</p>
                      <span className="text-[13px] text-[#9aa1b1]">{formatTime(request.createdAt)}</span>
                    </div>
                    <p className="mt-1 break-all text-[#b8bdc9]">{request.email}</p>
                    {request.telegram && (
                      <p className="break-all text-[#b8bdc9]">Telegram: {request.telegram}</p>
                    )}
                    {request.note && (
                      <p className="mt-2 whitespace-pre-wrap break-words text-[#b8bdc9]">{request.note}</p>
                    )}
                    {confirming ? (
                      <div className="mt-4 space-y-3">
                        <p className="text-[#b8bdc9]">
                          {confirming === "approve"
                            ? `Approve ${request.name}? An invite will be emailed to ${request.email}.`
                            : `Reject ${request.name}'s request? No email is sent.`}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            className={confirming === "approve" ? btnPrimary : btnDanger}
                            onClick={() => void decide(request, confirming)}
                          >
                            {isBusy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                            {confirming === "approve" ? "Confirm approve" : "Confirm reject"}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            className={btnGhost}
                            onClick={() => setConfirm(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-4 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busy !== null}
                          className={btnPrimary}
                          onClick={() => setConfirm({ id: request.id, action: "approve" })}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={busy !== null}
                          className={btnDanger}
                          onClick={() => setConfirm({ id: request.id, action: "reject" })}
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
          {decided.length > 0 && (
            <div className="mt-6 border-t border-[#2e333f] pt-4">
              <h3 className="mb-2 text-[14px] font-semibold text-[#b8bdc9]">Recently decided</h3>
              <ul className="space-y-1.5 text-[#b8bdc9]">
                {decided.map((r) => (
                  <li key={r.id} className="flex flex-wrap gap-x-2">
                    <span className="font-medium capitalize text-[#e8eaef]">{r.status}</span>
                    <span>{r.name}</span>
                    <span className="break-all">{r.email}</span>
                    <span className="text-[#9aa1b1]">{formatTime(r.decidedAt ?? r.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className={card} aria-label="Members">
          <SectionTitle sub="Every account, newest first. Rename sets an account's username by email.">
            Members
          </SectionTitle>
          {users.length === 0 ? (
            <p className="text-[#b8bdc9]">No members loaded.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#2e333f] text-[13px] uppercase tracking-wide text-[#9aa1b1]">
                    <th className="py-2 pr-4 font-medium">Username</th>
                    <th className="py-2 pr-4 font-medium">Email</th>
                    <th className="py-2 pr-4 font-medium">Status</th>
                    <th className="py-2 pr-4 font-medium">Joined</th>
                    <th className="py-2 font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.email} className="border-b border-[#232730] align-top last:border-0">
                      <td className="py-3 pr-4 font-medium text-[#e8eaef]">
                        {u.username ? `@${u.username}` : <span className="text-[#9aa1b1]">—</span>}
                      </td>
                      <td className="break-all py-3 pr-4 text-[#b8bdc9]">{u.email}</td>
                      <td className="py-3 pr-4">
                        <span className="flex flex-wrap gap-1.5">
                          {u.verified ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#12241a] px-2 py-0.5 text-[12.5px] font-medium text-[#a7e8c5]">
                              <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              Verified
                            </span>
                          ) : (
                            <span className="rounded-full bg-[#2a2113] px-2 py-0.5 text-[12.5px] font-medium text-[#f5cf8f]">
                              Unverified
                            </span>
                          )}
                          {u.isAdmin && (
                            <span className="rounded-full bg-[#12303a] px-2 py-0.5 text-[12.5px] font-medium text-[#9fdcf0]">
                              Admin · Premium
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="whitespace-nowrap py-3 pr-4 text-[#b8bdc9]">
                        {formatTime(u.createdAt)}
                      </td>
                      <td className="py-3 text-right">
                        <button
                          type="button"
                          className="rounded-lg border border-[#2e333f] bg-[#1c1f26] px-3 py-1.5 text-[13px] font-medium text-[#e8eaef] hover:bg-[#232730]"
                          onClick={() => {
                            setRenameEmail(u.email);
                            setRenameUsername(u.username ?? "");
                            setRenameHolder(null);
                            document.getElementById("rename-username")?.focus();
                          }}
                        >
                          Rename
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <form
            className="mt-6 border-t border-[#2e333f] pt-5"
            onSubmit={(e) => {
              e.preventDefault();
              void submitRename(false);
            }}
          >
            <h3 className="mb-3 text-[15px] font-semibold">Rename username by email</h3>
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <div>
                <label className={label} htmlFor="rename-email">Account email</label>
                <input
                  id="rename-email"
                  type="email"
                  value={renameEmail}
                  onChange={(e) => setRenameEmail(e.target.value)}
                  placeholder="member@email.com"
                  className={input}
                />
              </div>
              <div>
                <label className={label} htmlFor="rename-username">New username</label>
                <input
                  id="rename-username"
                  type="text"
                  value={renameUsername}
                  onChange={(e) => {
                    setRenameUsername(e.target.value.toLowerCase());
                    setRenameHolder(null);
                  }}
                  placeholder="the1trader"
                  className={input}
                />
              </div>
              <button
                type="submit"
                disabled={busy !== null || !renameEmail.trim() || !renameUsername.trim()}
                className={btnPrimary}
              >
                {busy === "rename" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                Rename account
              </button>
            </div>
            {renameHolder && (
              <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-[#5b2d33] bg-[#2a1a1e] px-4 py-3">
                <p className="min-w-0 flex-1 text-[#f3c2c9]">
                  Release @{renameUsername.trim().replace(/^@/, "")} from {renameHolder.email} and
                  give it to {renameEmail.trim()}? The holder keeps its account, data and login.
                </p>
                <button
                  type="button"
                  disabled={busy !== null}
                  className={btnDanger}
                  onClick={() => void submitRename(true)}
                >
                  Release name &amp; rename
                </button>
                <button type="button" className={btnGhost} onClick={() => setRenameHolder(null)}>
                  Cancel
                </button>
              </div>
            )}
          </form>
        </section>

        <div className="grid gap-6 lg:grid-cols-2">
          <section className={card} aria-label="Invites">
            <SectionTitle sub="One-time links. Add an email to bind the link to that person.">
              Invites
            </SectionTitle>
            <label className={label} htmlFor="invite-email">
              Invite link <span className="font-normal text-[#9aa1b1]">(email optional)</span>
            </label>
            <div className="flex gap-2">
              <input
                id="invite-email"
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="member@email.com"
                className={input}
              />
              <button type="button" disabled={busy !== null} className={btnPrimary} onClick={() => void generateInvite()}>
                {busy === "invite" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Generate"}
              </button>
            </div>
            {created && (
              <div className="mt-3">
                <NoticeBox
                  notice={{
                    tone: "success",
                    text: `One-time link${created.email ? ` for ${created.email}` : ""}, expires ${new Date(created.expiresAt).toLocaleDateString()}. Shown once — copy it now.`,
                    url: created.link,
                  }}
                />
              </div>
            )}
            {invites.length > 0 && (
              <ul className="mt-4 space-y-2 text-[#b8bdc9]">
                {invites.slice(0, 10).map((inv) => (
                  <li key={inv.id} className="flex items-center gap-2">
                    <span className="font-medium capitalize text-[#e8eaef]">{inv.status}</span>
                    <span className="min-w-0 flex-1 break-all">
                      {inv.email ?? "any email"} · by {inv.createdBy} ·{" "}
                      {new Date(inv.createdAt).toLocaleDateString()}
                    </span>
                    {inv.status === "active" && (
                      <button
                        type="button"
                        aria-label="Revoke invite"
                        className="shrink-0 rounded-md p-1.5 text-[#9aa1b1] hover:bg-[#232730] hover:text-[#f0a3ad]"
                        onClick={() => {
                          void authClient
                            .revokeInvite(adminToken(), inv.id)
                            .then(loadLists)
                            .catch((err: unknown) =>
                              setNotice({ tone: "error", text: errorMessage(err) }),
                            );
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-6 border-t border-[#2e333f] pt-5">
              <label className={label} htmlFor="allow-email">
                Allow email to sign up directly
              </label>
              <div className="flex gap-2">
                <input
                  id="allow-email"
                  type="email"
                  value={allowEmail}
                  onChange={(e) => setAllowEmail(e.target.value)}
                  placeholder="member@email.com"
                  className={input}
                />
                <button
                  type="button"
                  disabled={busy !== null || !allowEmail.trim()}
                  className={btnGhost}
                  onClick={() => void addAllow()}
                >
                  Allow
                </button>
              </div>
              {allowlist.length > 0 && (
                <ul className="mt-3 space-y-2 text-[#b8bdc9]">
                  {allowlist.map((entry) => (
                    <li key={entry.email} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 break-all">{entry.email}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${entry.email} from allowlist`}
                        className="shrink-0 rounded-md p-1.5 text-[#9aa1b1] hover:bg-[#232730] hover:text-[#f0a3ad]"
                        onClick={() => {
                          void authClient
                            .removeAllowlist(adminToken(), entry.email)
                            .then(loadLists)
                            .catch((err: unknown) =>
                              setNotice({ tone: "error", text: errorMessage(err) }),
                            );
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className={card} aria-label="Recent sign-ups">
            <SectionTitle>Recent sign-ups</SectionTitle>
            {!stats || stats.recentSignups.length === 0 ? (
              <p className="text-[#b8bdc9]">No sign-ups yet.</p>
            ) : (
              <ul className="space-y-3">
                {stats.recentSignups.slice(0, 10).map((signup, i) => (
                  <li
                    key={`${signup.email}-${timestampMs(signup.createdAt)}-${i}`}
                    className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-[#232730] pb-3 last:border-0 last:pb-0"
                  >
                    {signup.username && (
                      <span className="font-medium text-[#e8eaef]">@{signup.username}</span>
                    )}
                    <span className="break-all text-[#b8bdc9]">{signup.email}</span>
                    {signup.verified && (
                      <>
                        <BadgeCheck className="h-4 w-4 shrink-0 self-center text-emerald-400" aria-hidden="true" />
                        <span className="sr-only">verified</span>
                      </>
                    )}
                    <span className="ml-auto text-[13px] text-[#9aa1b1]">
                      {formatTime(signup.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
