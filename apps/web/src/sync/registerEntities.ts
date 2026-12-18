import {
  applyChartPrefsSyncValue,
  readChartPrefsSyncValue,
} from "../hooks/useChartPreferences.ts";
import {
  applyIndicatorSnapshot,
  readIndicatorSnapshot,
} from "../pages/trading/indicatorSettingsStore.ts";
import {
  applyWatchlistSnapshot,
  readWatchlistSnapshot,
} from "../pages/trading/watchlistStore.ts";
import {
  applyWorkspaceSyncValue,
  readWorkspaceSyncValue,
} from "../services/store.tsx";
import {
  applyLayoutSyncValue,
  LAYOUT_SYNC_KEY,
  readLayoutSyncValue,
} from "../pages/trading/multiChartLayout.ts";
import {
  applyTimeframeFavoritesSyncValue,
  readTimeframeFavoritesSyncValue,
  TF_FAVORITES_SYNC_KEY,
} from "../pages/trading/timeframeFavorites.ts";
import { registerSyncEntity } from "./userSync.ts";

/**
 * Register every Phase-1 sync entity. Called once from Root on mount,
 * before bootstrapUserSync.
 *
 * - `prefs:chart` — all chart preferences (trader_prefs blob).
 * - `workspace:last` — last symbol, recents, timeframe per symbol.
 * - `watchlist:main` — watchlist items/removed/custom/flags/columns.
 * - `indicators:active` — built-in indicator settings overrides.
 * - `layout:multi` — split-screen layout, panes, sync prefs.
 * - `prefs:timeframes` — favorite toolbar intervals.
 */
let registered = false;

export function registerAllSyncEntities(): void {
  if (registered) return;
  registered = true;

  registerSyncEntity({
    serverKey: "prefs:chart",
    readLocal: readChartPrefsSyncValue,
    applyRemote: applyChartPrefsSyncValue,
  });

  registerSyncEntity({
    serverKey: "workspace:last",
    readLocal: readWorkspaceSyncValue,
    applyRemote: applyWorkspaceSyncValue,
  });

  registerSyncEntity({
    serverKey: "watchlist:main",
    readLocal: readWatchlistSnapshot,
    applyRemote: applyWatchlistSnapshot,
  });

  registerSyncEntity({
    serverKey: LAYOUT_SYNC_KEY,
    readLocal: readLayoutSyncValue,
    applyRemote: applyLayoutSyncValue,
  });

  registerSyncEntity({
    serverKey: TF_FAVORITES_SYNC_KEY,
    readLocal: readTimeframeFavoritesSyncValue,
    applyRemote: applyTimeframeFavoritesSyncValue,
  });

  registerSyncEntity({
    serverKey: "indicators:active",
    readLocal: readIndicatorSnapshot,
    applyRemote: applyIndicatorSnapshot,
  });
}
