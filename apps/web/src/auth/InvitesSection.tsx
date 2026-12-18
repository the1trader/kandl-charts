import { Check, Copy, Loader2, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  authClient,
  type AllowlistEntry,
  type CreatedInvite,
  type InviteMetadata,
} from "./authClient.ts";
import { AdminStatsSection } from "./AdminStatsSection.tsx";
import { getSessionToken } from "./authStore.ts";
import { Field, Notice, authInputClass, errorMessage } from "./fields.tsx";

/**
 * Admin-only club invite management (rendered inside ProfileDialog when
 * /api/auth/me reports isAdmin): live stats + access-request review on top,
 * then generate one-time links, revoke, and manage the preset-email
 * allowlist. Quiet chrome, same tokens as the rest of the account dialog.
 */
export function InvitesSection() {
  const [invites, setInvites] = useState<InviteMetadata[]>([]);
  const [allowlist, setAllowlist] = useState<AllowlistEntry[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [allowEmail, setAllowEmail] = useState("");
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  const refresh = useCallback(async () => {
    const token = getSessionToken();
    if (!token) return;
    try {
      const [inv, allow] = await Promise.all([
        authClient.listInvites(token),
        authClient.listAllowlist(token),
      ]);
      setInvites(inv.invites);
      setAllowlist(allow.allowlist);
    } catch {
      // Section only renders for admins; a failed list stays empty.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const token = getSessionToken();
    if (!token) return;
    Promise.all([authClient.listInvites(token), authClient.listAllowlist(token)])
      .then(([inv, allow]) => {
        if (cancelled) return;
        setInvites(inv.invites);
        setAllowlist(allow.allowlist);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const generate = async () => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    setCopied(false);
    try {
      const res = await authClient.createInvite(getSessionToken(), {
        email: inviteEmail.trim() || undefined,
      });
      setCreated(res);
      setInviteEmail("");
      await refresh();
    } catch (err) {
      setMsg({ tone: "error", text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.link);
      setCopied(true);
    } catch {
      setMsg({ tone: "error", text: "Copy failed — select the link and copy it manually." });
    }
  };

  const revoke = async (id: string) => {
    try {
      await authClient.revokeInvite(getSessionToken(), id);
      await refresh();
    } catch (err) {
      setMsg({ tone: "error", text: errorMessage(err) });
    }
  };

  const addAllow = async () => {
    const email = allowEmail.trim();
    if (!email || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      await authClient.addAllowlist(getSessionToken(), { email });
      setAllowEmail("");
      setMsg({ tone: "success", text: `${email} can sign up directly now.` });
      await refresh();
    } catch (err) {
      setMsg({ tone: "error", text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const removeAllow = async (email: string) => {
    try {
      await authClient.removeAllowlist(getSessionToken(), email);
      await refresh();
    } catch (err) {
      setMsg({ tone: "error", text: errorMessage(err) });
    }
  };

  return (
    <div className="space-y-4">
      <AdminStatsSection />

      <div className="border-t border-border" aria-hidden="true" />

      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      <div className="space-y-2">
        <Field
          id="invite-email"
          label={
            <>
              Invite link <span className="font-normal">(email optional — binds the link)</span>
            </>
          }
        >
          <div className="flex gap-2">
            <input
              id="invite-email"
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="member@email.com"
              className={authInputClass()}
            />
            <button
              type="button"
              onClick={() => void generate()}
              disabled={busy}
              className="shrink-0 rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Generate"}
            </button>
          </div>
        </Field>
        {created && (
          <div className="flex items-center gap-2 rounded-md border border-border bg-secondary/50 px-3 py-2">
            <span className="min-w-0 flex-1 truncate text-xs text-foreground">{created.link}</span>
            <button
              type="button"
              onClick={() => void copyLink()}
              aria-label="Copy invite link"
              className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            </button>
          </div>
        )}
        {created && (
          <p className="text-xs text-muted-foreground">
            One-time link{created.email ? ` for ${created.email}` : ""}, expires{" "}
            {new Date(created.expiresAt).toLocaleDateString()}. Shown once — copy it now.
          </p>
        )}
      </div>

      {invites.length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {invites.slice(0, 8).map((inv) => (
            <li key={inv.id} className="flex items-center gap-2">
              <span className="font-medium text-foreground">{inv.status}</span>
              <span className="min-w-0 flex-1 truncate">
                {inv.email ?? "any email"} · by {inv.createdBy} ·{" "}
                {new Date(inv.createdAt).toLocaleDateString()}
              </span>
              {inv.status === "active" && (
                <button
                  type="button"
                  onClick={() => void revoke(inv.id)}
                  aria-label="Revoke invite"
                  className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-2">
        <Field id="allow-email" label="Allow email to sign up directly">
          <div className="flex gap-2">
            <input
              id="allow-email"
              type="email"
              value={allowEmail}
              onChange={(e) => setAllowEmail(e.target.value)}
              placeholder="member@email.com"
              className={authInputClass()}
            />
            <button
              type="button"
              onClick={() => void addAllow()}
              disabled={busy || !allowEmail.trim()}
              className="shrink-0 rounded-md border border-border px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
            >
              Allow
            </button>
          </div>
        </Field>
        {allowlist.length > 0 && (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {allowlist.map((entry) => (
              <li key={entry.email} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{entry.email}</span>
                <button
                  type="button"
                  onClick={() => void removeAllow(entry.email)}
                  aria-label={`Remove ${entry.email} from allowlist`}
                  className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
