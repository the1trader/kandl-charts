import { ChevronDown, Star } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/utils.ts";
import {
  CATALOGUE_INTERVALS,
  INTERVAL_CATALOGUE,
  MAX_FAVORITE_INTERVALS,
  customInterval,
  customIntervalError,
  intervalLabel,
  intervalLongLabel,
  maxVisibleFavorites,
  sortIntervals,
  toolbarIntervals,
  visibleToolbarSlots,
  type IntervalUnit,
  type Timeframe,
} from "./intervals.ts";
import {
  toggleFavoriteInterval,
  useFavoriteIntervals,
} from "./timeframeFavorites.ts";

export interface TimeframeSelectorProps {
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  /** Locked (session replay forces 1m). */
  disabled?: boolean;
  /** Overrides for tests / standalone panels; default = synced store. */
  favorites?: readonly string[];
  onToggleFavorite?: (tf: Timeframe) => void;
}

const CUSTOM_UNITS: Array<{ unit: IntervalUnit; label: string }> = [
  { unit: "m", label: "Minutes" },
  { unit: "h", label: "Hours" },
  { unit: "d", label: "Days" },
  { unit: "w", label: "Weeks" },
  { unit: "M", label: "Months" },
];

/**
 * Toolbar interval selector, TradingView-style: favorite intervals in
 * the bar (defaults 1m 5m 15m 1h 4h D W, capped at
 * MAX_FAVORITE_INTERVALS), a chevron opening the full grouped picker
 * with star toggles + custom interval entry, and the active interval
 * shown as a temporary highlighted slot when it is not a favorite.
 * Narrow widths collapse overflow favorites into the chevron picker
 * (active always stays inline) so the bar never crushes its neighbours.
 * Quiet chrome: text buttons, no pills.
 */
