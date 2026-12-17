import { Volume2 } from "lucide-react";
import {
  type AlertSoundType,
  type ChartPreferences,
  type LinePatternStyle,
  updateChartPreferences,
} from "../../../hooks/useChartPreferences.ts";
import {
  ALERT_SOUND_OPTIONS,
  playAlertSound,
  setAlertSoundPreference,
} from "../../../lib/alertSounds.ts";
import { SectionTitle, TvCheckbox, TvColorBox, TvRow, TvSelect } from "./SettingsControls.tsx";

const LINE_STYLE_OPTIONS: ReadonlyArray<{ value: LinePatternStyle; label: string }> = [
  { value: "dashed", label: "Dashed" },
  { value: "dotted", label: "Dotted" },
  { value: "solid", label: "Solid" },
];

const SOUND_OPTIONS: ReadonlyArray<{ value: AlertSoundType; label: string }> =
  ALERT_SOUND_OPTIONS.map((o) => ({ value: o.id, label: o.label }));

export function AlertsTab({ prefs }: { prefs: ChartPreferences }) {
  const set = updateChartPreferences;

  return (
    <div>
      <SectionTitle>Chart Display</SectionTitle>
      <TvCheckbox
        label="Alert lines"
        hint="Draw price alert trigger levels directly on the chart"
        checked={prefs.showAlertLines}
        onChange={(v) => set({ showAlertLines: v })}
        right={
          <>
            <TvColorBox
              title="Alert line color"
              value={prefs.colorAlertLine}
              fallback="#f59e0b"
              disabled={!prefs.showAlertLines}
              onChange={(v) => set({ colorAlertLine: v })}
            />
            <TvSelect
              value={prefs.alertLineStyle}
              options={LINE_STYLE_OPTIONS}
              disabled={!prefs.showAlertLines}
              onChange={(v) => set({ alertLineStyle: v })}
              className="w-28"
            />
          </>
        }
      />
      <TvCheckbox
        label="Only active alerts"
        indent
        checked={prefs.alertOnlyActiveLines}
        disabled={!prefs.showAlertLines}
        onChange={(v) => set({ alertOnlyActiveLines: v })}
      />
      <TvCheckbox
        label="Plus button on price scale"
        hint="Quick-add alert or horizontal line at cursor price"
        checked={prefs.showPlusButton}
        onChange={(v) => set({ showPlusButton: v })}
      />

      <SectionTitle>Notifications &amp; Sound</SectionTitle>
      <TvCheckbox
        label="Play sound on alert trigger"
        checked={prefs.alertPlaySound}
        onChange={(v) => set({ alertPlaySound: v })}
      />
      <TvRow label="Alert sound" disabled={!prefs.alertPlaySound}>
        <TvSelect
          value={prefs.alertSoundType}
          options={SOUND_OPTIONS}
          disabled={!prefs.alertPlaySound}
          onChange={(v) => {
            set({ alertSoundType: v });
            setAlertSoundPreference(v);
            playAlertSound(v, { force: true });
          }}
          className="w-44"
        />
        <button
          type="button"
          disabled={!prefs.alertPlaySound}
          onClick={() => playAlertSound(prefs.alertSoundType, { force: true })}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border px-3 text-xs text-foreground hover:bg-secondary disabled:opacity-40"
        >
          <Volume2 className="h-3.5 w-3.5" />
          Test
        </button>
      </TvRow>
      <TvCheckbox
        label="Show toast notification"
        hint="Display an on-screen alert banner when price crosses a level"
        checked={prefs.alertShowToast}
        onChange={(v) => set({ alertShowToast: v })}
      />
    </div>
  );
}
