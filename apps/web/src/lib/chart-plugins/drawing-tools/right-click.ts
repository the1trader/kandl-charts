import type { DrawingTool } from "../../../pages/trading/constants";

/**
 * TradingView right-click semantics for the drawing layer.
 *
 * A tool in hand takes the first right-click on the plot: it puts the tool
 * down (back to cursor, same as Esc) and opens NO menu — the next
 * right-click opens the menu. A path with 2+ vertices is finished/committed
 * by that click; any other half-placed drawing (first anchor down, awaiting
 * the second — position included, nothing "drops") is abandoned. Keep-
 * drawing / stay-in-drawing-mode does not change this. Right-click on the
 * axes opens the axis menu and leaves the tool armed. With no tool armed,
 * a committed drawing gets its context menu and empty chart gets the chart
 * menu.
 */
export type RightClickAction =
  | "put-down-finish-path"
  | "put-down-abandon"
  | "put-down-deselect"
  | "drawing-menu"
  | "chart-menu"
  | "axis-menu";

export interface RightClickState {
  tool: DrawingTool;
  /** A placement is in flight (first anchor down / drag preview). */
  placing: boolean;
  /** Path vertices clicked so far (0 for other tools). */
  pathPoints: number;
  /** Keep-drawing mode — must not keep the tool armed on right-click. */
  keepDrawing: boolean;
  /** Pointer is on a price/time axis rather than the plot. */
  onAxis: boolean;
  /** Pointer is over a committed drawing. */
  hitDrawing: boolean;
}

export function rightClickAction(s: RightClickState): RightClickAction {
  if (s.onAxis) return "axis-menu";
  if (s.tool !== "none") {
    if (s.tool === "path" && s.pathPoints >= 2) return "put-down-finish-path";
    if (s.placing) return "put-down-abandon";
    return "put-down-deselect";
  }
  return s.hitDrawing ? "drawing-menu" : "chart-menu";
}
