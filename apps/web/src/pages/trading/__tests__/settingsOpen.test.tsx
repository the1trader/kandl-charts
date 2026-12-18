import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useRef, useState } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { DrawingToolsManager } from "../../../lib/chart-plugins/drawing-tools/manager.ts";
import { settingsOpenAfterSelection } from "../../../lib/chart-plugins/drawing-tools/settings-model.ts";
import type { DrawingLine } from "../constants.ts";
import {
  DrawingContextMenu,
  DrawingFloatingToolbar,
  DrawingSettingsDialog,
} from "../DrawingToolsOverlay.tsx";

// Fake chart geometry: x = (time - 10000) / 10, y = 400 - (price - 100) * 4.
const fakeChart = {
  timeScale: () => ({
    width: () => 800,
    height: () => 30,
    timeToCoordinate: (t: number) => (t - 10000) / 10,
    coordinateToTime: (x: number) => 10000 + x * 10,
    logicalToCoordinate: (i: number) => i * 6,
    coordinateToLogical: (x: number) => x / 6,
  }),
  priceScale: () => ({ width: () => 60 }),
};
const fakeSeries = {
  attachPrimitive: () => {},
  detachPrimitive: () => {},
  priceToCoordinate: (p: number) => 400 - (p - 100) * 4,
  coordinateToPrice: (y: number) => 100 + (400 - y) / 4,
  data: () =>
    Array.from({ length: 400 }, (_, i) => ({
      time: 10000 + i * 60,
      open: 100,
      high: 101,
      low: 99,
      close: 100,
    })),
};

const DRAWINGS: Record<string, DrawingLine> = {
  trendline: {
    id: "trend1",
    type: "trendline",
    price: 100,
    price2: 110,
    time: 11000,
    time2: 13000,
    color: "#2962ff",
  },
  vertical: { id: "vert1", type: "vertical", price: 100, time: 12000, color: "#2962ff" },
  horizontal: { id: "horz1", type: "horizontal", price: 105, color: "#2962ff" },
  position: {
    id: "pos1",
    type: "position",
    price: 100,
    stopPrice: 95,
    targetPrice: 110,
    time: 11000,
    time2: 13000,
    color: "#2962ff",
  },
};
// Click point on each drawing's body.
const CLICK: Record<string, { x: number; y: number }> = {
  trendline: { x: 200, y: 380 },
  vertical: { x: 200, y: 300 },
  horizontal: { x: 400, y: 380 },
  position: { x: 200, y: 380 },
};

/**
 * Replicates ChartPanel's selection/settings state wiring exactly:
 * onSelectionChange closes settings, onRequestSettings opens it,
 * DrawingOverlays gate = drawing && (dialog if showSettings && count===1
 * else floating toolbar), context menu Settings opens it.
 */
function Harness({ initial }: { initial: DrawingLine }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [drawings, setDrawings] = useState<DrawingLine[]>([initial]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [contextMenu, setContextMenu] = useState(false);
  const drawingsRef = useRef(drawings);
  useEffect(() => { drawingsRef.current = drawings; });

  useEffect(() => {
    const container = containerRef.current!;
    container.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 800,
        bottom: 430,
        width: 800,
        height: 430,
        x: 0,
        y: 0,
        toJSON: () => {},
      }) as DOMRect;
    const manager = new DrawingToolsManager({
      chart: fakeChart as never,
      series: fakeSeries as never,
      container,
      intervalSec: 60,
      timeframe: "15m",
      callbacks: {
        onAdd: (d) => setDrawings((prev) => [...prev, d]),
        onUpdate: (d) => setDrawings((prev) => prev.map((x) => (x.id === d.id ? d : x))),
        onRemove: (id) => setDrawings((prev) => prev.filter((x) => x.id !== id)),
        onToolFinished: () => {},
        onSelectionChange: (ids) => {
          setSelectedIds(ids);
          setShowSettings((prev) => settingsOpenAfterSelection(prev, ids));
        },
        onRequestSettings: (id) => {
          setSelectedIds([id]);
          setShowSettings(true);
        },
        onContextMenu: (id) => {
          setSelectedIds([id]);
          setContextMenu(true);
        },
      },
    });
    manager.setDrawings(drawingsRef.current);
    return () => manager.destroy();
  }, []);

  const selected = drawings.filter((d) => selectedIds.includes(d.id));
  const primary = selected[0] ?? null;
  return (
    <div>
      <div ref={containerRef} data-testid="chart" style={{ width: 800, height: 430 }} />
      <div data-testid="state">
        {JSON.stringify({ selectedIds, showSettings, drawings })}
      </div>
      {primary &&
        (showSettings && selected.length === 1 ? (
          <DrawingSettingsDialog
            drawing={primary}
            currentTf="15m"
            onUpdate={(d) => setDrawings((prev) => prev.map((x) => (x.id === d.id ? d : x)))}
            onRemove={() => {}}
            onClose={() => setShowSettings(false)}
          />
        ) : (
          <DrawingFloatingToolbar
            drawing={primary}
            selectedCount={selected.length}
            onUpdate={(d) => setDrawings((prev) => prev.map((x) => (x.id === d.id ? d : x)))}
            onClone={() => {}}
            onRemove={() => {}}
            onOpenSettings={() => setShowSettings(true)}
          />
        ))}
      {contextMenu && primary && (
        <DrawingContextMenu
          drawing={primary}
          x={200}
          y={200}
          onClose={() => setContextMenu(false)}
          onSettings={() => setShowSettings(true)}
          onDuplicate={() => {}}
          onReorder={() => {}}
          onToggleLock={() => {}}
          onToggleAlert={() => {}}
          onRemove={() => {}}
        />
      )}
    </div>
  );
}

