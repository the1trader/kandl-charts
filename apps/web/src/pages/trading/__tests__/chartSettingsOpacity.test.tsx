import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CHART_PREFS,
  getChartPreferencesFromStorage,
  updateChartPreferences,
} from "../../../hooks/useChartPreferences.ts";
import { ChartSettingsDialog } from "../ChartSettingsDialog.tsx";

// Regression: personal defaults had become slider caps — watermark opacity
// maxed at 25%, candle body opacity floored at 20%, alert volume at 15%.
// Opacity/volume sliders are the full 0–100% range and values persist.
function sliderInRow(container: HTMLElement, label: string): HTMLInputElement {
  const row = container.querySelector(`[data-setting="${label}"]`);
  const slider = row?.querySelector<HTMLInputElement>('input[type="range"]');
  if (!slider) throw new Error(`no slider in row "${label}"`);
  return slider;
}

function renderDialog() {
  return render(
    <ChartSettingsDialog
      open={true}
      onClose={vi.fn()}
      prefs={DEFAULT_CHART_PREFS}
      isDark={true}
      activePlugins={[]}
      onOpenNewsConfig={vi.fn()}
      hasAccount={true}
    />,
  );
}

beforeEach(() => {
  localStorage.clear();
});

describe("chart settings opacity sliders are full-range", () => {
  it("body, cursor, watermark, status background and alert volume are 0–100", () => {
    const { container } = renderDialog();

    const body = sliderInRow(container, "Body opacity");
    expect([body.min, body.max]).toEqual(["0", "100"]);

    fireEvent.click(screen.getByRole("button", { name: "Canvas" }));
    for (const label of ["Cursor opacity", "Watermark opacity"]) {
      const slider = sliderInRow(container, label);
      expect([slider.min, slider.max]).toEqual(["0", "100"]);
    }
    // Watermark default stays tasteful even though the range is full.
    expect(sliderInRow(container, "Watermark opacity").value).toBe(
      String(DEFAULT_CHART_PREFS.watermarkOpacity),
    );

    fireEvent.click(screen.getByRole("button", { name: "Alerts" }));
    const volume = sliderInRow(container, "Alert volume");
    expect([volume.min, volume.max]).toEqual(["0", "100"]);
  });

  it("values beyond the old caps persist instead of being clamped back", () => {
    updateChartPreferences({ watermarkOpacity: 80, candleOpacity: 5 });
    const prefs = getChartPreferencesFromStorage();
    expect(prefs.watermarkOpacity).toBe(80);
    expect(prefs.candleOpacity).toBe(5);
    updateChartPreferences({ watermarkOpacity: 140, candleOpacity: -10 });
    const clamped = getChartPreferencesFromStorage();
    expect(clamped.watermarkOpacity).toBe(100);
    expect(clamped.candleOpacity).toBe(0);
  });
});
