import { Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../../lib/utils.ts";
import { formatColorWithAlpha, parseColorWithAlpha } from "./colorAlpha.ts";

/** TradingView 10×7 curated color grid (grayscale + 6 vivid-to-pastel tint rows). */
const TV_PALETTE_ROWS: ReadonlyArray<ReadonlyArray<string>> = [
  ["#ffffff", "#e0e3eb", "#b2b5be", "#9598a1", "#787b86", "#5d606b", "#434651", "#2a2e39", "#131722", "#000000"],
  ["#f23645", "#ff9800", "#ffeb3b", "#4caf50", "#089981", "#00bcd4", "#2962ff", "#673ab7", "#9c27b0", "#e91e63"],
  ["#fccbcd", "#ffe0b2", "#fff9c4", "#c8e6c9", "#ace5dc", "#b2ebf2", "#bbd9fb", "#d1c4e9", "#e1bee7", "#f8bbd0"],
  ["#faa1a4", "#ffcc80", "#fff59d", "#a5d6a7", "#70ccbd", "#80deea", "#90bff9", "#b39ddb", "#ce93d8", "#f48fb1"],
  ["#f77c80", "#ffb74d", "#fff176", "#81c784", "#42bda8", "#4dd0e1", "#5b9cf6", "#9575cd", "#ba68c8", "#f06292"],
  ["#f7525f", "#ffa726", "#ffee58", "#66bb6a", "#22ab94", "#26c6da", "#3179f5", "#7e57c2", "#ab47bc", "#ec407a"],
  ["#b22833", "#f57c00", "#fbc02d", "#388e3c", "#056656", "#0097a7", "#1848cc", "#512da8", "#7b1fa2", "#c2185b"],
];

const CUSTOM_COLORS_KEY = "kandl_tv_custom_colors_v1";

function loadCustomColors(): string[] {
  try {
    const raw = localStorage.getItem(CUSTOM_COLORS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string").slice(0, 7) : [];
  } catch {
    return [];
  }
}

function saveCustomColor(hex: string): string[] {
  const prev = loadCustomColors().filter((c) => c.toLowerCase() !== hex.toLowerCase());
  const next = [hex, ...prev].slice(0, 7);
  try {
    localStorage.setItem(CUSTOM_COLORS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

const CHECKERBOARD_BG =
  "repeating-conic-gradient(rgba(255,255,255,0.18) 0% 25%, rgba(255,255,255,0.04) 0% 50%) 0 0 / 8px 8px";

/**
 * TradingView-authentic 10×7 color palette popover with recent custom colors,
 * "+" button for custom OS color wheel, and TradingView gradient Opacity slider
 * available on EVERY color picker.
 * Renders via portal when `anchorRect` is given so it never clips inside scroll containers.
 */
export function TvColorPalettePopover({
  color,
  opacity,
  anchorRect,
  onColorChange,
  onOpacityChange,
  onClose,
}: {
  color: string;
  opacity?: number;
  anchorRect?: DOMRect | null;
  onColorChange: (c: string) => void;
  onOpacityChange?: (op: number) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [customColors, setCustomColors] = useState<string[]>(() => loadCustomColors());

  const parsed = useMemo(() => parseColorWithAlpha(color), [color]);
  const hasExternalOpacity = onOpacityChange !== undefined && opacity !== undefined;
  const effectiveOpacity = hasExternalOpacity
    ? Math.min(100, Math.max(0, Math.round(opacity)))
    : parsed.opacity;

  const portalPos = useMemo(() => {
    if (!anchorRect || typeof window === "undefined") return null;
    const popW = 246;
    const popH = 278;
    const left = Math.max(8, Math.min(anchorRect.left, window.innerWidth - popW - 8));
    const spaceBelow = window.innerHeight - anchorRect.bottom;
    const top =
      spaceBelow >= popH + 8
        ? anchorRect.bottom + 6
        : Math.max(8, anchorRect.top - popH - 6);
    return { left, top };
  }, [anchorRect]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const currentHexLower = parsed.hex.toLowerCase();

  const applySwatchHex = (hex: string) => {
    if (hasExternalOpacity) {
      onColorChange(hex);
    } else {
      onColorChange(formatColorWithAlpha(hex, effectiveOpacity));
    }
  };

  const handleCustomPick = (hex: string) => {
    setCustomColors(saveCustomColor(hex));
    applySwatchHex(hex);
  };

  const handleOpacityInput = (nextPct: number) => {
    const clamped = Math.min(100, Math.max(0, Math.round(nextPct)));
    if (hasExternalOpacity) {
      onOpacityChange!(clamped);
    } else {
      onColorChange(formatColorWithAlpha(parsed.hex, clamped));
    }
  };

  const gradientBg = `linear-gradient(to right, rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, 0), rgb(${parsed.r}, ${parsed.g}, ${parsed.b}))`;

  const content = (
    <div
      ref={ref}
      style={
        portalPos
          ? { position: "fixed", left: portalPos.left, top: portalPos.top, zIndex: 9999 }
          : { zIndex: 9999 }
      }
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "w-[246px] rounded-xl border border-border bg-card p-3 shadow-2xl select-none",
        !portalPos && "absolute left-0 top-full mt-1.5",
      )}
    >
      <div className="space-y-1">
        {TV_PALETTE_ROWS.map((row, rIdx) => (
          <div key={rIdx} className={cn("grid grid-cols-10 gap-1", rIdx === 1 && "pb-1")}>
            {row.map((hex) => {
              const selected = currentHexLower === hex.toLowerCase();
              return (
                <button
                  key={hex}
                  type="button"
                  title={hex}
                  onClick={() => applySwatchHex(hex)}
                  className={cn(
                    "h-[18px] w-[18px] rounded-[3px] border transition-transform hover:scale-110",
                    selected ? "border-white ring-2 ring-primary" : "border-white/10",
                  )}
                  style={{ backgroundColor: hex }}
                />
              );
            })}
          </div>
        ))}
      </div>

      {/* Custom colors row + "+" wheel trigger */}
      <div className="mt-2.5 flex items-center gap-1.5 border-t border-border/70 pt-2">
        {customColors.map((hex) => (
          <button
            key={hex}
            type="button"
            title={hex}
            onClick={() => applySwatchHex(hex)}
            className={cn(
              "h-5 w-5 rounded-[3px] border transition-transform hover:scale-110",
              currentHexLower === hex.toLowerCase()
                ? "border-white ring-1 ring-primary"
                : "border-white/15",
            )}
            style={{ backgroundColor: hex }}
          />
        ))}
        <label
          title="Custom color picker"
          className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-[3px] border border-border text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <Plus className="h-3 w-3" />
          <input
            type="color"
            value={parsed.hex}
            onChange={(e) => handleCustomPick(e.target.value)}
            className="sr-only"
          />
        </label>
        <span className="ml-auto font-mono text-[10px] uppercase text-muted-foreground">
          {parsed.hex}
        </span>
      </div>

      {/* TradingView-style Opacity gradient slider on EVERY color picker */}
      <div className="mt-2.5 border-t border-border/70 pt-2">
        <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">Opacity</div>
        <div className="flex items-center gap-2">
          <div className="relative flex h-4 flex-1 items-center">
            <div
              className="pointer-events-none h-2 w-full overflow-hidden rounded-full border border-white/15"
              style={{ background: CHECKERBOARD_BG }}
            >
              <div className="h-full w-full" style={{ background: gradientBg }} />
            </div>
            <div
              style={{
                left: `calc(${effectiveOpacity}% - 6px)`,
                backgroundColor: `rgb(${parsed.r}, ${parsed.g}, ${parsed.b})`,
              }}
              className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-white shadow"
            />
            <input
              type="range"
              aria-label="Opacity"
              min={0}
              max={100}
              value={effectiveOpacity}
              onChange={(e) => handleOpacityInput(Number(e.target.value))}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </div>
          <div className="flex h-6 w-[46px] shrink-0 items-center justify-center rounded border border-border/90 bg-background/80 font-mono text-[11px] tabular-nums text-foreground">
            {effectiveOpacity}%
          </div>
        </div>
      </div>
    </div>
  );

  if (anchorRect && typeof document !== "undefined") {
    const portalTarget = document.querySelector(".opencharts") ?? document.body;
    return createPortal(content, portalTarget);
  }
  return content;
}
