import { LayoutGrid } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/utils.ts";
import {
  LAYOUT_KINDS,
  LAYOUT_LABELS,
  type LayoutKind,
  type LayoutSyncPrefs,
  type MultiChartLayout,
} from "./multiChartLayout.ts";

/**
 * TradingView-style layout picker: grid icon in the top toolbar opens a
 * small popover with layout thumbnails (CSS miniatures) and the
 * "Sync in layout" toggles beneath. Quiet chrome — no pills, no badges.
 */

const THUMB_CELLS: Record<LayoutKind, string> = {
  single: "grid-cols-1 grid-rows-1",
  "two-cols": "grid-cols-2 grid-rows-1",
  "two-rows": "grid-cols-1 grid-rows-2",
  "three-cols": "grid-cols-3 grid-rows-1",
  "three-main": "grid-cols-2 grid-rows-2",
  "four-grid": "grid-cols-2 grid-rows-2",
};

function LayoutThumb({ kind }: { kind: LayoutKind }) {
  const cells =
    kind === "single"
      ? 1
      : kind === "two-cols" || kind === "two-rows"
        ? 2
        : kind === "four-grid"
          ? 4
          : 3;
  return (
    <span className={cn("grid h-7 w-10 gap-[2px]", THUMB_CELLS[kind])} aria-hidden>
      {Array.from({ length: cells }, (_, i) => (
        <span
          key={i}
          className={cn(
            "rounded-[2px] border border-current opacity-70",
            kind === "three-main" && i === 0 && "row-span-2",
          )}
        />
      ))}
    </span>
  );
}

const SYNC_ROWS: Array<{ key: keyof LayoutSyncPrefs; label: string; hint: string }> = [
  { key: "symbol", label: "Symbol", hint: "All charts follow the pair" },
  { key: "interval", label: "Interval", hint: "All charts follow the timeframe" },
  { key: "crosshair", label: "Crosshair", hint: "Same moment marked — view stays put" },
  { key: "time", label: "Scroll & zoom", hint: "Panning or zooming moves every chart" },
];

export function LayoutPicker({
  layout,
  onSelectKind,
  onSyncChange,
}: {
  layout: MultiChartLayout;
  onSelectKind: (kind: LayoutKind) => void;
  onSyncChange: (key: keyof LayoutSyncPrefs, value: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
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

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={`Chart layout: ${LAYOUT_LABELS[layout.kind]}`}
        aria-label="Chart layout"
        aria-expanded={open}
        className={cn(
          "inline-flex min-h-9 items-center p-1.5 rounded-md transition-colors sm:min-h-0",
          layout.kind !== "single"
            ? "bg-secondary text-foreground"
            : "text-muted-foreground hover:bg-secondary hover:text-foreground",
        )}
      >
        <LayoutGrid className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Select chart layout"
          className="fixed left-1/2 top-14 z-50 w-[248px] -translate-x-1/2 rounded-lg border border-border bg-card p-2.5 shadow-2xl sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-1 sm:translate-x-0"
        >
          <div className="px-0.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Layout
          </div>
          <div className="grid grid-cols-3 gap-1">
            {LAYOUT_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                title={LAYOUT_LABELS[kind]}
                aria-label={LAYOUT_LABELS[kind]}
                aria-pressed={layout.kind === kind}
                onClick={() => onSelectKind(kind)}
                className={cn(
                  "flex items-center justify-center rounded-md px-1 py-1.5 transition-colors",
                  layout.kind === kind
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                )}
              >
                <LayoutThumb kind={kind} />
              </button>
            ))}
          </div>

          <div className="mt-2 border-t border-border pt-2">
            <div className="px-0.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Sync in layout
            </div>
            {SYNC_ROWS.map(({ key, label, hint }) => {
              const on = layout.sync[key];
              return (
                <button
                  key={key}
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={`Sync ${label.toLowerCase()}`}
                  onClick={() => onSyncChange(key, !on)}
                  className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left hover:bg-secondary"
                >
                  <span className="flex-1">
                    <span className="block text-xs font-medium text-foreground">{label}</span>
                    <span className="block text-[10px] leading-tight text-muted-foreground">
                      {hint}
                    </span>
                  </span>
                  <span
                    aria-hidden
                    className={cn(
                      "relative h-4 w-7 shrink-0 rounded-full transition-colors",
                      on ? "bg-primary" : "bg-muted-foreground/30",
                    )}
                  >
                    <span
                      className={cn(
                        "absolute top-0.5 h-3 w-3 rounded-full bg-background transition-all",
                        on ? "left-3.5" : "left-0.5",
                      )}
                    />
                  </span>
                </button>
              );
            })}
          </div>

          <div className="px-0.5 pt-1.5 text-[10px] leading-tight text-muted-foreground">
            Tab switches chart · Alt+Enter maximizes
          </div>
        </div>
      )}
    </div>
  );
}
