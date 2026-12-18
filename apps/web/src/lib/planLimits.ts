import { useEffect, useState } from "react";
import { kandlPlanApi, type HubPlanResponse } from "../adapter/kandl-hub.ts";

export type PlanTier = "free" | "pro" | "premium";

export interface PlanLimits {
  tier: PlanTier;
  label: string;
  maxActiveTabs: number;
  alertsPerDay: number;
  maxActiveAlerts: number;
  telegramNotificationsPerDay: number;
  alertCooldownSec: number;
  maxBuiltInIndicators: number | null;
  maxCustomIndicators: number | null;
  maxTotalIndicators: number | null;
  /** Maximum saved chart templates (free 2, pro 5, premium 7). */
  maxLayoutSyncs: number;
  replayMaxBars: number;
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
    maxLayoutSyncs: 2,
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
    maxLayoutSyncs: 5,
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
    maxLayoutSyncs: 7,
    replayMaxBars: 10_000,
    unlimitedDrawings: true,
  },
};

export interface PlanState {
  tier: PlanTier;
  limits: PlanLimits;
  alertsToday: number;
  activeAlerts: number;
  telegramToday: number;
  activeTabs: number;
  loaded: boolean;
}

const DEFAULT_PLAN_STATE: PlanState = {
  tier: "free",
  limits: PLAN_LIMITS.free,
  alertsToday: 0,
  activeAlerts: 0,
  telegramToday: 0,
  activeTabs: 1,
  loaded: false,
};

let cachedPlan: PlanState = DEFAULT_PLAN_STATE;
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

export async function refreshPlanState(): Promise<PlanState> {
  try {
    const res: HubPlanResponse = await kandlPlanApi.get();
    const tier: PlanTier =
      res.tier === "pro" || res.tier === "premium" ? res.tier : "free";
    cachedPlan = {
      tier,
      limits: { ...PLAN_LIMITS[tier], ...(res.limits ?? {}) },
      alertsToday: Number(res.usage?.alertsToday ?? 0),
      activeAlerts: Number(res.usage?.activeAlerts ?? 0),
      telegramToday: Number(res.usage?.telegramToday ?? 0),
      activeTabs: Number(res.usage?.activeTabs ?? 1),
      loaded: true,
    };
    notify();
  } catch {
    // Reset to free limits when anonymous/offline
    cachedPlan = { ...DEFAULT_PLAN_STATE, loaded: true };
    notify();
  }
  return cachedPlan;
}

if (typeof window !== "undefined") {
  window.addEventListener("kandl-auth-changed", () => {
    void refreshPlanState();
  });
}

export function getPlanState(): PlanState {
  return cachedPlan;
}

export function usePlanState(): PlanState {
  const [state, setState] = useState<PlanState>(() => cachedPlan);

  useEffect(() => {
    const onChange = () => setState(cachedPlan);
    listeners.add(onChange);
    if (!cachedPlan.loaded) {
      void refreshPlanState();
    }
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  return state;
}

export function checkIndicatorQuota(
  kind: "builtin" | "custom",
  currentBuiltInCount: number,
  currentCustomCount: number,
  limits: PlanLimits = cachedPlan.limits,
): { allowed: true } | { allowed: false; reason: string } {
  const total = currentBuiltInCount + currentCustomCount;
  if (limits.maxTotalIndicators != null && total >= limits.maxTotalIndicators) {
    return {
      allowed: false,
      reason: `${limits.label} allows up to ${limits.maxTotalIndicators} indicators per chart (${limits.maxBuiltInIndicators ?? "∞"} built-in + ${limits.maxCustomIndicators ?? "∞"} custom). Upgrade to Pro or Premium for more.`,
    };
  }
  if (
    kind === "builtin" &&
    limits.maxBuiltInIndicators != null &&
    currentBuiltInCount >= limits.maxBuiltInIndicators
  ) {
    return {
      allowed: false,
      reason: `${limits.label} allows up to ${limits.maxBuiltInIndicators} built-in indicators per chart. Upgrade to Pro or Premium for more.`,
    };
  }
  if (
    kind === "custom" &&
    limits.maxCustomIndicators != null &&
    currentCustomCount >= limits.maxCustomIndicators
  ) {
    return {
      allowed: false,
      reason: `${limits.label} allows up to ${limits.maxCustomIndicators} custom indicator per chart. Upgrade to Pro or Premium for more.`,
    };
  }
  return { allowed: true };
}
