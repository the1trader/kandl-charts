import { cn } from "../lib/utils.ts";

/** Geometric candlestick mark for Kandl — used in the toolbar and chart canvas badge. */
export function KandlMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn("h-4 w-4 shrink-0", className)}
    >
      {/* Left bearish candle */}
      <line x1="6.5" y1="4" x2="6.5" y2="20" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.65" />
      <rect x="4.5" y="8" width="4" height="7.5" rx="1" fill="currentColor" opacity="0.7" />
      {/* Center tall bullish candle */}
      <line x1="12.5" y1="2.5" x2="12.5" y2="21.5" stroke="#089981" strokeWidth="1.8" strokeLinecap="round" />
      <rect x="10.2" y="5.5" width="4.6" height="11" rx="1.1" fill="#089981" />
      {/* Right breakout candle */}
      <line x1="18.5" y1="4.5" x2="18.5" y2="17" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.85" />
      <rect x="16.5" y="6.5" width="4" height="6.5" rx="1" fill="currentColor" />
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
