import { Clock, Eye, EyeOff, X } from "lucide-react";
import { cn } from "../../lib/utils.ts";
import { formatSpreadPips } from "./utils.ts";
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
  value?: string | number | null;
  color: string;
  hidden?: boolean;
}

export interface ChartStatusLineProps {
  selectedSymbol: string;
  timeframe: Timeframe;
  legend: StatusOhlcvData | null;
  countdown: string;
  tick?: StatusTickData;
  pipDigits: number;
  /** Master switch for OHLC/change/volume legend readouts. */
  showOhlcLegend: boolean;
  showStatusOhlc?: boolean;
  showStatusChange?: boolean;
  showStatusVolume?: boolean;
  showStatusBidAsk?: boolean;
  showStatusIndicators?: boolean;
  showCountdown: boolean;
  indicators?: readonly StatusIndicatorItem[];
  onToggleIndicatorVisibility?: (id: string) => void;
  onRemoveIndicator?: (id: string) => void;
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
      <span className="text-foreground/50">{spread} pips</span>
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

function IndicatorValuesRow({
  indicators,
  pipDigits,
  onToggleVisibility,
  onRemove,
}: {
  indicators: readonly StatusIndicatorItem[];
  pipDigits: number;
  onToggleVisibility?: (id: string) => void;
  onRemove?: (id: string) => void;
}) {
  if (indicators.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
      {indicators.map((ind) => {
        const formatted = formatIndicatorValue(ind.value, pipDigits);
        return (
          <div
            key={ind.id}
            className={cn(
              "pointer-events-auto inline-flex items-center gap-1 rounded bg-background/70 px-1.5 py-0.5 border border-border/40 backdrop-blur-[2px]",
              ind.hidden && "opacity-45",
            )}
          >
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: ind.color }}
            />
            <span className="text-muted-foreground">{ind.label}</span>
            {formatted && (
              <span className="font-medium text-foreground/90" style={{ color: ind.color }}>
                {formatted}
              </span>
            )}
            {onToggleVisibility && (
              <button
                type="button"
                onClick={() => onToggleVisibility(ind.id)}
                title={ind.hidden ? `Show ${ind.label}` : `Hide ${ind.label}`}
                aria-label={ind.hidden ? `Show ${ind.label}` : `Hide ${ind.label}`}
                className="ml-0.5 text-muted-foreground/70 hover:text-foreground transition-colors"
              >
                {ind.hidden ? <EyeOff className="h-2.5 w-2.5" /> : <Eye className="h-2.5 w-2.5" />}
              </button>
            )}
            {onRemove && (
              <button
                type="button"
                onClick={() => onRemove(ind.id)}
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
  );
}

/**
 * Granular TradingView-style top-left chart status line:
 * Symbol, timeframe, OHLC, % change, volume, countdown, bid/ask/spread, and live indicator values.
 */
export function ChartStatusLine({
  selectedSymbol,
  timeframe,
  legend,
  countdown,
  tick,
  pipDigits,
  showOhlcLegend,
  showStatusOhlc = true,
  showStatusChange = true,
  showStatusVolume = true,
  showStatusBidAsk = true,
  showStatusIndicators = true,
  showCountdown,
  indicators = [],
  onToggleIndicatorVisibility,
  onRemoveIndicator,
}: ChartStatusLineProps) {
  return (
    <div className="absolute top-2 left-3 z-10 pointer-events-none select-none max-w-[calc(100%-5rem)]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono leading-none mb-1">
        <span className="text-foreground font-bold text-[13px] tracking-tight">
          {selectedSymbol}
        </span>
        <span className="text-muted-foreground font-medium">{timeframe}</span>
        {legend && showOhlcLegend && (
          <OhlcvValuesRow
            legend={legend}
            pipDigits={pipDigits}
            showOhlc={showStatusOhlc}
            showChange={showStatusChange}
            showVolume={showStatusVolume}
          />
        )}
        {countdown && showCountdown && (
          <span className="text-muted-foreground/60 flex items-center gap-0.5">
            <Clock className="h-2.5 w-2.5 opacity-50" />
            {countdown}
          </span>
        )}
      </div>

      {tick && showStatusBidAsk && (
        <BidAskRow tick={tick} pipDigits={pipDigits} symbol={selectedSymbol} />
      )}

      {showStatusIndicators && indicators.length > 0 && (
        <IndicatorValuesRow
          indicators={indicators}
          pipDigits={pipDigits}
          onToggleVisibility={onToggleIndicatorVisibility}
          onRemove={onRemoveIndicator}
        />
      )}
    </div>
  );
}
