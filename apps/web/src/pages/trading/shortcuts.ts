/**
 * Audited shortcut catalogue for the Help dialog. Kept apart from
 * the component so the audit test can import it directly.
 */

export interface ShortcutItem {
  keys: string;
  label: string;
  /**
   * Audit trail: tokens that must exist in the binding sources
   * (TradingPage.tsx, drawing-tools/manager.ts, ChartPanel.tsx,
   * ChartOverlayWidgets.tsx, ChartStatusLine.tsx). The shortcuts
   * test asserts every token is present, so this list cannot drift
   * into advertising bindings the code does not implement.
   */
  verify: string[];
}

export interface ShortcutSection {
  title: string;
  items: ShortcutItem[];
}

/**
 * Every row audited against the actual key/mouse handlers
 * (2026-12-19): TradingPage global shortcuts, DrawingToolsManager
 * keyboard/mouse, ChartPanel axis double-click + context menus,
 * ChartOverlayWidgets price-axis "+", ChartStatusLine title menus.
 * Do not add a row without a handler — the test enforces `verify`.
 */
export const SHORTCUT_SECTIONS: ShortcutSection[] = [
  {
    title: "Drawing",
    items: [
      { keys: "Alt + T", label: "Trend line", verify: ["KeyT: \"trendline\""] },
      { keys: "Alt + H", label: "Horizontal line", verify: ["KeyH: \"horizontal\""] },
      { keys: "Alt + J", label: "Horizontal ray", verify: ["KeyJ: \"horizontal-ray\""] },
      { keys: "Alt + V", label: "Vertical line", verify: ["KeyV: \"vertical\""] },
      { keys: "Alt + B", label: "Brush", verify: ["KeyB: \"brush\""] },
      { keys: "Alt + F", label: "Fibonacci retracement", verify: ["KeyF: \"fibonacci\""] },
      { keys: "Alt + M", label: "Measure", verify: ["KeyM: \"measure\""] },
      { keys: "Alt + L", label: "Long position", verify: ["KeyL: \"long-position\""] },
      { keys: "Alt + S", label: "Short position", verify: ["KeyS: \"short-position\""] },
      { keys: "Alt + Shift + R", label: "Rectangle", verify: ["KeyR: \"rectangle\""] },
      { keys: "Alt + Shift + T", label: "Text", verify: ["KeyT: \"text\""] },
      {
        keys: "⌘ / Ctrl + Drag",
        label: "Marquee-select drawings (Shift adds)",
        verify: ["marquee box selection"],
      },
      {
        keys: "Shift + Drag",
        label: "45° angle snap while placing",
        verify: ["snapAngle"],
      },
      {
        keys: "Arrow keys",
        label: "Nudge selected drawing 1px (Shift: 10px)",
        verify: ["handleArrowNudge"],
      },
      {
        keys: "⌘ / Ctrl + Z",
        label: "Undo drawing change",
        verify: ["handleHistoryShortcut"],
      },
      {
        keys: "⌘ / Ctrl + Shift + Z / Y",
        label: "Redo drawing change",
        verify: ["KeyY"],
      },
      {
        keys: "⌘ / Ctrl + C / V / D",
        label: "Copy / paste / duplicate selected",
        verify: ["handleClipboardShortcut"],
      },
      {
        keys: "Enter",
        label: "Finish path drawing",
        verify: ["finishPath"],
      },
      {
        keys: "Delete / Backspace",
        label: "Delete selected drawing",
        verify: ["removeSelected"],
      },
      {
        keys: "Esc",
        label: "Cancel tool / clear selection",
        verify: ["handleEscape"],
      },
      {
        keys: "Right-click (tool in hand)",
        label: "Put tool down / finish path",
        verify: ["onRightClickPutDown"],
      },
    ],
  },
  {
    title: "Chart",
    items: [
      {
        keys: "A–Z",
        label: "Type a pair name to search symbols",
        verify: ["kandl:open-symbol-search"],
      },
      {
        keys: "⌘ / Ctrl + K",
        label: "Open symbol search",
        verify: ["e.key.toLowerCase() === \"k\""],
      },
      {
        keys: "0–9, then m/h/d/w + Enter",
        label: "Type to change interval (e.g. 15, 1h, 1d)",
        verify: ["resolveQuickInterval"],
      },
      {
        keys: "↑ / ↓",
        label: "Previous / next watchlist symbol",
        verify: ["getVisibleWatchlistSymbols"],
      },
      { keys: "/", label: "Open indicators menu", verify: ["setShowIndicatorMenu"] },
      {
        keys: "Alt + 1–8",
        label: "Switch chart style (Bars…Step)",
        verify: ["ALT_CHART_STYLE_MAP"],
      },
      { keys: "Alt + R", label: "Reset chart view", verify: ["kandl:reset-view"] },
      {
        keys: "Double-click price axis",
        label: "Fit / reset chart view",
        verify: ["isPriceAxisX"],
      },
      {
        keys: "Double-click time axis",
        label: "Reset time scale",
        verify: ["isTimeAxisY"],
      },
      {
        keys: "Double-click chart",
        label: "Open chart settings",
        verify: ["openChartSettings()"],
      },
      {
        keys: "Alt + P",
        label: "Toggle percentage price scale",
        verify: ["priceScaleMode"],
      },
      {
        keys: "Alt + I",
        label: "Invert price scale",
        verify: ["priceScaleInverted"],
      },
      {
        keys: "Alt + D",
        label: "Hide / show drawing toolbar",
        verify: ["showDrawingRail"],
      },
      {
        keys: "Alt + Enter",
        label: "Maximize / restore active pane (split view)",
        verify: ["setMaximizedPaneId"],
      },
      {
        keys: "Tab / Shift + Tab",
        label: "Cycle chart panes (split view)",
        verify: ["cycleActivePane"],
      },
      {
        keys: "Right-click chart / price axis",
        label: "Chart and price-scale menus",
        verify: ["handleChartContextMenu"],
      },
      {
        keys: "Right-click title",
        label: "OHLC, % change and indicator title menus",
        verify: ["openSymbolMenu"],
      },
    ],
  },
  {
    title: "Alerts",
    items: [
      { keys: "Alt + A", label: "Create price alert", verify: ["openCreateAlert"] },
      {
        keys: "Price-axis +",
        label: "Alert, alert line, horizontal line or order at price",
        verify: ["onAddAlert", "onDrawHorizontalLine"],
      },
    ],
  },
  {
    title: "General",
    items: [
      {
        keys: "⌘ / Ctrl + ,",
        label: "Open chart settings",
        verify: ["kandl:open-settings"],
      },
      { keys: "?", label: "Show keyboard shortcuts", verify: ["setShowShortcuts"] },
      {
        keys: "⌘ / Ctrl + Shift + S",
        label: "Copy chart snapshot",
        verify: ["kandl:snapshot-copy"],
      },
      {
        keys: "Space / ← / →",
        label: "Bar replay: play-pause / step bars",
        verify: ["stepBarReplay"],
      },
      {
        keys: "Esc",
        label: "Close dialog or menu / exit bar replay",
        verify: ["exitBarReplay"],
      },
    ],
  },
];

