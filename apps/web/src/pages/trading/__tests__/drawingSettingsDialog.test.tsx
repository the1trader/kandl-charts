import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DrawingLine } from "../constants.ts";
import {
  DrawingFloatingToolbar,
  DrawingSettingsDialog,
} from "../DrawingToolsOverlay.tsx";
import { getStyleDefaults, getTemplates, saveTemplate } from "../drawingStyles.ts";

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

const position: DrawingLine = {
  id: "p1",
  type: "position",
  price: 3650,
  stopPrice: 3640,
  targetPrice: 3670,
  time: 1766000000,
  time2: 1766003600,
  side: "long",
  color: "#2962ff",
  accountSize: 10000,
  riskPct: 1,
  contractSize: 100,
};

function mockNativeDialogs() {
  const prompt = vi.fn();
  const alert = vi.fn();
  const confirm = vi.fn();
  window.prompt = prompt as typeof window.prompt;
  window.alert = alert as typeof window.alert;
  window.confirm = confirm as typeof window.confirm;
  return { prompt, alert, confirm };
}

describe("position settings: opacity range + cut-off text", () => {
  it("zone fill slider is full 0-100% with tasteful 7% default, renders beyond 12%", () => {
    render(<Harness initial={position} />);
    const slider = screen.getByLabelText("Zone fill") as HTMLInputElement;
    expect(slider.min).toBe("0");
    expect(slider.max).toBe("100");
    expect(slider.value).toBe("7");
    fireEvent.change(slider, { target: { value: "45" } });
    expect(JSON.parse(screen.getByTestId("live").textContent!).fillOpacity).toBe(0.45);
    expect(screen.getByText("45%")).toBeInTheDocument();
  });

  it("existing heavy fillOpacity is kept, not clamped to 12%", () => {
    render(<Harness initial={{ ...position, fillOpacity: 0.6 }} />);
    const slider = screen.getByLabelText("Zone fill") as HTMLInputElement;
    expect(slider.value).toBe("60");
  });

  it("every opacity slider in the panel is 0-100", () => {
    const { container } = render(
      <Harness
        initial={{
          id: "r1",
          type: "rectangle",
          price: 1,
          price2: 2,
          time: 1000,
          time2: 2000,
          color: "#2962ff",
        }}
      />,
    );
    const sliders = container.querySelectorAll<HTMLInputElement>('input[type="range"]');
    expect(sliders.length).toBeGreaterThanOrEqual(2); // line + background
    sliders.forEach((el) => {
      expect(el.min).toBe("0");
      expect(el.max).toBe("100");
    });
  });

  it("profit/loss/entry each label their own swatch, nothing combined or truncated", () => {
    render(<Harness initial={position} />);
    expect(screen.queryByText("profit · loss · entry")).toBeNull();
    for (const label of ["Profit", "Loss", "Entry"]) {
      const el = screen.getByText(label);
      expect(el.className).toContain("whitespace-nowrap");
      expect(el.className).not.toContain("truncate");
    }
    // Panel fits phone width and rows use a shrinkable control column.
    const panel = screen.getByRole("dialog");
    expect(panel.className).toContain("max-w-[calc(100vw-24px)]");
    const row = screen.getByLabelText("Zone fill").closest("div.grid");
    expect(row?.className).toContain("minmax(0,1fr)");
  });

  it("coordinates suffixes are short, nowrap, and the risk select can shrink", () => {
    render(<Harness initial={position} />);
    fireEvent.click(screen.getByRole("tab", { name: "Coordinates" }));
    for (const suffix of ["units/lot", "0 = off", "dec."]) {
      const el = screen.getByText(suffix);
      expect(el.className).toContain("whitespace-nowrap");
      expect(el.className).toContain("shrink-0");
    }
    expect(screen.queryByText("units / lot")).toBeNull();
    expect(screen.queryByText("decimals")).toBeNull();
    const riskSelect = screen.getByDisplayValue("% of acc.");
    expect(riskSelect.className).toContain("min-w-0");
    expect(riskSelect.className).not.toContain("min-w-[150px]");
  });

  it("X commits like Ok; Esc reverts like Cancel", () => {
    const { unmount } = render(<Harness initial={trendline} />);
    fireEvent.click(screen.getByLabelText(/Price labels/));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(JSON.parse(screen.getByTestId("closed").textContent!).showPriceLabels).toBe(true);
    expect(getStyleDefaults().trendline?.showPriceLabels).toBe(true);
    unmount();

    localStorage.clear();
    render(<Harness initial={trendline} />);
    fireEvent.click(screen.getByLabelText(/Price labels/));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(JSON.parse(screen.getByTestId("closed").textContent!).showPriceLabels).toBeUndefined();
    expect(getStyleDefaults().trendline).toBeUndefined();
  });
});

