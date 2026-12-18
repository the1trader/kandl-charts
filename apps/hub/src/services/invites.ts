import crypto from "node:crypto";
import type { AllowlistEntry, SqliteStore, StoredInvite } from "../store/sqliteStore.ts";

/**
 * Club-member sign-up gate: one-time invite links + preset-email allowlist.
 *
 * Codes are 32 random bytes (base64url). Only the SHA-256 hash is stored;
 * the plaintext is returned exactly once at creation (admin UI / Telegram /
 * agent API) and never logged. Consumption happens atomically with user
 * creation in SqliteStore.createUserWithInvite.
 */

export const INVITE_DEFAULT_EXPIRES_DAYS = 14;
export const INVITE_MAX_EXPIRES_DAYS = 90;

export function hashInviteCode(code: string): string {
  return crypto.createHash("sha256").update(code.trim(), "utf8").digest("hex");
}

export interface CreatedInvite {
  id: string;
  /** Plaintext code — shown once, never stored or logged. */
  code: string;
  link: string;
  email: string | null;
  note: string;
  expiresAt: number;
}

export interface InviteMetadata {
  id: string;
  email: string | null;
  note: string;
  createdBy: string;
  createdAt: number;
  expiresAt: number;
  usedAt: number | null;
  usedBy: string | null;
  revokedAt: number | null;
  status: "active" | "used" | "revoked" | "expired";
}

export function inviteStatus(invite: StoredInvite, nowMs: number): InviteMetadata["status"] {
  if (invite.usedAt != null) return "used";
  if (invite.revokedAt != null) return "revoked";
  if (invite.expiresAt <= nowMs) return "expired";
  return "active";
}

export function toInviteMetadata(invite: StoredInvite, nowMs: number): InviteMetadata {
  const { codeHash: _codeHash, ...rest } = invite;
  return { ...rest, status: inviteStatus(invite, nowMs) };
}

export class InviteService {
  constructor(
    private readonly store: SqliteStore,
    private readonly appBaseUrl: string = "https://kandl.one",
    private readonly now: () => number = Date.now,
  ) {}

  createInvite(input: {
    email?: string | null;
    note?: string;
    expiresDays?: number;
    createdBy: string;
  }): CreatedInvite {
    const { invite, created } = this.buildInvite(input);
    this.store.createInvite(invite);
    return created;
  }

  /**
   * Build an invite record + one-time plaintext WITHOUT persisting, so a
   * caller can insert it inside its own transaction (access-request
   * approval). The caller owns persistence; an unpersisted code is inert.
   */
  buildInvite(input: {
    email?: string | null;
    note?: string;
    expiresDays?: number;
    createdBy: string;
  }): { invite: StoredInvite; created: CreatedInvite } {
    const code = crypto.randomBytes(32).toString("base64url");
    const days = Math.max(
      1,
      Math.min(INVITE_MAX_EXPIRES_DAYS, Math.floor(input.expiresDays ?? INVITE_DEFAULT_EXPIRES_DAYS) || INVITE_DEFAULT_EXPIRES_DAYS),
    );
    const createdAt = this.now();
    const invite: StoredInvite = {
      id: `inv_${crypto.randomUUID()}`,
      codeHash: hashInviteCode(code),
      email: input.email ? input.email.trim().toLowerCase() : null,
      note: (input.note ?? "").slice(0, 200),
      createdBy: input.createdBy,
      createdAt,
      expiresAt: createdAt + days * 24 * 60 * 60 * 1000,
      usedAt: null,
      usedBy: null,
      revokedAt: null,
    };
    const base = this.appBaseUrl.replace(/\/+$/, "");
    return {
      invite,
      created: {
        id: invite.id,
        code,
        link: `${base}/invite?code=${encodeURIComponent(code)}`,
        email: invite.email,
        note: invite.note,
        expiresAt: invite.expiresAt,
      },
    };
  }

  listInvites(limit = 100): InviteMetadata[] {
    return this.store.listInvites(limit).map((i) => toInviteMetadata(i, this.now()));
  }

  revokeInvite(id: string): "revoked" | "not-found" | "used" {
    return this.store.revokeInvite(id, this.now());
  }

  addAllowlist(email: string, note: string, addedBy: string): AllowlistEntry {
    const entry: AllowlistEntry = {
      email: email.trim().toLowerCase(),
      note: note.slice(0, 200),
      addedBy,
      createdAt: this.now(),
    };
    this.store.addAllowlist(entry);
    return entry;
  }

  listAllowlist(): AllowlistEntry[] {
    return this.store.listAllowlist();
  }

  removeAllowlist(email: string): boolean {
    return this.store.removeAllowlist(email.trim().toLowerCase());
  }

  counts(): { active: number; used: number; revoked: number; expired: number; allowlisted: number } {
    const now = this.now();
    const counts = { active: 0, used: 0, revoked: 0, expired: 0, allowlisted: 0 };
    for (const invite of this.store.listInvites(500)) counts[inviteStatus(invite, now)] += 1;
    counts.allowlisted = this.store.listAllowlist().length;
    return counts;
  }
}
