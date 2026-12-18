import { safeSession } from "../lib/safe-storage.ts";

/**
 * Club invite code capture: /invite?code=… stores the one-time code in
 * sessionStorage (tab-scoped, never localStorage) and the sign-up dialog
 * prefills it. Cleared after a successful registration.
 */
export const INVITE_CODE_KEY = "kandl_invite_code";

/** Parse ?code= from a search string, persist it, return it (or null). */
export function captureInviteCode(search: string): string | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const code = params.get("code")?.trim() ?? "";
  if (!code || code.length > 256) return null;
  safeSession.setItem(INVITE_CODE_KEY, code);
  return code;
}

export function getStoredInviteCode(): string {
  return safeSession.getItem(INVITE_CODE_KEY)?.trim() ?? "";
}

export function clearStoredInviteCode(): void {
  safeSession.removeItem(INVITE_CODE_KEY);
}