function mouse(el: HTMLElement, type: string, x: number, y: number, button = 0) {
  act(() => {
    el.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button }),
    );
  });
}
function clickAt(el: HTMLElement, x: number, y: number) {
  mouse(el, "mousedown", x, y);
  mouse(window as unknown as HTMLElement, "mouseup", x, y);
}
function doubleClickAt(el: HTMLElement, x: number, y: number) {
  clickAt(el, x, y);
  clickAt(el, x, y);
  mouse(el, "dblclick", x, y);
}

beforeEach(() => {
  localStorage.clear();
});

describe.each(Object.keys(DRAWINGS))("settings open path: %s", (kind) => {
  it("double-click opens the dialog and it stays open", () => {
    render(<Harness initial={DRAWINGS[kind]!} />);
    const chart = screen.getByTestId("chart");
    const { x, y } = CLICK[kind]!;
    doubleClickAt(chart, x, y);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("select then floating-toolbar gear opens the dialog", () => {
    render(<Harness initial={DRAWINGS[kind]!} />);
    const chart = screen.getByTestId("chart");
    const { x, y } = CLICK[kind]!;
    clickAt(chart, x, y);
    fireEvent.click(screen.getByTitle("Settings"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("right-click then Settings… opens the dialog", () => {
    render(<Harness initial={DRAWINGS[kind]!} />);
    const chart = screen.getByTestId("chart");
    const { x, y } = CLICK[kind]!;
    mouse(chart, "contextmenu", x, y, 2);
    fireEvent.click(screen.getByText("Settings…"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("clicking empty chart deselects and closes", () => {
    render(<Harness initial={DRAWINGS[kind]!} />);
    const chart = screen.getByTestId("chart");
    const { x, y } = CLICK[kind]!;
    doubleClickAt(chart, x, y);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    clickAt(chart, 700, 60);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("saved drag offset cannot park the panel offscreen", () => {
  it("resets a stale offset that puts the dialog outside the viewport", () => {
    // Offset saved when the dialog was a centered modal (pre-PR4): dragging
    // it right was fine then, but the panel is now anchored right-3/top-14,
    // so the same offset pushes it completely offscreen — dialog "won't open".
    localStorage.setItem("kandl_pos_drawing_settings", JSON.stringify({ x: 900, y: 0 }));
    const orig = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      const t = (this as HTMLElement).style?.transform ?? "";
      const off = t.includes("900px");
      const left = off ? 1600 : 600;
      return {
        left,
        top: 56,
        right: left + 390,
        bottom: 500,
        width: 390,
        height: 444,
        x: left,
        y: 56,
        toJSON: () => {},
      } as DOMRect;
    };
    try {
      render(<Harness initial={DRAWINGS.trendline!} />);
      const chart = screen.getByTestId("chart");
      doubleClickAt(chart, 200, 380);
      const dialog = screen.getByRole("dialog");
      expect(dialog.style.transform).not.toContain("900px");
      expect(localStorage.getItem("kandl_pos_drawing_settings")).toBeNull();
    } finally {
      HTMLElement.prototype.getBoundingClientRect = orig;
    }
  });
});

describe("patch path after open", () => {
  it("sequential patches accumulate, Ok keeps, Cancel reverts", () => {
    render(<Harness initial={DRAWINGS.trendline!} />);
    const chart = screen.getByTestId("chart");
    doubleClickAt(chart, 200, 380);
    fireEvent.click(screen.getByRole("button", { name: "Dashed line" }));
    fireEvent.click(screen.getByRole("button", { name: "3px width" }));
    let state = JSON.parse(screen.getByTestId("state").textContent!);
    expect(state.drawings[0].lineStyle).toBe("dashed");
    expect(state.drawings[0].width).toBe(3);
    fireEvent.click(screen.getByRole("button", { name: "Ok" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    // Reopen, change, Cancel -> reverts to the Ok state.
    doubleClickAt(chart, 200, 380);
    fireEvent.click(screen.getByRole("button", { name: "Dotted line" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    state = JSON.parse(screen.getByTestId("state").textContent!);
    expect(state.drawings[0].lineStyle).toBe("dashed");
    expect(state.drawings[0].width).toBe(3);
  });
});

describe("settingsOpenAfterSelection", () => {
  it("select-then-request ordering cannot close the dialog", () => {
    expect(settingsOpenAfterSelection(false, ["a"])).toBe(false);
    expect(settingsOpenAfterSelection(true, ["a"])).toBe(true);
    expect(settingsOpenAfterSelection(true, ["b"])).toBe(true);
    expect(settingsOpenAfterSelection(true, [])).toBe(false);
    expect(settingsOpenAfterSelection(true, ["a", "b"])).toBe(false);
  });
});