export function TimeframeSelector({
  timeframe,
  onTimeframeChange,
  disabled = false,
  favorites: favoritesProp,
  onToggleFavorite,
}: TimeframeSelectorProps) {
  const storedFavorites = useFavoriteIntervals();
  const favorites = favoritesProp ?? storedFavorites;
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === "undefined" ? 1280 : window.innerWidth,
  );
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggleFavorite = (tf: Timeframe) => {
    if (onToggleFavorite) onToggleFavorite(tf);
    else toggleFavoriteInterval(tf);
  };

  const select = (tf: Timeframe) => {
    onTimeframeChange(tf);
    setOpen(false);
  };

  const slots = visibleToolbarSlots(
    toolbarIntervals(favorites, timeframe),
    maxVisibleFavorites(viewportWidth),
  );

  return (
    <div ref={rootRef} className="relative flex min-w-0 shrink items-center">
      {/* Favorites row — horizontally scrollable on narrow screens */}
      <div
        className="flex min-w-0 items-center gap-0 overflow-x-auto no-scrollbar"
        role="group"
        aria-label="Favorite intervals"
      >
        {slots.map(({ tf, isFavorite, isActive }) => (
          <button
            key={tf}
            type="button"
            onClick={() => onTimeframeChange(tf)}
            disabled={disabled}
            aria-pressed={isActive}
            title={
              disabled
                ? "Timeframe is fixed to 1m during replay"
                : isFavorite
                  ? `Switch to ${intervalLongLabel(tf)}`
                  : `${intervalLongLabel(tf)} (not a favorite)`
            }
            className={cn(
              "min-h-7 shrink-0 rounded px-1.5 py-0.5 text-[13px] leading-none transition-colors",
              isActive
                ? "bg-secondary font-medium text-foreground"
                : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
              disabled && "cursor-default opacity-40",
            )}
          >
            {intervalLabel(tf)}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="All intervals"
        title="All intervals"
        className={cn(
          "min-h-7 shrink-0 rounded px-0.5 py-0.5 text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground",
          open && "bg-secondary text-foreground",
          disabled && "cursor-default opacity-40",
        )}
      >
        <ChevronDown className="h-3.5 w-3.5" />
      </button>

      {open && !disabled && (
        <>
          {/* Mobile sheet backdrop */}
          <div
            className="fixed inset-0 z-40 bg-black/50 md:hidden"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label="Change interval"
            className="fixed inset-x-2 top-[calc(2.75rem+env(safe-area-inset-top)+0.25rem)] z-50 max-h-[75dvh] overflow-y-auto rounded-lg border border-border bg-card py-1 shadow-2xl md:absolute md:inset-x-auto md:left-0 md:top-full md:mt-1 md:max-h-[70dvh] md:w-44"
          >
            <IntervalPickerBody
              timeframe={timeframe}
              favorites={favorites}
              onSelect={select}
              onToggleFavorite={toggleFavorite}
            />
          </div>
        </>
      )}
    </div>
  );
}

export function IntervalPickerBody({
  timeframe,
  favorites,
  onSelect,
  onToggleFavorite,
}: {
  timeframe: Timeframe;
  favorites: readonly string[];
  onSelect: (tf: Timeframe) => void;
  onToggleFavorite: (tf: Timeframe) => void;
}) {
  const [customCount, setCustomCount] = useState("");
  const [customUnit, setCustomUnit] = useState<IntervalUnit>("h");
  const [customTouched, setCustomTouched] = useState(false);

  const favoriteSet = new Set(favorites);
  const atCap = favorites.length >= MAX_FAVORITE_INTERVALS;
  const customValue = customCount.trim() === "" ? NaN : Number(customCount);
  const customError = customTouched ? customIntervalError(customValue, customUnit) : null;
  const customId = customInterval(customValue, customUnit);

  // Non-catalogue intervals the user favorited (or is viewing) still
  // need a row so they can be un-starred / re-selected.
  const extra = sortIntervals(
    [...favorites, timeframe].filter((tf) => !CATALOGUE_INTERVALS.includes(tf)),
  );
  const groups =
    extra.length > 0
      ? [...INTERVAL_CATALOGUE, { id: "custom", label: "Custom", intervals: extra }]
      : INTERVAL_CATALOGUE;

  const applyCustom = () => {
    setCustomTouched(true);
    if (!customId) return;
    // At the favorites cap the interval still opens (temporary slot);
    // it just is not starred until a slot frees up.
    if (!favoriteSet.has(customId) && !atCap) onToggleFavorite(customId);
    onSelect(customId);
  };

  return (
    <div>
      {groups.map((group) => (
        <div key={group.id}>
          <div className="px-3 pb-0.5 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            {group.label}
          </div>
          {group.intervals.map((tf) => {
            const isFavorite = favoriteSet.has(tf);
            const isActive = tf === timeframe;
            const isLastFavorite = isFavorite && favorites.length <= 1;
            const starDisabled = isLastFavorite || (!isFavorite && atCap);
            return (
              <div
                key={tf}
                className={cn(
                  "flex items-center pr-1.5 hover:bg-secondary/60",
                  isActive && "bg-secondary",
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelect(tf)}
                  aria-pressed={isActive}
                  aria-label={intervalLongLabel(tf)}
                  title={intervalLongLabel(tf)}
                  className={cn(
                    "flex flex-1 items-baseline px-3 py-1.5 text-left text-[13px]",
                    isActive ? "font-medium text-foreground" : "text-foreground/85",
                  )}
                >
                  {intervalLabel(tf)}
                </button>
                <button
                  type="button"
                  onClick={() => onToggleFavorite(tf)}
                  disabled={starDisabled}
                  aria-pressed={isFavorite}
                  aria-label={
                    isFavorite
                      ? `Remove ${intervalLabel(tf)} from favorites`
                      : `Add ${intervalLabel(tf)} to favorites`
                  }
                  title={
                    isLastFavorite
                      ? "Keep at least one favorite interval"
                      : !isFavorite && atCap
                        ? `Max ${MAX_FAVORITE_INTERVALS} favorites — remove one to add another`
                        : isFavorite
                          ? "Remove from favorites"
                          : "Add to favorites"
                  }
                  className={cn(
                    "rounded p-1 transition-colors",
                    isFavorite
                      ? "text-amber-400 hover:text-amber-300"
                      : "text-muted-foreground/50 hover:text-foreground",
                    starDisabled && "cursor-default opacity-40",
                  )}
                >
                  <Star className={cn("h-3.5 w-3.5", isFavorite && "fill-current")} />
                </button>
              </div>
            );
          })}
        </div>
      ))}

      {atCap && (
        <div className="mt-1.5 border-t border-border px-3 pt-2 text-xs text-muted-foreground">
          Max {MAX_FAVORITE_INTERVALS} favorites — remove one to add another.
        </div>
      )}
      <div className="mt-1.5 border-t border-border px-3 py-2.5">
        <div className="pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Custom interval
        </div>
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            inputMode="numeric"
            min={1}
            value={customCount}
            onChange={(e) => {
              setCustomCount(e.target.value);
              setCustomTouched(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") applyCustom();
            }}
            placeholder="2"
            aria-label="Custom interval amount"
            aria-invalid={customError != null}
            className={cn(
              "w-16 rounded-md border bg-background px-2 py-1.5 text-[13px] outline-none",
              customError ? "border-destructive" : "border-border focus:border-primary/60",
            )}
          />
          <select
            value={customUnit}
            onChange={(e) => {
              setCustomUnit(e.target.value as IntervalUnit);
              setCustomTouched(true);
            }}
            aria-label="Custom interval unit"
            className="flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-[13px] outline-none"
          >
            {CUSTOM_UNITS.map(({ unit, label }) => (
              <option key={unit} value={unit}>
                {label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={applyCustom}
            className="rounded-md bg-secondary px-2.5 py-1.5 text-[13px] font-medium text-foreground transition-colors hover:bg-secondary/70"
          >
            Add
          </button>
        </div>
        {customError ? (
          <div role="alert" className="pt-1.5 text-xs text-destructive">
            {customError}
          </div>
        ) : (
          <div className="pt-1.5 text-xs text-muted-foreground">
            {atCap
              ? "Switches to it (favorites are full)."
              : "Adds to favorites and switches to it."}
          </div>
        )}
      </div>
    </div>
  );
}
