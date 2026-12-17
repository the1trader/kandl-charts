import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  ArrowUpToLine,
  Circle,
  Code2,
  Equal,
  Eye,
  EyeOff,
  Layers,
  Layers3,
  Lock,
  LockOpen,
  type LucideIcon,
  Minus,
  MoveVertical,
  Square,
  Trash2,
  TrendingUp,
  Triangle,
  Type,
  X,
} from "lucide-react";
import {
  deleteCustomScript,
  toggleCustomScript,
  useCustomScripts,
} from "../../lib/custom-indicators/store.ts";
import type { IndicatorType } from "../../lib/indicators.ts";
import { cn } from "../../lib/utils.ts";
import type { DrawingLine } from "./constants.ts";

const TYPE_META: Record<string, { icon: LucideIcon; label: string }> = {
  trendline: { icon: TrendingUp, label: "Trendline" },
  horizontal: { icon: Minus, label: "Horizontal" },
  "horizontal-ray": { icon: ArrowRight, label: "Horizontal Ray" },
  path: { icon: TrendingUp, label: "Path" },
  brush: { icon: TrendingUp, label: "Brush" },
  highlighter: { icon: TrendingUp, label: "Highlighter" },
  callout: { icon: Type, label: "Callout" },
  "price-label": { icon: Type, label: "Price Label" },
  "date-range": { icon: TrendingUp, label: "Date Range" },
  "price-range": { icon: TrendingUp, label: "Price Range" },
  "cross-line": { icon: Minus, label: "Cross Line" },
  "info-line": { icon: TrendingUp, label: "Info Line" },
  "trend-angle": { icon: TrendingUp, label: "Trend Angle" },
  "flat-channel": { icon: Equal, label: "Flat Top/Bottom" },
  arc: { icon: Circle, label: "Arc" },
  pitchfork: { icon: Layers3, label: "Pitchfork" },
  vertical: { icon: MoveVertical, label: "Vertical" },
  channel: { icon: Equal, label: "Channel" },
  fibonacci: { icon: Layers, label: "Fib Retracement" },
  fibextension: { icon: Layers3, label: "Fib Extension" },
  rectangle: { icon: Square, label: "Rectangle" },
  ellipse: { icon: Circle, label: "Ellipse" },
  triangle: { icon: Triangle, label: "Triangle" },
  arrow: { icon: ArrowRight, label: "Arrow" },
  text: { icon: Type, label: "Text" },
  position: { icon: TrendingUp, label: "Position" },
};

export interface ObjectTreePanelProps {
  drawings: DrawingLine[];
  selectedIds: string[];
  pipDigits: number;
  currentTf: string;
  activeIndicators?: IndicatorType[];
  onToggleIndicator?: (type: IndicatorType) => void;
  lockAllDrawings?: boolean;
  onToggleLockAllDrawings?: () => void;
  hideAllDrawings?: boolean;
  onToggleHideAllDrawings?: () => void;
  onClearDrawings?: () => void;
  onSelect: (d: DrawingLine) => void;
  onUpdate: (d: DrawingLine) => void;
  onRemove: (id: string) => void;
  onReorder: (d: DrawingLine, dir: "front" | "back") => void;
  onClose: () => void;
}

function RowIconButton({
  title,
  onClick,
  children,
}: {
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="p-1 rounded hover:bg-secondary text-muted-foreground hover:text-foreground"
    >
      {children}
    </button>
  );
}

function ObjectTreeRow({
  d,
  selected,
  pipDigits,
  currentTf,
  onSelect,
  onUpdate,
  onRemove,
  onReorder,
}: {
  d: DrawingLine;
  selected: boolean;
  pipDigits: number;
  currentTf: string;
  onSelect: (d: DrawingLine) => void;
  onUpdate: (d: DrawingLine) => void;
  onRemove: (id: string) => void;
  onReorder: (d: DrawingLine, dir: "front" | "back") => void;
}) {
  const meta = TYPE_META[d.type] ?? { icon: Minus, label: d.type };
  const Icon = meta.icon;
  const tfOnly = d.visibility === "tf" && d.createdTf !== currentTf;
  return (
    <div
      className={cn(
        "group flex items-center gap-1.5 px-2 py-1 rounded text-xs",
        selected ? "bg-primary/15" : "hover:bg-secondary",
        (d.hidden || tfOnly) && "opacity-50",
      )}
    >
      <button
        type="button"
        onClick={() => onSelect(d)}
        className="flex flex-1 min-w-0 items-center gap-1.5 text-left"
      >
        <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: d.color }} />
        <Icon className="h-3 w-3 shrink-0 text-muted-foreground" />
        <span className="flex-1 truncate">
          {meta.label} {d.price.toFixed(pipDigits)}
          {tfOnly && <span className="ml-1 text-[9px] text-muted-foreground">({d.createdTf})</span>}
        </span>
      </button>
      <div className="hidden group-hover:flex items-center">
        <RowIconButton title="Bring to front" onClick={() => onReorder(d, "front")}>
          <ArrowUpToLine className="h-3 w-3" />
        </RowIconButton>
        <RowIconButton title="Send to back" onClick={() => onReorder(d, "back")}>
          <ArrowDownToLine className="h-3 w-3" />
        </RowIconButton>
      </div>
      <RowIconButton
        title={d.hidden ? "Show" : "Hide"}
        onClick={() => onUpdate({ ...d, hidden: !d.hidden })}
      >
        {d.hidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
      </RowIconButton>
      <RowIconButton
        title={d.locked ? "Unlock" : "Lock"}
        onClick={() => onUpdate({ ...d, locked: !d.locked })}
      >
        {d.locked ? <Lock className="h-3 w-3" /> : <LockOpen className="h-3 w-3" />}
      </RowIconButton>
      <RowIconButton title="Delete" onClick={() => onRemove(d.id)}>
        <Trash2 className="h-3 w-3" />
      </RowIconButton>
    </div>
  );
}