describe("drawing template menu (no native dialogs)", () => {
  it("Save as… is an inline name field; Enter saves, panel stays open", () => {
    const native = mockNativeDialogs();
    render(<Harness initial={trendline} />);
    fireEvent.click(screen.getByRole("button", { name: "Template" }));
    const menu = screen.getByRole("menu", { name: "Drawing templates" });
    expect(menu.className).toContain("max-w-[calc(100vw-32px)]");
    // Outside click closes only the menu; the toggle reopens it.
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu", { name: "Drawing templates" })).toBeNull();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Template" }));
    const reopened = screen.getByRole("menu", { name: "Drawing templates" });
    fireEvent.click(within(reopened).getByRole("button", { name: "Save as…" }));
    const input = within(reopened).getByLabelText("Template name");
    fireEvent.change(input, { target: { value: "My look" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryByRole("menu", { name: "Drawing templates" })).toBeNull();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(getTemplates().map((t) => t.name)).toContain("My look");
    expect(native.prompt).not.toHaveBeenCalled();
    expect(native.alert).not.toHaveBeenCalled();
    expect(native.confirm).not.toHaveBeenCalled();
  });

  it("Esc cancels the inline save without closing the panel or reverting", () => {
    const native = mockNativeDialogs();
    render(<Harness initial={trendline} />);
    fireEvent.click(screen.getByLabelText(/Price labels/));
    fireEvent.click(screen.getByRole("button", { name: "Template" }));
    fireEvent.click(screen.getByRole("button", { name: "Save as…" }));
    const input = screen.getByLabelText("Template name");
    fireEvent.change(input, { target: { value: "Nope" } });
    fireEvent.keyDown(input, { key: "Escape" });
    // Back to the menu list; panel open, edit kept, nothing saved.
    expect(screen.getByRole("button", { name: "Save as…" })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(JSON.parse(screen.getByTestId("live").textContent!).showPriceLabels).toBe(true);
    expect(getTemplates()).toHaveLength(0);
    // Esc again closes only the menu.
    fireEvent.keyDown(screen.getByRole("button", { name: "Save as…" }), { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Drawing templates" })).toBeNull();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(JSON.parse(screen.getByTestId("live").textContent!).showPriceLabels).toBe(true);
    expect(native.prompt).not.toHaveBeenCalled();
  });

  it("duplicate name offers inline Rename / Overwrite, no native confirm", () => {
    const native = mockNativeDialogs();
    saveTemplate("Dup", { ...trendline, color: "#111111" });
    render(<Harness initial={trendline} />);
    fireEvent.click(screen.getByRole("button", { name: "Template" }));
    fireEvent.click(screen.getByRole("button", { name: "Save as…" }));
    fireEvent.change(screen.getByLabelText("Template name"), { target: { value: "Dup" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText(/already exists/)).toBeInTheDocument();
    // Rename path keeps the typed name editable.
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    const input = screen.getByLabelText("Template name") as HTMLInputElement;
    expect(input.value).toBe("Dup");
    fireEvent.change(input, { target: { value: "Dup 2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(getTemplates().map((t) => t.name).sort()).toEqual(["Dup", "Dup 2"]);
    // Overwrite path (case-insensitive duplicate) replaces in place.
    fireEvent.click(screen.getByRole("button", { name: "Template" }));
    fireEvent.click(screen.getByRole("button", { name: "Save as…" }));
    fireEvent.change(screen.getByLabelText("Template name"), { target: { value: "dup 2" } });
    fireEvent.keyDown(screen.getByLabelText("Template name"), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Overwrite" }));
    const names = getTemplates().map((t) => t.name).sort();
    expect(names).toEqual(["Dup", "Dup 2"]);
    expect(getTemplates().find((t) => t.name === "Dup 2")?.style.color).toBe("#2962ff");
    expect(native.confirm).not.toHaveBeenCalled();
    expect(native.prompt).not.toHaveBeenCalled();
  });

  it("apply on click, set as default, and delete from the menu", () => {
    saveTemplate("Seed", { ...trendline, color: "#f23645", width: 3 });
    render(<Harness initial={trendline} />);
    fireEvent.click(screen.getByRole("button", { name: "Template" }));
    fireEvent.click(screen.getByRole("button", { name: "Seed" }));
    const live = JSON.parse(screen.getByTestId("live").textContent!);
    expect(live.color).toBe("#f23645");
    expect(live.width).toBe(3);
    expect(screen.queryByRole("menu", { name: "Drawing templates" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Template" }));
    fireEvent.click(screen.getByRole("button", { name: "Set as default" }));
    expect(getStyleDefaults().trendline?.color).toBe("#f23645");

    fireEvent.click(screen.getByRole("button", { name: "Template" }));
    fireEvent.click(screen.getByRole("button", { name: 'Delete template "Seed"' }));
    expect(getTemplates()).toHaveLength(0);
    expect(screen.getByText("No saved templates yet.")).toBeInTheDocument();
  });

  it("floating toolbar templates also save inline, never via prompt", () => {
    const native = mockNativeDialogs();
    render(
      <DrawingFloatingToolbar
        drawing={trendline}
        onUpdate={() => {}}
        onClone={() => {}}
        onRemove={() => {}}
        onOpenSettings={() => {}}
      />,
    );
    fireEvent.click(screen.getByTitle("Templates"));
    fireEvent.click(screen.getByRole("button", { name: "Save as…" }));
    fireEvent.change(screen.getByLabelText("Template name"), {
      target: { value: "Toolbar look" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(getTemplates().map((t) => t.name)).toContain("Toolbar look");
    expect(native.prompt).not.toHaveBeenCalled();
  });
});
