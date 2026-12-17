import {
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";
import {
  type ChartPreferences,
  updateChartPreferences,
} from "../../hooks/useChartPreferences.ts";
import { cn } from "../../lib/utils.ts";
import { formatSpreadPips, usesPipSpread } from "./utils.ts";
import type { Timeframe } from "./constants.ts";

export interface StatusOhlcvData {
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  change: number;
}

export interface StatusTickData {
  bid: number;
  ask: number;
  timestamp?: number;
}

export interface StatusIndicatorItem {
  id: string;
  label: string;
  title?: string;
  args?: string;
  value?: string | number | null;
  color: string;
  hidden?: boolean;
}

export interface ChartStatusLineProps {
  selectedSymbol: string;
  symbolDisplayName?: string | null;
  timeframe: Timeframe;
  legend: StatusOhlcvData | null;
  countdown: string;
  tick?: StatusTickData;
  pipDigits: number;
  /** Master switch for OHLC/change/volume legend readouts. */
  showOhlcLegend: boolean;
  showStatusLogo?: boolean;
  showStatusTitle?: boolean;
  statusTitleMode?: "ticker" | "description" | "both";
  showOpenMarketStatus?: boolean;
  /** Live market status shown on the canvas legend (TV-style), hide via
   *  Status line > Open market status. */
  marketStatus?: "live" | "demo" | "offline";
  showStatusOhlc?: boolean;
  showStatusChange?: boolean;
  /** Status line > Last day change values: % vs previous day close. */
  showLastDayChange?: boolean;
  lastDayChange?: number | null;
  showStatusVolume?: boolean;
  showStatusBidAsk?: boolean;
  showBuySellButtons?: boolean;
  showStatusIndicators?: boolean;
  showStatusIndicatorTitles?: boolean;
  showStatusIndicatorArgs?: boolean;
  showStatusIndicatorValues?: boolean;
  statusIndicatorsCollapsed?: boolean;
  showStatusBackground?: boolean;
  statusBackgroundOpacity?: number;
  hideAllIndicators?: boolean;
  showCountdown: boolean;
  indicators?: readonly StatusIndicatorItem[];
  onToggleIndicatorVisibility?: (id: string) => void;
  onIndicatorSettings?: (id: string) => void;
  onRemoveIndicator?: (id: string) => void;
  onClearIndicators?: () => void;
  onQuickOrder?: (side: "BUY" | "SELL", type: "LIMIT" | "STOP", price: number) => void;
  onOpenSettings?: () => void;
}

type StatusMenuState =
  | { kind: "symbol"; x: number; y: number }
  | { kind: "indicator"; item: StatusIndicatorItem; x: number; y: number };

function parseTitleArgs(ind: StatusIndicatorItem): { title: string; args: string } {
  if (ind.title !== undefined) return { title: ind.title, args: ind.args ?? "" };
  const m = /^([^(]+)\(([^)]*)\)$/.exec(ind.label);
  if (!m) return { title: ind.label, args: "" };
  return { title: m[1]!.trim(), args: m[2]!.trim() };
}

function OhlcvCell({
  label,
  value,
  digits,
  up,
  bold,
}: {
  label: string;
  value: number;
  digits: number;
  up: boolean;
  bold?: boolean;
}) {
  return (
    <>
      <span className="text-muted-foreground/70">{label}</span>
      <span
        className={cn(
          up ? "text-[#089981]" : "text-[#f23645]",
          bold ? "font-semibold" : "font-medium",
        )}
      >
        {value.toFixed(digits)}
      </span>
    </>
  );
}

function OhlcvValuesRow({
  legend,
  pipDigits,
  showOhlc,
  showChange,
  showVolume,
}: {
  legend: StatusOhlcvData;
  pipDigits: number;
  showOhlc: boolean;
  showChange: boolean;
  showVolume: boolean;
}) {
  const up = legend.c >= legend.o;
  return (
    <>
      {showOhlc && (
        <>
          <OhlcvCell label="O" value={legend.o} digits={pipDigits} up={up} />
          <OhlcvCell label="H" value={legend.h} digits={pipDigits} up={up} />
          <OhlcvCell label="L" value={legend.l} digits={pipDigits} up={up} />
          <OhlcvCell label="C" value={legend.c} digits={pipDigits} up={up} bold />
        </>
      )}
      {showChange && (
        <span
          className={cn("font-semibold", legend.change >= 0 ? "text-[#089981]" : "text-[#f23645]")}
        >
          {legend.change >= 0 ? "+" : ""}
          {legend.change.toFixed(2)}%
        </span>
      )}
      {showVolume && legend.v > 0 && (
        <>
          <span className="text-muted-foreground/70">V</span>
          <span className="text-foreground/60">{legend.v.toLocaleString()}</span>
        </>
      )}
    </>
  );
}

function BidAskRow({
  tick,
  pipDigits,
  symbol,
}: {
  tick: StatusTickData;
  pipDigits: number;
  symbol: string;
}) {
  const spread = formatSpreadPips(tick.bid, tick.ask, { digits: pipDigits }, symbol);
  return (
    <div className="flex items-center gap-2 text-[10px] font-mono">
      <span className="text-muted-foreground/50">Bid</span>
      <span className="text-[#089981]/80">{tick.bid.toFixed(pipDigits)}</span>
      <span className="text-muted-foreground/50">Ask</span>
      <span className="text-[#f23645]/80">{tick.ask.toFixed(pipDigits)}</span>
      <span className="text-muted-foreground/50">Spread</span>
      <span className="text-foreground/50">
        {spread}
        {usesPipSpread(symbol) ? " pips" : ""}
      </span>
    </div>
  );
}

function formatIndicatorValue(value: string | number | null | undefined, pipDigits: number): string {
  if (value == null) return "";
  if (typeof value === "number") {
    return Number.isFinite(value) ? value.toFixed(pipDigits) : "";
  }
  return value;
}

function CheckRow({
  label,
  checked,
  onClick,
}: {
  label: string;
  checked: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-xs text-foreground hover:bg-secondary transition-colors"
    >
      <span>{label}</span>
      <span
        className={cn(
          "flex h-3.5 w-3.5 items-center justify-center rounded border transition-colors",
          checked ? "border-primary bg-primary text-primary-foreground" : "border-border",
        )}
      >
        {checked && <Check className="h-2.5 w-2.5" />}
      </span>
    </button>
  );
}

/**
 * Granular TradingView-style top-left chart status line:
 * Symbol, timeframe, OHLC, % change, volume, countdown, bid/ask/spread,
 * live indicator rows with hover Eye/X buttons, collapsible legend pill,
 * and TradingView-grade right-click menus on both the symbol header and
 * every indicator title.
 */
export function ChartStatusLine({
  selectedSymbol,
  symbolDisplayName,
  timeframe,
  legend,
  countdown,
  tick,
  pipDigits,
  showOhlcLegend,
  showStatusLogo = true,
  showStatusTitle = true,
  statusTitleMode = "ticker",
  showOpenMarketStatus = true,
  marketStatus,
  showStatusOhlc = true,
  showStatusChange = true,
  showStatusVolume = false,
  showLastDayChange = false,
  lastDayChange = null,
  showStatusBidAsk = false,
  showBuySellButtons = false,
  showStatusIndicators = true,
  showStatusIndicatorTitles = true,
  showStatusIndicatorArgs = true,
  showStatusIndicatorValues = true,
  statusIndicatorsCollapsed = false,
  showStatusBackground = false,
  statusBackgroundOpacity = 60,
  hideAllIndicators = false,
  showCountdown,
  indicators = [],
  onToggleIndicatorVisibility,
  onIndicatorSettings,
  onRemoveIndicator,
  onClearIndicators,
  onQuickOrder,
  onOpenSettings,
}: ChartStatusLineProps) {
  const [menu, setMenu] = useState<StatusMenuState | null>(null);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);

  const openSymbolMenu = (e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({
      kind: "symbol",
      x: Math.min(e.clientX, window.innerWidth - 245),
      y: Math.min(e.clientY, window.innerHeight - 360),
    });
  };

  const openIndicatorMenu = (e: ReactMouseEvent, item: StatusIndicatorItem) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({
      kind: "indicator",
      item,
      x: Math.min(e.clientX, window.innerWidth - 245),
      y: Math.min(e.clientY, window.innerHeight - 320),
    });
  };

  const togglePref = (patch: Partial<ChartPreferences>) => {
    updateChartPreferences(patch);
  };

  const showAnyIndicatorText =
    showStatusIndicatorTitles || showStatusIndicatorArgs || showStatusIndicatorValues;

  const titleText =
    statusTitleMode === "description"
      ? symbolDisplayName || selectedSymbol
      : statusTitleMode === "both" && symbolDisplayName && symbolDisplayName !== selectedSymbol
        ? `${selectedSymbol} · ${symbolDisplayName}`
        : selectedSymbol;

  const bgPlateStyle = showStatusBackground
    ? { backgroundColor: `rgba(19, 23, 34, ${Math.min(1, Math.max(0, statusBackgroundOpacity / 100))})` }
    : undefined;

  return (
    <div className="absolute top-2 left-3 z-10 pointer-events-none select-none max-w-[calc(100%-5rem)]">
      {/* Main symbol / OHLCV status row — right-click opens TradingView Status Line menu */}
      <div
        onContextMenu={openSymbolMenu}
        style={bgPlateStyle}
        title="Right-click to customize status line"
        className={cn(
          "pointer-events-auto inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono leading-none mb-1 rounded transition-colors",
          showStatusBackground && "border border-border/40 px-2 py-1 backdrop-blur-[3px]",
        )}
      >
        {showStatusLogo && (
          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-primary/20 text-[9px] font-bold text-primary">
            {selectedSymbol.slice(0, 1)}
          </span>
        )}
        {showStatusTitle && (
          <span className="inline-flex items-center gap-1.5 font-sans">
            <span className="text-foreground font-medium text-[13px] tracking-tight">
              {titleText}
            </span>
            <span className="text-muted-foreground/60">·</span>
            <span className="text-foreground/80 text-[12px]">{timeframe}</span>
            <span className="text-muted-foreground/60">·</span>
            <span className="text-foreground/80 text-[12px]">Kandl</span>
          </span>
        )}
        {showOpenMarketStatus && marketStatus && (
          <span
            title={
              marketStatus === "live"
                ? "Live market stream"
                : marketStatus === "demo"
                  ? "Simulated demo stream"
                  : "Stream disconnected"
            }
            className={cn(
              "inline-flex items-center gap-1 font-sans text-[11px] font-medium",
              marketStatus === "live"
                ? "text-[#089981]"
                : marketStatus === "demo"
                  ? "text-amber-400"
                  : "text-[#f23645]",
            )}
          >
            <span
              className={cn(
                "inline-block h-1.5 w-1.5 rounded-full",
                marketStatus === "live"
                  ? "bg-[#089981]"
                  : marketStatus === "demo"
                    ? "bg-amber-400"
                    : "bg-[#f23645]",
              )}
            />
            {marketStatus === "live" ? "Live" : marketStatus === "demo" ? "Demo" : "Offline"}
          </span>
        )}
        {legend && showOhlcLegend && (
          <OhlcvValuesRow
            legend={legend}
            pipDigits={pipDigits}
            showOhlc={showStatusOhlc}
            showChange={showStatusChange}
            showVolume={showStatusVolume}
          />
        )}
        {showLastDayChange && lastDayChange != null && Number.isFinite(lastDayChange) && (
          <span
            title="Change vs previous day close"
            className={cn(
              "font-semibold",
              lastDayChange >= 0 ? "text-[#089981]" : "text-[#f23645]",
            )}
          >
            1D {lastDayChange >= 0 ? "+" : ""}
            {lastDayChange.toFixed(2)}%
          </span>
        )}
        {countdown && showCountdown && (
          <span className="text-muted-foreground/60 flex items-center gap-0.5">
            <Clock className="h-2.5 w-2.5 opacity-50" />
            {countdown}
          </span>
        )}
      </div>

      {/* TradingView-style Buy / Sell quick-order buttons directly on the chart */}
      {showBuySellButtons && tick && (
        <div className="pointer-events-auto mb-1 flex items-center gap-1.5 font-mono text-[10px]">
          <button
            type="button"
            onClick={() => onQuickOrder?.("SELL", "LIMIT", tick.bid)}
            className="flex flex-col items-start rounded border border-[#f23645]/60 bg-[#f23645]/15 px-2 py-0.5 text-[#f23645] hover:bg-[#f23645]/25 transition-colors"
          >
            <span className="font-bold leading-tight">{tick.bid.toFixed(pipDigits)}</span>
            <span className="text-[8.5px] uppercase tracking-wider opacity-80">Sell</span>
          </button>
          <span className="text-[9px] text-muted-foreground">
            {formatSpreadPips(tick.bid, tick.ask, { digits: pipDigits }, selectedSymbol)}
          </span>
          <button
            type="button"
            onClick={() => onQuickOrder?.("BUY", "LIMIT", tick.ask)}
            className="flex flex-col items-end rounded border border-[#2962ff]/60 bg-[#2962ff]/15 px-2 py-0.5 text-[#2962ff] hover:bg-[#2962ff]/25 transition-colors"
          >
            <span className="font-bold leading-tight">{tick.ask.toFixed(pipDigits)}</span>
            <span className="text-[8.5px] uppercase tracking-wider opacity-80">Buy</span>
          </button>
        </div>
      )}

      {tick && showStatusBidAsk && (
        <div
          onContextMenu={openSymbolMenu}
          style={bgPlateStyle}
          className={cn(
            "pointer-events-auto inline-block",
            showStatusBackground && "rounded border border-border/40 px-1.5 py-0.5 backdrop-blur-[3px]",
          )}
        >
          <BidAskRow tick={tick} pipDigits={pipDigits} symbol={selectedSymbol} />
        </div>
      )}

      {/* Indicators Legend — collapsible + per-indicator right-click & hover actions */}
      {showStatusIndicators && indicators.length > 0 && showAnyIndicatorText && (
        <div className="mt-1 flex flex-col items-start gap-1">
          {statusIndicatorsCollapsed ? (
            <button
              type="button"
              onClick={() => togglePref({ statusIndicatorsCollapsed: false })}
              onContextMenu={openSymbolMenu}
              title="Expand indicators legend"
              className="pointer-events-auto inline-flex items-center gap-1 rounded border border-border/50 bg-background/75 px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground hover:text-foreground backdrop-blur-[2px]"
            >
              <ChevronRight className="h-3 w-3" />
              <span>{indicators.length}</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
              <button
                type="button"
                onClick={() => togglePref({ statusIndicatorsCollapsed: true })}
                title="Collapse indicators legend"
                aria-label="Collapse indicators legend"
                className="pointer-events-auto inline-flex h-5 w-5 items-center justify-center rounded border border-border/40 bg-background/70 text-muted-foreground/70 hover:text-foreground backdrop-blur-[2px]"
              >
                <ChevronDown className="h-3 w-3" />
              </button>
              {indicators.map((ind) => {
                const { title, args } = parseTitleArgs(ind);
                const formatted = formatIndicatorValue(ind.value, pipDigits);
                const isHidden = Boolean(ind.hidden || hideAllIndicators);
                return (
                  <div
                    key={ind.id}
                    onContextMenu={(e) => openIndicatorMenu(e, ind)}
                    title="Right-click for indicator legend options"
                    className={cn(
                      "pointer-events-auto group/ind inline-flex items-center gap-1 rounded bg-background/70 px-1.5 py-0.5 border border-border/40 backdrop-blur-[2px] hover:border-border transition-colors cursor-default",
                      isHidden && "opacity-45",
                    )}
                  >
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: ind.color }}
                    />
                    {showStatusIndicatorTitles && (
                      <span className="text-foreground/85 font-medium">{title}</span>
                    )}
                    {showStatusIndicatorArgs && args && (
                      <span className="text-muted-foreground/80">{args}</span>
                    )}
                    {showStatusIndicatorValues && formatted && (
                      <span className="font-medium text-foreground/90" style={{ color: ind.color }}>
                        {formatted}
                      </span>
                    )}
                    {onToggleIndicatorVisibility && (
                      <button
                        type="button"
                        onClick={() => onToggleIndicatorVisibility(ind.id)}
                        title={isHidden ? `Show ${ind.label}` : `Hide ${ind.label}`}
                        aria-label={isHidden ? `Show ${ind.label}` : `Hide ${ind.label}`}
                        className="ml-0.5 text-muted-foreground/70 hover:text-foreground transition-colors"
                      >
                        {isHidden ? (
                          <EyeOff className="h-2.5 w-2.5" />
                        ) : (
                          <Eye className="h-2.5 w-2.5" />
                        )}
                      </button>
                    )}
                    {onIndicatorSettings && (
                      <button
                        type="button"
                        onClick={() => onIndicatorSettings(ind.id)}
                        title={`${ind.label} settings`}
                        aria-label={`${ind.label} settings`}
                        className="text-muted-foreground/70 hover:text-foreground transition-colors"
                      >
                        <Settings className="h-2.5 w-2.5" />
                      </button>
                    )}
                    {onRemoveIndicator && (
                      <button
                        type="button"
                        onClick={() => onRemoveIndicator(ind.id)}
                        title={`Remove ${ind.label}`}
                        aria-label={`Remove ${ind.label}`}
                        className="text-muted-foreground/70 hover:text-[#f23645] transition-colors"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TradingView-style Status Line / Indicator Context Menu */}
      {menu && (
        <>
          <div
            className="pointer-events-auto fixed inset-0 z-40"
            onClick={() => setMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu(null);
            }}
          />
          <div
            style={{ left: menu.x, top: menu.y }}
            className="pointer-events-auto fixed z-50 w-56 rounded-lg border border-border bg-card/98 py-1 shadow-2xl backdrop-blur-xl"
          >
            {menu.kind === "indicator" ? (
              <>
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 truncate">
                  {menu.item.label}
                </div>
                {onIndicatorSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      onIndicatorSettings(menu.item.id);
                      setMenu(null);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-foreground hover:bg-secondary"
                  >
                    <Settings className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>Settings…</span>
                  </button>
                )}
                {onToggleIndicatorVisibility && (
                  <button
                    type="button"
                    onClick={() => {
                      onToggleIndicatorVisibility(menu.item.id);
                      setMenu(null);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-foreground hover:bg-secondary"
                  >
                    {menu.item.hidden ? (
                      <Eye className="h-3.5 w-3.5 text-muted-foreground" />
                    ) : (
                      <EyeOff className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                    <span>{menu.item.hidden ? "Show indicator" : "Hide indicator"}</span>
                  </button>
                )}
                <div className="my-1 border-t border-border" />
                <div className="px-3 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">
                  Status Line Display
                </div>
                <CheckRow
                  label="Indicator titles"
                  checked={showStatusIndicatorTitles}
                  onClick={() =>
                    togglePref({ showStatusIndicatorTitles: !showStatusIndicatorTitles })
                  }
                />
                <CheckRow
                  label="Indicator arguments"
                  checked={showStatusIndicatorArgs}
                  onClick={() =>
                    togglePref({ showStatusIndicatorArgs: !showStatusIndicatorArgs })
                  }
                />
                <CheckRow
                  label="Indicator values"
                  checked={showStatusIndicatorValues}
                  onClick={() =>
                    togglePref({ showStatusIndicatorValues: !showStatusIndicatorValues })
                  }
                />
                <CheckRow
                  label="Bar change values"
                  checked={showStatusChange}
                  onClick={() => togglePref({ showStatusChange: !showStatusChange })}
                />
                <CheckRow
                  label="OHLC values"
                  checked={showStatusOhlc}
                  onClick={() => togglePref({ showStatusOhlc: !showStatusOhlc })}
                />
                <CheckRow
                  label="Hide all indicators"
                  checked={hideAllIndicators}
                  onClick={() => togglePref({ hideAllIndicators: !hideAllIndicators })}
                />
                <div className="my-1 border-t border-border" />
                {onRemoveIndicator && (
                  <button
                    type="button"
                    onClick={() => {
                      onRemoveIndicator(menu.item.id);
                      setMenu(null);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-[#f23645] hover:bg-[#f23645]/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Remove {menu.item.label}</span>
                  </button>
                )}
                {onClearIndicators && indicators.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearIndicators();
                      setMenu(null);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-[#f23645] hover:bg-[#f23645]/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Remove all indicators</span>
                  </button>
                )}
              </>
            ) : (
              <>
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                  Status Line
                </div>
                <CheckRow
                  label="Symbol title"
                  checked={showStatusTitle}
                  onClick={() => togglePref({ showStatusTitle: !showStatusTitle })}
                />
                <CheckRow
                  label="Open market status"
                  checked={showOpenMarketStatus}
                  onClick={() => togglePref({ showOpenMarketStatus: !showOpenMarketStatus })}
                />
                <CheckRow
                  label="Chart values"
                  checked={showOhlcLegend && showStatusOhlc}
                  onClick={() =>
                    togglePref({
                      showOhlcLegend: true,
                      showStatusOhlc: !(showOhlcLegend && showStatusOhlc),
                    })
                  }
                />
                <CheckRow
                  label="Bar change values"
                  checked={showOhlcLegend && showStatusChange}
                  onClick={() =>
                    togglePref({
                      showOhlcLegend: true,
                      showStatusChange: !(showOhlcLegend && showStatusChange),
                    })
                  }
                />
                <CheckRow
                  label="Volume"
                  checked={showOhlcLegend && showStatusVolume}
                  onClick={() =>
                    togglePref({
                      showOhlcLegend: true,
                      showStatusVolume: !(showOhlcLegend && showStatusVolume),
                    })
                  }
                />
                <CheckRow
                  label="Last day change values"
                  checked={showLastDayChange}
                  onClick={() => togglePref({ showLastDayChange: !showLastDayChange })}
                />
                <CheckRow
                  label="Bid / Ask / Spread"
                  checked={showStatusBidAsk}
                  onClick={() => togglePref({ showStatusBidAsk: !showStatusBidAsk })}
                />
                <CheckRow
                  label="Countdown in status line"
                  checked={showCountdown}
                  onClick={() => togglePref({ showCountdown: !showCountdown })}
                />
                <div className="my-1 border-t border-border" />
                <CheckRow
                  label="Show Buy/Sell buttons"
                  checked={showBuySellButtons}
                  onClick={() => togglePref({ showBuySellButtons: !showBuySellButtons })}
                />
                <div className="my-1 border-t border-border" />
                <CheckRow
                  label="Indicator titles"
                  checked={showStatusIndicatorTitles}
                  onClick={() =>
                    togglePref({ showStatusIndicatorTitles: !showStatusIndicatorTitles })
                  }
                />
                <CheckRow
                  label="Indicator inputs"
                  checked={showStatusIndicatorArgs}
                  onClick={() =>
                    togglePref({ showStatusIndicatorArgs: !showStatusIndicatorArgs })
                  }
                />
                <CheckRow
                  label="Indicator values"
                  checked={showStatusIndicatorValues}
                  onClick={() =>
                    togglePref({ showStatusIndicatorValues: !showStatusIndicatorValues })
                  }
                />
                <CheckRow
                  label="Background"
                  checked={showStatusBackground}
                  onClick={() => togglePref({ showStatusBackground: !showStatusBackground })}
                />
                {onOpenSettings && (
                  <>
                    <div className="my-1 border-t border-border" />
                    <button
                      type="button"
                      onClick={() => {
                        onOpenSettings();
                        setMenu(null);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-foreground hover:bg-secondary"
                    >
                      <Settings className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>Settings…</span>
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
