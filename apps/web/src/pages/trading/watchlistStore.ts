import { markSyncDirty, readScoped, writeScoped } from "../../sync/userSync.ts";

export type WatchlistFlagColor = "red" | "blue" | "green" | "orange" | "purple" | "cyan";

export const WATCHLIST_FLAG_COLORS: ReadonlyArray<{
  id: WatchlistFlagColor;
  label: string;
  hex: string;
}> = [
  { id: "red", label: "Red", hex: "#f23645" },
  { id: "blue", label: "Blue", hex: "#2962ff" },
  { id: "green", label: "Green", hex: "#089981" },
  { id: "orange", label: "Orange", hex: "#ff9800" },
  { id: "purple", label: "Purple", hex: "#ab47bc" },
  { id: "cyan", label: "Cyan", hex: "#00bcd4" },
];

export type WatchlistItem =
  | { type: "section"; id: string; title: string; collapsed?: boolean }
  | { type: "symbol"; symbol: string };

export interface WatchlistColumnPrefs {
  showBidAsk: boolean;
  showSpread: boolean;
  showCategory: boolean;
}

const ITEMS_KEY = "kandl_watchlist_items_v1";
const REMOVED_KEY = "kandl_watchlist_removed_v1";
const CUSTOM_KEY = "kandl_watchlist_custom_v1";
const FLAGS_KEY = "kandl_watchlist_flags_v1";
const COLS_KEY = "kandl_watchlist_cols_v1";
const FAVORITES_KEY = "watchlist_favorites";

export const DEFAULT_WATCHLIST_COLS: WatchlistColumnPrefs = {
  showBidAsk: true,
  showSpread: false,
  showCategory: true,
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = readScoped(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    writeScoped(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
  markSyncDirty("watchlist:main");
}

/**
 * User-sync entity snapshot ("watchlist:main"): one JSON blob holding every
 * watchlist slice, read from the user-scoped cache. Returns null when the
 * user has never stored a watchlist on this device, so a fresh device does
 * not overwrite the account copy with defaults.
 */
export function readWatchlistSnapshot(): string | null {
  const keys = [ITEMS_KEY, REMOVED_KEY, CUSTOM_KEY, FLAGS_KEY, COLS_KEY, FAVORITES_KEY];
  if (keys.every((key) => readScoped(key) === null)) return null;
  return JSON.stringify({
    items: loadWatchlistItems(),
    removed: loadRemovedSymbols(),
    custom: loadCustomSymbols(),
    flags: loadWatchlistFlags(),
    cols: loadWatchlistCols(),
    favorites: loadWatchlistFavorites(),
  });
}

/**
 * Apply an account snapshot into the scoped cache and notify the UI.
 * Does not mark sync dirty (this data came from the server).
 * WatchlistPanel must listen for "kandl-watchlist-changed" and reload its
 * state from the load* functions for the change to render live.
 */
export function applyWatchlistSnapshot(value: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
  const snap = parsed as Record<string, unknown>;
  const slices: Array<[string, unknown]> = [
    [ITEMS_KEY, snap.items],
    [REMOVED_KEY, snap.removed],
    [CUSTOM_KEY, snap.custom],
    [FLAGS_KEY, snap.flags],
    [COLS_KEY, snap.cols],
    [FAVORITES_KEY, snap.favorites],
  ];
  for (const [key, slice] of slices) {
    if (slice !== undefined) writeScoped(key, JSON.stringify(slice));
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("kandl-watchlist-changed"));
  }
}

export function loadWatchlistFavorites(): string[] {
  const raw = readJson<unknown>(FAVORITES_KEY, []);
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === "string") : [];
}

export function saveWatchlistFavorites(favorites: string[]): void {
  writeJson(FAVORITES_KEY, favorites);
}