/** TradingView-style object tree: every drawing on the symbol, managed per row. */
export function ObjectTreePanel({
  drawings,
  selectedIds,
  pipDigits,
  currentTf,
  activeIndicators = [],
  onToggleIndicator,
  lockAllDrawings = false,
  onToggleLockAllDrawings,
  hideAllDrawings = false,
  onToggleHideAllDrawings,
  onClearDrawings,
  onSelect,
  onUpdate,
  onRemove,
  onReorder,
  onClose,
}: ObjectTreePanelProps) {
  const customScripts = useCustomScripts();
  const enabledScriptsCount = customScripts.filter((s) => s.enabled).length;

  return (
    <div className="absolute top-2 right-2 bottom-10 z-20 w-64 flex flex-col rounded-lg bg-card border border-border shadow-xl">
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-border gap-1">
        <span className="text-xs font-semibold">
          Object Tree ({drawings.length + activeIndicators.length + enabledScriptsCount})
        </span>
        <div className="flex items-center gap-0.5">
          {onToggleHideAllDrawings && (
            <RowIconButton
              title={hideAllDrawings ? "Show all drawings" : "Hide all drawings"}
              onClick={onToggleHideAllDrawings}
            >
              {hideAllDrawings ? <EyeOff className="h-3 w-3 text-primary" /> : <Eye className="h-3 w-3" />}
            </RowIconButton>
          )}
          {onToggleLockAllDrawings && (
            <RowIconButton
              title={lockAllDrawings ? "Unlock all drawings" : "Lock all drawings"}
              onClick={onToggleLockAllDrawings}
            >
              {lockAllDrawings ? <Lock className="h-3 w-3 text-primary" /> : <LockOpen className="h-3 w-3" />}
            </RowIconButton>
          )}
          {onClearDrawings && drawings.length > 0 && (
            <RowIconButton title="Remove all drawings" onClick={onClearDrawings}>
              <Trash2 className="h-3 w-3 text-rose-400" />
            </RowIconButton>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-secondary text-muted-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-1 space-y-0.5">
        {activeIndicators.length > 0 && (
          <div className="mb-1.5 border-b border-border/60 pb-1">
            <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Indicators ({activeIndicators.length})
            </div>
            {activeIndicators.map((ind) => (
              <div
                key={ind}
                className="flex items-center justify-between px-2 py-1 rounded text-xs hover:bg-secondary"
              >
                <span className="flex items-center gap-1.5">
                  <Activity className="h-3 w-3 text-primary" />
                  <span className="font-medium uppercase">{ind}</span>
                </span>
                {onToggleIndicator && (
                  <RowIconButton title={`Remove ${ind}`} onClick={() => onToggleIndicator(ind)}>
                    <Trash2 className="h-3 w-3" />
                  </RowIconButton>
                )}
              </div>
            ))}
          </div>
        )}
        {customScripts.length > 0 && (
          <div className="mb-1.5 border-b border-border/60 pb-1">
            <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Custom Scripts ({enabledScriptsCount}/{customScripts.length})
            </div>
            {customScripts.map((s) => (
              <div
                key={s.id}
                className={cn(
                  "flex items-center gap-1 px-2 py-1 rounded text-xs hover:bg-secondary",
                  !s.enabled && "opacity-60",
                )}
              >
                <RowIconButton
                  title={s.enabled ? `Hide ${s.name}` : `Show ${s.name}`}
                  onClick={() => toggleCustomScript(s.id)}
                >
                  {s.enabled ? (
                    <Eye className="h-3 w-3 text-primary" />
                  ) : (
                    <EyeOff className="h-3 w-3" />
                  )}
                </RowIconButton>
                <span className="flex-1 min-w-0 flex items-center gap-1.5">
                  <span className="truncate font-medium">{s.name}</span>
                  {s.enabled && (
                    <span className="shrink-0 rounded bg-emerald-500/15 px-1 py-0.5 text-[9px] font-medium text-emerald-400">
                      Active
                    </span>
                  )}
                </span>
                <RowIconButton
                  title={`Edit ${s.name}`}
                  onClick={() =>
                    window.dispatchEvent(
                      new CustomEvent("kandl:open-script-editor", {
                        detail: { scriptId: s.id },
                      }),
                    )
                  }
                >
                  <Code2 className="h-3 w-3" />
                </RowIconButton>
                <RowIconButton
                  title={`Delete ${s.name}`}
                  onClick={() => deleteCustomScript(s.id)}
                >
                  <Trash2 className="h-3 w-3" />
                </RowIconButton>
              </div>
            ))}
          </div>
        )}
        {drawings.length === 0 ? (
          <div className="px-2 py-6 text-center text-xs text-muted-foreground">No drawings yet</div>
        ) : (
          [...drawings]
            .reverse()
            .map((d) => (
              <ObjectTreeRow
                key={d.id}
                d={d}
                selected={selectedIds.includes(d.id)}
                pipDigits={pipDigits}
                currentTf={currentTf}
                onSelect={onSelect}
                onUpdate={onUpdate}
                onRemove={onRemove}
                onReorder={onReorder}
              />
            ))
        )}
      </div>
    </div>
  );
}
