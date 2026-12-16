import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Circle,
  Equal,
  Eye,
  EyeOff,
  Layers,
  Layers3,
  ListTree,
  Lock,
  LockOpen,
  type LucideIcon,
  Magnet,
  Minus,
  MousePointer2,
  MoveUpRight,
  MoveVertical,
  PanelLeftClose,
  PenTool,
  Repeat,
  Ruler,
  Spline,
  Square,
  Trash2,
  TrendingUp,
  Triangle,
  Type,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/utils.ts";
import type { DrawingTool, MagnetMode } from "./constants.ts";

interface ToolMeta {
  tool: DrawingTool;
  icon: LucideIcon;
  label: string;
  shortcut?: string;
}

interface ToolGroup {
  id: string;
  icon: LucideIcon;
  label: string;
  tools: ToolMeta[];
}

/**
 * TradingView layout. The rail is docked flush to the LEFT edge of the chart,
 * vertically centred, with flyouts opening to the right on hover. Group order
 * mirrors TradingView's own rail: cursor → trend lines → fibonacci → geometric
 * shapes → annotation → prediction & measurement, then a utility row.
 */
const GROUPS: ToolGroup[] = [
  {
    id: "lines",
    icon: TrendingUp,
    label: "Trend Line Tools",
    tools: [
      { tool: "trendline", icon: TrendingUp, label: "Trend Line", shortcut: "Alt+T" },
      { tool: "ray", icon: MoveUpRight, label: "Ray" },
      { tool: "extended", icon: Spline, label: "Extended Line" },
      { tool: "horizontal", icon: Minus, label: "Horizontal Line", shortcut: "Alt+H" },
      { tool: "vertical", icon: MoveVertical, label: "Vertical Line" },
      { tool: "channel", icon: Equal, label: "Parallel Channel" },
    ],
  },
  {
    id: "fib",
    icon: Layers,
    label: "Fibonacci Tools",
    tools: [
      { tool: "fibonacci", icon: Layers, label: "Fib Retracement", shortcut: "Alt+F" },
      { tool: "fibextension", icon: Layers3, label: "Fib Extension" },
    ],
  },
  {
    id: "shapes",
    icon: Square,
    label: "Geometric Shapes",
    tools: [
      { tool: "rectangle", icon: Square, label: "Rectangle", shortcut: "Alt+R" },
      { tool: "ellipse", icon: Circle, label: "Ellipse" },
      { tool: "triangle", icon: Triangle, label: "Triangle" },
      { tool: "arrow", icon: ArrowRight, label: "Arrow" },
    ],
  },
  {
    id: "annotation",
    icon: Type,
    label: "Annotation Tools",
    tools: [{ tool: "text", icon: Type, label: "Text" }],
  },
  {
    id: "measure",
    icon: ArrowUpRight,
    label: "Prediction & Measurement",
    tools: [
      { tool: "long-position", icon: ArrowUpRight, label: "Long Position" },
      { tool: "short-position", icon: ArrowDownRight, label: "Short Position" },
      { tool: "measure", icon: Ruler, label: "Measure", shortcut: "Alt+M" },
    ],
  },
];

function RailButton({
  icon: Icon,
  title,
  active,
  onClick,
  onMouseEnter,
  className,
}: {
  icon: LucideIcon;
  title: string;
  active?: boolean;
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
        "flex h-7 w-7 items-center justify-center rounded transition-colors",
        active
          ? "bg-primary/25 text-primary"
          : "text-muted-foreground hover:bg-secondary hover:text-foreground",
        className,
      )}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

