import type { AlertLogItem, PriceAlertItem } from "../../adapter/kandl-hub.ts";

/**
 * Last-known alert lists, kept across panel remounts. A failed refresh
 * (429, hub blip, identity hiccup) must never silently zero the panel
 * while alerts still exist on the chart.
 */
export const alertsPanelCache: {
  alerts: PriceAlertItem[] | null;
  logs: AlertLogItem[] | null;
} = { alerts: null, logs: null };
