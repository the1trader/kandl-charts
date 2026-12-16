import { ArrowRight, Plus, RotateCcw } from "lucide-react";
import {
  type ChartPreferences,
  updateChartPreferences,
} from "../../hooks/useChartPreferences.ts";
import { cn } from "../../lib/utils.ts";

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
  const isLog = prefs.priceScaleMode === "log";
  const isPct = prefs.priceScaleMode === "percentage";

  return (
    <div className="absolute bottom-7 right-[86px] z-10 flex items-center gap-0.5 rounded-md border border-border/80 bg-card/85 px-1 py-0.5 text-[10px] font-medium backdrop-blur-sm shadow-sm opacity-75 hover:opacity-100 transition-opacity">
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
        Log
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
        title="Reset chart view & Auto-scale (Alt+R)"
        onClick={onResetView}
        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-muted-foreground hover:text-foreground"
      >
        <RotateCcw className="h-2.5 w-2.5" />
        Auto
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

/** TradingView signature "+" quick-alert button tracking the cursor along the right price axis. */
export function PriceAxisQuickAddButton({
  y,
  price,
  pipDigits,
  onClick,
}: {
  y: number;
  price: number;
  pipDigits: number;
  onClick: (price: number) => void;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick(price);
      }}
      title={`Add alert at ${price.toFixed(pipDigits)}`}
      style={{ top: Math.max(16, y - 10) }}
      className="absolute right-[74px] z-20 flex h-5 w-5 items-center justify-center rounded bg-[#2962ff] text-white shadow-md hover:bg-[#1e53e5] transition-colors"
    >
      <Plus className="h-3 w-3" />
    </button>
  );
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
  return (
    <div
      style={{ top: Math.max(12, y + 10), backgroundColor: color || "#363a45" }}
      className="pointer-events-none select-none absolute right-0.5 z-20 min-w-[54px] rounded-sm px-1.5 py-[1px] text-center font-mono text-[10px] font-semibold leading-[14px] text-white shadow-sm"
    >
      {text}
    </div>
  );
}
