import {
  AlignCenter,
  AlignCenterVertical,
  AlignEndVertical,
  AlignLeft,
  AlignRight,
  AlignStartVertical,
  BellPlus,
  Bookmark,
  ChevronDown,
  ChevronsDown,
  ChevronsUp,
  Copy,
  Eye,
  EyeOff,
  GripVertical,
  Lock,
  LockOpen,
  type LucideIcon,
  MoreHorizontal,
  PaintBucket,
  Pencil,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useDragOffset } from "../../hooks/useDragOffset.ts";
import { FIB_EXT_LEVELS, FIB_LEVELS } from "../../lib/chart-plugins/drawing-tools/resolve.ts";
import {
  TF_CLASSES,
  datetimeLocalToEpoch,
  epochToDatetimeLocal,
  visibilityClassesOf,
  type TfClass,
} from "../../lib/chart-plugins/drawing-tools/drawing-visibility.ts";
import {
  calcPosition,
  formatLots,
  formatMoney,
  positionCalcInput,
  resolvePosStatsMode,
  type PosStatsMode,
} from "../../lib/chart-plugins/drawing-tools/position-calc.ts";
import { resolveTextAlign } from "../../lib/chart-plugins/drawing-tools/text-align.ts";
import { cn } from "../../lib/utils.ts";
import {
  DRAWING_WIDTHS,
  type DrawingLine,
  type DrawingLineStyle,
  type DrawingTextAlignH,
  type DrawingTextAlignV,
} from "./constants.ts";
import {
  DRAWING_STYLES_EVENT,
  type DrawingTemplate,
  deleteTemplate,
  getTemplates,
  saveTemplate,
  setTypeDefault,
} from "./drawingStyles.ts";
import { TvCheckbox, TvColorBox, TvSelect } from "./settings/SettingsControls.tsx";
import { TvColorPalettePopover } from "./settings/TvColorPicker.tsx";

const LINE_STYLES: Array<{ style: DrawingLineStyle; label: string; dash: string }> = [
  { style: "solid", label: "Line", dash: "" },
  { style: "dashed", label: "Dashed line", dash: "6 4" },
  { style: "dotted", label: "Dotted line", dash: "2 3" },
];

const FILLABLE = new Set(["rectangle", "ellipse", "triangle", "channel"]);

// ── Floating toolbar (TradingView-style — Screenshots #3 & #4) ──────────────

export interface DrawingToolbarProps {
  drawing: DrawingLine;
  /** Number of selected drawings (shows multi-select badge & applies bulk edits when > 1). */
  selectedCount?: number;
  /** Optional bulk style patch handler applied to all selected drawings when > 1. */
  onPatchAll?: (patch: Partial<DrawingLine>) => void;
  onUpdate: (d: DrawingLine) => void;
  onClone: () => void;
  onRemove: () => void;
  onOpenSettings: () => void;
  onAddAlert?: (drawing: DrawingLine) => void;
}

type ToolbarPopover = null | "templates" | "color" | "fill" | "width" | "style" | "more";

function ToolbarDivider() {
  return <div className="mx-0.5 h-4 border-l border-border/70" />;
}

