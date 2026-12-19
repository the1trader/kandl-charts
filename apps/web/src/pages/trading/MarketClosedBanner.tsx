import { useState, useEffect } from "react";
import { Clock } from "lucide-react";
import type { Symbol } from "../../services/schemas";
import { useTradingStore } from "../../services/store.tsx";
import { HlMarketNotice } from "../../hyperliquid/ui/HlMarketNotice.tsx";
import { isHyperliquidMode } from "../../hyperliquid/ui/mode.ts";
import {
  isMarketOpenNow,
  msUntilNextOpen,
} from "./marketHours.ts";

/**
 * On initial mount the tick store is empty. Wait this long before falling
 * back to schedule-based logic so the first ticks have a chance to arrive.
 */
const STARTUP_HOLDOFF_MS = 10_000;

function formatOpensIn(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  if (days === 0) parts.push(`${minutes}m ${seconds.toString().padStart(2, "0")}s`);
  return parts.join(" ");
}

interface Props {
  symbolInfo: Symbol | undefined;
}

/**
 * Hyperliquid markets trade around the clock, so the schedule-based "market
 * closed" claim below would be wrong for them. In that mode show the
 * informational oracle/liquidity notice instead (never a trading block).
 */
export function MarketClosedBanner({ symbolInfo }: Props) {
  if (isHyperliquidMode()) return <HlMarketNotice category={symbolInfo?.category} />;
  return <ScheduleMarketClosedBanner symbolInfo={symbolInfo} />;
}

function ScheduleMarketClosedBanner({ symbolInfo }: Props) {
  const [now, setNow] = useState(() => new Date());
  const [mountedAt] = useState(() => Date.now());
  const ticks = useTradingStore((s) => s.ticks);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  if (!symbolInfo) return null;

  const category: string = symbolInfo.category ?? "";
  if (category.toUpperCase() === "CRYPTO") return null;

  // `now` ticks once a second; using it (instead of reading the clock during
  // render) keeps the component pure and makes every check below agree on one
  // instant. The open/closed decision itself lives in marketHours.ts, shared
  // with the bar-close countdown so the two can never disagree.
  const nowMs = now.getTime();
  const symbolTick = ticks[symbolInfo.name ?? ""];

  // No tick yet — give the WebSocket connection time to deliver the first tick
  // before falling back to schedule-based logic. Prevents a false "closed"
  // flash on page load and after tab resume.
  if (!symbolTick && nowMs - mountedAt < STARTUP_HOLDOFF_MS) return null;

  if (isMarketOpenNow(symbolInfo, nowMs, symbolTick?.timestamp)) return null;

  const msUntilOpen = msUntilNextOpen(symbolInfo, now);

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-center gap-2 px-3 py-1.5 bg-amber-500/10 border-b border-amber-500/20 text-amber-600 dark:text-amber-400 text-xs font-medium"
    >
      <Clock className="h-3 w-3 shrink-0" />
      <span>
        Market closed
        {msUntilOpen != null && (
          <>
            {" "}
            · Opens in{" "}
            <span className="font-mono tabular-nums">
              {formatOpensIn(msUntilOpen - (new Date().getTime() - now.getTime()))}
            </span>
          </>
        )}
      </span>
    </div>
  );
}