function RailGroup({
  group,
  activeTool,
  open,
  onHover,
  onSelect,
}: {
  group: ToolGroup;
  activeTool: DrawingTool;
  open: boolean;
  onHover: () => void;
  onSelect: (t: DrawingTool) => void;
}) {
  const activeMeta = group.tools.find((t) => t.tool === activeTool);
  const Icon = activeMeta?.icon ?? group.icon;
  return (
    <div className="relative">
      <RailButton
        icon={Icon}
        title={group.label}
        active={Boolean(activeMeta)}
        onMouseEnter={onHover}
        onClick={onHover}
      />
      {open && (
        <div className="absolute left-full top-1/2 z-30 ml-1 min-w-[210px] -translate-y-1/2 rounded-md border border-border bg-card py-1 shadow-2xl">
          <div className="px-3 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">
            {group.label}
          </div>
          {group.tools.map((t) => (
            <button
              key={t.tool}
              type="button"
              onClick={() => onSelect(t.tool)}
              className={cn(
                "flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm hover:bg-secondary",
                activeTool === t.tool && "bg-secondary text-primary",
              )}
            >
              <t.icon className="h-3.5 w-3.5 shrink-0" />
              <span className="flex-1">{t.label}</span>
              {t.shortcut && (
                <span className="text-[10px] text-muted-foreground/60">{t.shortcut}</span>
              )}
            </button>
          ))}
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
  drawingCount?: number;
  onOpenObjectTree?: () => void;
  onClearDrawings?: () => void;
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
  drawingCount = 0,
  onOpenObjectTree,
  onClearDrawings,
}: DrawingToolRailProps) {
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close the flyout when clicking outside the rail + flyout area.
  useEffect(() => {
    if (!openGroup) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpenGroup(null);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [openGroup]);

  const select = (t: DrawingTool) => {
    onDrawingTool(drawingTool === t ? "none" : t);
    setOpenGroup(null);
  };

  if (hidden) {
    return (
      <button
        type="button"
        title="Show drawing tools"
        onClick={() => setHidden(false)}
        className="absolute left-0 top-1/2 z-20 -translate-y-1/2 rounded-r-md border border-l-0 border-border bg-card/95 p-1.5 text-muted-foreground backdrop-blur-sm hover:text-primary"
      >
        <PenTool className="h-4 w-4" />
      </button>
    );
  }

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label="Drawing tools"
      onMouseLeave={() => setOpenGroup(null)}
      className="absolute left-0 top-1/2 z-20 flex -translate-y-1/2 flex-col items-center gap-0.5 rounded-r-md border border-l-0 border-border bg-card/95 px-0.5 py-1 backdrop-blur-sm"
    >
      <RailButton
        icon={MousePointer2}
        title="Cursor"
        active={drawingTool === "none"}
        onClick={() => {
          onDrawingTool("none");
          setOpenGroup(null);
        }}
      />

      <div className="my-0.5 h-px w-5 bg-border/60" />

      {GROUPS.map((g) => (
        <RailGroup
          key={g.id}
          group={g}
          activeTool={drawingTool}
          open={openGroup === g.id}
          onHover={() => setOpenGroup(g.id)}
          onSelect={select}
        />
      ))}

      <div className="my-0.5 h-px w-5 bg-border/60" />

      {/* Utility row — matches TradingView's magnet / stay-in-drawing / lock / hide / object tree / remove-all */}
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
      {onToggleHideAllDrawings && (
        <RailButton
          icon={hideAllDrawings ? EyeOff : Eye}
          title={hideAllDrawings ? "Show all drawings" : "Hide all drawings"}
          active={hideAllDrawings}
          onClick={onToggleHideAllDrawings}
        />
      )}
      {onOpenObjectTree && (
        <RailButton icon={ListTree} title="Object tree" onClick={onOpenObjectTree} />
      )}
      {onClearDrawings && drawingCount > 0 && (
        <RailButton
          icon={Trash2}
          title={`Remove ${drawingCount} drawing${drawingCount === 1 ? "" : "s"}`}
          onClick={onClearDrawings}
          className="text-[#f23645] hover:bg-[#f23645]/10"
        />
      )}

      <div className="my-0.5 h-px w-5 bg-border/60" />
      <RailButton icon={PanelLeftClose} title="Collapse drawing toolbar" onClick={() => setHidden(true)} />
    </div>
  );
}
