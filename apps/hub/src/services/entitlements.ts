export type PlanTier = "free" | "pro" | "premium";

export interface PlanLimits {
  tier: PlanTier;
  label: string;
  /** Maximum concurrent sessions per user (extra sessions are rejected; existing devices stay connected). */
  maxActiveTabs: number;
  /** Maximum alerts created per UTC day. */
  alertsPerDay: number;
  /** Maximum built-in indicators per chart (null = unlimited). */
  maxBuiltInIndicators: number | null;
  /** Maximum custom script indicators per chart (null = unlimited). */
  maxCustomIndicators: number | null;
  /** Maximum total indicators per chart (null = unlimited). */
  maxTotalIndicators: number | null;
  /** Maximum saved chart templates (free 2, pro 5, premium 7). */
  maxLayoutSyncs: number;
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
    maxBuiltInIndicators: 2,
    maxCustomIndicators: 1,
    maxTotalIndicators: 3,
    maxLayoutSyncs: 2,
    replayMaxBars: 2_000,
    unlimitedDrawings: true,
  },
  pro: {
    tier: "pro",
    label: "Pro",
    maxActiveTabs: 3,
    alertsPerDay: 100,
    maxBuiltInIndicators: 10,
    maxCustomIndicators: 5,
    maxTotalIndicators: 15,
    maxLayoutSyncs: 5,
    replayMaxBars: 5_000,
    unlimitedDrawings: true,
  },
  premium: {
    tier: "premium",
    label: "Premium",
    maxActiveTabs: 3,
    alertsPerDay: 200,
    maxBuiltInIndicators: null,
    maxCustomIndicators: null,
    maxTotalIndicators: null,
    maxLayoutSyncs: 7,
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