export function DrawingFloatingToolbar({
  drawing,
  selectedCount = 1,
  onPatchAll,
  onUpdate,
  onClone,
  onRemove,
  onOpenSettings,
  onAddAlert,
}: DrawingToolbarProps) {
  const [openPopover, setOpenPopover] = useState<ToolbarPopover>(null);
  const [allTemplates, setAllTemplates] = useState<DrawingTemplate[]>(() => getTemplates());
  useEffect(() => {
    const sync = () => setAllTemplates(getTemplates());
    window.addEventListener(DRAWING_STYLES_EVENT, sync);
    return () => window.removeEventListener(DRAWING_STYLES_EVENT, sync);
  }, []);
  const templates = allTemplates.filter((t) => !t.toolType || t.toolType === drawing.type);
  const drag = useDragOffset("kandl_pos_drawing_toolbar");
  const isMulti = selectedCount > 1;
  const patch = (p: Partial<DrawingLine>) => {
    if (isMulti && onPatchAll) {
      onPatchAll(p);
      return;
    }
    const next = { ...drawing, ...p };
    onUpdate(next);
    setTypeDefault(next.type, next);
  };

  const width = drawing.width ?? 1;
  const lineStyle = drawing.lineStyle ?? "solid";
  const currentDash = LINE_STYLES.find((s) => s.style === lineStyle)?.dash ?? "";
  const isFillable = isMulti || FILLABLE.has(drawing.type);
  const canAlert = !isMulti && (drawing.type === "horizontal" || drawing.type === "horizontal-ray" || drawing.type === "trendline");

  return (
    <div
      style={drag.style}
      onMouseDown={(e) => e.stopPropagation()}
      className="absolute top-3 right-[104px] z-30 flex items-center gap-0.5 rounded-lg border border-border/90 bg-card/95 px-1.5 py-1 shadow-2xl backdrop-blur-md select-none max-sm:left-2 max-sm:right-2 max-sm:top-2 max-sm:overflow-x-auto max-sm:no-scrollbar"
    >
      {/* Drag grip */}
      <div
        onPointerDown={drag.onPointerDown}
        title="Drag toolbar"
        className="flex h-7 w-4 cursor-grab items-center justify-center text-muted-foreground/50 hover:text-foreground active:cursor-grabbing"
      >
        <GripVertical className="h-3.5 w-3.5" />
      </div>

      {isMulti && (
        <span className="mr-0.5 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary tabular-nums">
          {selectedCount} selected
        </span>
      )}

      {/* Templates dropdown */}
      <div className="relative">
        <button
          type="button"
          title="Templates"
          onClick={() => setOpenPopover((p) => (p === "templates" ? null : "templates"))}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <Bookmark className="h-3.5 w-3.5" />
        </button>
        {openPopover === "templates" && (
          <div className="absolute left-0 top-full mt-1.5 z-50 w-48 rounded-lg border border-border bg-card py-1 shadow-2xl text-xs">
            <button
              type="button"
              onClick={() => {
                const name = window.prompt("Template name")?.trim();
                if (name) {
                  saveTemplate(name, drawing);
                  setAllTemplates(getTemplates());
                }
                setOpenPopover(null);
              }}
              className="flex w-full items-center px-3 py-1.5 text-left hover:bg-secondary"
            >
              Save drawing template as…
            </button>
            <button
              type="button"
              onClick={() => {
                setTypeDefault(drawing.type, drawing);
                setOpenPopover(null);
              }}
              className="flex w-full items-center px-3 py-1.5 text-left hover:bg-secondary"
            >
              Set as default style
            </button>
            {templates.length > 0 && (
              <>
                <div className="my-1 border-t border-border" />
                {templates.map((t) => (
                  <div
                    key={`${t.toolType ?? "any"}:${t.name}`}
                    className="group flex w-full items-center hover:bg-secondary"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        patch(t.style);
                        setOpenPopover(null);
                      }}
                      className="flex-1 truncate px-3 py-1.5 text-left"
                    >
                      {t.name}
                    </button>
                    <button
                      type="button"
                      title={`Delete template "${t.name}"`}
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteTemplate(t.name, t.toolType);
                        setAllTemplates(getTemplates());
                      }}
                      className="mr-1.5 rounded p-0.5 text-muted-foreground/60 opacity-0 group-hover:opacity-100 hover:bg-background hover:text-[#f23645]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        )}
      </div>

      <ToolbarDivider />

      {/* Line tool color (Pencil icon + color underline bar, TradingView style) */}
      <div className="relative">
        <button
          type="button"
          title="Line tool color"
          onClick={() => setOpenPopover((p) => (p === "color" ? null : "color"))}
          className={cn(
            "flex h-7 w-7 flex-col items-center justify-center rounded hover:bg-secondary",
            openPopover === "color" ? "bg-secondary text-foreground" : "text-muted-foreground",
          )}
        >
          <Pencil className="h-3.5 w-3.5" />
          <span
            className="mt-0.5 h-[3px] w-4 rounded-full"
            style={{ backgroundColor: drawing.color }}
          />
        </button>
        {openPopover === "color" && (
          <TvColorPalettePopover
            color={drawing.color}
            opacity={drawing.opacity ?? 100}
            onColorChange={(color) => patch({ color })}
            onOpacityChange={(opacity) => patch({ opacity })}
            onClose={() => setOpenPopover(null)}
          />
        )}
      </div>

      {/* Fill color (shapes / channels only) */}
      {isFillable && (
        <div className="relative">
          <button
            type="button"
            title="Background fill color"
            onClick={() => setOpenPopover((p) => (p === "fill" ? null : "fill"))}
            className={cn(
              "flex h-7 w-7 flex-col items-center justify-center rounded hover:bg-secondary",
              openPopover === "fill" ? "bg-secondary text-foreground" : "text-muted-foreground",
            )}
          >
            <PaintBucket className="h-3.5 w-3.5" />
            <span
              className="mt-0.5 h-[3px] w-4 rounded-full"
              style={{ backgroundColor: drawing.fillColor ?? drawing.color }}
            />
          </button>
          {openPopover === "fill" && (
            <TvColorPalettePopover
              color={drawing.fillColor ?? drawing.color}
              opacity={Math.round((drawing.fillOpacity ?? 0.14) * 100)}
              onColorChange={(fillColor) => patch({ fillColor })}
              onOpacityChange={(op) => patch({ fillOpacity: op / 100 })}
              onClose={() => setOpenPopover(null)}
            />
          )}
        </div>
      )}

      {/* Line thickness dropdown (e.g. "— 1px") */}
      {drawing.type !== "text" && (
        <div className="relative">
          <button
            type="button"
            title="Line width"
            onClick={() => setOpenPopover((p) => (p === "width" ? null : "width"))}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded px-2 text-xs font-mono hover:bg-secondary",
              openPopover === "width" ? "bg-secondary text-foreground" : "text-foreground/90",
            )}
          >
            <span className="block w-3.5 rounded-full bg-current" style={{ height: Math.min(4, width) }} />
            <span>{width}px</span>
          </button>
          {openPopover === "width" && (
            <div className="absolute left-0 top-full mt-1.5 z-50 w-28 rounded-lg border border-border bg-card py-1 shadow-2xl text-xs">
              {DRAWING_WIDTHS.map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => {
                    patch({ width: w });
                    setOpenPopover(null);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2.5 px-3 py-1.5 hover:bg-secondary",
                    width === w && "bg-secondary/70 text-primary font-medium",
                  )}
                >
                  <span className="block w-8 rounded-full bg-current" style={{ height: w }} />
                  <span className="font-mono">{w}px</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Line style dropdown */}
      {drawing.type !== "text" && (
        <div className="relative">
          <button
            type="button"
            title="Line style"
            onClick={() => setOpenPopover((p) => (p === "style" ? null : "style"))}
            className={cn(
              "flex h-7 w-8 items-center justify-center rounded hover:bg-secondary",
              openPopover === "style" ? "bg-secondary text-foreground" : "text-muted-foreground",
            )}
          >
            <svg width="18" height="4" viewBox="0 0 18 4" aria-hidden="true">
              <line
                x1="1"
                y1="2"
                x2="17"
                y2="2"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeDasharray={currentDash || undefined}
              />
            </svg>
          </button>
          {openPopover === "style" && (
            <div className="absolute left-0 top-full mt-1.5 z-50 w-36 rounded-lg border border-border bg-card py-1 shadow-2xl text-xs">
              {LINE_STYLES.map(({ style, label, dash }) => (
                <button
                  key={style}
                  type="button"
                  onClick={() => {
                    patch({ lineStyle: style });
                    setOpenPopover(null);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2.5 px-3 py-1.5 hover:bg-secondary",
                    lineStyle === style && "bg-secondary/70 text-primary font-medium",
                  )}
                >
                  <svg width="22" height="4" viewBox="0 0 22 4" aria-hidden="true">
                    <line
                      x1="1"
                      y1="2"
                      x2="21"
                      y2="2"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeDasharray={dash || undefined}
                    />
                  </svg>
                  <span>{label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <ToolbarDivider />

      {/* Settings (single drawing only) */}
      {!isMulti && (
        <button
          type="button"
          title="Settings"
          onClick={() => {
            setOpenPopover(null);
            onOpenSettings();
          }}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>
      )}

      {/* Position stats visibility: always → hover/select → select only */}
      {!isMulti && drawing.type === "position" && (
        <button
          type="button"
          title={`Stats: ${
            resolvePosStatsMode(drawing) === "always"
              ? "always visible"
              : resolvePosStatsMode(drawing) === "hover"
                ? "on hover / select"
                : "on select only"
          } (click to change)`}
          onClick={() => {
            const order: PosStatsMode[] = ["always", "hover", "select"];
            const next = order[(order.indexOf(resolvePosStatsMode(drawing)) + 1) % order.length]!;
            patch({ posStatsMode: next, alwaysShowStats: next === "always" });
          }}
          className={cn(
            "flex h-7 items-center gap-1 rounded px-1.5 text-[10px] font-medium hover:bg-secondary",
            resolvePosStatsMode(drawing) === "always"
              ? "text-muted-foreground hover:text-foreground"
              : "bg-primary/15 text-primary",
          )}
        >
          {resolvePosStatsMode(drawing) === "select" ? (
            <EyeOff className="h-3.5 w-3.5" />
          ) : (
            <Eye className="h-3.5 w-3.5" />
          )}
          <span>
            {resolvePosStatsMode(drawing) === "always"
              ? "Always"
              : resolvePosStatsMode(drawing) === "hover"
                ? "Hover"
                : "Select"}
          </span>
        </button>
      )}

      {/* Add alert */}
      {canAlert && (
        <button
          type="button"
          title={drawing.alertEnabled ? "Manage / toggle alert on line" : "Add alert on line"}
          onClick={() => {
            setOpenPopover(null);
            if (onAddAlert) {
              onAddAlert(drawing);
            } else {
              patch({ alertEnabled: !drawing.alertEnabled });
            }
          }}
          className={cn(
            "flex h-7 w-7 items-center justify-center rounded hover:bg-secondary",
            drawing.alertEnabled ? "bg-amber-400/15 text-amber-400" : "text-muted-foreground hover:text-foreground",
          )}
        >
          <BellPlus className="h-3.5 w-3.5" />
        </button>
      )}

      {/* Lock */}
      <button
        type="button"
        title={drawing.locked ? "Unlock" : "Lock"}
        onClick={() => patch({ locked: !drawing.locked })}
        className={cn(
          "flex h-7 w-7 items-center justify-center rounded hover:bg-secondary",
          drawing.locked ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground",
        )}
      >
        {drawing.locked ? <Lock className="h-3.5 w-3.5" /> : <LockOpen className="h-3.5 w-3.5" />}
      </button>

      {/* Delete */}
      <button
        type="button"
        title={isMulti ? `Remove ${selectedCount} drawings (Del)` : "Remove (Del)"}
        onClick={onRemove}
        className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-[#f23645]/10 hover:text-[#f23645]"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>

      {/* More menu (...) */}
      <div className="relative">
        <button
          type="button"
          title="More"
          onClick={() => setOpenPopover((p) => (p === "more" ? null : "more"))}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>
        {openPopover === "more" && (
          <div className="absolute right-0 top-full mt-1.5 z-50 w-44 rounded-lg border border-border bg-card py-1 shadow-2xl text-xs">
            <button
              type="button"
              onClick={() => {
                onClone();
                setOpenPopover(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-secondary"
            >
              <Copy className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Clone</span>
            </button>
            <button
              type="button"
              onClick={() => {
                patch({ hidden: true });
                setOpenPopover(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-secondary"
            >
              <EyeOff className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Hide</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ── TradingView 4-Tab Drawing Settings Dialog (Screenshot #5) ────────────────

export interface DrawingSettingsProps {
  drawing: DrawingLine;
  /** Current chart timeframe — stamped as createdTf when scoping visibility. */
  currentTf: string;
  /** Live account equity — prefills the position calculator account size. */
  accountEquity?: number;
  /** Symbol contract size (units per 1.0 lot) for the position calculator. */
  symbolContractSize?: number;
  onUpdate: (d: DrawingLine) => void;
  onRemove: () => void;
  onClose: () => void;
}

type SettingsTab = "style" | "text" | "coordinates" | "visibility";

const SETTINGS_TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: "style", label: "Style" },
  { id: "text", label: "Text" },
  { id: "coordinates", label: "Coordinates" },
  { id: "visibility", label: "Visibility" },
];

const FONT_SIZES = [8, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48];

function DialogRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[120px_1fr] items-center gap-3 py-1.5">
      <span className="text-[12.5px] text-foreground">{label}</span>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}

function NumRow({
  label,
  value,
  suffix,
  onChange,
}: {
  label: string;
  value: number | undefined;
  suffix?: string;
  onChange: (v: number) => void;
}) {
  return (
    <DialogRow label={label}>
      <input
        type="number"
        step="any"
        value={value != null && Number.isFinite(value) ? value : ""}
        onChange={(e) => {
          const v = Number.parseFloat(e.target.value);
          if (Number.isFinite(v)) onChange(v);
        }}
        className="h-7 w-36 rounded-md border border-border bg-background/80 px-2.5 text-right font-mono text-xs text-foreground focus:border-primary focus:outline-none"
      />
      {suffix && <span className="text-[11px] text-muted-foreground">{suffix}</span>}
    </DialogRow>
  );
}

function OpacityRow({
  label,
  valuePct,
  onChange,
}: {
  label: string;
  valuePct: number;
  onChange: (pct: number) => void;
}) {
  return (
    <DialogRow label={label}>
      <input
        type="range"
        min={0}
        max={100}
        value={Math.round(valuePct)}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 flex-1 cursor-pointer accent-primary"
        aria-label={label}
      />
      <span className="w-9 text-right font-mono text-[11px] text-muted-foreground">
        {Math.round(valuePct)}%
      </span>
    </DialogRow>
  );
}

function TimeRow({
  label,
  epochSec,
  onChange,
}: {
  label: string;
  epochSec: number | undefined;
  onChange: (epochSec: number) => void;
}) {
  if (epochSec == null) return null;
  return (
    <DialogRow label={label}>
      <input
        type="datetime-local"
        value={epochToDatetimeLocal(epochSec)}
        onChange={(e) => {
          const v = datetimeLocalToEpoch(e.target.value);
          if (v != null) onChange(v);
        }}
        className="h-7 w-full rounded-md border border-border bg-background/80 px-2 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
      />
    </DialogRow>
  );
}

function AlignSegmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; title: string; icon: LucideIcon }>;
  onChange: (v: T) => void;
}) {
  return (
    <DialogRow label={label}>
      <div className="inline-flex overflow-hidden rounded-md border border-border" role="group" aria-label={label}>
        {options.map(({ value: v, title, icon: Icon }) => (
          <button
            key={v}
            type="button"
            title={title}
            aria-label={title}
            aria-pressed={value === v}
            onClick={() => onChange(v)}
            className={cn(
              "flex h-7 w-8 items-center justify-center border-l border-border first:border-l-0",
              value === v
                ? "bg-primary/20 text-primary"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}
          >
            <Icon className="h-3.5 w-3.5" />
          </button>
        ))}
      </div>
    </DialogRow>
  );
}

export function DrawingSettingsDialog(props: DrawingSettingsProps) {
  return <DrawingSettingsDialogInner key={props.drawing.id} {...props} />;
}

function DrawingSettingsDialogInner({
  drawing,
  currentTf,
  accountEquity = 0,
  symbolContractSize = 0,
  onUpdate,
  onClose,
}: DrawingSettingsProps) {
  const [snapshot] = useState<DrawingLine>(() => ({ ...drawing }));
  const [tab, setTab] = useState<SettingsTab>(drawing.type === "text" ? "text" : "style");
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const [allTemplates, setAllTemplates] = useState<DrawingTemplate[]>(() => getTemplates());
  useEffect(() => {
    const sync = () => setAllTemplates(getTemplates());
    window.addEventListener(DRAWING_STYLES_EVENT, sync);
    return () => window.removeEventListener(DRAWING_STYLES_EVENT, sync);
  }, []);
  const templates = allTemplates.filter((t) => !t.toolType || t.toolType === drawing.type);
  const drag = useDragOffset("kandl_pos_drawing_settings");
  const patch = (p: Partial<DrawingLine>) => {
    const next = { ...drawing, ...p };
    onUpdate(next);
    setTypeDefault(next.type, next);
  };

  const isTrend = drawing.type === "trendline";
  const isPos = drawing.type === "position";
  const isFillable = FILLABLE.has(drawing.type);

  const extendMode =
    drawing.extendLeft && drawing.extendRight
      ? "both"
      : drawing.extendLeft
        ? "left"
        : drawing.extendRight
          ? "right"
          : "none";

  const handleCancel = () => {
    onUpdate(snapshot);
    onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onUpdate(snapshot);
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [snapshot, onUpdate, onClose]);

  const title =
    drawing.type === "trendline"
      ? "Trendline"
      : drawing.type.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase());

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px]"
      onClick={handleCancel}
    >
      <div
        role="dialog"
        aria-label={`${title} settings`}
        className="flex w-[390px] max-w-[94vw] max-h-[90dvh] overflow-y-auto flex-col rounded-xl border border-border/90 bg-card shadow-2xl"
        style={drag.style}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          onPointerDown={drag.onPointerDown}
          className="flex cursor-grab select-none items-center justify-between px-5 pt-4 pb-2 active:cursor-grabbing"
        >
          <div className="flex items-center gap-2">
            <span className="text-[16px] font-semibold tracking-tight text-foreground">{title}</span>
            <Pencil className="h-3.5 w-3.5 text-muted-foreground/60" />
          </div>
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Close"
            className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* TradingView 4-Tab Bar (Style | Text | Coordinates | Visibility) */}
        <div role="tablist" className="flex gap-5 border-b border-border/80 px-5">
          {SETTINGS_TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={cn(
                  "relative pb-2.5 pt-1 text-[12.5px] font-medium transition-colors",
                  active
                    ? "text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Tab Body */}
        <div className="max-h-[380px] overflow-y-auto px-5 py-4 space-y-1">
          {tab === "style" && (
            <>
              <DialogRow label="Line">
                <TvColorBox
                  title="Line color"
                  value={drawing.color}
                  fallback="#2962ff"
                  onChange={(color) => patch({ color })}
                />
                <TvSelect
                  value={String(drawing.width ?? 1)}
                  options={DRAWING_WIDTHS.map((w) => ({ value: String(w), label: `${w}px` }))}
                  onChange={(v) => patch({ width: Number(v) })}
                  className="min-w-0 w-18"
                />
                <TvSelect
                  value={drawing.lineStyle ?? "solid"}
                  options={LINE_STYLES.map((s) => ({ value: s.style, label: s.label }))}
                  onChange={(v) => patch({ lineStyle: v })}
                  className="min-w-0 flex-1"
                />
              </DialogRow>

              <OpacityRow
                label="Line opacity"
                valuePct={drawing.opacity ?? 100}
                onChange={(opacity) => patch({ opacity })}
              />

              {isPos && (
                <>
                  <div className="pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                    Position
                  </div>
                  <DialogRow label="Profit / Loss">
                    <TvColorBox
                      title="Profit zone color"
                      value={drawing.profitColor ?? "#089981"}
                      fallback="#089981"
                      onChange={(profitColor) => patch({ profitColor })}
                    />
                    <TvColorBox
                      title="Loss zone color"
                      value={drawing.lossColor ?? "#f23645"}
                      fallback="#f23645"
                      onChange={(lossColor) => patch({ lossColor })}
                    />
                    <TvColorBox
                      title="Entry line color"
                      value={drawing.posEntryColor ?? "#d1d4dc"}
                      fallback="#d1d4dc"
                      onChange={(posEntryColor) => patch({ posEntryColor })}
                    />
                    <span className="text-[11px] text-muted-foreground">profit · loss · entry</span>
                  </DialogRow>
                  <OpacityRow
                    label="Zone fill"
                    valuePct={(drawing.fillOpacity ?? 0.07) * 100}
                    onChange={(pct) => patch({ fillOpacity: pct / 100 })}
                  />
                  <TvCheckbox
                    label="Compact stats mode"
                    checked={Boolean(drawing.compactStats)}
                    onChange={(compactStats) => patch({ compactStats })}
                  />
                  <DialogRow label="Stats">
                    <TvSelect
                      value={resolvePosStatsMode(drawing)}
                      options={[
                        { value: "always", label: "Always visible" },
                        { value: "hover", label: "On hover / select" },
                        { value: "select", label: "On select only" },
                      ]}
                      onChange={(v) =>
                        patch({
                          posStatsMode: v as PosStatsMode,
                          alwaysShowStats: v === "always",
                        })
                      }
                      className="w-full"
                    />
                  </DialogRow>
                  <div className="flex items-center gap-4 py-1.5">
                    <span className="text-[12.5px] text-foreground">Show</span>
                    {(
                      [
                        ["posShowPrice", "Price"],
                        ["posShowPct", "%"],
                        ["posShowMoney", "$"],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className="flex cursor-pointer items-center gap-1.5 text-xs">
                        <input
                          type="checkbox"
                          checked={drawing[key] !== false}
                          onChange={(e) => patch({ [key]: e.target.checked })}
                          className="accent-primary"
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </>
              )}

              {(isTrend || drawing.type === "arrow") && (
                <DialogRow label="Ends">
                  <TvSelect
                    value={drawing.arrowStart ? "arrow" : "normal"}
                    options={[
                      { value: "normal", label: "Normal" },
                      { value: "arrow", label: "Arrow" },
                    ]}
                    onChange={(v) => patch({ arrowStart: v === "arrow" })}
                    className="min-w-0 flex-1"
                  />
                  <TvSelect
                    value={drawing.arrowEnd ? "arrow" : "normal"}
                    options={[
                      { value: "normal", label: "Normal" },
                      { value: "arrow", label: "Arrow" },
                    ]}
                    onChange={(v) => patch({ arrowEnd: v === "arrow" })}
                    className="min-w-0 flex-1"
                  />
                </DialogRow>
              )}

              {isTrend && (
                <>
                  <DialogRow label="Extend">
                    <TvSelect
                      value={extendMode}
                      options={[
                        { value: "none", label: "Don't extend" },
                        { value: "left", label: "Extend left" },
                        { value: "right", label: "Extend right" },
                        { value: "both", label: "Extend both" },
                      ]}
                      onChange={(v) =>
                        patch({
                          extendLeft: v === "left" || v === "both",
                          extendRight: v === "right" || v === "both",
                        })
                      }
                      className="w-full"
                    />
                  </DialogRow>

                  <TvCheckbox
                    label="Middle point"
                    checked={Boolean(drawing.showMidpoint)}
                    onChange={(showMidpoint) => patch({ showMidpoint })}
                  />
                  <TvCheckbox
                    label="Price labels"
                    checked={Boolean(drawing.showPriceLabels)}
                    onChange={(showPriceLabels) => patch({ showPriceLabels })}
                  />

                  <div className="pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                    Info
                  </div>
                  <DialogRow label="Stats">
                    <TvSelect
                      value={drawing.showStats ? "show" : "hidden"}
                      options={[
                        { value: "hidden", label: "Hidden" },
                        { value: "show", label: "Price, bars & angle" },
                      ]}
                      onChange={(v) => patch({ showStats: v === "show" })}
                      className="w-full"
                    />
                  </DialogRow>
                  <DialogRow label="Stats position">
                    <TvSelect
                      value={drawing.statsPosition ?? "right"}
                      disabled={!drawing.showStats}
                      options={[
                        { value: "left", label: "Left" },
                        { value: "center", label: "Center" },
                        { value: "right", label: "Right" },
                      ]}
                      onChange={(v) => patch({ statsPosition: v })}
                      className="w-full"
                    />
                  </DialogRow>
                  <TvCheckbox
                    label="Always show stats"
                    disabled={!drawing.showStats}
                    checked={Boolean(drawing.alwaysShowStats)}
                    onChange={(alwaysShowStats) => patch({ alwaysShowStats })}
                  />
                </>
              )}

              {isFillable && (
                <DialogRow label="Background">
                  <TvColorBox
                    title="Fill color"
                    value={drawing.fillColor ?? drawing.color}
                    fallback={drawing.color}
                    onChange={(fillColor) => patch({ fillColor })}
                  />
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round((drawing.fillOpacity ?? 0.14) * 100)}
                    onChange={(e) => patch({ fillOpacity: Number(e.target.value) / 100 })}
                    className="h-1.5 flex-1 cursor-pointer accent-primary"
                  />
                  <span className="w-9 text-right font-mono text-[11px] text-muted-foreground">
                    {Math.round((drawing.fillOpacity ?? 0.14) * 100)}%
                  </span>
                </DialogRow>
              )}

              {(drawing.type === "fibonacci" || drawing.type === "fibextension") && (
                <DialogRow label="Fib levels">
                  <input
                    type="text"
                    defaultValue={(
                      drawing.fibLevels ??
                      [...(drawing.type === "fibextension" ? FIB_EXT_LEVELS : FIB_LEVELS)]
                    ).join(", ")}
                    onBlur={(e) => {
                      const levels = e.target.value
                        .split(",")
                        .map((s) => Number.parseFloat(s.trim()))
                        .filter((n) => Number.isFinite(n));
                      if (levels.length > 0) patch({ fibLevels: levels });
                    }}
                    className="h-7 w-full rounded-md border border-border bg-background/80 px-2 text-xs text-foreground"
                  />
                </DialogRow>
              )}
            </>
          )}

          {tab === "text" && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <TvColorBox
                  title="Text color"
                  value={drawing.color}
                  fallback="#ffffff"
                  onChange={(color) => patch({ color })}
                />
                <TvSelect
                  value={String(drawing.fontSize ?? 14)}
                  options={FONT_SIZES.map((s) => ({ value: String(s), label: `${s}` }))}
                  onChange={(v) => patch({ fontSize: Number(v) })}
                  className="min-w-0 w-18"
                />
                <button
                  type="button"
                  onClick={() => patch({ bold: !drawing.bold })}
                  className={cn(
                    "h-7 w-7 rounded-md border border-border text-xs font-bold",
                    drawing.bold ? "bg-primary/20 text-primary border-primary/50" : "hover:bg-secondary",
                  )}
                >
                  B
                </button>
                <button
                  type="button"
                  onClick={() => patch({ italic: !drawing.italic })}
                  className={cn(
                    "h-7 w-7 rounded-md border border-border font-serif text-xs italic",
                    drawing.italic ? "bg-primary/20 text-primary border-primary/50" : "hover:bg-secondary",
                  )}
                >
                  I
                </button>
              </div>
              <AlignSegmented<DrawingTextAlignH>
                label="Horizontal align"
                value={resolveTextAlign(drawing).h}
                options={[
                  { value: "left", title: "Left", icon: AlignLeft },
                  { value: "center", title: "Center", icon: AlignCenter },
                  { value: "right", title: "Right", icon: AlignRight },
                ]}
                onChange={(textAlignH) => patch({ textAlignH })}
              />
              <AlignSegmented<DrawingTextAlignV>
                label="Vertical align"
                value={resolveTextAlign(drawing).v}
                options={[
                  { value: "top", title: "Top", icon: AlignStartVertical },
                  { value: "middle", title: "Middle", icon: AlignCenterVertical },
                  { value: "bottom", title: "Bottom", icon: AlignEndVertical },
                ]}
                onChange={(textAlignV) => patch({ textAlignV })}
              />
              <div className="flex items-center gap-5">
                <label className="flex cursor-pointer items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={Boolean(drawing.textBg)}
                    onChange={(e) => patch({ textBg: e.target.checked })}
                    className="accent-primary"
                  />
                  Background
                  <TvColorBox
                    title="Text background color"
                    value={drawing.textBgColor ?? "#1e222d"}
                    fallback="#1e222d"
                    disabled={!drawing.textBg}
                    onChange={(textBgColor) => patch({ textBgColor, textBg: true })}
                  />
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={Boolean(drawing.textBorder)}
                    onChange={(e) => patch({ textBorder: e.target.checked })}
                    className="accent-primary"
                  />
                  Border
                  <TvColorBox
                    title="Text border color"
                    value={drawing.textBorderColor ?? drawing.color}
                    fallback={drawing.color}
                    disabled={!drawing.textBorder}
                    onChange={(textBorderColor) => patch({ textBorderColor, textBorder: true })}
                  />
                </label>
              </div>
              <textarea
                value={drawing.text ?? ""}
                onChange={(e) => patch({ text: e.target.value })}
                placeholder="Add text label…"
                rows={4}
                className="w-full resize-y rounded-md border border-border bg-background/80 px-3 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </div>
          )}

          {tab === "coordinates" && (
            <>
              <NumRow
                label={isPos ? "Entry price" : "#1 (Price)"}
                value={drawing.price}
                onChange={(price) => patch({ price })}
              />
              <TimeRow
                label={isPos ? "Start time" : "#1 (Time)"}
                epochSec={drawing.time}
                onChange={(time) => patch({ time })}
              />
              {drawing.price2 != null && !isPos && (
                <NumRow
                  label="#2 (Price)"
                  value={drawing.price2}
                  onChange={(price2) => patch({ price2 })}
                />
              )}
              {!isPos && (
                <TimeRow
                  label="#2 (Time)"
                  epochSec={drawing.time2}
                  onChange={(time2) => patch({ time2 })}
                />
              )}
              {isPos && (
                <>
                  <NumRow
                    label="Stop price"
                    value={drawing.stopPrice}
                    onChange={(stopPrice) => patch({ stopPrice })}
                  />
                  <NumRow
                    label="Target price"
                    value={drawing.targetPrice}
                    onChange={(targetPrice) => patch({ targetPrice })}
                  />
                  <TimeRow
                    label="End time"
                    epochSec={drawing.time2}
                    onChange={(time2) => patch({ time2 })}
                  />
                  <div className="pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                    Position calculator
                  </div>
                  <NumRow
                    label="Account size"
                    value={drawing.accountSize ?? (accountEquity > 0 ? Math.round(accountEquity) : undefined)}
                    suffix="$"
                    onChange={(accountSize) => patch({ accountSize })}
                  />
                  <DialogRow label="Risk">
                    <input
                      type="number"
                      step="any"
                      value={
                        drawing.riskMode === "amount"
                          ? (drawing.riskAmount ?? "")
                          : (drawing.riskPct ?? 1)
                      }
                      onChange={(e) => {
                        const v = Number.parseFloat(e.target.value);
                        if (!Number.isFinite(v)) return;
                        patch(
                          drawing.riskMode === "amount" ? { riskAmount: v } : { riskPct: v },
                        );
                      }}
                      className="h-7 w-28 rounded-md border border-border bg-background/80 px-2.5 text-right font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                    />
                    <TvSelect
                      value={drawing.riskMode === "amount" ? "amount" : "pct"}
                      options={[
                        { value: "pct", label: "% of account" },
                        { value: "amount", label: "$ amount" },
                      ]}
                      onChange={(v) => patch({ riskMode: v })}
                      className="min-w-0 flex-1"
                    />
                  </DialogRow>
                  <NumRow
                    label="Contract size"
                    value={drawing.contractSize ?? (symbolContractSize > 0 ? symbolContractSize : 1)}
                    suffix="units / lot"
                    onChange={(contractSize) => patch({ contractSize })}
                  />
                  <NumRow
                    label="Leverage"
                    value={drawing.leverage ?? 0}
                    suffix="0 = off"
                    onChange={(leverage) => patch({ leverage })}
                  />
                  <NumRow
                    label="Qty precision"
                    value={drawing.qtyPrecision ?? 2}
                    suffix="decimals"
                    onChange={(qtyPrecision) =>
                      patch({ qtyPrecision: Math.min(8, Math.max(0, Math.round(qtyPrecision))) })
                    }
                  />
                  {(() => {
                    const input = positionCalcInput(drawing, {
                      accountEquity,
                      contractSize: symbolContractSize,
                    });
                    if (!input) return null;
                    const calc = calcPosition(input);
                    if (!calc.hasMoney) {
                      return (
                        <p className="py-1.5 text-[11px] text-muted-foreground">
                          Set account size to see quantity and $ risk.
                        </p>
                      );
                    }
                    return (
                      <p className="py-1.5 font-mono text-[11px] text-muted-foreground">
                        {formatLots(calc, drawing.qtyPrecision ?? 2)} {calc.qtyUnit} · TP{" "}
                        {formatMoney(calc.tpPnl)} · SL {formatMoney(calc.slPnl)} · RR{" "}
                        {calc.rr.toFixed(2)}
                        {calc.leverageCapped ? " · leverage-capped" : ""}
                      </p>
                    );
                  })()}
                </>
              )}
            </>
          )}

          {tab === "visibility" && (
            <div className="space-y-1">
              <p className="pb-1 text-[11px] text-muted-foreground">
                Show this drawing on these timeframes:
              </p>
              {TF_CLASSES.map(({ id, label }) => {
                const classes = visibilityClassesOf(drawing, currentTf);
                const checked = classes.includes(id);
                return (
                  <TvCheckbox
                    key={id}
                    label={label}
                    checked={checked}
                    onChange={(on) => {
                      const next: TfClass[] = on
                        ? [...classes, id]
                        : classes.filter((c) => c !== id);
                      patch({ visibilityClasses: next, visibility: "all" });
                    }}
                  />
                );
              })}
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() =>
                    patch({
                      visibilityClasses: TF_CLASSES.map((c) => c.id),
                      visibility: "all",
                    })
                  }
                  className="h-7 rounded-md border border-border px-3 text-xs hover:bg-secondary"
                >
                  All timeframes
                </button>
                <button
                  type="button"
                  onClick={() =>
                    patch({ visibility: "tf", visibilityClasses: undefined, createdTf: currentTf })
                  }
                  className="h-7 rounded-md border border-border px-3 text-xs hover:bg-secondary"
                >
                  Only {currentTf}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer: Template ▾ (left) | Cancel + Ok (right) */}
        <div className="flex items-center justify-between border-t border-border/80 px-5 py-3">
          <div className="relative">
            <button
              type="button"
              onClick={() => setTemplateMenuOpen((v) => !v)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-secondary"
            >
              <span>Template</span>
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
            {templateMenuOpen && (
              <div className="absolute left-0 bottom-full mb-1.5 z-50 w-48 rounded-lg border border-border bg-card py-1 shadow-2xl text-xs">
                <button
                  type="button"
                  onClick={() => {
                    const name = window.prompt("Template name")?.trim();
                    if (name) {
                      saveTemplate(name, drawing);
                      setAllTemplates(getTemplates());
                    }
                    setTemplateMenuOpen(false);
                  }}
                  className="flex w-full items-center px-3 py-1.5 text-left hover:bg-secondary"
                >
                  Save as…
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTypeDefault(drawing.type, drawing);
                    setTemplateMenuOpen(false);
                  }}
                  className="flex w-full items-center px-3 py-1.5 text-left hover:bg-secondary"
                >
                  Set as default
                </button>
                {templates.length > 0 && (
                  <>
                    <div className="my-1 border-t border-border" />
                    {templates.map((t) => (
                      <div
                        key={`${t.toolType ?? "any"}:${t.name}`}
                        className="group flex w-full items-center hover:bg-secondary"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            patch(t.style);
                            setTemplateMenuOpen(false);
                          }}
                          className="flex-1 truncate px-3 py-1.5 text-left"
                        >
                          {t.name}
                        </button>
                        <button
                          type="button"
                          title={`Delete template "${t.name}"`}
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteTemplate(t.name, t.toolType);
                            setAllTemplates(getTemplates());
                          }}
                          className="mr-1.5 rounded p-0.5 text-muted-foreground/60 opacity-0 group-hover:opacity-100 hover:bg-background hover:text-[#f23645]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCancel}
              className="h-8 rounded-md border border-border px-4 text-xs font-medium text-foreground hover:bg-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-md bg-foreground px-5 text-xs font-semibold text-background hover:opacity-90"
            >
              Ok
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Right-click context menu ─────────────────────────────────────────────────

export interface DrawingContextMenuProps {
  drawing: DrawingLine;
  x: number;
  y: number;
  onClose: () => void;
  onSettings: () => void;
  onDuplicate: () => void;
  onReorder: (dir: "front" | "back") => void;
  onToggleLock: () => void;
  onToggleAlert: () => void;
  onRemove: () => void;
}

function MenuItem({
  icon: Icon,
  label,
  danger,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 px-3 py-1.5 text-xs hover:bg-secondary text-left",
        danger ? "text-[#f23645]" : "text-foreground",
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}

export function DrawingContextMenu({
  drawing,
  x,
  y,
  onClose,
  onSettings,
  onDuplicate,
  onReorder,
  onToggleLock,
  onToggleAlert,
  onRemove,
}: DrawingContextMenuProps) {
  const canAlert = drawing.type === "horizontal" || drawing.type === "horizontal-ray" || drawing.type === "trendline";
  const act = (fn: () => void) => () => {
    fn();
    onClose();
  };
  return (
    <>
      <button
        type="button"
        aria-label="Close menu"
        className="fixed inset-0 z-40 cursor-default"
        onClick={onClose}
      />
      <div
        className="fixed z-40 w-44 rounded-md bg-card border border-border shadow-2xl py-1"
        style={{
          left: Math.max(8, Math.min(x, window.innerWidth - 184)),
          top: Math.max(8, Math.min(y, window.innerHeight - 320)),
        }}
      >
        <MenuItem icon={Settings} label="Settings…" onClick={act(onSettings)} />
        <MenuItem icon={Copy} label="Clone" onClick={act(onDuplicate)} />
        <MenuItem
          icon={ChevronsUp}
          label="Bring to front"
          onClick={act(() => onReorder("front"))}
        />
        <MenuItem icon={ChevronsDown} label="Send to back" onClick={act(() => onReorder("back"))} />
        <MenuItem
          icon={drawing.locked ? LockOpen : Lock}
          label={drawing.locked ? "Unlock" : "Lock"}
          onClick={act(onToggleLock)}
        />
        {canAlert && (
          <MenuItem
            icon={BellPlus}
            label={drawing.alertEnabled ? "Remove alert" : "Add alert"}
            onClick={act(onToggleAlert)}
          />
        )}
        <div className="my-1 border-t border-border/60" />
        <MenuItem icon={Trash2} label="Remove" danger onClick={act(onRemove)} />
      </div>
    </>
  );
}
