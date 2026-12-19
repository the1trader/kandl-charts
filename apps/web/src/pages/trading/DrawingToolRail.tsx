import {
  ArrowRight,
  ChevronRight,
  Circle,
  Equal,
  Eye,
  EyeOff,
  GripVertical,
  Layers,
  Layers3,
  ListTree,
  Lock,
  LockOpen,
  Magnet,
  MousePointer2,
  PanelLeftClose,
  PenTool,
  Repeat,
  Ruler,
  Square,
  Star,
  Trash2,
  Triangle,
  Type,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { cn } from "../../lib/utils.ts";
import type { DrawingTool, MagnetMode } from "./constants.ts";
import { LongPositionIcon, ShortPositionIcon } from "./PositionToolIcons.tsx";

type ToolIcon = ComponentType<{ className?: string }>;

/** TradingView-authentic Trend Line icon: straight diagonal line with two hollow circular endpoints. */
function TvTrendLineIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="5.5" cy="18.5" r="2.25" />
      <circle cx="18.5" cy="5.5" r="2.25" />
      <line x1="7.1" y1="16.9" x2="16.9" y2="7.1" />
    </svg>
  );
}

/** TradingView-authentic Ray icon: bottom-left anchor circle + diagonal ray extending up-right. */
function TvRayIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="6.5" cy="17.5" r="2.25" />
      <line x1="8.1" y1="15.9" x2="20" y2="4" />
    </svg>
  );
}

/** TradingView-authentic Extended Line icon: full diagonal line with two inner anchor circles. */
function TvExtendedLineIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <line x1="3" y1="21" x2="7.4" y2="16.6" />
      <circle cx="9" cy="15" r="2" />
      <line x1="10.4" y1="13.6" x2="13.6" y2="10.4" />
      <circle cx="15" cy="9" r="2" />
      <line x1="16.4" y1="7.6" x2="21" y2="3" />
    </svg>
  );
}

/** TradingView-authentic Horizontal Line icon: crisp horizontal line with center anchor circle. */
function TvHorzLineIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <line x1="3" y1="12" x2="9.75" y2="12" />
      <circle cx="12" cy="12" r="2.25" />
      <line x1="14.25" y1="12" x2="21" y2="12" />
    </svg>
  );
}

/** TradingView Horizontal Ray icon: anchor circle with line extending right only. */
function TvHorzRayIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="5.5" cy="12" r="2.25" />
      <line x1="7.75" y1="12" x2="21" y2="12" />
    </svg>
  );
}

/** TradingView Path icon: polyline through three anchor circles. */
function TvPathIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="4.5" cy="18.5" r="2" />
      <circle cx="12" cy="6.5" r="2" />
      <circle cx="19.5" cy="15.5" r="2" />
      <line x1="6" y1="16.9" x2="10.7" y2="8.3" />
      <line x1="13.7" y1="7.9" x2="17.9" y2="13.9" />
    </svg>
  );
}

/** TradingView-authentic Vertical Line icon: crisp vertical line with center anchor circle. */
function TvVertLineIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <line x1="12" y1="3" x2="12" y2="9.75" />
      <circle cx="12" cy="12" r="2.25" />
      <line x1="12" y1="14.25" x2="12" y2="21" />
    </svg>
  );
}

export interface DrawingToolMeta {
  tool: DrawingTool;
  icon: ToolIcon;
  label: string;
  shortcut?: string;
  /** Optional TradingView-style uppercase divider header rendered above this tool. */
  section?: string;
}

interface ToolGroup {
  id: string;
  icon: ToolIcon;
  label: string;
  tools: DrawingToolMeta[];
}

/**
 * TradingView layout. The rail is docked flush to the LEFT edge of the chart,
 * vertically centred, with flyouts opening to the right on hover. Group order
 * mirrors TradingView's own rail: cursor → trend lines → fibonacci → geometric
 * shapes → annotation → prediction & measurement, then a utility row.
 */
