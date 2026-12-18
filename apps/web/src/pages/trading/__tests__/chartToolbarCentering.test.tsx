import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChartToolbar } from "../ChartToolbar.tsx";

// Thomas 2026-12-19: most-clicked top cluster (symbol, timeframes,
// replay, layout, templates, indicators) centred with balanced spacers
// so mouse travel drops; right cluster stays far right. Spacers are
// lg+/md+ only, so phone keeps the scrolling left-aligned toolbar.

vi.mock("../../../layouts/index.ts", () => ({
  useLayouts: () => ({
    status: "fallback",
    layouts: [],
    currentId: null,
    currentName: null,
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

describe("ChartToolbar centering spacers", () => {
  it("balances the clicked cluster between two equal spacers at desktop widths", () => {
    renderToolbar();
    const left = screen.getByTestId("toolbar-spacer-left");
    const right = screen.getByTestId("toolbar-spacer-right");
    // Equal flex growth either side = centred group; min-w-0 lets both
    // collapse to zero before the group can overlap the right cluster.
    for (const spacer of [left, right]) {
      expect(spacer.className).toContain("flex-1");
      expect(spacer.className).toContain("min-w-0");
    }
    // Left spacer only appears at lg+, right spacer from md+ (right
    // cluster pinned far right at md, group centred from lg).
    expect(left.className).toContain("hidden");
    expect(left.className).toContain("lg:block");
    expect(right.className).toContain("hidden");
    expect(right.className).toContain("md:block");
  });

  it("keeps symbol and timeframe controls between the spacers", () => {
    renderToolbar();
    const left = screen.getByTestId("toolbar-spacer-left");
    const right = screen.getByTestId("toolbar-spacer-right");
    const symbol = screen.getByRole("button", { name: /XAUUSD/ });
    const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(left.compareDocumentPosition(symbol) & FOLLOWING).toBeTruthy();
    expect(symbol.compareDocumentPosition(right) & FOLLOWING).toBeTruthy();
  });
});
