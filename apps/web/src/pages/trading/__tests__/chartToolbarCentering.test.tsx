import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChartToolbar } from "../ChartToolbar.tsx";

// Thomas 2026-12-19: three-zone toolbar. LEFT = layout name anchored
// far left (fills the blank the centred cluster left), CENTER =
// most-clicked group (symbol, timeframes, replay, templates,
// indicators) centred for mouse travel, RIGHT = utilities/profile.
// Equal flex-1 side zones keep the centre truly centred; zones
// shrink/truncate before overlap, phone keeps scrolling.

vi.mock("../../../layouts/index.ts", () => ({
  useLayouts: () => ({
    status: "ready",
    layouts: [{ id: "abc1234567", name: "My layout", updatedAt: Date.now() }],
    currentId: "abc1234567",
    currentName: "My layout",
    limit: null,
    used: 0,
    tier: null,
    switchLayout: async () => {},
    createLayout: async () => ({ ok: false }),
    renameLayout: async () => {},
    duplicateLayout: async () => ({ ok: false }),
    deleteLayout: async () => {},
    copyLink: async () => {},
  }),
}));

vi.mock("../../../auth/index.ts", () => ({
  useAuthGate: () => ({
    status: "anon",
    user: null,
    openAuth: () => {},
    logout: async () => {},
  }),
}));

vi.mock("../../../hooks/useTelegramAccount.ts", () => ({
  useTelegramAccount: () => ({ status: null, challenge: null }),
}));

function renderToolbar() {
  return render(
    <ChartToolbar
      selectedSymbol="XAUUSD"
      symbols={[{ name: "XAUUSD" }]}
      onSymbolChange={() => {}}
      timeframe="15m"
      onTimeframeChange={() => {}}
      activeIndicators={[]}
      onToggleIndicator={() => {}}
      showIndicatorMenu={false}
      onToggleIndicatorMenu={() => {}}
      drawingTool="none"
      onDrawingTool={() => {}}
      drawings={[]}
      onClearDrawings={() => {}}
      rightPanel="watchlist"
      onRightPanel={() => {}}
      showRightPanel={false}
      onToggleRightPanel={() => {}}
      onToggleBarReplay={() => {}}
      onOpenCreateAlert={() => {}}
    />,
  );
}

describe("ChartToolbar three zones", () => {
  it("balances the centre cluster between equal flex-1 side zones", () => {
    renderToolbar();
    const left = screen.getByTestId("toolbar-zone-left");
    const right = screen.getByTestId("toolbar-zone-right");
    for (const zone of [left, right]) {
      expect(zone.className).toContain("flex-1");
      expect(zone.className).toContain("min-w-0");
    }
    expect(left.className).toContain("justify-start");
    expect(right.className).toContain("justify-end");
  });

  it("layout name lives in the left zone, symbol/timeframes in the centre", () => {
    renderToolbar();
    const left = screen.getByTestId("toolbar-zone-left");
    const right = screen.getByTestId("toolbar-zone-right");
    const layoutBtn = screen.getByRole("button", { name: /Layout: My layout/ });
    expect(left.contains(layoutBtn)).toBe(true);
    const symbol = screen.getByRole("button", { name: /XAUUSD/ });
    const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(left.compareDocumentPosition(symbol) & FOLLOWING).toBeTruthy();
    expect(symbol.compareDocumentPosition(right) & FOLLOWING).toBeTruthy();
    expect(right.contains(symbol)).toBe(false);
  });

  it("layout menu still opens from the left position", async () => {
    const { fireEvent } = await import("@testing-library/react");
    renderToolbar();
    fireEvent.click(screen.getByRole("button", { name: /Layout: My layout/ }));
    expect(screen.getByRole("dialog", { name: "Layouts" })).toBeInTheDocument();
    expect(screen.getByText("New layout")).toBeInTheDocument();
  });
});
