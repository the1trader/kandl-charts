import { getHubBaseUrl } from "../adapter/kandl-hub.ts";
import { getRefreshToken, refreshSessionTokens } from "../auth/sessionTokens.ts";
import { safeStorage } from "../lib/safe-storage.ts";

/**
 * Hub layouts API client (Phase 1 layout IDs).
 *
 * Contract (hub slice, matched exactly):
 * - GET    /api/layouts      -> {layouts, limit, used, tier}
 * - POST   /api/layouts      {name?, state?, fromId?} -> 201 {layout:{...meta,state}}
 *                            403 {error, code:'LAYOUT_LIMIT', limit, used, tier}
 * - GET    /api/layouts/:id  -> {layout:{...meta,state}}; 404 unknown/other-owner
 * - PUT    /api/layouts/:id  {state} If-Match:<rev> -> {ok, rev, updatedAt}
 *                            409 {error, code:'REV_CONFLICT', rev}
 * - PATCH  /api/layouts/:id  {name} -> {layout: meta}
 * - DELETE /api/layouts/:id  -> {ok:true}
 *
 * Own fetch (not kandl-hub's hubFetch) because callers need the HTTP
 * status + error code (403 limit / 409 rev / 404 deleted), which
 * hubFetch collapses into a message. Credential + silent-refresh
 * behaviour mirrors hubFetch: owner token first, else account session.
 */

export interface LayoutMeta {
  id: string;
  name: string;
  rev: number;
  sharing: boolean;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
}

/**
 * Versioned layout document. Sections are the parsed JSON objects of
 * the pre-layout singleton sync values (`layout:multi`, `prefs:chart`,
 * `indicators:active`); null = section never set.
 */
export interface LayoutState {
  v: 1;
  multi: Record<string, unknown> | null;
  prefs: Record<string, unknown> | null;
  indicators: Record<string, unknown> | null;
}

export interface LayoutWithState extends LayoutMeta {
  state: LayoutState;
}

export interface LayoutListResponse {
  layouts: LayoutMeta[];
  limit: number;
  used: number;
  tier: string;
}

export class LayoutApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly limit: number | null;
  readonly used: number | null;
  readonly tier: string | null;
  readonly rev: number | null;

  constructor(
    status: number,
    body: {
      error?: string;
      code?: string;
      limit?: number;
      used?: number;
      tier?: string;
      rev?: number;
    } | null,
  ) {
    super(body?.error || `Hub HTTP ${status}`);
    this.name = "LayoutApiError";
    this.status = status;
    this.code = body?.code ?? null;
    this.limit = typeof body?.limit === "number" ? body.limit : null;
    this.used = typeof body?.used === "number" ? body.used : null;
    this.tier = body?.tier ?? null;
    this.rev = typeof body?.rev === "number" ? body.rev : null;
  }
}

function getCredential(): string {
  // Mirrors kandl-hub getHubCredential: owner access token first, else
  // the signed-up account session token.
  return (
    safeStorage.getItem("kandl_access_token")?.trim() ||
    safeStorage.getItem("kandl_session_token")?.trim() ||
    ""
  );
}

async function layoutFetch<T>(
  path: string,
  init?: RequestInit,
  retried = false,
): Promise<T> {
  const base = getHubBaseUrl();
  const credential = getCredential();
  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (credential) headers.Authorization = `Bearer ${credential}`;
  const res = await fetch(`${base}${path}`, { ...init, headers });
  // Access token expired mid-session: silent refresh, retry once
  // (same rule as hubFetch — account sessions only).
  if (
    res.status === 401 &&
    !retried &&
    credential.startsWith("ks1_") &&
    getRefreshToken() &&
    (await refreshSessionTokens(credential))
  ) {
    return layoutFetch<T>(path, init, true);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: string;
      code?: string;
      limit?: number;
      used?: number;
      tier?: string;
      rev?: number;
    } | null;
    throw new LayoutApiError(res.status, body);
  }
  return (await res.json()) as T;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export const layoutsApi = {
  list: () => layoutFetch<LayoutListResponse>("/api/layouts"),

  create: (input: { name?: string; state?: LayoutState; fromId?: string }) =>
    layoutFetch<{ layout: LayoutWithState }>("/api/layouts", jsonInit("POST", input)),

  get: (id: string) =>
    layoutFetch<{ layout: LayoutWithState }>(`/api/layouts/${encodeURIComponent(id)}`),

  put: (id: string, state: LayoutState, rev: number) =>
    layoutFetch<{ ok: boolean; rev: number; updatedAt: number }>(
      `/api/layouts/${encodeURIComponent(id)}`,
      {
        ...jsonInit("PUT", { state }),
        headers: { "Content-Type": "application/json", "If-Match": String(rev) },
      },
    ),

  rename: (id: string, name: string) =>
    layoutFetch<{ layout: LayoutMeta }>(
      `/api/layouts/${encodeURIComponent(id)}`,
      jsonInit("PATCH", { name }),
    ),

  remove: (id: string) =>
    layoutFetch<{ ok: boolean }>(`/api/layouts/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
};
