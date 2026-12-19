import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChartToolbar } from "../ChartToolbar.tsx";
import { DrawingToolRail, FavoritesDrawingToolbar } from "../DrawingToolRail.tsx";
import { LongPositionIcon, ShortPositionIcon } from "../PositionToolIcons.tsx";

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

function zone(svg: Element, name: string) {
  const el = svg.querySelector(`[data-zone="${name}"]`);
  expect(el, `zone ${name}`).not.toBeNull();
  return el!;
}

function num(el: Element, attr: string) {
  return Number(el.getAttribute(attr));
}

describe("position tool icons", () => {
  it("long: green profit zone above the entry line, taller than the red loss zone below", () => {
    const { container } = render(<LongPositionIcon className="h-[17px] w-[17px]" />);
    const svg = container.querySelector('[data-position-icon="long"]')!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg.getAttribute("stroke-width")).toBe("1.75");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("class")).toContain("h-[17px]");

    const profit = zone(svg, "profit");
    const loss = zone(svg, "loss");
    const entry = zone(svg, "entry");
    const outline = zone(svg, "outline");

    expect(profit.getAttribute("fill")).toBe("hsl(var(--buy))");
    expect(loss.getAttribute("fill")).toBe("hsl(var(--sell))");
    // Profit sits above entry, loss below it.
    expect(num(profit, "y") + num(profit, "height")).toBe(num(entry, "y1"));
    expect(num(loss, "y")).toBe(num(entry, "y1"));
    // Shape alone distinguishes long from short: profit zone is taller.
    expect(num(profit, "height")).toBeGreaterThan(num(loss, "height"));
    // Entry line protrudes past the box (never reads as plain rectangle).
    expect(num(entry, "x1")).toBeLessThan(num(outline, "x"));
    expect(num(entry, "x2")).toBeGreaterThan(num(outline, "x") + num(outline, "width"));
  });

  it("short: exact inverse — red loss zone above entry, taller green profit zone below", () => {
    const { container } = render(<ShortPositionIcon className="h-3.5 w-3.5" />);
    const svg = container.querySelector('[data-position-icon="short"]')!;
    const profit = zone(svg, "profit");
    const loss = zone(svg, "loss");
    const entry = zone(svg, "entry");

    expect(profit.getAttribute("fill")).toBe("hsl(var(--buy))");
    expect(loss.getAttribute("fill")).toBe("hsl(var(--sell))");
    expect(num(loss, "y") + num(loss, "height")).toBe(num(entry, "y1"));
    expect(num(profit, "y")).toBe(num(entry, "y1"));
    expect(num(profit, "height")).toBeGreaterThan(num(loss, "height"));
  });

  it("rail group button and favorites bar use the new icons with unchanged labels", () => {
    render(
      <DrawingToolRail
        drawingTool="none"
        onDrawingTool={vi.fn()}
        favoriteTools={["long-position", "short-position"]}
      />,
    );
    const groupBtn = screen.getByRole("button", {
      name: "Long Position (Prediction & Measurement)",
    });
    expect(groupBtn.querySelector('[data-position-icon="long"]')).not.toBeNull();

    // Hover opens the flyout: both rows carry their icon + shortcut text.
    fireEvent.mouseEnter(groupBtn);
    const longRow = screen
      .getAllByRole("button", { name: /Long Position/ })
      .find((b) => b.textContent?.includes("Alt+L"))!;
    const shortRow = screen.getByRole("button", { name: /Short Position/ });
    expect(longRow.querySelector('[data-position-icon="long"]')).not.toBeNull();
    expect(shortRow.querySelector('[data-position-icon="short"]')).not.toBeNull();
    expect(longRow.textContent).toContain("Alt+L");
    expect(shortRow.textContent).toContain("Alt+S");

    render(
      <FavoritesDrawingToolbar
        favoriteTools={["long-position", "short-position"]}
        activeTool="none"
        onSelectTool={vi.fn()}
        posX={-1}
        posY={-1}
        onPositionChange={vi.fn()}
      />,
    );
    expect(
      screen
        .getByRole("button", { name: "Long Position" })
        .querySelector('[data-position-icon="long"]'),
    ).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Short Position" })
        .querySelector('[data-position-icon="short"]'),
    ).not.toBeNull();
  });

  it("toolbar drawing-tools dropdown uses the new icons with unchanged labels", () => {
    render(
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
    fireEvent.click(screen.getByTitle("Drawing Tools"));
    const longRow = screen.getByRole("button", { name: /Long Position/ });
    const shortRow = screen.getByRole("button", { name: /Short Position/ });
    expect(longRow.querySelector('[data-position-icon="long"]')).not.toBeNull();
    expect(shortRow.querySelector('[data-position-icon="short"]')).not.toBeNull();
    expect(longRow.textContent).toContain("Alt+L");
    expect(shortRow.textContent).toContain("Alt+S");
  });
});
