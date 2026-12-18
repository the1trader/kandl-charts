export type PlanTier = "free" | "pro" | "premium";

export interface PlanLimits {
  tier: PlanTier;
  label: string;
  /** Maximum concurrent sessions per user (extra sessions are rejected; existing devices stay connected). */
  maxActiveTabs: number;
  /** Maximum alerts created per UTC day. */
  alertsPerDay: number;
  /** Maximum concurrently enabled price alerts (also caps alert-enabled drawings). */
  maxActiveAlerts: number;
  /** Maximum Telegram alert notifications sent per UTC day. */
  telegramNotificationsPerDay: number;
  /** Minimum seconds between repeat firings of one alert/drawing. */
  alertCooldownSec: number;
  /** Maximum built-in indicators per chart (null = unlimited). */
  maxBuiltInIndicators: number | null;
  /** Maximum custom script indicators per chart (null = unlimited). */
  maxCustomIndicators: number | null;
  /** Maximum total indicators per chart (null = unlimited). */
  maxTotalIndicators: number | null;
  /** Maximum saved chart templates (free 2, pro 5, premium 7). Renamed
   *  from maxLayoutSyncs — it always counted templates, not layouts. */
  maxTemplates: number;
  /** Maximum saved layouts / workspaces (free 2, pro 5, premium 7). */
  maxLayouts: number;
  /** Maximum historical bars available in Bar Replay. */
  replayMaxBars: number;
  /** Drawing tools are unlimited across all tiers. */
  unlimitedDrawings: true;
}

export const PLAN_LIMITS: Record<PlanTier, PlanLimits> = {
  free: {
    tier: "free",
    label: "Basic Free",
    maxActiveTabs: 3,
    alertsPerDay: 30,
    maxActiveAlerts: 10,
    telegramNotificationsPerDay: 20,
    alertCooldownSec: 300,
    maxBuiltInIndicators: 2,
    maxCustomIndicators: 1,
    maxTotalIndicators: 3,
    maxTemplates: 2,
    maxLayouts: 2,
    replayMaxBars: 2_000,
    unlimitedDrawings: true,
  },
  pro: {
    tier: "pro",
    label: "Pro",
    maxActiveTabs: 3,
    alertsPerDay: 100,
    maxActiveAlerts: 50,
    telegramNotificationsPerDay: 100,
    alertCooldownSec: 120,
    maxBuiltInIndicators: 10,
    maxCustomIndicators: 5,
    maxTotalIndicators: 15,
    maxTemplates: 5,
    maxLayouts: 5,
    replayMaxBars: 5_000,
    unlimitedDrawings: true,
  },
  premium: {
    tier: "premium",
    label: "Premium",
    maxActiveTabs: 3,
    alertsPerDay: 200,
    maxActiveAlerts: 200,
    telegramNotificationsPerDay: 500,
    alertCooldownSec: 60,
    maxBuiltInIndicators: null,
    maxCustomIndicators: null,
    maxTotalIndicators: null,
    maxTemplates: 7,
    maxLayouts: 7,
    replayMaxBars: 10_000,
    unlimitedDrawings: true,
  },
};

export function normalizePlanTier(raw: string | undefined): PlanTier {
  const clean = raw?.trim().toLowerCase();
  if (clean === "pro" || clean === "premium") return clean;
  return "free";
}

export function getPlanLimits(tier: PlanTier, maxActiveTabsOverride?: number): PlanLimits {
  const base = PLAN_LIMITS[tier];
  if (maxActiveTabsOverride && maxActiveTabsOverride > 0) {
    return { ...base, maxActiveTabs: maxActiveTabsOverride };
  }
  return base;
}

/** Start of the current UTC day in epoch milliseconds (used for daily alert quota). */
export function startOfUtcDayMs(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/**
 * Tier for alert-abuse limits. Owner/admin identities (access-token owner,
 * ADMIN_USERS) are premium-equivalent so the operator is never throttled
 * below the historical flat 60s cooldown. USER_TIERS may key by userId or
 * by account username.
 */
export function resolveAlertTier(
  userId: string,
  opts: {
    userTiers?: Record<string, PlanTier>;
    defaultPlanTier?: PlanTier;
    adminUsers?: Set<string>;
    username?: string | null;
    adminEmails?: Set<string>;
    email?: string | null;
  } = {},
): PlanTier {
  if (userId === "owner" || opts.adminUsers?.has(userId)) return "premium";
  if (opts.username && opts.adminUsers?.has(opts.username)) return "premium";
  if (opts.email && opts.adminEmails?.has(opts.email.trim().toLowerCase())) return "premium";
  return (
    opts.userTiers?.[userId] ??
    (opts.username ? opts.userTiers?.[opts.username] : undefined) ??
    opts.defaultPlanTier ??
    "free"
  );
}
