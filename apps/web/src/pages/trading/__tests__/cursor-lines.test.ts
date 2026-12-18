import { describe, expect, it } from "vitest";
import {
  DEFAULT_CHART_PREFS,
  TEMPLATE_PREF_KEYS,
  getChartPreferencesFromStorage,
  updateChartPreferences,
} from "../../../hooks/useChartPreferences.ts";
import { applyOpacity } from "../settings/colorAlpha.ts";

describe("cursor line customization", () => {
  it("opacity slider reaches the crosshair color as rgba alpha", () => {
    expect(applyOpacity("#555c68", 100)).toBe("#555c68");
    expect(applyOpacity("#555c68", 50)).toBe("rgba(85, 92, 104, 0.5)");
    expect(applyOpacity("#999", 25)).toBe("rgba(153, 153, 153, 0.25)");
    expect(applyOpacity("#555c68", 0)).toBe("rgba(85, 92, 104, 0)");
  });

  it("opacity multiplies with the picker color's own alpha", () => {
    // Picker at 50% + slider at 50% = 25% effective.
    expect(applyOpacity("rgba(85, 92, 104, 0.5)", 50)).toBe("rgba(85, 92, 104, 0.25)");
    expect(applyOpacity("rgba(85, 92, 104, 0.5)", 100)).toBe("rgba(85, 92, 104, 0.5)");
  });

  it("defaults keep the historical cursor look", () => {
    expect(DEFAULT_CHART_PREFS.crosshairWidth).toBe(1);
    expect(DEFAULT_CHART_PREFS.crosshairOpacity).toBe(100);
    expect(DEFAULT_CHART_PREFS.crosshairStyle).toBe("dashed");
  });

  it("width/opacity prefs persist, clamp, and join template keys", () => {
    updateChartPreferences({ crosshairWidth: 3, crosshairOpacity: 40 });
    const prefs = getChartPreferencesFromStorage();
    expect(prefs.crosshairWidth).toBe(3);
    expect(prefs.crosshairOpacity).toBe(40);
    updateChartPreferences({ crosshairWidth: 99, crosshairOpacity: -5 });
    const clamped = getChartPreferencesFromStorage();
    expect(clamped.crosshairWidth).toBe(4);
    expect(clamped.crosshairOpacity).toBe(0);
    expect(TEMPLATE_PREF_KEYS).toContain("crosshairWidth");
    expect(TEMPLATE_PREF_KEYS).toContain("crosshairOpacity");
    // Restore defaults so other suites sharing storage see the stock cursor.
    updateChartPreferences({ crosshairWidth: 1, crosshairOpacity: 100 });
  });
});
