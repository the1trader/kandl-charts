import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import type { DrawingLine } from "../constants.ts";
import { DrawingSettingsDialog } from "../DrawingToolsOverlay.tsx";
import { getStyleDefaults } from "../drawingStyles.ts";

function Harness({ initial }: { initial: DrawingLine }) {
  const [drawing, setDrawing] = useState(initial);
  const [open, setOpen] = useState(true);
  if (!open) return <div data-testid="closed">{JSON.stringify(drawing)}</div>;
  return (
    <>
      <div data-testid="live">{JSON.stringify(drawing)}</div>
      <DrawingSettingsDialog
        drawing={drawing}
        currentTf="15m"
        onUpdate={setDrawing}
        onRemove={() => {}}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

const trendline: DrawingLine = {
  id: "t1",
  type: "trendline",
  price: 3650,
  price2: 3660,
  time: 1766000000,
  time2: 1766003600,
  color: "#2962ff",
  text: "SMT",
};

beforeEach(() => {
  localStorage.clear();
});

describe("drawing settings panel", () => {
  it("trendline Style has TV controls: extend, price labels, stats (no middle point)", () => {
    render(<Harness initial={trendline} />);
    expect(screen.getByText("Extend")).toBeInTheDocument();
    // Middle-point handle removed 2026-12-19 (Thomas): no dead control.
    expect(screen.queryByLabelText(/Middle point/)).toBeNull();
    expect(screen.getByLabelText(/Price labels/)).toBeInTheDocument();
    expect(screen.getByText("Stats")).toBeInTheDocument();
    expect(screen.getByText("Stats position")).toBeInTheDocument();
    // Visual line-style picker, not a text dropdown.
    expect(screen.getByRole("button", { name: "Dashed line" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2px width" })).toBeInTheDocument();
  });

  it("is a floating panel, not a dimmed modal", () => {
    const { container } = render(<Harness initial={trendline} />);
    expect(container.querySelector(".bg-black\\/50")).toBeNull();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("Text tab placement picker patches both axes in one click", () => {
    render(<Harness initial={trendline} />);
    fireEvent.click(screen.getByRole("tab", { name: "Text" }));
    fireEvent.click(screen.getByRole("button", { name: "Text placement bottom right" }));
    const live = JSON.parse(screen.getByTestId("live").textContent!);
    expect(live.textAlignH).toBe("right");
    expect(live.textAlignV).toBe("bottom");
    expect(live.color).toBe("#2962ff");
  });

  it("Cancel reverts the drawing and leaves type defaults untouched", () => {
    render(<Harness initial={trendline} />);
    fireEvent.click(screen.getByLabelText(/Price labels/));
    expect(JSON.parse(screen.getByTestId("live").textContent!).showPriceLabels).toBe(true);
    // Preview must not pollute the per-type default.
    expect(getStyleDefaults().trendline).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const closed = JSON.parse(screen.getByTestId("closed").textContent!);
    expect(closed.showPriceLabels).toBeUndefined();
    expect(getStyleDefaults().trendline).toBeUndefined();
  });

  it("Ok commits and writes the type default", () => {
    render(<Harness initial={trendline} />);
    fireEvent.click(screen.getByLabelText(/Price labels/));
    fireEvent.click(screen.getByRole("button", { name: "Ok" }));
    const closed = JSON.parse(screen.getByTestId("closed").textContent!);
    expect(closed.showPriceLabels).toBe(true);
    expect(getStyleDefaults().trendline?.showPriceLabels).toBe(true);
  });

  it("horizontal: price labels on by default, coordinates are price-only", () => {
    render(
      <Harness
        initial={{ id: "h1", type: "horizontal", price: 3652.52, color: "#f0b90b" }}
      />,
    );
    expect(screen.getByLabelText(/Price labels/)).toBeChecked();
    expect(screen.queryByText("Extend")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Coordinates" }));
    expect(screen.getByText("Price")).toBeInTheDocument();
    expect(screen.queryByText(/Time/)).toBeNull();
  });

  it("vertical: date label toggle, coordinates are time-only", () => {
    render(
      <Harness
        initial={{ id: "v1", type: "vertical", price: 3650, time: 1766000000, color: "#f0b90b" }}
      />,
    );
    expect(screen.getByLabelText(/Date label/)).toBeChecked();
    expect(screen.queryByLabelText(/Price labels/)).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Coordinates" }));
    expect(screen.getByText("Time")).toBeInTheDocument();
    expect(screen.queryByText(/Price/)).toBeNull();
  });

  it("brush has no dead Text tab", () => {
    render(
      <Harness
        initial={{
          id: "b1",
          type: "brush",
          price: 1,
          price2: 2,
          time: 1000,
          time2: 2000,
          points: [
            { time: 1000, price: 1 },
            { time: 2000, price: 2 },
          ],
          color: "#f0b90b",
        }}
      />,
    );
    expect(screen.queryByRole("tab", { name: "Text" })).toBeNull();
    expect(screen.getByRole("tab", { name: "Style" })).toBeInTheDocument();
  });
});
