/**
 * Route decision for the hosted app: "/" is the public landing page,
 * "/chart" is the terminal, "/verify-email" is the confirmation-link
 * landing page, "/forgot-password" and "/reset-password" are the
 * password-reset pages. Everything else falls back to the landing page
 * (Root normalizes the URL to "/" so unknown paths never render blank).
 *
 * Query params are never dropped on the way into the chart: personal links
 * carry ?hub= / ?token= (consumed and stripped by the hub adapter once the
 * terminal mounts) and the sign-up CTA carries ?auth=signup (consumed by the
 * auth dialog in the terminal). The landing CTAs therefore forward whatever
 * query string the visitor arrived with.
 */

export type AppRoute =
  | "landing"
  | "chart"
  | "invite"
  | "verify-email"
  | "forgot-password"
  | "reset-password";

export const LANDING_TITLE = "Kandl Charts — Live Forex & Metals Charting, Free to Watch";
export const LANDING_DESCRIPTION =
  "Kandl Charts is a professional charting terminal for forex and metals: live prices, a full drawing toolset, Sessions by ONE club session boxes, alerts and bar replay. Watch free — sign up to draw, favorite and customize.";

export const CHART_TITLE = "Kandl Charts — Live Chart";
export const CHART_DESCRIPTION =
  "Live Kandl Charts terminal: forex and metals prices with drawing tools, session boxes, alerts and bar replay.";

export const VERIFY_EMAIL_TITLE = "Confirm your email — Kandl Charts";
export const VERIFY_EMAIL_DESCRIPTION =
  "Confirm your Kandl Charts account email to start drawing, saving favorites and customizing your chart.";

export const FORGOT_PASSWORD_TITLE = "Forgot your password — Kandl Charts";
export const FORGOT_PASSWORD_DESCRIPTION =
  "Request a password-reset link for your Kandl Charts account.";

export const RESET_PASSWORD_TITLE = "Set a new password — Kandl Charts";
export const RESET_PASSWORD_DESCRIPTION =
  "Choose a new password for your Kandl Charts account.";

export const INVITE_TITLE = "Club member invite — Kandl Charts";
export const INVITE_DESCRIPTION =
  "Kandl Charts is for club members. Use your one-time invite link to create your account.";

export function resolveRoute(pathname: string): AppRoute {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/chart") return "chart";
  if (path === "/invite") return "invite";
  if (path === "/verify-email") return "verify-email";
  if (path === "/forgot-password") return "forgot-password";
  if (path === "/reset-password") return "reset-password";
  return "landing";
}

/** True when the path is no known route and should normalize to "/". */
export function isUnknownPath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  return (
    path !== "/" &&
    path !== "/chart" &&
    path !== "/invite" &&
    path !== "/verify-email" &&
    path !== "/forgot-password" &&
    path !== "/reset-password"
  );
}

/**
 * Href into the terminal, forwarding the query string the visitor arrived
 * with (e.g. "?hub=…&token=…") so personal links keep working through the
 * landing page. `extra` params win over forwarded ones (auth=signup).
 */
export function chartHref(search: string, extra?: Record<string, string>): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (extra) {
    for (const [key, value] of Object.entries(extra)) params.set(key, value);
  }
  const qs = params.toString();
  return qs ? `/chart?${qs}` : "/chart";
}

/** Primary CTA: open the terminal (free to watch, no account). */
export function openChartHref(search: string): string {
  return chartHref(search);
}

/** Secondary CTA: open the terminal with the sign-up dialog requested. */
export function signupHref(search: string): string {
  return chartHref(search, { auth: "signup" });
}
