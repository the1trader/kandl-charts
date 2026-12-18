import { describe, expect, it } from "vitest";
import { PLAN_LIMITS } from "../planLimits.ts";
import {
  applyChartTemplatesSyncValue,
  chartTemplatesApi,
  readChartTemplatesSyncValue,
} from "../../services/api/chart-templates.ts";

describe("alert abuse tier limits", () => {
  it("active alerts 10/50/200, telegram/day 20/100/500, cooldown 300/120/60 (mirrors hub)", () => {
    expect([PLAN_LIMITS.free.maxActiveAlerts, PLAN_LIMITS.pro.maxActiveAlerts, PLAN_LIMITS.premium.maxActiveAlerts]).toEqual([10, 50, 200]);
    expect([PLAN_LIMITS.free.telegramNotificationsPerDay, PLAN_LIMITS.pro.telegramNotificationsPerDay, PLAN_LIMITS.premium.telegramNotificationsPerDay]).toEqual([20, 100, 500]);
    expect([PLAN_LIMITS.free.alertCooldownSec, PLAN_LIMITS.pro.alertCooldownSec, PLAN_LIMITS.premium.alertCooldownSec]).toEqual([300, 120, 60]);
  });
});

describe("chart template tier limits", () => {
  it("free 2 / pro 5 / premium 7 (mirrors hub entitlements)", () => {
    expect(PLAN_LIMITS.free.maxTemplates).toBe(2);
    expect(PLAN_LIMITS.pro.maxTemplates).toBe(5);
    expect(PLAN_LIMITS.premium.maxTemplates).toBe(7);
    // Deprecated alias stays populated for ChartTemplatesMenu.
    expect(PLAN_LIMITS.free.maxLayoutSyncs).toBe(PLAN_LIMITS.free.maxTemplates);
    expect(PLAN_LIMITS.premium.maxLayoutSyncs).toBe(PLAN_LIMITS.premium.maxTemplates);
  });
});

describe("layout tier limits", () => {
  it("free 2 / pro 5 / premium 7 layouts", () => {
    expect(PLAN_LIMITS.free.maxLayouts).toBe(2);
    expect(PLAN_LIMITS.pro.maxLayouts).toBe(5);
    expect(PLAN_LIMITS.premium.maxLayouts).toBe(7);
  });
});

describe("chart templates sync value", () => {
  it("round-trips saved templates and ignores corrupt remote blobs", async () => {
    localStorage.clear();
    await chartTemplatesApi.save("Swing", {
      version: 1,
      prefs: {},
      indicators: [],
      plugins: [],
    });
    const raw = readChartTemplatesSyncValue();
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw!)).toHaveLength(1);
    expect(JSON.parse(raw!)[0].name).toBe("Swing");

    // Corrupt remote value must not wipe local templates.
    applyChartTemplatesSyncValue("not-json");
    expect(await chartTemplatesApi.list()).toHaveLength(1);

    // Valid remote value replaces the local copy.
    applyChartTemplatesSyncValue(
      JSON.stringify([
        {
          id: "t1",
          name: "Remote",
          layoutType: "SINGLE",
          isDefault: false,
          panels: [{ version: 1, prefs: {}, indicators: [], plugins: [] }],
          updatedAt: "2026-12-18T00:00:00.000Z",
        },
        { bogus: true },
      ]),
    );
    const list = await chartTemplatesApi.list();
    expect(list).toHaveLength(1);
    expect(list[0]?.name).toBe("Remote");
  });
});
