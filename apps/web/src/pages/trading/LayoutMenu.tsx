import { Check, ChevronDown, Copy, Link2, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLayouts } from "../../layouts/index.ts";
import { cn } from "../../lib/utils.ts";

/**
 * Layout menu (layout IDs Phase 1): current layout name in the top
 * toolbar — TradingView's spot, Kandl's quiet chrome (plain text +
 * chevron, no pill). Menu switches between saved layouts and carries
 * New / Rename / Duplicate / Copy link / Delete for the current one.
 * Renders nothing until layouts are ready, so fallback / anonymous /
 * loading keep today's toolbar exactly as-is.
 */

const TIER_LABELS: Record<string, string> = {
  free: "Basic Free",
  pro: "Pro",
  premium: "Premium",
};

/** "just now" / "5m ago" / "2h ago" / "3d ago", then a plain date. */
function formatLayoutUpdatedAgo(updatedAt: number, now: number = Date.now()): string {
  const diffMs = now - updatedAt;
  if (!Number.isFinite(diffMs) || diffMs < 60_000) return "just now";
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(updatedAt).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function MenuRow({
  icon,
  label,
  disabled = false,
  danger = false,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-secondary disabled:opacity-40 disabled:hover:bg-transparent",
        danger ? "text-red-400" : "text-foreground",
      )}
    >
      <span
        className={cn(
          "flex h-3.5 w-3.5 shrink-0 items-center justify-center",
          danger ? "text-red-400/70" : "text-muted-foreground",
        )}
      >
        {icon}
      </span>
      <span className="truncate">{label}</span>
    </button>
  );
}

export function LayoutMenu() {
  const {
    status,
    layouts,
    currentId,
    currentName,
    limit,
    used,
    tier,
    switchLayout,
    createLayout,
    renameLayout,
    duplicateLayout,
    deleteLayout,
    copyLink,
  } = useLayouts();
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const copiedTimerRef = useRef<number | null>(null);

  const closeMenu = () => {
    setOpen(false);
    setRenaming(false);
    setConfirmingDelete(false);
    setError(null);
  };

  // Outside click / Escape, same pattern as LayoutPicker. Escape while
  // renaming cancels the rename first instead of closing the menu.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) closeMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (renaming) setRenaming(false);
      else closeMenu();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, renaming]);

  useEffect(
    () => () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    },
    [],
  );

  if (status !== "ready" || !currentName) return null;

  const atLimit = limit !== null && used >= limit;
  const tierLabel = tier ? (TIER_LABELS[tier] ?? tier) : null;

  const handleSwitch = (id: string) => {
    closeMenu();
    if (id !== currentId) void switchLayout(id);
  };

  const handleCreate = async () => {
    setError(null);
    const result = await createLayout();
    if (result.ok) closeMenu();
    else setError(result.error ?? "Could not create a new layout.");
  };

  const handleDuplicate = async () => {
    if (!currentId) return;
    setError(null);
    const result = await duplicateLayout(currentId);
    if (result.ok) closeMenu();
    else setError(result.error ?? "Could not duplicate this layout.");
  };

  const startRename = () => {
    setRenameValue(currentName);
    setConfirmingDelete(false);
    setError(null);
    setRenaming(true);
  };

  const commitRename = async () => {
    const trimmed = renameValue.trim();
    setRenaming(false);
    if (!currentId || !trimmed || trimmed === currentName) return;
    await renameLayout(currentId, trimmed);
  };

  const handleCopyLink = async () => {
    if (!currentId) return;
    await copyLink(currentId);
    setCopied(true);
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => setCopied(false), 1_600);
  };

  const handleDelete = async () => {
    if (!currentId) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    closeMenu();
    await deleteLayout(currentId);
  };

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        type="button"
        onClick={() => (open ? closeMenu() : setOpen(true))}
        title={`Layout: ${currentName}`}
        aria-label={`Layout: ${currentName}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(
          "flex max-w-full items-center gap-1 rounded px-2 py-1 text-xs transition-colors",
          open ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground",
        )}
      >
        <span className="max-w-[96px] truncate sm:max-w-[140px]">{currentName}</span>
        <ChevronDown className={cn("h-3 w-3 shrink-0 transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Layouts"
          className="z-50 rounded-lg border border-border bg-card/95 py-1 shadow-2xl backdrop-blur-xl max-md:fixed max-md:inset-x-2 max-md:top-[calc(2.75rem+env(safe-area-inset-top))] max-md:max-h-[70dvh] max-md:overflow-y-auto md:absolute md:left-0 md:top-full md:mt-1 md:w-64"
        >
          <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Layouts
          </div>
          {limit !== null && (
            <div className="px-3 pb-1.5 text-[11px] text-muted-foreground">
              {used} of {limit} layouts{tierLabel ? ` · ${tierLabel}` : ""}
              {atLimit && tier !== "premium"
                ? " — delete one or upgrade for more (Free: 2, Pro: 5, Premium: 7)"
                : ""}
            </div>
          )}
          {error && (
            <div role="alert" className="px-3 pb-1.5 text-[11px] text-red-400">
              {error}
            </div>
          )}

          <div className="max-h-48 overflow-y-auto">
            {layouts.map((layout) => {
              const isCurrent = layout.id === currentId;
              return (
                <button
                  key={layout.id}
                  type="button"
                  onClick={() => handleSwitch(layout.id)}
                  aria-current={isCurrent || undefined}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-foreground hover:bg-secondary"
                >
                  <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-primary">
                    {isCurrent && <Check className="h-3.5 w-3.5" />}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{layout.name}</span>
                  <span className="shrink-0 text-[10px] text-muted-foreground">
                    {formatLayoutUpdatedAgo(layout.updatedAt)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="my-1 border-t border-border" />

          <MenuRow
            icon={<Plus className="h-3.5 w-3.5" />}
            label="New layout"
            disabled={atLimit}
            onClick={() => void handleCreate()}
          />
          {renaming ? (
            <div className="px-3 py-1.5">
              <input
                autoFocus
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void commitRename();
                }}
                aria-label="Layout name"
                placeholder="Layout name…"
                className="w-full rounded border border-border bg-transparent px-2 py-1 text-xs text-foreground outline-none focus:border-primary"
              />
            </div>
          ) : (
            <MenuRow
              icon={<Pencil className="h-3.5 w-3.5" />}
              label="Rename"
              disabled={!currentId}
              onClick={startRename}
            />
          )}
          <MenuRow
            icon={<Copy className="h-3.5 w-3.5" />}
            label="Duplicate"
            disabled={atLimit || !currentId}
            onClick={() => void handleDuplicate()}
          />
          <MenuRow
            icon={copied ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
            label={copied ? "Link copied" : "Copy link"}
            disabled={!currentId}
            onClick={() => void handleCopyLink()}
          />
          <MenuRow
            icon={<Trash2 className="h-3.5 w-3.5" />}
            label={confirmingDelete ? `Delete "${currentName}"?` : "Delete"}
            disabled={!currentId}
            danger={confirmingDelete}
            onClick={() => void handleDelete()}
          />
        </div>
      )}
    </div>
  );
}