const DRAWING_TOOL_GROUPS: ToolGroup[] = [
  {
    id: "lines",
    icon: TvTrendLineIcon,
    label: "Trend Line Tools",
    tools: [
      {
        tool: "trendline",
        icon: TvTrendLineIcon,
        label: "Trend Line",
        shortcut: "Alt+T",
        section: "Lines",
      },
      { tool: "ray", icon: TvRayIcon, label: "Ray" },
      { tool: "extended", icon: TvExtendedLineIcon, label: "Extended Line" },
      { tool: "horizontal", icon: TvHorzLineIcon, label: "Horizontal Line", shortcut: "Alt+H" },
      { tool: "horizontal-ray", icon: TvHorzRayIcon, label: "Horizontal Ray", shortcut: "Alt+J" },
      { tool: "path", icon: TvPathIcon, label: "Path" },
      { tool: "vertical", icon: TvVertLineIcon, label: "Vertical Line", shortcut: "Alt+V" },
      { tool: "info-line", icon: TvTrendLineIcon, label: "Info Line" },
      { tool: "trend-angle", icon: TvTrendLineIcon, label: "Trend Angle" },
      { tool: "cross-line", icon: TvHorzLineIcon, label: "Cross Line" },
      { tool: "channel", icon: Equal, label: "Parallel Channel", section: "Channels" },
      { tool: "flat-channel", icon: Equal, label: "Flat Top/Bottom" },
    ],
  },
  {
    id: "fib",
    icon: Layers,
    label: "Fibonacci Tools",
    tools: [
      { tool: "fibonacci", icon: Layers, label: "Fib Retracement", shortcut: "Alt+F" },
      { tool: "fibextension", icon: Layers3, label: "Fib Extension" },
      { tool: "pitchfork", icon: Layers3, label: "Pitchfork" },
    ],
  },
  {
    id: "shapes",
    icon: Square,
    label: "Geometric Shapes",
    tools: [
      { tool: "rectangle", icon: Square, label: "Rectangle", shortcut: "Alt+Shift+R" },
      { tool: "ellipse", icon: Circle, label: "Ellipse" },
      { tool: "triangle", icon: Triangle, label: "Triangle" },
      { tool: "arrow", icon: ArrowRight, label: "Arrow" },
      { tool: "brush", icon: PenTool, label: "Brush", shortcut: "Alt+B" },
      { tool: "arc", icon: Circle, label: "Arc" },
      { tool: "highlighter", icon: PenTool, label: "Highlighter" },
    ],
  },
  {
    id: "annotation",
    icon: Type,
    label: "Annotation Tools",
    tools: [
      { tool: "text", icon: Type, label: "Text" },
      { tool: "callout", icon: Type, label: "Callout" },
      { tool: "price-label", icon: Type, label: "Price Label" },
    ],
  },
  {
    id: "measure",
    icon: LongPositionIcon,
    label: "Prediction & Measurement",
    tools: [
      { tool: "long-position", icon: LongPositionIcon, label: "Long Position", shortcut: "Alt+L" },
      { tool: "short-position", icon: ShortPositionIcon, label: "Short Position", shortcut: "Alt+S" },
      { tool: "measure", icon: Ruler, label: "Measure", shortcut: "Alt+M" },
      { tool: "date-range", icon: Ruler, label: "Date Range" },
      { tool: "price-range", icon: Ruler, label: "Price Range" },
    ],
  },
];

const DRAWING_TOOL_BY_ID: ReadonlyMap<DrawingTool, DrawingToolMeta> = new Map(
  DRAWING_TOOL_GROUPS.flatMap((g) => g.tools.map((t) => [t.tool, t] as const)),
);

function RailButton({
  icon: Icon,
  title,
  active,
  hasFlyout,
  onClick,
  onMouseEnter,
  className,
}: {
  icon: ToolIcon;
  title: string;
  active?: boolean;
  hasFlyout?: boolean;
  onClick?: () => void;
  onMouseEnter?: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      className={cn(
        "relative flex h-7 w-7 items-center justify-center rounded transition-colors",
        active
          ? "bg-primary/25 text-primary"
          : "text-[#c4c8d1] hover:bg-secondary hover:text-white",
        className,
      )}
    >
      <Icon className="h-[17px] w-[17px]" />
      {hasFlyout && (
        <span className="pointer-events-none absolute bottom-0.5 right-0.5 h-0 w-0 border-b-[4px] border-l-[4px] border-b-current border-l-transparent opacity-50" />
      )}
    </button>
  );
}

