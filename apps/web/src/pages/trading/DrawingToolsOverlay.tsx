import {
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
import { useEffect, useId, useRef, useState } from "react";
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
import {
  effectivePositionLevels,
  normalizedPositionDrawing,
} from "../../lib/chart-plugins/drawing-tools/position-live.ts";
import {
  dateLabelOn,
  priceLabelsOn,
  textColorOf,
  toolCaps,
} from "../../lib/chart-plugins/drawing-tools/settings-model.ts";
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

const FILLABLE = new Set([
  "rectangle",
  "ellipse",
  "triangle",
  "channel",
  "flat-channel",
  "date-range",
  "price-range",
]);

/**
 * In-panel drawing-template menu (TradingView-style), shared by the floating
 * toolbar and the settings footer. Saving is an inline name field inside the
 * menu — never a native browser dialog. Esc backs out of the
 * inline save (then closes the menu) without touching the drawing or closing
 * the settings panel; Enter saves. Drawing templates are unlimited local
 * style presets — the free2/pro5/premium7 quota is for chart templates and
 * layouts, not these, so no limit messaging applies here.
 */
function DrawingTemplateMenu({
  templates,
  onApply,
  onSave,
  onSetDefault,
  onDelete,
  onClose,
  className,
}: {
  templates: DrawingTemplate[];
  onApply: (t: DrawingTemplate) => void;
  /** overwrite=true when the user confirmed replacing a same-named template. */
  onSave: (name: string, overwrite: boolean) => void;
  onSetDefault: () => void;
  onDelete: (t: DrawingTemplate) => void;
  onClose: () => void;
  className?: string;
}) {
  const nameInputId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  // Outside click closes the menu (the toggle button is excluded so its
  // own click can toggle instead of close-then-reopen).
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || menuRef.current?.contains(target)) return;
      if (target.closest('[data-template-toggle="true"]')) return;
      onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [onClose]);
  const [mode, setMode] = useState<"list" | "save" | "overwrite">("list");
  const [name, setName] = useState("");
  const trimmed = name.trim();
  const duplicate = templates.find((t) => t.name.toLowerCase() === trimmed.toLowerCase());

  const submit = (force = false) => {
    if (!trimmed) return;
    if (duplicate && !force) {
      setMode("overwrite");
      return;
    }
    onSave(duplicate ? duplicate.name : trimmed, Boolean(duplicate));
    onClose();
  };

  const cancelSave = () => {
    setName("");
    setMode("list");
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Drawing templates"
      data-template-menu="true"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        if (mode === "overwrite") setMode("save");
        else if (mode === "save") cancelSave();
        else onClose();
      }}
      className={cn(
        "z-50 max-h-[320px] w-64 max-w-[calc(100vw-32px)] overflow-y-auto rounded-lg border border-border bg-card py-1 text-xs shadow-2xl",
        className,
      )}
    >
      {mode === "save" && (
        <div className="space-y-2 p-3">
          <label
            htmlFor={nameInputId}
            className="block text-xs font-medium text-foreground"
          >
            Template name
          </label>
          <input
            id={nameInputId}
            type="text"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              // Keep chart shortcuts / panel Enter+Esc handling out of typing.
              e.stopPropagation();
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                cancelSave();
              }
            }}
            placeholder="e.g. My trendline"
            className="h-8 w-full min-w-0 rounded-md border border-border bg-background/80 px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={cancelSave}
              className="h-7 rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!trimmed}
              onClick={() => submit()}
              className="h-7 rounded-md bg-foreground px-3 text-xs font-semibold text-background hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Save
            </button>
          </div>
        </div>
      )}

      {mode === "overwrite" && duplicate && (
        <div className="space-y-2 p-3">
          <p className="text-xs leading-snug text-foreground">
            A template named <span className="font-semibold">“{duplicate.name}”</span> already
            exists. Replace it with the current style?
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setMode("save")}
              className="h-7 rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-secondary"
            >
              Rename
            </button>
            <button
              type="button"
              autoFocus
              onClick={() => submit(true)}
              className="h-7 rounded-md bg-foreground px-3 text-xs font-semibold text-background hover:opacity-90"
            >
              Overwrite
            </button>
          </div>
        </div>
      )}

      {mode === "list" && (
        <>
          <button
            type="button"
            onClick={() => setMode("save")}
            className="flex w-full items-center px-3 py-1.5 text-left text-foreground hover:bg-secondary"
          >
            Save as…
          </button>
          <button
            type="button"
            onClick={() => {
              onSetDefault();
              onClose();
            }}
            className="flex w-full items-center px-3 py-1.5 text-left text-foreground hover:bg-secondary"
          >
            Set as default
          </button>
          <div className="my-1 border-t border-border" />
          {templates.length === 0 ? (
            <p className="px-3 py-1.5 text-muted-foreground">No saved templates yet.</p>
          ) : (
            templates.map((t) => (
              <div
                key={`${t.toolType ?? "any"}:${t.name}`}
                className="group flex w-full items-center hover:bg-secondary"
              >
                <button
                  type="button"
                  onClick={() => {
                    onApply(t);
                    onClose();
                  }}
                  className="min-w-0 flex-1 truncate px-3 py-1.5 text-left text-foreground"
                >
                  {t.name}
                </button>
                <button
                  type="button"
                  title={`Delete template "${t.name}"`}
                  aria-label={`Delete template "${t.name}"`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(t);
                  }}
                  className="mr-1.5 shrink-0 rounded p-0.5 text-muted-foreground opacity-60 hover:bg-background hover:text-sell focus:opacity-100 group-hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))
          )}
        </>
      )}
    </div>
  );
}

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
  return <div className="mx-0.5 h-4 border-l border-border" />;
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
  const drag = useDragOffset("kandl_pos_drawing_toolbar", "[data-drag-panel='drawing-toolbar']");
  const isMulti = selectedCount > 1;
  const patch = (p: Partial<DrawingLine>) => {
    if (isMulti && onPatchAll) {
      onPatchAll(p);
      return;
    }
    onUpdate({ ...drawing, ...p });
  };

  const width = drawing.width ?? 1;
  const lineStyle = drawing.lineStyle ?? "solid";
  const currentDash = LINE_STYLES.find((s) => s.style === lineStyle)?.dash ?? "";
  const isFillable = isMulti || FILLABLE.has(drawing.type);
  const canAlert = !isMulti && (drawing.type === "horizontal" || drawing.type === "horizontal-ray" || drawing.type === "trendline");

  return (
    <div
      data-drag-panel="drawing-toolbar"
      style={drag.style}
      onMouseDown={(e) => e.stopPropagation()}
      className="absolute top-3 right-[104px] z-30 flex items-center gap-0.5 rounded-lg border border-border bg-card px-1.5 py-1 shadow-2xl select-none max-sm:left-2 max-sm:right-2 max-sm:top-2 max-sm:flex-wrap"
    >
      {/* Drag grip */}
      <div
        onPointerDown={drag.onPointerDown}
        title="Drag toolbar"
        className="flex h-7 w-4 cursor-grab items-center justify-center text-muted-foreground hover:text-foreground active:cursor-grabbing"
      >
        <GripVertical className="h-3.5 w-3.5" />
      </div>

      {isMulti && (
        <span className="mr-0.5 rounded bg-primary/15 px-1.5 py-0.5 text-xs font-semibold text-primary tabular-nums">
          {selectedCount} selected
        </span>
      )}

      {/* Templates dropdown */}
      <div className="relative">
        <button
          type="button"
          title="Templates"
          data-template-toggle="true"
          aria-haspopup="menu"
          aria-expanded={openPopover === "templates"}
          onClick={() => setOpenPopover((p) => (p === "templates" ? null : "templates"))}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <Bookmark className="h-3.5 w-3.5" />
        </button>
        {openPopover === "templates" && (
          <DrawingTemplateMenu
            templates={templates}
            onApply={(t) => patch(t.style)}
            onSave={(name, overwrite) => {
              if (overwrite) deleteTemplate(name);
              saveTemplate(name, drawing);
              setAllTemplates(getTemplates());
            }}
            onSetDefault={() => setTypeDefault(drawing.type, drawing)}
            onDelete={(t) => {
              deleteTemplate(t.name, t.toolType);
              setAllTemplates(getTemplates());
            }}
            onClose={() => setOpenPopover(null)}
            className="absolute left-0 top-full mt-1.5"
          />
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
            "flex h-7 items-center gap-1 rounded px-1.5 text-xs font-medium hover:bg-secondary",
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
            drawing.alertEnabled ? "bg-warning/15 text-warning" : "text-muted-foreground hover:text-foreground",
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
        className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-sell/10 hover:text-sell"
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
    <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3 py-1.5 sm:grid-cols-[110px_minmax(0,1fr)]">
      <span className="min-w-0 text-[12.5px] leading-snug text-foreground">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>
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
        className="h-7 w-36 min-w-0 max-w-full flex-1 rounded-md border border-border bg-background/80 px-2.5 text-right font-mono text-xs text-foreground focus:border-primary focus:outline-none sm:flex-none"
      />
      {suffix && (
        <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">{suffix}</span>
      )}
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
  // Opacity is always the full 0–100% range; a tasteful default must never
  // become the slider cap.
  const pct = Math.min(100, Math.max(0, Math.round(valuePct)));
  return (
    <DialogRow label={label}>
      <input
        type="range"
        min={0}
        max={100}
        value={pct}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 min-w-0 flex-1 cursor-pointer accent-primary"
        aria-label={label}
      />
      <span className="w-9 shrink-0 whitespace-nowrap text-right font-mono text-xs text-muted-foreground">
        {pct}%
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
        className="h-7 w-full min-w-0 rounded-md border border-border bg-background/80 px-2 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
      />
    </DialogRow>
  );
}

/** Line-style picker that draws the style instead of naming it. */
function LineStyleSegmented({
  value,
  onChange,
}: {
  value: DrawingLineStyle;
  onChange: (v: DrawingLineStyle) => void;
}) {
  return (
    <div
      className="inline-flex overflow-hidden rounded-md border border-border"
      role="group"
      aria-label="Line style"
    >
      {LINE_STYLES.map(({ style, label }) => (
        <button
          key={style}
          type="button"
          title={label}
          aria-label={label}
          aria-pressed={value === style}
          onClick={() => onChange(style)}
          className={cn(
            "flex h-7 w-9 items-center justify-center border-l border-border first:border-l-0",
            value === style
              ? "bg-primary/20 text-primary"
              : "text-muted-foreground hover:bg-secondary hover:text-foreground",
          )}
        >
          <span
            className="block w-5"
            style={{ borderTop: `2px ${style === "solid" ? "solid" : style} currentColor` }}
          />
        </button>
      ))}
    </div>
  );
}

/** Width picker that draws the stroke weight. */
function WidthSegmented({
  value,
  options,
  onChange,
}: {
  value: number;
  options: readonly number[];
  onChange: (v: number) => void;
}) {
  return (
    <div
      className="inline-flex overflow-hidden rounded-md border border-border"
      role="group"
      aria-label="Line width"
    >
      {options.map((w) => (
        <button
          key={w}
          type="button"
          title={`${w}px`}
          aria-label={`${w}px width`}
          aria-pressed={value === w}
          onClick={() => onChange(w)}
          className={cn(
            "flex h-7 w-7 items-center justify-center border-l border-border first:border-l-0",
            value === w
              ? "bg-primary/20 text-primary"
              : "text-muted-foreground hover:bg-secondary hover:text-foreground",
          )}
        >
          <span className="block w-4 bg-current" style={{ height: Math.min(w, 6) }} />
        </button>
      ))}
    </div>
  );
}

const PLACEMENT_H: DrawingTextAlignH[] = ["left", "center", "right"];
const PLACEMENT_V: DrawingTextAlignV[] = ["top", "middle", "bottom"];

/**
 * One 3x3 placement picker instead of TradingView's two alignment
 * dropdowns: the tool's line (or box) is drawn through the grid and the
 * dot shows where the text sits relative to it.
 */
function PlacementPicker({
  value,
  orientation,
  onChange,
}: {
  value: { h: DrawingTextAlignH; v: DrawingTextAlignV };
  orientation: "line" | "vertical" | "box";
  onChange: (h: DrawingTextAlignH, v: DrawingTextAlignV) => void;
}) {
  return (
    <DialogRow label="Placement">
      <div className="relative grid grid-cols-3 overflow-hidden rounded-md border border-border">
        {orientation === "line" && (
          <span className="pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-muted-foreground/50" />
        )}
        {orientation === "vertical" && (
          <span className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-muted-foreground/50" />
        )}
        {orientation === "box" && (
          <span className="pointer-events-none absolute inset-[5px] rounded-[3px] border border-muted-foreground/40" />
        )}
        {PLACEMENT_V.map((v) =>
          PLACEMENT_H.map((h) => {
            const active = value.h === h && value.v === v;
            return (
              <button
                key={`${v}-${h}`}
                type="button"
                title={`${v} ${h}`}
                aria-label={`Text placement ${v} ${h}`}
                aria-pressed={active}
                onClick={() => onChange(h, v)}
                className={cn(
                  "relative flex h-6 w-8 items-center justify-center",
                  active ? "bg-primary/20" : "hover:bg-secondary",
                )}
              >
                <span
                  className={cn(
                    "block h-1.5 w-1.5 rounded-full",
                    active ? "bg-primary" : "bg-muted-foreground/50",
                  )}
                />
              </button>
            );
          }),
        )}
      </div>
      <span className="whitespace-nowrap text-xs capitalize text-muted-foreground">
        {value.v} · {value.h}
      </span>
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
  const drag = useDragOffset("kandl_pos_drawing_settings", "[data-drag-panel='drawing-settings']");
  // Live preview only: the drawing updates on the chart, but per-type
  // defaults/templates are written on Ok or explicit save — never per
  // keystroke — so Cancel is a true revert of everything.
  const patch = (p: Partial<DrawingLine>) => {
    onUpdate({ ...drawing, ...p });
  };

  const caps = toolCaps(drawing.type);
  const isPos = drawing.type === "position";
  // Direction-normalized TP/SL for display + calculator: a legacy
  // inverted-anchor position shows Stop on the loss side and Target on
  // the profit side, matching its zones. Editing either field writes
  // BOTH levels back normalized (same two prices, identities fixed) so
  // the stored drawing heals on first edit without moving geometry.
  const posLevels = isPos ? effectivePositionLevels(drawing) : null;
  const isFillable = FILLABLE.has(drawing.type);
  const tabs = SETTINGS_TABS.filter(
    (t) => (t.id !== "text" || caps.text) && (t.id !== "style" || caps.line),
  );
  const activeTab = tabs.some((t) => t.id === tab) ? tab : tabs[0]!.id;
  const widthOptions =
    drawing.type === "highlighter"
      ? [6, 12, 18, 24]
      : drawing.type === "brush"
        ? [1, 2, 4, 6]
        : DRAWING_WIDTHS;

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

  const handleOk = () => {
    setTypeDefault(drawing.type, drawing);
    onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (templateMenuOpen) {
        if (e.key === "Escape") setTemplateMenuOpen(false);
        return;
      }
      if (e.key === "Escape") {
        onUpdate(snapshot);
        onClose();
      } else if (
        e.key === "Enter" &&
        !(e.target instanceof HTMLTextAreaElement) &&
        !(e.target instanceof HTMLSelectElement) &&
        !(e.target instanceof HTMLInputElement)
      ) {
        setTypeDefault(drawing.type, drawing);
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [snapshot, drawing, onUpdate, onClose, templateMenuOpen]);

  const title =
    drawing.type === "trendline"
      ? "Trendline"
      : drawing.type.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase());

  return (
    <div
      data-drag-panel="drawing-settings"
      role="dialog"
      aria-label={`${title} settings`}
      className="fixed right-3 top-14 z-50 flex max-h-[calc(100dvh-72px)] w-[440px] max-w-[calc(100vw-24px)] flex-col rounded-xl border border-border bg-card shadow-2xl"
      style={drag.style}
    >
        {/* Header */}
        <div
          onPointerDown={drag.onPointerDown}
          className="flex cursor-grab select-none items-center justify-between px-4 pt-4 pb-2 active:cursor-grabbing sm:px-5"
        >
          <div className="flex items-center gap-2">
            <span className="text-[16px] font-semibold tracking-tight text-foreground">{title}</span>
            <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
          </div>
          <button
            type="button"
            onClick={handleOk}
            aria-label="Close"
            className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* TradingView 4-Tab Bar (Style | Text | Coordinates | Visibility) */}
        <div role="tablist" className="flex gap-4 border-b border-border px-4 sm:gap-5 sm:px-5">
          {tabs.map((t) => {
            const active = activeTab === t.id;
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
        <div className="max-h-[380px] min-h-0 overflow-y-auto px-4 py-4 space-y-1 sm:px-5">
          {activeTab === "style" && (
            <>
              <DialogRow label="Line">
                <TvColorBox
                  title="Line color"
                  value={drawing.color}
                  fallback="#2962ff"
                  onChange={(color) => patch({ color })}
                />
                <WidthSegmented
                  value={drawing.width ?? (drawing.type === "highlighter" ? 12 : 1)}
                  options={widthOptions}
                  onChange={(width) => patch({ width })}
                />
                <LineStyleSegmented
                  value={drawing.lineStyle ?? "solid"}
                  onChange={(lineStyle) => patch({ lineStyle })}
                />
              </DialogRow>

              <OpacityRow
                label="Line opacity"
                valuePct={drawing.opacity ?? 100}
                onChange={(opacity) => patch({ opacity })}
              />

              {isPos && (
                <>
                  <div className="pt-3 pb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Position
                  </div>
                  <DialogRow label="Zone colors">
                    {(
                      [
                        {
                          label: "Profit",
                          title: "Profit zone color",
                          value: drawing.profitColor ?? "#089981",
                          fallback: "#089981",
                          onChange: (profitColor: string) => patch({ profitColor }),
                        },
                        {
                          label: "Loss",
                          title: "Loss zone color",
                          value: drawing.lossColor ?? "#f23645",
                          fallback: "#f23645",
                          onChange: (lossColor: string) => patch({ lossColor }),
                        },
                        {
                          label: "Entry",
                          title: "Entry line color",
                          value: drawing.posEntryColor ?? "#d1d4dc",
                          fallback: "#d1d4dc",
                          onChange: (posEntryColor: string) => patch({ posEntryColor }),
                        },
                      ] as const
                    ).map((swatch) => (
                      <span
                        key={swatch.label}
                        className="flex shrink-0 flex-col items-center gap-1"
                      >
                        <TvColorBox
                          title={swatch.title}
                          value={swatch.value}
                          fallback={swatch.fallback}
                          onChange={swatch.onChange}
                        />
                        <span className="whitespace-nowrap text-[11px] leading-none text-muted-foreground">
                          {swatch.label}
                        </span>
                      </span>
                    ))}
                  </DialogRow>
                  <OpacityRow
                    label="Zone fill"
                    valuePct={(drawing.fillOpacity ?? 0.07) * 100}
                    onChange={(pct) => patch({ fillOpacity: pct / 100 })}
                  />
                  <TvCheckbox
                    label="Compact stats (one line)"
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
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-1.5">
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

              {caps.ends && (
                <DialogRow label="Ends">
                  <TvSelect
                    value={drawing.arrowStart ? "arrow" : "normal"}
                    options={[
                      { value: "normal", label: "Start: normal" },
                      { value: "arrow", label: "Start: arrow" },
                    ]}
                    onChange={(v) => patch({ arrowStart: v === "arrow" })}
                    className="min-w-0 flex-1"
                  />
                  <TvSelect
                    value={
                      drawing.type === "arrow"
                        ? drawing.arrowEnd === false
                          ? "normal"
                          : "arrow"
                        : drawing.arrowEnd
                          ? "arrow"
                          : "normal"
                    }
                    options={[
                      { value: "normal", label: "End: normal" },
                      { value: "arrow", label: "End: arrow" },
                    ]}
                    onChange={(v) => patch({ arrowEnd: v === "arrow" })}
                    className="min-w-0 flex-1"
                  />
                </DialogRow>
              )}

              {(caps.extend === "segment" || caps.extend === "channel") && (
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
              )}
              {caps.extend === "pitchfork" && (
                <TvCheckbox
                  label="Extend right"
                  checked={drawing.extendRight !== false}
                  onChange={(extendRight) => patch({ extendRight })}
                />
              )}
              {caps.extend === "rect-right" && (
                <TvCheckbox
                  label="Extend right"
                  checked={Boolean(drawing.extendRight)}
                  onChange={(extendRight) => patch({ extendRight })}
                />
              )}

              {caps.priceLabels && (
                <TvCheckbox
                  label="Price labels"
                  checked={priceLabelsOn(drawing)}
                  onChange={(showPriceLabels) => patch({ showPriceLabels })}
                />
              )}
              {caps.dateLabel && (
                <TvCheckbox
                  label="Date label"
                  checked={dateLabelOn(drawing)}
                  onChange={(showDateLabel) => patch({ showDateLabel })}
                />
              )}

              {caps.stats && (
                <>
                  <div className="pt-3 pb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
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
                    aria-label="Background opacity"
                    value={Math.round((drawing.fillOpacity ?? 0.14) * 100)}
                    onChange={(e) => patch({ fillOpacity: Number(e.target.value) / 100 })}
                    className="h-1.5 min-w-0 flex-1 cursor-pointer accent-primary"
                  />
                  <span className="w-9 shrink-0 whitespace-nowrap text-right font-mono text-xs text-muted-foreground">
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
                    className="h-7 w-full min-w-0 rounded-md border border-border bg-background/80 px-2 text-xs text-foreground"
                  />
                </DialogRow>
              )}
              {(drawing.type === "fibonacci" || drawing.type === "fibextension") && (
                <OpacityRow
                  label="Band opacity"
                  valuePct={(drawing.fillOpacity ?? 0.08) * 100}
                  onChange={(pct) => patch({ fillOpacity: pct / 100 })}
                />
              )}
            </>
          )}

          {activeTab === "text" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <TvColorBox
                  title="Text color"
                  value={textColorOf(drawing)}
                  fallback="#ffffff"
                  onChange={(textColor) => patch({ textColor })}
                />
                <TvSelect
                  value={String(drawing.fontSize ?? 14)}
                  options={FONT_SIZES.map((s) => ({ value: String(s), label: `${s}` }))}
                  onChange={(v) => patch({ fontSize: Number(v) })}
                  className="w-[72px] shrink-0"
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
              <PlacementPicker
                value={resolveTextAlign(drawing)}
                orientation={
                  drawing.type === "vertical"
                    ? "vertical"
                    : FILLABLE.has(drawing.type) ||
                        drawing.type === "position" ||
                        drawing.type === "fibonacci" ||
                        drawing.type === "fibextension"
                      ? "box"
                      : "line"
                }
                onChange={(textAlignH, textAlignV) => patch({ textAlignH, textAlignV })}
              />
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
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
                placeholder={drawing.type === "price-label" ? "Blank = live price" : "Add text"}
                rows={4}
                className="w-full resize-y rounded-md border border-border bg-background/80 px-3 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </div>
          )}

          {activeTab === "coordinates" && (
            <>
              {/* Only anchors the tool actually uses — no dead rows:
                  horizontal = price only, vertical = time only. */}
              {drawing.type !== "vertical" && (
                <NumRow
                  label={
                    isPos
                      ? "Entry price"
                      : drawing.type === "horizontal" ||
                          drawing.type === "horizontal-ray" ||
                          drawing.type === "cross-line" ||
                          drawing.type === "price-label"
                        ? "Price"
                        : drawing.type === "path" ||
                            drawing.type === "brush" ||
                            drawing.type === "highlighter"
                          ? "Start price"
                          : "#1 (Price)"
                  }
                  value={drawing.price}
                  onChange={(price) => {
                    if (drawing.points && drawing.points.length > 0) {
                      const points = drawing.points.map((pt, i) =>
                        i === 0 ? { ...pt, price } : pt,
                      );
                      patch({ price, points });
                    } else {
                      patch({ price });
                    }
                  }}
                />
              )}
              {drawing.type !== "horizontal" && (
                <TimeRow
                  label={
                    isPos
                      ? "Start time"
                      : drawing.type === "vertical" ||
                          drawing.type === "cross-line" ||
                          drawing.type === "horizontal-ray" ||
                          drawing.type === "price-label" ||
                          drawing.type === "text"
                        ? "Time"
                        : drawing.type === "path" ||
                            drawing.type === "brush" ||
                            drawing.type === "highlighter"
                          ? "Start time"
                          : "#1 (Time)"
                  }
                  epochSec={drawing.time}
                  onChange={(time) => {
                    if (drawing.points && drawing.points.length > 0) {
                      const points = drawing.points.map((pt, i) =>
                        i === 0 ? { ...pt, time } : pt,
                      );
                      patch({ time, points });
                    } else {
                      patch({ time });
                    }
                  }}
                />
              )}
              {!isPos &&
                drawing.type !== "horizontal" &&
                drawing.type !== "horizontal-ray" &&
                drawing.type !== "vertical" &&
                drawing.type !== "cross-line" &&
                drawing.type !== "price-label" &&
                drawing.type !== "text" && (
                  <>
                    <NumRow
                      label={
                        drawing.type === "path" ||
                        drawing.type === "brush" ||
                        drawing.type === "highlighter"
                          ? "End price"
                          : "#2 (Price)"
                      }
                      value={drawing.price2}
                      onChange={(price2) => {
                        if (drawing.points && drawing.points.length > 0) {
                          const points = drawing.points.map((pt, i) =>
                            i === drawing.points!.length - 1 ? { ...pt, price: price2 } : pt,
                          );
                          patch({ price2, points });
                        } else {
                          patch({ price2 });
                        }
                      }}
                    />
                    <TimeRow
                      label={
                        drawing.type === "path" ||
                        drawing.type === "brush" ||
                        drawing.type === "highlighter"
                          ? "End time"
                          : "#2 (Time)"
                      }
                      epochSec={drawing.time2}
                      onChange={(time2) => {
                        if (drawing.points && drawing.points.length > 0) {
                          const points = drawing.points.map((pt, i) =>
                            i === drawing.points!.length - 1 ? { ...pt, time: time2 } : pt,
                          );
                          patch({ time2, points });
                        } else {
                          patch({ time2 });
                        }
                      }}
                    />
                  </>
                )}
              {(drawing.type === "channel" ||
                drawing.type === "flat-channel" ||
                drawing.type === "arc" ||
                drawing.type === "pitchfork") && (
                <>
                  <NumRow
                    label="#3 (Price)"
                    value={drawing.price3}
                    onChange={(price3) => patch({ price3 })}
                  />
                  <TimeRow
                    label="#3 (Time)"
                    epochSec={drawing.time3}
                    onChange={(time3) => patch({ time3 })}
                  />
                </>
              )}
              {isPos && (
                <>
                  <NumRow
                    label="Stop price"
                    value={posLevels?.stop ?? drawing.stopPrice}
                    onChange={(stopPrice) =>
                      patch(
                        posLevels?.swapped
                          ? { stopPrice, targetPrice: posLevels.target }
                          : { stopPrice },
                      )
                    }
                  />
                  <NumRow
                    label="Target price"
                    value={posLevels?.target ?? drawing.targetPrice}
                    onChange={(targetPrice) =>
                      patch(
                        posLevels?.swapped
                          ? { targetPrice, stopPrice: posLevels.stop }
                          : { targetPrice },
                      )
                    }
                  />
                  <TimeRow
                    label="End time"
                    epochSec={drawing.time2}
                    onChange={(time2) => patch({ time2 })}
                  />
                  <div className="pt-3 pb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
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
                      className="h-7 w-28 min-w-0 flex-1 rounded-md border border-border bg-background/80 px-2.5 text-right font-mono text-xs text-foreground focus:border-primary focus:outline-none sm:flex-none"
                    />
                    <TvSelect
                      value={drawing.riskMode === "amount" ? "amount" : "pct"}
                      options={[
                        { value: "pct", label: "% of acc." },
                        { value: "amount", label: "$ amount" },
                      ]}
                      onChange={(v) => patch({ riskMode: v })}
                      className="min-w-0 flex-1"
                    />
                  </DialogRow>
                  <NumRow
                    label="Contract size"
                    value={drawing.contractSize ?? (symbolContractSize > 0 ? symbolContractSize : 1)}
                    suffix="units/lot"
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
                    suffix="dec."
                    onChange={(qtyPrecision) =>
                      patch({ qtyPrecision: Math.min(8, Math.max(0, Math.round(qtyPrecision))) })
                    }
                  />
                  {(() => {
                    const input = positionCalcInput(normalizedPositionDrawing(drawing), {
                      accountEquity,
                      contractSize: symbolContractSize,
                    });
                    if (!input) return null;
                    const calc = calcPosition(input);
                    if (!calc.hasMoney) {
                      return (
                        <p className="py-1.5 text-xs text-muted-foreground">
                          Set account size to see quantity and $ risk.
                        </p>
                      );
                    }
                    return (
                      <p className="py-1.5 font-mono text-xs leading-relaxed text-muted-foreground">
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

          {activeTab === "visibility" && (
            <div className="space-y-1">
              <p className="pb-1 text-xs text-muted-foreground">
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
              <div className="flex flex-wrap gap-2 pt-2">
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
        <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-3 sm:px-5">
          <div className="relative">
            <button
              type="button"
              data-template-toggle="true"
              aria-haspopup="menu"
              aria-expanded={templateMenuOpen}
              onClick={() => setTemplateMenuOpen((v) => !v)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-secondary"
            >
              <span>Template</span>
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
            {templateMenuOpen && (
              <DrawingTemplateMenu
                templates={templates}
                onApply={(t) => patch(t.style)}
                onSave={(name, overwrite) => {
                  if (overwrite) deleteTemplate(name);
                  saveTemplate(name, drawing);
                  setAllTemplates(getTemplates());
                }}
                onSetDefault={() => setTypeDefault(drawing.type, drawing)}
                onDelete={(t) => {
                  deleteTemplate(t.name, t.toolType);
                  setAllTemplates(getTemplates());
                }}
                onClose={() => setTemplateMenuOpen(false)}
                className="absolute bottom-full left-0 mb-1.5"
              />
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
              onClick={handleOk}
              className="h-8 rounded-md bg-foreground px-5 text-xs font-semibold text-background hover:opacity-90"
            >
              Ok
            </button>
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
        danger ? "text-sell" : "text-foreground",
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
