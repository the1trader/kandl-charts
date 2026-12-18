import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_FAVORITE_INTERVALS } from "../intervals.ts";
import { TimeframeSelector } from "../TimeframePicker.tsx";
import {
  applyTimeframeFavoritesSyncValue,
  loadFavoriteIntervals,
  readTimeframeFavoritesSyncValue,
  saveFavoriteIntervals,
} from "../timeframeFavorites.ts";

function renderSelector(overrides: Partial<Parameters<typeof TimeframeSelector>[0]> = {}) {
  const onTimeframeChange = vi.fn();
  const onToggleFavorite = vi.fn();
  render(
    <TimeframeSelector
      timeframe="15m"
      onTimeframeChange={onTimeframeChange}
      favorites={DEFAULT_FAVORITE_INTERVALS}
      onToggleFavorite={onToggleFavorite}
      {...overrides}
    />,
  );
  return { onTimeframeChange, onToggleFavorite };
}

describe("TimeframeSelector toolbar", () => {
  it("shows default favorites with TV labels and active highlighted", () => {
    renderSelector();
    for (const label of ["1m", "5m", "15m", "1H", "4H", "1D", "1W"]) {
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    }
    expect(screen.queryByRole("button", { name: "30m" })).toBeNull();
    expect(screen.getByRole("button", { name: "15m" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("shows active non-favorite as a temporary slot and switches on click", () => {
    const { onTimeframeChange } = renderSelector({ timeframe: "2h" });
    const slot = screen.getByRole("button", { name: "2H" });
    expect(slot.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "1H" }));
    expect(onTimeframeChange).toHaveBeenCalledWith("1h");
  });
});

describe("interval picker popover", () => {
  it("opens grouped catalogue, stars toggle, row selects", () => {
    const { onTimeframeChange, onToggleFavorite } = renderSelector();
    fireEvent.click(screen.getByRole("button", { name: "All intervals" }));
    for (const group of ["Minutes", "Hours", "Days", "Weeks", "Months", "Custom interval"]) {
      expect(screen.getAllByText(group).length).toBeGreaterThan(0);
    }
    fireEvent.click(screen.getByRole("button", { name: "Add 2H to favorites" }));
    expect(onToggleFavorite).toHaveBeenCalledWith("2h");
    fireEvent.click(screen.getByRole("button", { name: "1M 1 month" }));
    expect(onTimeframeChange).toHaveBeenCalledWith("1M");
  });

  it("custom row validates caps and adds + applies a valid interval", () => {
    const { onTimeframeChange, onToggleFavorite } = renderSelector();
    fireEvent.click(screen.getByRole("button", { name: "All intervals" }));
    const amount = screen.getByLabelText("Custom interval amount");
    fireEvent.change(amount, { target: { value: "99" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("alert").textContent).toMatch(/48 hours/);
    expect(onTimeframeChange).not.toHaveBeenCalled();

    fireEvent.change(amount, { target: { value: "7" } });
    fireEvent.change(screen.getByLabelText("Custom interval unit"), {
      target: { value: "m" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(onToggleFavorite).toHaveBeenCalledWith("7m");
    expect(onTimeframeChange).toHaveBeenCalledWith("7m");
  });
});

describe("favorites persistence (scoped cache + sync value)", () => {
  it("saves, reads back ordered, and applies account copy live", () => {
    localStorage.clear();
    expect(loadFavoriteIntervals()).toEqual(DEFAULT_FAVORITE_INTERVALS);
    expect(readTimeframeFavoritesSyncValue()).toBeNull();

    saveFavoriteIntervals(["1d", "2h", "5m"]);
    expect(loadFavoriteIntervals()).toEqual(["5m", "2h", "1d"]);
    expect(JSON.parse(readTimeframeFavoritesSyncValue()!)).toEqual(["5m", "2h", "1d"]);

    const events: string[] = [];
    const handler = () => events.push("updated");
    window.addEventListener("kandl-tf-favorites-updated", handler);
    applyTimeframeFavoritesSyncValue(JSON.stringify(["1M", "15m"]));
    window.removeEventListener("kandl-tf-favorites-updated", handler);
    expect(loadFavoriteIntervals()).toEqual(["15m", "1M"]);
    expect(events).toEqual(["updated"]);

    // Corrupt account blob must not wipe local favorites.
    applyTimeframeFavoritesSyncValue("{not json");
    expect(loadFavoriteIntervals()).toEqual(["15m", "1M"]);
  });
});