export function loadWatchlistItems(): WatchlistItem[] {
  const raw = readJson<unknown>(ITEMS_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is WatchlistItem =>
      Boolean(item) &&
      typeof item === "object" &&
      ((item as WatchlistItem).type === "section"
        ? typeof (item as { id?: unknown }).id === "string" &&
          typeof (item as { title?: unknown }).title === "string"
        : (item as WatchlistItem).type === "symbol" &&
          typeof (item as { symbol?: unknown }).symbol === "string"),
  );
}

export function saveWatchlistItems(items: WatchlistItem[]): void {
  writeJson(ITEMS_KEY, items);
}

export function loadRemovedSymbols(): string[] {
  const raw = readJson<unknown>(REMOVED_KEY, []);
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === "string") : [];
}

export function saveRemovedSymbols(symbols: string[]): void {
  writeJson(REMOVED_KEY, symbols);
}

export function loadCustomSymbols(): string[] {
  const raw = readJson<unknown>(CUSTOM_KEY, []);
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === "string") : [];
}

export function saveCustomSymbols(symbols: string[]): void {
  writeJson(CUSTOM_KEY, symbols);
}

export function loadWatchlistFlags(): Record<string, WatchlistFlagColor> {
  const raw = readJson<unknown>(FLAGS_KEY, {});
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as Record<string, WatchlistFlagColor>;
}

export function saveWatchlistFlags(flags: Record<string, WatchlistFlagColor>): void {
  writeJson(FLAGS_KEY, flags);
}

export function loadWatchlistCols(): WatchlistColumnPrefs {
  const raw = readJson<Partial<WatchlistColumnPrefs>>(COLS_KEY, {});
  return {
    showBidAsk: raw.showBidAsk ?? DEFAULT_WATCHLIST_COLS.showBidAsk,
    showSpread: raw.showSpread ?? DEFAULT_WATCHLIST_COLS.showSpread,
    showCategory: raw.showCategory ?? DEFAULT_WATCHLIST_COLS.showCategory,
  };
}

export function saveWatchlistCols(cols: WatchlistColumnPrefs): void {
  writeJson(COLS_KEY, cols);
}

/**
 * Reconciles persisted ordered watchlist items with the live feed symbols and
 * custom symbols: preserves user section dividers & ordering, appends newly
 * discovered feed symbols unless explicitly removed by the user.
 */
export function reconcileWatchlistItems(
  persisted: WatchlistItem[],
  feedSymbols: ReadonlyArray<string>,
  customSymbols: ReadonlyArray<string>,
  removedSymbols: ReadonlySet<string>,
): WatchlistItem[] {
  const present = new Set<string>();
  const next: WatchlistItem[] = [];
  for (const item of persisted) {
    if (item.type === "section") {
      next.push(item);
    } else if (!removedSymbols.has(item.symbol) && !present.has(item.symbol)) {
      present.add(item.symbol);
      next.push(item);
    }
  }
  for (const sym of [...feedSymbols, ...customSymbols]) {
    if (!removedSymbols.has(sym) && !present.has(sym)) {
      present.add(sym);
      next.push({ type: "symbol", symbol: sym });
    }
  }
  return next;
}

/** Reorder an item from `fromIndex` to `toIndex` cleanly. */
export function reorderWatchlistItems(
  items: WatchlistItem[],
  fromIndex: number,
  toIndex: number,
): WatchlistItem[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return items;
  }
  const copy = [...items];
  const [moved] = copy.splice(fromIndex, 1);
  if (!moved) return items;
  copy.splice(toIndex, 0, moved);
  return copy;
}

/** Insert a new section divider at `index` (clamped). */
export function insertWatchlistSection(
  items: WatchlistItem[],
  index: number,
  title = "SECTION",
): { items: WatchlistItem[]; sectionId: string } {
  const sectionId = `sec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const clamped = Math.max(0, Math.min(items.length, index));
  const copy = [...items];
  copy.splice(clamped, 0, { type: "section", id: sectionId, title, collapsed: false });
  return { items: copy, sectionId };
}
