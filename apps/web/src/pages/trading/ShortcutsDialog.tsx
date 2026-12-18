import { Keyboard, X } from "lucide-react";
import { useEffect } from "react";

const SECTIONS: Array<{ title: string; items: Array<[string, string]> }> = [
  {
    title: "Navigation & Layout",
    items: [
      ["A–Z / ⌘K", "Type pair name to switch symbol"],
      ["0–9 + Enter", "Type number to switch timeframe"],
      ["↑ / ↓", "Previous / Next watchlist symbol"],
      ["/", "Open indicators menu"],
      ["Alt / ⌥ + 1–8", "Switch chart style (Bars…Step)"],
      ["Alt / ⌥ + R", "Reset chart view"],
      ["Double-click price bar", "Fit / reset chart view"],
      ["Double-click time bar", "Reset time scale"],
      ["Right-click (tool in hand)", "Put tool down / finish path"],
      ["Alt / ⌥ + P", "Toggle Percentage scale"],
      ["Alt / ⌥ + I", "Invert price scale"],
      ["Alt / ⌥ + D", "Hide / Show drawing toolbar"],
      ["⌘ / Ctrl + ,", "Open Chart Settings"],
      ["?", "Show keyboard shortcuts"],
    ],
  },
  {
    title: "Alerts & Context",
    items: [
      ["Alt / ⌥ + A", "Create price alert"],
      ["⌘ / Ctrl + Shift + S", "Copy chart snapshot"],
      ["Price scale +", "Alert, horizontal line, or order at price"],
      ["Right-click title", "Hide/show OHLC, % change, indicator titles"],
      ["Right-click axis", "Scale modes, invert, countdown & lines"],
    ],
  },
  {
    title: "Drawing Tools",
    items: [
      ["Alt / ⌥ + T", "Trend Line"],
      ["Alt / ⌥ + H / J", "Horizontal Line / Ray"],
      ["Alt / ⌥ + V / B", "Vertical Line / Brush"],
      ["Alt / ⌥ + F / M", "Fibonacci / Measure"],
      ["Alt / ⌥ + L / S", "Long / Short Position"],
      ["⌘ / Ctrl + Drag", "Marquee select multiple drawings"],
      ["⌘ / Ctrl + Z / Y", "Undo / Redo drawing"],
      ["⌘ / Ctrl + C / V / D", "Copy / Paste / Duplicate"],
      ["Shift + Drag", "45° angle snap"],
      ["Delete / Esc", "Delete selected / Cancel tool"],
    ],
  },
];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl rounded-lg border border-border bg-card shadow-2xl text-xs">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Keyboard className="h-4 w-4 text-primary" />
            Keyboard Shortcuts
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
            aria-label="Close shortcuts"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4">
          {SECTIONS.map((sec) => (
            <div key={sec.title} className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                {sec.title}
              </div>
              <div className="space-y-1.5">
                {sec.items.map(([key, desc]) => (
                  <div key={key} className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">{desc}</span>
                    <kbd className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-foreground whitespace-nowrap">
                      {key}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
