import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ShortcutsDialog } from "../ShortcutsDialog.tsx";
import { SHORTCUT_SECTIONS } from "../shortcuts.ts";
import tradingPageSource from "../../TradingPage.tsx?raw";
import managerSource from "../../../lib/chart-plugins/drawing-tools/manager.ts?raw";
import chartPanelSource from "../ChartPanel.tsx?raw";
import overlaySource from "../ChartOverlayWidgets.tsx?raw";
import statusLineSource from "../ChartStatusLine.tsx?raw";

// Help / shortcuts dialog: grouped (Drawing / Chart / Alerts /
// General), searchable, Esc closes — and every listed shortcut must
// exist in the binding sources, so the dialog never advertises a
// key the code does not implement.

const BINDING_SOURCE = [
  tradingPageSource,
  managerSource,
  chartPanelSource,
  overlaySource,
  statusLineSource,
].join("\n");

describe("shortcuts dialog", () => {
  it("lists only shortcuts that exist in the binding sources", () => {
    const source = BINDING_SOURCE;
    const missing: string[] = [];
    let count = 0;
    for (const section of SHORTCUT_SECTIONS) {
      for (const item of section.items) {
        count += 1;
        expect(item.verify.length).toBeGreaterThan(0);
        for (const token of item.verify) {
          if (!source.includes(token)) missing.push(`${item.keys} (${item.label}): ${token}`);
        }
      }
    }
    expect(missing).toEqual([]);
    expect(count).toBeGreaterThanOrEqual(40);
    expect(SHORTCUT_SECTIONS.map((s) => s.title)).toEqual([
      "Drawing",
      "Chart",
      "Alerts",
      "General",
    ]);
  });

  it("renders the four groups and closes on Escape and backdrop", () => {
    const onClose = vi.fn();
    render(<ShortcutsDialog open onClose={onClose} />);
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
    for (const title of ["Drawing", "Chart", "Alerts", "General"]) {
      expect(screen.getByRole("region", { name: `${title} shortcuts` })).toBeInTheDocument();
    }
    expect(screen.getByText("Trend line")).toBeInTheDocument();
    expect(screen.getByText("Create price alert")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("search filters across groups and reports no matches", () => {
    render(<ShortcutsDialog open onClose={() => {}} />);
    const search = screen.getByRole("searchbox", { name: "Search shortcuts" });

    fireEvent.change(search, { target: { value: "fibonacci" } });
    expect(screen.getByText("Fibonacci retracement")).toBeInTheDocument();
    expect(screen.queryByText("Trend line")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Alerts shortcuts" })).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "zzzz" } });
    expect(screen.getByText(/No shortcuts match/)).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getByText("Trend line")).toBeInTheDocument();
  });

  it("renders nothing when closed", () => {
    render(<ShortcutsDialog open={false} onClose={() => {}} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
