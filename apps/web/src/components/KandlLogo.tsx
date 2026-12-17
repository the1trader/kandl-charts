import { cn } from "../lib/utils.ts";

/**
 * Kandl mark — a geometric "K" built from candlesticks.
 *
 * The stem is a candle (body + wick through it); the upper arm breaks out
 * into a small bullish candle in brand green (#089981); the lower leg is a
 * plain diagonal. Ink parts use currentColor so the mark adapts to light
 * and dark surfaces; only the breakout candle carries the accent.
 * Source artwork: public/logo-mark.svg (see docs/brand/kandl-logo.md).
 */
export function KandlMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn("h-4 w-4 shrink-0", className)}
    >
      {/* Stem wick (behind the candle body) */}
      <line x1="6" y1="2" x2="6" y2="22" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" opacity="0.55" />
      {/* K arms */}
      <line x1="8" y1="11.5" x2="14.8" y2="5.8" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" />
      <line x1="8.2" y1="12.8" x2="16.5" y2="20.5" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" />
      {/* Stem candle body */}
      <rect x="3.5" y="6" width="5" height="12" rx="1.4" fill="currentColor" />
      {/* Breakout candle at the tip of the upper arm */}
      <line x1="18.3" y1="1.6" x2="18.3" y2="9.6" stroke="#089981" strokeWidth="1.5" strokeLinecap="round" />
      <rect x="16.3" y="3.4" width="4" height="4.8" rx="1" fill="#089981" />
    </svg>
  );
}

/** Subtle Kandl brand badge rendered on the bottom-left of the chart canvas. */
export function KandlCanvasBadge({ isDark }: { isDark: boolean }) {
  return (
    <div
      className={cn(
        "pointer-events-none select-none inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[10px] font-bold tracking-[0.14em] uppercase backdrop-blur-[2px]",
        isDark
          ? "bg-[#131722]/75 text-white/65 border border-white/10"
          : "bg-white/80 text-slate-800/70 border border-slate-900/10",
      )}
    >
      <KandlMark className="h-3.5 w-3.5" />
      <span>Kandl</span>
    </div>
  );
}
