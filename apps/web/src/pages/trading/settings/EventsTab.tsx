import { Newspaper } from "lucide-react";
import {
  type ChartPreferences,
  updateChartPreferences,
} from "../../../hooks/useChartPreferences.ts";
import { SectionTitle, TvCheckbox } from "./SettingsControls.tsx";

export function EventsTab({
  prefs,
  activePlugins,
  onTogglePlugin,
  onOpenNewsConfig,
  onClose,
}: {
  prefs: ChartPreferences;
  activePlugins: string[];
  onTogglePlugin?: (id: string) => void;
  onOpenNewsConfig: () => void;
  onClose: () => void;
}) {
  const set = updateChartPreferences;

  return (
    <div>
      <SectionTitle>Market Sessions</SectionTitle>
      <TvCheckbox
        label="Session breaks"
        hint="Vertical divider line at each trading-day boundary (intraday)"
        checked={activePlugins.includes("session-breaks")}
        disabled={!onTogglePlugin}
        onChange={() => onTogglePlugin?.("session-breaks")}
      />
      <TvCheckbox
        label="Session highlighting"
        hint="Shade Asia, London, and New York trading sessions"
        checked={activePlugins.includes("session")}
        disabled={!onTogglePlugin}
        onChange={() => onTogglePlugin?.("session")}
      />
      <TvCheckbox
        label="Market closed banner"
        hint="Show weekend / off-hours market status notice above chart"
        checked={prefs.showMarketClosedBanner}
        onChange={(v) => set({ showMarketClosedBanner: v })}
      />

      <SectionTitle>Economic Calendar &amp; News</SectionTitle>
      <p className="text-[11px] leading-relaxed text-muted-foreground mb-2.5">
        Overlay high-impact macro releases (CPI, NFP, FOMC) directly on the timeline.
      </p>
      <button
        type="button"
        onClick={() => {
          onClose();
          onOpenNewsConfig();
        }}
        className="inline-flex items-center gap-2 rounded-md border border-border bg-secondary/40 px-3 py-1.5 text-xs text-foreground hover:bg-secondary transition-colors"
      >
        <Newspaper className="h-3.5 w-3.5 text-muted-foreground" />
        Configure economic events overlay…
      </button>
    </div>
  );
}
