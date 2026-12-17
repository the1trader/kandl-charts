import { Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../../lib/utils.ts";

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

/**
 * TradingView-authentic 10×7 color palette popover with recent custom colors,
 * "+" button for custom OS color wheel, and optional opacity slider.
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

  const portalPos = useMemo(() => {
    if (!anchorRect || typeof window === "undefined") return null;
    const popW = 242;
    const popH = opacity !== undefined ? 268 : 226;
    const left = Math.max(8, Math.min(anchorRect.left, window.innerWidth - popW - 8));
    const spaceBelow = window.innerHeight - anchorRect.bottom;
    const top =
      spaceBelow >= popH + 8
        ? anchorRect.bottom + 6
        : Math.max(8, anchorRect.top - popH - 6);
    return { left, top };
  }, [anchorRect, opacity]);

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

  const currentLower = (color || "").toLowerCase();

  const handleCustomPick = (hex: string) => {
    setCustomColors(saveCustomColor(hex));
    onColorChange(hex);
  };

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
        "w-[242px] rounded-xl border border-border bg-card p-3 shadow-2xl select-none",
        !portalPos && "absolute left-0 top-full mt-1.5",
      )}
    >
      <div className="space-y-1">
        {TV_PALETTE_ROWS.map((row, rIdx) => (
          <div key={rIdx} className={cn("grid grid-cols-10 gap-1", rIdx === 1 && "pb-1")}>
            {row.map((hex) => {
              const selected = currentLower === hex.toLowerCase();
              return (
                <button
                  key={hex}
                  type="button"
                  title={hex}
                  onClick={() => onColorChange(hex)}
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
            onClick={() => onColorChange(hex)}
            className={cn(
              "h-5 w-5 rounded-[3px] border transition-transform hover:scale-110",
              currentLower === hex.toLowerCase()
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
            value={color.startsWith("#") && color.length === 7 ? color : "#2962ff"}
            onChange={(e) => handleCustomPick(e.target.value)}
            className="sr-only"
          />
        </label>
        <span className="ml-auto font-mono text-[10px] uppercase text-muted-foreground">
          {color || "default"}
        </span>
      </div>

      {onOpacityChange && opacity !== undefined && (
        <div className="mt-2.5 border-t border-border/70 pt-2">
          <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>Opacity</span>
            <span className="font-mono text-foreground">{Math.round(opacity)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(opacity)}
            onChange={(e) => onOpacityChange(Number(e.target.value))}
            className="h-1.5 w-full cursor-pointer accent-foreground"
          />
        </div>
      )}
    </div>
  );

  if (anchorRect && typeof document !== "undefined") {
    const portalTarget = document.querySelector(".opencharts") ?? document.body;
    return createPortal(content, portalTarget);
  }
  return content;
}
