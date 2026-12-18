import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  PriceAxisAlertMarkers,
  type HiddenAlertMarkerItem,
} from "../ChartOverlayWidgets.tsx";

const marker: HiddenAlertMarkerItem = {
  id: "a1",
  symbol: "XAUUSD",
  price: 3652.52,
  y: 220,
  condition: "above",
  enabled: true,
  source: "hub",
};

function renderMarkers(overrides: Partial<Parameters<typeof PriceAxisAlertMarkers>[0]> = {}) {
  const handlers = {
    onEditAlert: vi.fn(),
    onToggleAlert: vi.fn(),
    onDeleteAlert: vi.fn(),
    onMoveAlert: vi.fn(),
  };
  render(
    <PriceAxisAlertMarkers
      markers={[marker]}
      pipDigits={2}
      priceScaleWidth={68}
      lastPrice={3648.6}
      lastPriceY={260}
      paneHeight={600}
      priceFromY={(y) => 3652.52 + (220 - y) * 0.1}
      {...handlers}
      {...overrides}
    />,
  );
  return handlers;
}

// jsdom's PointerEvent drops button/clientY — dispatch MouseEvents instead.
function pointer(target: Element | Window, type: string, clientY: number) {
  fireEvent(
    target as Element,
    new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientY }),
  );
}

function clickMarker(clientY = 220) {
  const btn = screen.getByRole("button", { name: /Alert at 3652\.52/ });
  pointer(btn, "pointerdown", clientY);
  pointer(window, "pointerup", clientY);
}

describe("alert marker actions (TV popover)", () => {
  it("click opens Edit/Pause/Delete popover with distance, not customization", () => {
    const h = renderMarkers();
    clickMarker();
    expect(screen.getByText("XAUUSD · Crossing Up 3652.52")).toBeInTheDocument();
    expect(screen.getByText(/Active · \+3\.92 \(\+0\.11%\) away/)).toBeInTheDocument();
    expect(h.onEditAlert).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Pause alert/ }));
    expect(h.onToggleAlert).toHaveBeenCalledWith(expect.objectContaining({ id: "a1" }));
    expect(screen.queryByText(/Pause alert/)).not.toBeInTheDocument();
  });

  it("delete and edit actions fire from the popover", () => {
    const h = renderMarkers();
    clickMarker();
    fireEvent.click(screen.getByRole("button", { name: /Delete alert/ }));
    expect(h.onDeleteAlert).toHaveBeenCalledWith(expect.objectContaining({ id: "a1" }));

    clickMarker();
    fireEvent.click(screen.getByRole("button", { name: /Edit alert/ }));
    expect(h.onEditAlert).toHaveBeenCalledWith(expect.objectContaining({ id: "a1" }));
  });

  it("paused marker shows Resume and Paused status", () => {
    renderMarkers({ markers: [{ ...marker, enabled: false }] });
    clickMarker();
    expect(screen.getByText(/Paused ·/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Resume alert/ })).toBeInTheDocument();
  });

  it("right-click opens the same popover; Esc closes it", () => {
    renderMarkers();
    const btn = screen.getByRole("button", { name: /Alert at 3652\.52/ });
    fireEvent.contextMenu(btn.parentElement!);
    expect(screen.getByRole("button", { name: /Delete alert/ })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("button", { name: /Delete alert/ })).not.toBeInTheDocument();
  });

  it("double-click opens Edit directly", () => {
    const h = renderMarkers();
    const btn = screen.getByRole("button", { name: /Alert at 3652\.52/ });
    fireEvent.doubleClick(btn.parentElement!);
    expect(h.onEditAlert).toHaveBeenCalledWith(expect.objectContaining({ id: "a1" }));
  });

  it("drag vertically moves the level; small travel stays a click", () => {
    const h = renderMarkers();
    const btn = screen.getByRole("button", { name: /Alert at 3652\.52/ });
    pointer(btn, "pointerdown", 220);
    pointer(window, "pointermove", 200);
    pointer(window, "pointerup", 200);
    expect(h.onMoveAlert).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a1" }),
      expect.closeTo(3654.52, 2),
    );
    expect(screen.queryByRole("button", { name: /Delete alert/ })).not.toBeInTheDocument();
  });
});
