import { Keyboard, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { SHORTCUT_SECTIONS } from "./shortcuts.ts";

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return <ShortcutsDialogInner onClose={onClose} />;
}

function ShortcutsDialogInner({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    searchRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SHORTCUT_SECTIONS;
    return SHORTCUT_SECTIONS.map((sec) => ({
      ...sec,
      items: sec.items.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.keys.toLowerCase().includes(q) ||
          sec.title.toLowerCase().includes(q),
      ),
    })).filter((sec) => sec.items.length > 0);
  }, [query]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        className="flex max-h-[calc(100dvh-32px)] w-full max-w-3xl flex-col rounded-lg border border-border bg-card text-card-foreground shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Keyboard className="h-4 w-4 text-primary" />
            Keyboard Shortcuts
          </div>
          <label className="relative min-w-0 flex-1 sm:max-w-56">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search shortcuts"
              aria-label="Search shortcuts"
              className="w-full rounded-md border border-border bg-secondary py-1.5 pl-7 pr-2 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </label>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
            aria-label="Close shortcuts"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto p-4">
          {sections.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-muted-foreground">
              No shortcuts match “{query.trim()}”.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              {sections.map((sec) => (
                <section key={sec.title} aria-label={`${sec.title} shortcuts`}>
                  <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {sec.title}
                  </h3>
                  <ul className="space-y-1.5">
                    {sec.items.map((item) => (
                      <li
                        key={`${sec.title}-${item.keys}-${item.label}`}
                        className="flex items-center justify-between gap-3 text-[13px]"
                      >
                        <span className="text-foreground">{item.label}</span>
                        <kbd className="whitespace-nowrap rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                          {item.keys}
                        </kbd>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
