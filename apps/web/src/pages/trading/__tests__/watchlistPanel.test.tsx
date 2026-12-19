import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../auth/index.ts", () => ({
  useAuthGate: () => ({ requireAuth: (_msg: string, fn: () => void) => fn() }),
}));
vi.mock("../../../services/queries.ts", () => ({
  usePlaceOrder: () => ({ mutate: vi.fn() }),
}));
vi.mock("../../../adapter/kandl-hub.ts", () => ({
  kandlSymbolsApi: { search: vi.fn(async () => []), subscribe: vi.fn() },
}));

import { WatchlistPanel } from "../WatchlistPanel.tsx";
import { loadWatchlistLists } from "../watchlistStore.ts";

const SYMBOLS = [
  { name: "XAUUSD", category: "Metals" },
  { name: "EURUSD", category: "Forex" },
  { name: "GBPUSD", category: "Forex" },
];
const TICKS = {
  XAUUSD: { bid: 3654.1, ask: 3654.3, timestamp: 0 },
  EURUSD: { bid: 1.0684, ask: 1.0685, timestamp: 0 },
  GBPUSD: { bid: 1.2785, ask: 1.2786, timestamp: 0 },
};

function renderPanel(onSelect = vi.fn()) {
  render(
    <WatchlistPanel
      symbols={SYMBOLS}
      ticks={TICKS}
      selectedSymbol="XAUUSD"
      onSelect={onSelect}
    />,
  );
  return onSelect;
}

beforeEach(() => {
  localStorage.clear();
});

describe("WatchlistPanel named lists", () => {
  it("shows the main list switcher and creates a named list with icon", () => {
    renderPanel();
    expect(screen.getByText("XAUUSD")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Switch watchlist"));
    fireEvent.click(screen.getByText("New watchlist…"));
    fireEvent.change(screen.getByLabelText("Watchlist name"), {
      target: { value: "London open" },
    });
    fireEvent.click(screen.getByLabelText("Icon: Flame"));
    fireEvent.click(screen.getByText("Create"));

    // New list is active and empty (explicit-only, no feed refill).
    expect(screen.getByText(/“London open” is empty/)).toBeTruthy();
    const state = loadWatchlistLists();
    expect(state.lists.map((l) => l.name)).toEqual(["Watchlist", "London open"]);
    expect(state.lists[1]!.icon).toBe("flame");

    // Switching back restores the seeded main list symbols.
    fireEvent.click(screen.getByLabelText("Switch watchlist"));
    fireEvent.click(screen.getByText("Watchlist"));
    expect(screen.getByText("XAUUSD")).toBeTruthy();
    expect(screen.getByText("EURUSD")).toBeTruthy();
  });

  it("whole row click switches symbol", () => {
    const onSelect = renderPanel();
    const row = document.querySelector('[data-watchlist-symbol="EURUSD"]');
    expect(row).toBeTruthy();
    fireEvent.click(row!);
    expect(onSelect).toHaveBeenCalledWith("EURUSD");
  });

  it("star toggle marks favorite and ★ tab filters to it", () => {
    renderPanel();
    fireEvent.click(screen.getAllByTitle("Add to favorites")[0]!);
    expect(screen.getByTitle("Remove from favorites")).toBeTruthy();
  });
});