function RailGroup({
  group,
  activeTool,
  lastUsedTool,
  favoriteTools,
  open,
  onHover,
  onSelect,
  onToggleFavorite,
}: {
  group: ToolGroup;
  activeTool: DrawingTool;
  lastUsedTool?: DrawingTool;
  favoriteTools: ReadonlySet<string>;
  open: boolean;
  onHover: () => void;
  onSelect: (t: DrawingTool) => void;
  onToggleFavorite?: (t: DrawingTool) => void;
}) {
  const activeMeta = group.tools.find((t) => t.tool === activeTool);
  const rememberedMeta = lastUsedTool
    ? group.tools.find((t) => t.tool === lastUsedTool)
    : undefined;
  const displayMeta = activeMeta ?? rememberedMeta ?? group.tools[0];
  const Icon = displayMeta?.icon ?? group.icon;

  return (
    <div className="relative">
      <RailButton
        icon={Icon}
        title={displayMeta ? `${displayMeta.label} (${group.label})` : group.label}
        active={Boolean(activeMeta)}
        hasFlyout={group.tools.length > 1}
        onMouseEnter={onHover}
        onClick={() => {
          if (displayMeta) onSelect(displayMeta.tool);
          else onHover();
        }}
      />
      {open && (
        <div className="absolute left-full top-1/2 z-30 ml-1 min-w-[235px] -translate-y-1/2 rounded-md border border-border bg-card py-1 shadow-2xl">
          {!group.tools[0]?.section && (
            <div className="px-3 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">
              {group.label}
            </div>
          )}
          {group.tools.map((t, idx) => {
            const isFav = favoriteTools.has(t.tool);
            return (
              <div key={t.tool}>
                {t.section && (
                  <div
                    className={cn(
                      "px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/65",
                      idx > 0 ? "mt-1 border-t border-border/60 pt-1.5" : "pt-0.5",
                    )}
                  >
                    {t.section}
                  </div>
                )}
                <div
                  className={cn(
                    "group/row flex w-full items-center gap-1 pr-2 hover:bg-secondary",
                    activeTool === t.tool && "bg-secondary text-primary",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelect(t.tool)}
                    className="flex flex-1 items-center gap-2.5 pl-3 py-1.5 text-left text-xs"
                  >
                    <t.icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="flex-1 truncate">{t.label}</span>
                    {t.shortcut && (
                      <span className="text-[10px] text-muted-foreground/60">{t.shortcut}</span>
                    )}
                  </button>
                  {onToggleFavorite && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(t.tool);
                      }}
                      title={
                        isFav ? `Remove ${t.label} from favorites` : `Add ${t.label} to favorites`
                      }
                      aria-label={
                        isFav ? `Remove ${t.label} from favorites` : `Add ${t.label} to favorites`
                      }
                      className={cn(
                        "flex h-6 w-6 items-center justify-center rounded transition-opacity",
                        isFav
                          ? "text-amber-400 opacity-100"
                          : "text-muted-foreground/40 opacity-0 group-hover/row:opacity-100 hover:text-amber-400",
                      )}
                    >
                      <Star className="h-3.5 w-3.5" fill={isFav ? "currentColor" : "none"} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export interface DrawingToolRailProps {
  drawingTool: DrawingTool;
  onDrawingTool: (t: DrawingTool) => void;
  magnetMode?: MagnetMode;
  onCycleMagnet?: () => void;
  stayInDrawingMode?: boolean;
  onToggleStayInDrawingMode?: () => void;
  lockAllDrawings?: boolean;
  onToggleLockAllDrawings?: () => void;
  hideAllDrawings?: boolean;
  onToggleHideAllDrawings?: () => void;
  hideAllIndicators?: boolean;
  onToggleHideAllIndicators?: () => void;
  drawingCount?: number;
  indicatorCount?: number;
  onOpenObjectTree?: () => void;
  onClearDrawings?: () => void;
  onClearIndicators?: () => void;
  favoriteTools?: readonly string[];
  onToggleFavoriteTool?: (tool: DrawingTool) => void;
  showFavoritesToolbar?: boolean;
  onToggleFavoritesToolbar?: () => void;
  /** Controlled collapsed state (persisted via chartPrefs.showDrawingRail). */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}

export function DrawingToolRail({
  drawingTool,
  onDrawingTool,
  magnetMode = "none",
  onCycleMagnet,
  stayInDrawingMode = false,
  onToggleStayInDrawingMode,
  lockAllDrawings = false,
  onToggleLockAllDrawings,
  hideAllDrawings = false,
  onToggleHideAllDrawings,
  hideAllIndicators = false,
  onToggleHideAllIndicators,
  drawingCount = 0,
  indicatorCount = 0,
  onOpenObjectTree,
  onClearDrawings,
  onClearIndicators,
  favoriteTools = [],
  onToggleFavoriteTool,
  showFavoritesToolbar = true,
  onToggleFavoritesToolbar,
  collapsed = false,
  onToggleCollapsed,
}: DrawingToolRailProps) {
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [localHidden, setLocalHidden] = useState(false);
  const [lastUsedByGroup, setLastUsedByGroup] = useState<Record<string, DrawingTool>>({});
  const ref = useRef<HTMLDivElement>(null);

  const isHidden = onToggleCollapsed ? collapsed : localHidden;
  const toggleHidden = onToggleCollapsed ?? (() => setLocalHidden((v) => !v));

  const favSet = new Set(favoriteTools);

  // Close the flyout when clicking outside the rail + flyout area.
  useEffect(() => {
    if (!openGroup) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpenGroup(null);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [openGroup]);

  const select = (groupId: string, t: DrawingTool) => {
    setLastUsedByGroup((prev) => ({ ...prev, [groupId]: t }));
    onDrawingTool(drawingTool === t ? "none" : t);
    setOpenGroup(null);
  };

  if (isHidden) {
    return (
      <div className="absolute bottom-9 left-0 z-20 flex flex-col gap-1">
        {onToggleFavoritesToolbar && favoriteTools.length > 0 && (
          <button
            type="button"
            title={
              showFavoritesToolbar
                ? "Hide Favorites Drawing Toolbar"
                : "Show Favorites Drawing Toolbar"
            }
            onClick={onToggleFavoritesToolbar}
            className={cn(
              "flex items-center justify-center rounded-r-md border border-l-0 border-border bg-card/95 p-1.5 shadow-md backdrop-blur-sm transition-colors",
              showFavoritesToolbar
                ? "text-amber-400"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Star className="h-3.5 w-3.5" fill={showFavoritesToolbar ? "currentColor" : "none"} />
          </button>
        )}
        <button
          type="button"
          title="Show drawing toolbar (Alt+D)"
          aria-label="Show drawing toolbar"
          onClick={toggleHidden}
          className="flex items-center gap-0.5 rounded-r-md border border-l-0 border-border bg-card/95 px-1.5 py-1.5 text-muted-foreground shadow-md backdrop-blur-sm hover:text-primary transition-colors"
        >
          <PenTool className="h-3.5 w-3.5" />
          <ChevronRight className="h-3 w-3" />
        </button>
      </div>
    );
  }

  const anyHidden = hideAllDrawings || hideAllIndicators;
  const anyRemovable = drawingCount > 0 || indicatorCount > 0;

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label="Drawing tools"
      onMouseLeave={() => setOpenGroup(null)}
      className="absolute left-0 top-1/2 z-20 flex -translate-y-1/2 flex-col items-center gap-0.5 rounded-r-md border border-l-0 border-border bg-card/95 px-0.5 py-1 backdrop-blur-sm shadow-lg"
    >
      <RailButton
        icon={MousePointer2}
        title="Cursor (Esc)"
        active={drawingTool === "none"}
        onClick={() => {
          onDrawingTool("none");
          setOpenGroup(null);
        }}
      />

      <div className="my-0.5 h-px w-5 bg-border/60" />

      {DRAWING_TOOL_GROUPS.map((g) => (
        <RailGroup
          key={g.id}
          group={g}
          activeTool={drawingTool}
          lastUsedTool={lastUsedByGroup[g.id]}
          favoriteTools={favSet}
          open={openGroup === g.id}
          onHover={() => setOpenGroup(g.id)}
          onSelect={(t) => select(g.id, t)}
          onToggleFavorite={onToggleFavoriteTool}
        />
      ))}

      <div className="my-0.5 h-px w-5 bg-border/60" />

      {/* Utility row — matches TradingView's magnet / stay-in-drawing / lock / hide / object tree / remove */}
      {onCycleMagnet && (
        <RailButton
          icon={Magnet}
          title={
            magnetMode === "strong"
              ? "Magnet: strong (OHLC snap)"
              : magnetMode === "weak"
                ? "Magnet: weak (near OHLC)"
                : "Magnet: off"
          }
          active={magnetMode !== "none"}
          onClick={onCycleMagnet}
        />
      )}
      {onToggleStayInDrawingMode && (
        <RailButton
          icon={Repeat}
          title={stayInDrawingMode ? "Stay in drawing mode: ON" : "Stay in drawing mode: OFF"}
          active={stayInDrawingMode}
          onClick={onToggleStayInDrawingMode}
        />
      )}
      {onToggleLockAllDrawings && (
        <RailButton
          icon={lockAllDrawings ? Lock : LockOpen}
          title={lockAllDrawings ? "Unlock all drawings" : "Lock all drawings"}
          active={lockAllDrawings}
          onClick={onToggleLockAllDrawings}
        />
      )}

      {/* Hide flyout (Drawings / Indicators / All) */}
      {(onToggleHideAllDrawings || onToggleHideAllIndicators) && (
        <div className="relative">
          <RailButton
            icon={anyHidden ? EyeOff : Eye}
            title={anyHidden ? "Hidden objects — click to toggle drawings" : "Hide drawings / indicators"}
            active={anyHidden}
            hasFlyout={Boolean(onToggleHideAllDrawings && onToggleHideAllIndicators)}
            onMouseEnter={() => setOpenGroup("hide")}
            onClick={() => onToggleHideAllDrawings?.()}
          />
          {openGroup === "hide" && (
            <div className="absolute left-full top-1/2 z-30 ml-1 min-w-[195px] -translate-y-1/2 rounded-md border border-border bg-card py-1 shadow-2xl text-xs">
              <div className="px-3 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">
                Visibility
              </div>
              {onToggleHideAllDrawings && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleHideAllDrawings();
                    setOpenGroup(null);
                  }}
                  className="flex w-full items-center justify-between px-3 py-1.5 hover:bg-secondary"
                >
                  <span>{hideAllDrawings ? "Show drawings" : "Hide drawings"}</span>
                  {hideAllDrawings && <EyeOff className="h-3 w-3 text-primary" />}
                </button>
              )}
              {onToggleHideAllIndicators && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleHideAllIndicators();
                    setOpenGroup(null);
                  }}
                  className="flex w-full items-center justify-between px-3 py-1.5 hover:bg-secondary"
                >
                  <span>{hideAllIndicators ? "Show indicators" : "Hide indicators"}</span>
                  {hideAllIndicators && <EyeOff className="h-3 w-3 text-primary" />}
                </button>
              )}
              {onToggleHideAllDrawings && onToggleHideAllIndicators && (
                <button
                  type="button"
                  onClick={() => {
                    const nextHide = !(hideAllDrawings && hideAllIndicators);
                    if (hideAllDrawings !== nextHide) onToggleHideAllDrawings();
                    if (hideAllIndicators !== nextHide) onToggleHideAllIndicators();
                    setOpenGroup(null);
                  }}
                  className="flex w-full items-center justify-between px-3 py-1.5 hover:bg-secondary border-t border-border/60 mt-0.5 pt-1.5"
                >
                  <span>{hideAllDrawings && hideAllIndicators ? "Show all" : "Hide all"}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {onOpenObjectTree && (
        <RailButton icon={ListTree} title="Object tree" onClick={onOpenObjectTree} />
      )}

      {/* Remove flyout (Drawings / Indicators / All) */}
      {(onClearDrawings || onClearIndicators) && anyRemovable && (
        <div className="relative">
          <RailButton
            icon={Trash2}
            title="Remove objects"
            hasFlyout
            onMouseEnter={() => setOpenGroup("remove")}
            onClick={() => setOpenGroup((g) => (g === "remove" ? null : "remove"))}
            className="text-[#f23645] hover:bg-[#f23645]/10"
          />
          {openGroup === "remove" && (
            <div className="absolute left-full top-1/2 z-30 ml-1 min-w-[210px] -translate-y-1/2 rounded-md border border-border bg-card py-1 shadow-2xl text-xs">
              <div className="px-3 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">
                Remove Objects
              </div>
              {onClearDrawings && drawingCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onClearDrawings();
                    setOpenGroup(null);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-[#f23645] hover:bg-[#f23645]/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>
                    Remove {drawingCount} drawing{drawingCount === 1 ? "" : "s"}
                  </span>
                </button>
              )}
              {onClearIndicators && indicatorCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onClearIndicators();
                    setOpenGroup(null);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-[#f23645] hover:bg-[#f23645]/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>
                    Remove {indicatorCount} indicator{indicatorCount === 1 ? "" : "s"}
                  </span>
                </button>
              )}
              {onClearDrawings && onClearIndicators && drawingCount > 0 && indicatorCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onClearDrawings();
                    onClearIndicators();
                    setOpenGroup(null);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-[#f23645] hover:bg-[#f23645]/10 border-t border-border/60 mt-0.5 pt-1.5"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Remove drawings &amp; indicators</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div className="my-0.5 h-px w-5 bg-border/60" />

      {/* Show/Hide Favorites Drawing Toolbar (TradingView bottom star toggle) */}
      {onToggleFavoritesToolbar && favoriteTools.length > 0 && (
        <RailButton
          icon={Star}
          title={
            showFavoritesToolbar
              ? "Hide Favorites Drawing Toolbar"
              : "Show Favorites Drawing Toolbar"
          }
          active={showFavoritesToolbar}
          onClick={onToggleFavoritesToolbar}
          className={showFavoritesToolbar ? "text-amber-400" : undefined}
        />
      )}

      <RailButton
        icon={PanelLeftClose}
        title="Hide drawing toolbar (Alt+D)"
        onClick={toggleHidden}
      />
    </div>
  );
}

/**
 * TradingView-style draggable floating Favorites Drawing Toolbar.
 * Renders whenever the user has starred at least one drawing tool and has the
 * favorites toolbar visible. Position persists via `onPositionChange`.
 */
export function FavoritesDrawingToolbar({
  favoriteTools,
  activeTool,
  onSelectTool,
  onToggleFavorite,
  posX,
  posY,
  onPositionChange,
}: {
  favoriteTools: readonly string[];
  activeTool: DrawingTool;
  onSelectTool: (t: DrawingTool) => void;
  onToggleFavorite?: (t: DrawingTool) => void;
  posX: number;
  posY: number;
  onPositionChange: (x: number, y: number) => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);

  const tools = favoriteTools
    .map((id) => DRAWING_TOOL_BY_ID.get(id as DrawingTool))
    .filter((t): t is DrawingToolMeta => Boolean(t));

  if (tools.length === 0) return null;

  const handleDragStart = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const el = barRef.current;
    const parent = el?.offsetParent as HTMLElement | null;
    if (!el || !parent) return;

    const parentRect = parent.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const startMouseX = e.clientX;
    const startMouseY = e.clientY;
    const startLeft = elRect.left - parentRect.left;
    const startTop = elRect.top - parentRect.top;

    let latestX = startLeft;
    let latestY = startTop;

    const onMove = (ev: MouseEvent) => {
      const maxX = Math.max(8, parentRect.width - elRect.width - 8);
      const maxY = Math.max(8, parentRect.height - elRect.height - 8);
      latestX = Math.round(Math.min(maxX, Math.max(8, startLeft + (ev.clientX - startMouseX))));
      latestY = Math.round(Math.min(maxY, Math.max(8, startTop + (ev.clientY - startMouseY))));
      setDragPos({ x: latestX, y: latestY });
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setDragPos(null);
      onPositionChange(latestX, latestY);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const hasCustomPos = dragPos != null || (posX >= 0 && posY >= 0);
  const style = dragPos
    ? { left: dragPos.x, top: dragPos.y }
    : posX >= 0 && posY >= 0
      ? {
          left: `clamp(8px, ${posX}px, calc(100% - 96px))`,
          top: `clamp(8px, ${posY}px, calc(100% - 44px))`,
        }
      : undefined;

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label="Favorite drawing tools"
      style={style}
      onMouseDown={(e) => e.stopPropagation()}
      className={cn(
        "absolute z-20 flex items-center gap-0.5 rounded-md border border-border bg-card/95 px-1 py-0.5 shadow-xl backdrop-blur-sm select-none",
        !hasCustomPos && "top-2.5 left-1/2 -translate-x-1/2",
      )}
    >
      <div
        onMouseDown={handleDragStart}
        title="Drag favorites toolbar"
        className="flex h-6 w-4 cursor-grab active:cursor-grabbing items-center justify-center text-muted-foreground/50 hover:text-muted-foreground"
      >
        <GripVertical className="h-3.5 w-3.5" />
      </div>
      {tools.map((t) => {
        const active = activeTool === t.tool;
        return (
          <button
            key={t.tool}
            type="button"
            title={
              t.shortcut
                ? `${t.label} (${t.shortcut}) — right-click to unpin`
                : `${t.label} — right-click to unpin`
            }
            aria-label={t.label}
            onClick={() => onSelectTool(active ? "none" : t.tool)}
            onContextMenu={(e) => {
              if (!onToggleFavorite) return;
              e.preventDefault();
              e.stopPropagation();
              onToggleFavorite(t.tool);
            }}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded transition-colors",
              active
                ? "bg-primary/25 text-primary"
                : "text-[#c4c8d1] hover:bg-secondary hover:text-white",
            )}
          >
            <t.icon className="h-4 w-4" />
          </button>
        );
      })}
    </div>
  );
}
