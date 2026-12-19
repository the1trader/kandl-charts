import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CHART_PREFS } from "../../../hooks/useChartPreferences.ts";
import { ChartSettingsDialog } from "../ChartSettingsDialog.tsx";
import {
  PriceAxisAlertMarkers,
  PriceAxisCountdownBadge,
  PriceAxisQuickAddButton,
} from "../ChartOverlayWidgets.tsx";
import { ChartStatusLine } from "../ChartStatusLine.tsx";
import { DrawingToolRail, FavoritesDrawingToolbar } from "../DrawingToolRail.tsx";
import {
  formatColorWithAlpha,
  parseColorWithAlpha,
} from "../settings/colorAlpha.ts";
import { detectSeriesAlignment, getCandleBucketTime, getPipDigits } from "../utils.ts";
import {
  insertWatchlistSection,
  reconcileWatchlistItems,
  reorderWatchlistItems,
  type WatchlistItem,
} from "../watchlistStore.ts";

describe("TradingView UX parity", () => {
  describe("watchlistStore dividers & symbol management", () => {
    it("inserts section dividers and reconciles feed + custom symbols while respecting removals", () => {
      const initial: WatchlistItem[] = [
        { type: "symbol", symbol: "XAUUSD" },
        { type: "symbol", symbol: "EURUSD" },
      ];
      const { items: withSection } = insertWatchlistSection(initial, 1, "FOREX");
      expect(withSection).toHaveLength(3);
      expect(withSection[1]).toMatchObject({ type: "section", title: "FOREX" });

      const reconciled = reconcileWatchlistItems(
        withSection,
        ["XAUUSD", "EURUSD", "BTCUSD"],
        ["NAS100"],
        new Set(["EURUSD"]),
      );
      expect(reconciled.map((i) => (i.type === "section" ? `#${i.title}` : i.symbol))).toEqual([
        "XAUUSD",
        "#FOREX",
        "BTCUSD",
        "NAS100",
      ]);
    });

    it("reorders watchlist items cleanly", () => {
      const items: WatchlistItem[] = [
        { type: "symbol", symbol: "A" },
        { type: "section", id: "s1", title: "SEC" },
        { type: "symbol", symbol: "B" },
      ];
      const moved = reorderWatchlistItems(items, 2, 0);
      expect(moved.map((i) => (i.type === "section" ? i.title : i.symbol))).toEqual([
        "B",
        "A",
        "SEC",
      ]);
    });
  });

  describe("PriceAxisQuickAddButton (+) quick action menu", () => {
    it("opens menu with Alert and Draw Horizontal Line actions", () => {
      const onAddAlert = vi.fn();
      const onDrawHorizontalLine = vi.fn();
      const onMenuOpenChange = vi.fn();

      const { rerender } = render(
        <PriceAxisQuickAddButton
          y={120}
          price={2650.25}
          pipDigits={2}
          symbol="XAUUSD"
          menuOpen={false}
          onMenuOpenChange={onMenuOpenChange}
          onAddAlert={onAddAlert}
          onDrawHorizontalLine={onDrawHorizontalLine}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: /Quick actions at 2650\.25/i }));
      expect(onMenuOpenChange).toHaveBeenCalledWith(true);

      rerender(
        <PriceAxisQuickAddButton
          y={120}
          price={2650.25}
          pipDigits={2}
          symbol="XAUUSD"
          menuOpen={true}
          onMenuOpenChange={onMenuOpenChange}
          onAddAlert={onAddAlert}
          onDrawHorizontalLine={onDrawHorizontalLine}
        />,
      );

      fireEvent.click(screen.getByText(/Draw horizontal line at/i));
      expect(onDrawHorizontalLine).toHaveBeenCalledWith(2650.25);

      fireEvent.click(screen.getByText(/Add alert on/i));
      expect(onAddAlert).toHaveBeenCalledWith(2650.25);
    });

    it("positions by fractional transform so the + glides with the pointer", () => {
      const { rerender } = render(
        <PriceAxisQuickAddButton
          y={120.4}
          price={2650.25}
          pipDigits={2}
          symbol="XAUUSD"
          menuOpen={false}
          onMenuOpenChange={vi.fn()}
          onAddAlert={vi.fn()}
          onDrawHorizontalLine={vi.fn()}
        />,
      );
      const wrap = screen.getByRole("button", { name: /Quick actions/i }).parentElement!;
      expect(wrap.style.transform).toBe("translateY(110.9px)");
      rerender(
        <PriceAxisQuickAddButton
          y={121.1}
          price={2650.24}
          pipDigits={2}
          symbol="XAUUSD"
          menuOpen={false}
          onMenuOpenChange={vi.fn()}
          onAddAlert={vi.fn()}
          onDrawHorizontalLine={vi.fn()}
        />,
      );
      expect(wrap.style.transform).toBe("translateY(111.6px)");
    });
  });

  describe("ChartStatusLine right-click context menus", () => {
    it("opens indicator context menu on right-click and triggers hide/remove", () => {
      const onToggleVisibility = vi.fn();
      const onRemove = vi.fn();

      render(
        <ChartStatusLine
          selectedSymbol="XAUUSD"
          timeframe="15m"
          legend={{ o: 2640, h: 2655, l: 2638, c: 2650, v: 1200, change: 0.38 }}
          countdown="04:12"
          pipDigits={2}
          showOhlcLegend={true}
          showCountdown={true}
          indicators={[
            { id: "EMA", label: "EMA(20)", title: "EMA", args: "20", value: "2645.10", color: "#2962ff" },
          ]}
          onToggleIndicatorVisibility={onToggleVisibility}
          onRemoveIndicator={onRemove}
        />,
      );

      const indRow = screen.getByText("EMA").closest("div")!;
      fireEvent.contextMenu(indRow);

      expect(screen.getByText("Indicator titles")).toBeInTheDocument();
      expect(screen.getByText("Bar change values")).toBeInTheDocument();

      fireEvent.click(screen.getByText("Hide indicator"));
      expect(onToggleVisibility).toHaveBeenCalledWith("EMA");
    });

    it("opens status line context menu on right-clicking symbol title", () => {
      render(
        <ChartStatusLine
          selectedSymbol="EURUSD"
          timeframe="1h"
          legend={{ o: 1.08, h: 1.085, l: 1.078, c: 1.082, v: 500, change: 0.18 }}
          countdown="12:00"
          pipDigits={5}
          showOhlcLegend={true}
          showCountdown={true}
        />,
      );

      fireEvent.contextMenu(screen.getByText("EURUSD"));
      expect(screen.getByText("Status Line")).toBeInTheDocument();
      expect(screen.getByText("Chart values")).toBeInTheDocument();
      expect(screen.getByText("Bar change values")).toBeInTheDocument();
      expect(screen.getByText("Countdown in status line")).toBeInTheDocument();
      expect(screen.getByText("Indicator titles")).toBeInTheDocument();
    });
  });

  describe("DrawingToolRail favorites & collapse", () => {
    it("supports collapsing the rail and rendering starred tools in FavoritesDrawingToolbar", () => {
      const onToggleCollapsed = vi.fn();
      const onSelectTool = vi.fn();

      const { rerender } = render(
        <DrawingToolRail
          drawingTool="none"
          onDrawingTool={onSelectTool}
          collapsed={false}
          onToggleCollapsed={onToggleCollapsed}
          favoriteTools={["trendline", "horizontal"]}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: /Hide drawing toolbar/i }));
      expect(onToggleCollapsed).toHaveBeenCalledTimes(1);

      rerender(
        <DrawingToolRail
          drawingTool="none"
          onDrawingTool={onSelectTool}
          collapsed={true}
          onToggleCollapsed={onToggleCollapsed}
          favoriteTools={["trendline", "horizontal"]}
        />,
      );
      expect(screen.getByRole("button", { name: /Show drawing toolbar/i })).toBeInTheDocument();

      render(
        <FavoritesDrawingToolbar
          favoriteTools={["trendline", "horizontal"]}
          activeTool="none"
          onSelectTool={onSelectTool}
          posX={-1}
          posY={-1}
          onPositionChange={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "Horizontal Line" }));
      expect(onSelectTool).toHaveBeenCalledWith("horizontal");
    });
  });

  describe("ChartSettingsDialog 7-tab TradingView parity", () => {
    it("renders all 7 TradingView tabs and Template / Cancel / Ok footer", () => {
      const onClose = vi.fn();
      render(
        <ChartSettingsDialog
          open={true}
          onClose={onClose}
          prefs={DEFAULT_CHART_PREFS}
          isDark={true}
          activePlugins={[]}
          onOpenNewsConfig={vi.fn()}
          hasAccount={true}
        />,
      );

      for (const tabName of [
        "Symbol",
        "Status line",
        "Scales and lines",
        "Canvas",
        "Trading",
        "Alerts",
        "Events",
      ]) {
        expect(screen.getByRole("button", { name: tabName })).toBeInTheDocument();
      }

      fireEvent.click(screen.getByRole("button", { name: "Status line" }));
      expect(screen.getByText("Buy/sell buttons")).toBeInTheDocument();
      expect(screen.getByText("Open market status")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Scales and lines" }));
      expect(screen.getByText("No overlapping labels")).toBeInTheDocument();
      expect(screen.getByText("Plus button")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Canvas" }));
      expect(screen.getByText("Chart Basic Styles")).toBeInTheDocument();
      expect(screen.getByText("Margins")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Trading" }));
      expect(screen.getByText("Positions P&L display")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Alerts" }));
      expect(screen.getByText("Play sound on alert trigger")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Events" }));
      expect(screen.getByText("Market Sessions")).toBeInTheDocument();

      expect(screen.getByRole("button", { name: /Template/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Ok" }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe("Clean chart defaults, precision & crypto alignment", () => {
    it("defaults to clean single last-price line/label without noisy Bid/Ask lines", () => {
      expect(DEFAULT_CHART_PREFS.showBidLine).toBe(false);
      expect(DEFAULT_CHART_PREFS.showAskLine).toBe(false);
      expect(DEFAULT_CHART_PREFS.showSymbolLastPriceLine).toBe(true);
      expect(DEFAULT_CHART_PREFS.showSymbolLastPriceLabel).toBe(true);
    });

    it("derives crisp symbol decimal precision instead of forcing 5 digits on SOLUSD/indices", () => {
      expect(getPipDigits({ tickSize: 0.01 }, "SOLUSD")).toBe(2);
      expect(getPipDigits({ tickSize: 0.01 }, "SOLUSDT")).toBe(2);
      expect(getPipDigits(undefined, "SOLUSDT")).toBe(2);
      expect(getPipDigits(undefined, "USTECH100")).toBe(2);
      expect(getPipDigits(undefined, "US500")).toBe(2);
      expect(getPipDigits({ digits: 4, tickSize: 0.0001 }, "XRPUSDT")).toBe(4);
      expect(getPipDigits(undefined, "DOGEUSDT")).toBe(5);
      expect(getPipDigits(undefined, "XAUUSD")).toBe(2);
      expect(getPipDigits(undefined, "EURUSD")).toBe(5);
    });

    it("detects crypto_utc Monday 00:00 UTC weekly alignment without breaking ny_close", () => {
      const mon1 = Date.UTC(2026, 11, 7, 0, 0, 0) / 1000;
      const mon2 = Date.UTC(2026, 11, 14, 0, 0, 0) / 1000;
      expect(getCandleBucketTime(Date.UTC(2026, 11, 17, 15, 0, 0), "1w", "crypto_utc")).toBe(mon2);
      expect(detectSeriesAlignment([{ time: mon1 }, { time: mon2 }], "1w", "ny_close")).toBe(
        "crypto_utc",
      );
    });

    it("renders unified TradingView price + countdown label and hidden-alert side-arrow hover preview", () => {
      render(
        <>
          <PriceAxisCountdownBadge
            y={140}
            priceText="3679.40"
            text="01:17"
            color="#ffffff"
            priceScaleWidth={68}
          />
          <PriceAxisAlertMarkers
            markers={[
              {
                id: "a1",
                symbol: "XAUUSD",
                price: 3675.0,
                y: 220,
                condition: "cross",
              },
            ]}
            pipDigits={2}
            priceScaleWidth={68}
          />
        </>,
      );

      expect(screen.getByText("3679.40")).toBeInTheDocument();
      expect(screen.getByText("01:17")).toBeInTheDocument();

      // Resting state shows compact side-arrow marker without expanded pill
      const markerBtn = screen.getByRole("button", { name: "Alert at 3675.00" });
      expect(markerBtn).toBeInTheDocument();
      expect(screen.queryByText("XAUUSD Crossing 3675.00")).not.toBeInTheDocument();

      // Hovering expands the TradingView pill + price axis tag
      fireEvent.mouseEnter(markerBtn.parentElement!);
      expect(screen.getByText("XAUUSD Crossing 3675.00")).toBeInTheDocument();
      expect(screen.getByText("3675.00")).toBeInTheDocument();

      // Cursor back out on the chart: pill + preview line collapse to the
      // arrow alone, even if mouseleave was swallowed (pan pointer-capture)
      fireEvent.pointerMove(document.body);
      expect(screen.queryByText("XAUUSD Crossing 3675.00")).not.toBeInTheDocument();
      expect(screen.queryByText("3675.00")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Alert at 3675.00" })).toBeInTheDocument();

      // Plain mouseleave collapses too
      fireEvent.mouseEnter(screen.getByRole("button", { name: "Alert at 3675.00" }).parentElement!);
      expect(screen.getByText("XAUUSD Crossing 3675.00")).toBeInTheDocument();
      fireEvent.mouseLeave(screen.getByText("XAUUSD Crossing 3675.00").closest("[data-alert-marker]")!);
      expect(screen.queryByText("XAUUSD Crossing 3675.00")).not.toBeInTheDocument();
    });

    it("parses and formats per-color opacity cleanly for every TradingView color swatch", () => {
      expect(formatColorWithAlpha("#4caf50", 100)).toBe("#4caf50");
      expect(formatColorWithAlpha("#4caf50", 50)).toBe("rgba(76, 175, 80, 0.5)");
      expect(parseColorWithAlpha("rgba(76, 175, 80, 0.5)")).toEqual({
        hex: "#4caf50",
        r: 76,
        g: 175,
        b: 80,
        opacity: 50,
      });
    });
  });
});
