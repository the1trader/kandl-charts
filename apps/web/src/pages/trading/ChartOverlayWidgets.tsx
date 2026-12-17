import {
  ArrowDownToLine,
  ArrowRight,
  ChevronsLeft,
  ChevronsRight,
  ChevronLeft,
  ChevronRight,
  ArrowUpFromLine,
  ArrowUpDown,
  Bell,
  BellPlus,
  Check,
  ClipboardCopy,
  Minus,
  Plus,
  RotateCcw,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  type ChartPreferences,
  updateChartPreferences,
} from "../../hooks/useChartPreferences.ts";
import { cn } from "../../lib/utils.ts";
import { getTimezoneShortLabel, TRADINGVIEW_TIMEZONES } from "./timezones.ts";

/** TradingView-style bottom-right floating quick scale & jump-to-live bar. */
export function ChartQuickScaleBar({
  prefs,
  onResetView,
  onJumpToLive,
}: {
  prefs: ChartPreferences;
  onResetView: () => void;
  onJumpToLive: () => void;
}) {
  if (prefs.scaleModesVisibility === "never") return null;

  const isLog = prefs.priceScaleMode === "log";
  const isPct = prefs.priceScaleMode === "percentage";
  const isInverted = prefs.priceScaleInverted;

  return (
    <div
      className={cn(
        "absolute bottom-7 right-[86px] z-10 flex items-center gap-0.5 rounded-md border border-border/80 bg-card/85 px-1 py-0.5 text-[10px] font-medium backdrop-blur-sm shadow-sm transition-opacity",
        prefs.scaleModesVisibility === "always"
          ? "opacity-100"
          : "opacity-0 group-hover/chart:opacity-90 hover:!opacity-100",
      )}
    >
      <button
        type="button"
        title="Toggle Logarithmic scale (Alt+L)"
        onClick={() => updateChartPreferences({ priceScaleMode: isLog ? "normal" : "log" })}
        className={cn(
          "px-1.5 py-0.5 rounded transition-colors",
          isLog
            ? "bg-primary text-primary-foreground"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        log
      </button>
      <button
        type="button"
        title="Toggle Percentage scale (Alt+P)"
        onClick={() => updateChartPreferences({ priceScaleMode: isPct ? "normal" : "percentage" })}
        className={cn(
          "px-1.5 py-0.5 rounded transition-colors",
          isPct
            ? "bg-primary text-primary-foreground"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        %
      </button>
      <button
        type="button"
        title="Invert price scale (Alt+I)"
        onClick={() => updateChartPreferences({ priceScaleInverted: !isInverted })}
        className={cn(
          "inline-flex items-center px-1 py-0.5 rounded transition-colors",
          isInverted
            ? "bg-primary text-primary-foreground"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <ArrowUpDown className="h-2.5 w-2.5" />
      </button>
      <button
        type="button"
        title="Reset chart view & Auto-scale (Alt+R)"
        onClick={onResetView}
        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-muted-foreground hover:text-foreground"
      >
        <RotateCcw className="h-2.5 w-2.5" />
        auto
      </button>
      <button
        type="button"
        title="Scroll to latest candle"
        onClick={onJumpToLive}
        className="px-1 py-0.5 rounded text-muted-foreground hover:text-foreground"
      >
        <ArrowRight className="h-3 w-3" />
      </button>
    </div>
  );
}

/**
 * TradingView signature "+" quick-action button along the right price axis.
 * Clicking opens a crisp popover to:
 *  - Add an alert at this exact price
 *  - Draw a horizontal line at this exact price
 *  - Draw an alert-enabled horizontal line in one click
 *  - Place a Limit/Stop order (when trading is enabled)
 *  - Copy price
 */
export function PriceAxisQuickAddButton({
  y,
  price,
  pipDigits,
  symbol,
  tick,
  menuOpen,
  onMenuOpenChange,
  onHoverChange,
  onAddAlert,
  onDrawHorizontalLine,
  onDrawHorizontalAlertLine,
  onQuickOrder,
  onCopyPrice,
}: {
  y: number;
  price: number;
  pipDigits: number;
  symbol: string;
  tick?: { bid: number; ask: number };
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  onHoverChange?: (hovering: boolean) => void;
  onAddAlert: (price: number) => void;
  onDrawHorizontalLine: (price: number) => void;
  onDrawHorizontalAlertLine?: (price: number) => void;
  onQuickOrder?: (side: "BUY" | "SELL", type: "LIMIT" | "STOP", price: number) => void;
  onCopyPrice?: (price: number) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [flipUp, setFlipUp] = useState(false);
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        onMenuOpenChange(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onMenuOpenChange(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen, onMenuOpenChange]);

  useEffect(() => {
    return () => {
      onHoverChange?.(false);
    };
  }, [onHoverChange]);

  const formatted = price.toFixed(pipDigits);
  const buyType: "LIMIT" | "STOP" = tick && price <= tick.ask ? "LIMIT" : "STOP";
  const sellType: "LIMIT" | "STOP" = tick && price >= tick.bid ? "LIMIT" : "STOP";

  const handleToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = !menuOpen;
    if (next) {
      const rect = e.currentTarget.getBoundingClientRect();
      setFlipUp(window.innerHeight - rect.bottom < 220);
    }
    onMenuOpenChange(next);
  };

  const showLockedGuide = hovered || menuOpen;

  return (
    <>
      {/* Keep a rock-solid dashed crosshair guide & price tag visible while hovering
          the "+" button or its menu so LWC's canvas mouseleave never causes flicker. */}
      {showLockedGuide && (
        <>
          <div
            style={{ top: y }}
            className="pointer-events-none absolute left-0 right-[80px] z-20 border-t border-dashed border-[#555c68]/70"
          />
          <div
            style={{ top: Math.max(12, y - 9.5) }}
            className="pointer-events-none absolute right-0 z-20 flex h-[19px] w-[80px] items-center justify-center bg-[#363a45] font-mono text-[11px] font-medium text-white"
          >
            {formatted}
          </div>
        </>
      )}
      <div
        ref={wrapRef}
        style={{ top: Math.max(12, y - 9.5) }}
        className="absolute right-[80px] z-30"
        onMouseEnter={() => {
          setHovered(true);
          onHoverChange?.(true);
        }}
        onMouseLeave={() => {
          setHovered(false);
          onHoverChange?.(false);
        }}
        onMouseMove={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={handleToggle}
          title={`Quick actions at ${formatted}`}
          aria-label={`Quick actions at ${formatted}`}
          aria-expanded={menuOpen}
          className={cn(
            "flex h-[19px] w-[19px] cursor-pointer items-center justify-center rounded-[3px] border shadow-sm transition-colors",
            menuOpen
              ? "border-[#2962ff] bg-[#2962ff] text-white"
              : "border-[#434651] bg-[#2a2e39] text-[#d1d4dc] hover:border-[#5d606b] hover:bg-[#363a45] hover:text-white",
          )}
        >
          <Plus className="h-3 w-3 stroke-[2.25]" />
        </button>

      {menuOpen && (
        <div
          className={cn(
            "absolute right-full mr-1.5 min-w-[260px] rounded-lg border border-border bg-card/98 py-1 shadow-2xl backdrop-blur-xl text-xs",
            flipUp ? "bottom-0" : "top-0",
          )}
        >
          <button
            type="button"
            onClick={() => {
              onAddAlert(price);
              onMenuOpenChange(false);
            }}
            className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-foreground hover:bg-secondary transition-colors"
          >
            <Bell className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span className="flex-1 truncate">
              Add alert on <span className="font-semibold">{symbol}</span> at{" "}
              <span className="font-mono font-semibold">{formatted}</span>
            </span>
            <span className="text-[10px] text-muted-foreground/70">Alt+A</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onDrawHorizontalLine(price);
              onMenuOpenChange(false);
            }}
            className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-foreground hover:bg-secondary transition-colors"
          >
            <Minus className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span className="flex-1 truncate">
              Draw horizontal line at{" "}
              <span className="font-mono font-semibold">{formatted}</span>
            </span>
            <span className="text-[10px] text-muted-foreground/70">Alt+H</span>
          </button>

          {onDrawHorizontalAlertLine && (
            <button
              type="button"
              onClick={() => {
                onDrawHorizontalAlertLine(price);
                onMenuOpenChange(false);
              }}
              className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-foreground hover:bg-secondary transition-colors"
            >
              <BellPlus className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
              <span className="flex-1 truncate">
                Draw alert line at{" "}
                <span className="font-mono font-semibold">{formatted}</span>
              </span>
            </button>
          )}

          {onQuickOrder && tick && (
            <>
              <div className="my-1 border-t border-border" />
              <button
                type="button"
                onClick={() => {
                  onQuickOrder("BUY", buyType, price);
                  onMenuOpenChange(false);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-foreground hover:bg-secondary transition-colors"
              >
                <ArrowUpFromLine className="h-3.5 w-3.5 shrink-0 text-[#089981]" />
                <span className="flex-1 truncate">
                  Buy 1 {symbol} @ <span className="font-mono">{formatted}</span>{" "}
                  {buyType.toLowerCase()}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onQuickOrder("SELL", sellType, price);
                  onMenuOpenChange(false);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-foreground hover:bg-secondary transition-colors"
              >
                <ArrowDownToLine className="h-3.5 w-3.5 shrink-0 text-[#f23645]" />
                <span className="flex-1 truncate">
                  Sell 1 {symbol} @ <span className="font-mono">{formatted}</span>{" "}
                  {sellType.toLowerCase()}
                </span>
              </button>
            </>
          )}

          {onCopyPrice && (
            <>
              <div className="my-1 border-t border-border" />
              <button
                type="button"
                onClick={() => {
                  onCopyPrice(price);
                  onMenuOpenChange(false);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-foreground hover:bg-secondary transition-colors"
              >
                <ClipboardCopy className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="flex-1 truncate">Copy price {formatted}</span>
              </button>
            </>
          )}
        </div>
      )}
      </div>
    </>
  );
}

function isLightHex(hex: string): boolean {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex.trim());
  if (!m) return false;
  const r = parseInt(m[1]!, 16);
  const g = parseInt(m[2]!, 16);
  const b = parseInt(m[3]!, 16);
  // Relative luminance (Rec. 709)
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.62;
}

/** TradingView-style bar countdown pill tucked directly below the live price tag on the right price axis. */
export function PriceAxisCountdownBadge({
  y,
  text,
  color = "#363a45",
}: {
  y: number;
  text: string;
  color?: string;
}) {
  if (!text || !Number.isFinite(y)) return null;
  const bg = color || "#363a45";
  const textColor = isLightHex(bg) ? "#131722" : "#ffffff";
  return (
    <div
      style={{ top: Math.max(12, y + 10), backgroundColor: bg, color: textColor }}
      className="pointer-events-none select-none absolute right-0.5 z-20 min-w-[54px] rounded-sm px-1.5 py-[1px] text-center font-mono text-[10px] font-semibold leading-[14px] shadow-sm"
    >
      {text}
    </div>
  );
}

export type QuickDateRange = "1D" | "5D" | "1M" | "3M" | "6M" | "YTD" | "1Y" | "All";

const DATE_RANGES: readonly QuickDateRange[] = ["1D", "5D", "1M", "3M", "6M", "YTD", "1Y", "All"];

function formatClock(tz: string): string {
  try {
    const opts: Intl.DateTimeFormatOptions = {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
      ...(tz && tz !== "local" ? { timeZone: tz } : {}),
    };
    const time = new Intl.DateTimeFormat("en-GB", opts).format(new Date());
    const label = getTimezoneShortLabel(tz || "local");
    return `${time} ${label}`;
  } catch {
    return new Date().toTimeString().slice(0, 8);
  }
}

/**
 * TradingView navigation buttons (Canvas > Navigation): bottom-center
 * scroll / zoom / jump-to-realtime cluster. Visibility follows
 * navButtonsVisibility: hover (chart hover), always, or never.
 */
export function ChartNavButtons({
  prefs,
  onScrollBars,
  onZoom,
  onJumpToLive,
}: {
  prefs: ChartPreferences;
  onScrollBars: (bars: number) => void;
  onZoom: (factor: number) => void;
  onJumpToLive: () => void;
}) {
  if (prefs.navButtonsVisibility === "never") return null;
  const btn =
    "inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors";
  return (
    <div
      aria-label="Chart navigation"
      className={cn(
        "absolute bottom-7 left-1/2 z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-md border border-border/80 bg-card/85 px-1 py-0.5 shadow-sm backdrop-blur-sm transition-opacity",
        prefs.navButtonsVisibility === "always"
          ? "opacity-100"
          : "opacity-0 group-hover/chart:opacity-90 hover:!opacity-100",
      )}
    >
      <button type="button" title="Scroll left" aria-label="Scroll left" className={btn} onClick={() => onScrollBars(-20)}>
        <ChevronsLeft className="h-3.5 w-3.5" />
      </button>
      <button type="button" title="Scroll left a little" aria-label="Scroll left a little" className={btn} onClick={() => onScrollBars(-5)}>
        <ChevronLeft className="h-3.5 w-3.5" />
      </button>
      <button type="button" title="Zoom out" aria-label="Zoom out" className={btn} onClick={() => onZoom(0.8)}>
        <Minus className="h-3.5 w-3.5" />
      </button>
      <button type="button" title="Zoom in" aria-label="Zoom in" className={btn} onClick={() => onZoom(1.25)}>
        <Plus className="h-3.5 w-3.5" />
      </button>
      <button type="button" title="Scroll right a little" aria-label="Scroll right a little" className={btn} onClick={() => onScrollBars(5)}>
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
      <button type="button" title="Scroll right" aria-label="Scroll right" className={btn} onClick={() => onScrollBars(20)}>
        <ChevronsRight className="h-3.5 w-3.5" />
      </button>
      <button type="button" title="Go to realtime" aria-label="Go to realtime" className={btn} onClick={onJumpToLive}>
        <ArrowRight className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/**
 * TradingView-style sleek bottom-left/center quick date-range strip + clickable
 * live timezone clock.
 */
export function ChartBottomRangeBar({
  prefs,
  onSelectRange,
}: {
  prefs: ChartPreferences;
  onSelectRange: (range: QuickDateRange) => void;
}) {
  const [clock, setClock] = useState(() => formatClock(prefs.timezone || "local"));
  const [tzOpen, setTzOpen] = useState(false);
  const tzRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const update = () => setClock(formatClock(prefs.timezone || "local"));
    update();
    const id = window.setInterval(update, 1_000);
    return () => window.clearInterval(id);
  }, [prefs.timezone]);

  useEffect(() => {
    if (!tzOpen) return;
    const onDown = (e: MouseEvent) => {
      if (tzRef.current && !tzRef.current.contains(e.target as Node)) setTzOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [tzOpen]);

  return (
    <div className="hidden sm:flex items-center justify-between gap-2 px-2.5 h-6 border-t border-border/70 bg-card/90 text-[10px] select-none shrink-0">
      <div className="flex items-center gap-0.5">
        {DATE_RANGES.map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => onSelectRange(r)}
            className="px-1.5 py-0.5 rounded font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
          >
            {r}
          </button>
        ))}
      </div>

      <div ref={tzRef} className="relative">
        <button
          type="button"
          onClick={() => setTzOpen((v) => !v)}
          title="Change chart timezone"
          className="px-1.5 py-0.5 rounded font-mono text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
        >
          {clock}
        </button>
        {tzOpen && (
          <div className="absolute right-0 bottom-full mb-1 z-50 w-56 max-h-[380px] overflow-y-auto rounded-lg border border-border bg-card py-1 shadow-2xl text-xs">
            <div className="sticky top-0 bg-card/95 backdrop-blur-sm px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 border-b border-border/60">
              Timezone
            </div>
            {TRADINGVIEW_TIMEZONES.map((z) => {
              const active = (prefs.timezone || "local") === z.value;
              return (
                <button
                  key={z.value}
                  type="button"
                  onClick={() => {
                    updateChartPreferences({ timezone: z.value });
                    setTzOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-secondary",
                    active && "text-foreground font-medium bg-secondary/60",
                  )}
                >
                  <span className="flex h-3.5 w-3.5 items-center justify-center shrink-0">
                    {active && <Check className="h-3.5 w-3.5 text-foreground" />}
                  </span>
                  <span className="truncate">{z.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
