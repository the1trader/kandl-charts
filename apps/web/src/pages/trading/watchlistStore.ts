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
const LISTS_KEY = "kandl_watchlist_lists_v1";
export const MAIN_WATCHLIST_ID = "main";

// ── Named watchlists ────────────────────────────────────────────────────
// One account can hold several named lists, each with its own icon and
// its own items/removed/custom slices. Favorites (★), flags and column
// prefs stay global. The legacy slice keys above always mirror the
// ACTIVE list, so existing readers (arrow-key navigation, panel state)
// keep working unchanged; every legacy save also patches the active
// list inside the lists slice. The main list is seeded (auto-appends
// new feed symbols, today's behavior) and undeletable; user lists are
// explicit-only so they never refill with the whole feed.

export type WatchlistIconId =
  | "list"
  | "star"
  | "bolt"
  | "flame"
  | "target"
  | "globe"
  | "diamond"
  | "chart"
  | "flag"
  | "bookmark"
  | "crown"
  | "rocket";

export const WATCHLIST_ICONS: ReadonlyArray<{ id: WatchlistIconId; label: string }> = [
  { id: "list", label: "List" },
  { id: "star", label: "Star" },
  { id: "bolt", label: "Bolt" },
  { id: "flame", label: "Flame" },
  { id: "target", label: "Target" },
  { id: "globe", label: "Globe" },
  { id: "diamond", label: "Diamond" },
  { id: "chart", label: "Chart" },
  { id: "flag", label: "Flag" },
  { id: "bookmark", label: "Bookmark" },
  { id: "crown", label: "Crown" },
  { id: "rocket", label: "Rocket" },
];

export interface NamedWatchlist {
  id: string;
  name: string;
  icon: WatchlistIconId;
  items: WatchlistItem[];
  removed: string[];
  custom: string[];
  /** Seeded lists auto-append newly discovered feed symbols (main only). */
  seeded: boolean;
}

export interface WatchlistListsState {
  lists: NamedWatchlist[];
  activeListId: string;
}

function isIconId(v: unknown): v is WatchlistIconId {
  return WATCHLIST_ICONS.some((i) => i.id === v);
}

function sanitizeItems(raw: unknown): WatchlistItem[] {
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

function sanitizeStrings(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
}

function sanitizeList(raw: unknown): NamedWatchlist | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.name !== "string") return null;
  return {
    id: r.id,
    name: r.name,
    icon: isIconId(r.icon) ? r.icon : "list",
    items: sanitizeItems(r.items),
    removed: sanitizeStrings(r.removed),
    custom: sanitizeStrings(r.custom),
    seeded: r.seeded === true,
  };
}

/** Wrap legacy single-list slices into the main named list (migration). */
export function migrateLegacyToLists(
  items: WatchlistItem[],
  removed: string[],
  custom: string[],
): WatchlistListsState {
  return {
    lists: [
      {
        id: MAIN_WATCHLIST_ID,
        name: "Watchlist",
        icon: "list",
        items,
        removed,
        custom,
        seeded: true,
      },
    ],
    activeListId: MAIN_WATCHLIST_ID,
  };
}

export function loadWatchlistLists(): WatchlistListsState {
  const raw = readJson<unknown>(LISTS_KEY, null);
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const r = raw as Record<string, unknown>;
    const lists = (Array.isArray(r.lists) ? r.lists : [])
      .map(sanitizeList)
      .filter((l): l is NamedWatchlist => l !== null);
    if (lists.length > 0) {
      if (!lists.some((l) => l.id === MAIN_WATCHLIST_ID)) {
        lists.unshift(migrateLegacyToLists([], [], []).lists[0]!);
      }
      const activeListId =
        typeof r.activeListId === "string" && lists.some((l) => l.id === r.activeListId)
          ? r.activeListId
          : MAIN_WATCHLIST_ID;
      return { lists, activeListId };
    }
  }
  // Pre-named-lists state: migrate the legacy slices verbatim.
  return migrateLegacyToLists(loadWatchlistItems(), loadRemovedSymbols(), loadCustomSymbols());
}

export function saveWatchlistLists(state: WatchlistListsState): void {
  writeJson(LISTS_KEY, state);
}

export function getActiveWatchlist(state: WatchlistListsState): NamedWatchlist {
  return state.lists.find((l) => l.id === state.activeListId) ?? state.lists[0]!;
}

export function loadActiveWatchlist(): NamedWatchlist {
  return getActiveWatchlist(loadWatchlistLists());
}

export function createNamedWatchlist(
  state: WatchlistListsState,
  name: string,
  icon: WatchlistIconId,
): { state: WatchlistListsState; id: string } {
  const id = `list_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const list: NamedWatchlist = {
    id,
    name: name.trim() || "New list",
    icon,
    items: [],
    removed: [],
    custom: [],
    seeded: false,
  };
  return { state: { lists: [...state.lists, list], activeListId: id }, id };
}

export function renameNamedWatchlist(
  state: WatchlistListsState,
  id: string,
  name: string,
  icon: WatchlistIconId,
): WatchlistListsState {
  return {
    ...state,
    lists: state.lists.map((l) =>
      l.id === id ? { ...l, name: name.trim() || l.name, icon } : l,
    ),
  };
}

/** Delete a user list. The main list is undeletable; deleting the active
 *  list falls back to main. */
export function deleteNamedWatchlist(
  state: WatchlistListsState,
  id: string,
): WatchlistListsState {
  if (id === MAIN_WATCHLIST_ID) return state;
  const lists = state.lists.filter((l) => l.id !== id);
  return {
    lists,
    activeListId: state.activeListId === id ? MAIN_WATCHLIST_ID : state.activeListId,
  };
}

export function updateNamedWatchlistSlices(
  state: WatchlistListsState,
  id: string,
  patch: Partial<Pick<NamedWatchlist, "items" | "removed" | "custom">>,
): WatchlistListsState {
  return {
    ...state,
    lists: state.lists.map((l) => (l.id === id ? { ...l, ...patch } : l)),
  };
}

/** Mirror a list's slices into the legacy keys the panel/nav read. */
function mirrorListToLegacy(list: NamedWatchlist): void {
  writeScoped(ITEMS_KEY, JSON.stringify(list.items));
  writeScoped(REMOVED_KEY, JSON.stringify(list.removed));
  writeScoped(CUSTOM_KEY, JSON.stringify(list.custom));
}

/**
 * Switch the active list: persist, mirror its slices into the legacy
 * keys, and notify the panel to reload. Returns the new state.
 */
export function switchActiveWatchlist(id: string): WatchlistListsState {
  const state = loadWatchlistLists();
  const target = state.lists.find((l) => l.id === id);
  if (!target) return state;
  const next = { ...state, activeListId: id };
  saveWatchlistLists(next);
  mirrorListToLegacy(target);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("kandl-watchlist-changed"));
  }
  return next;
}

/** Patch the active list's slices inside the lists state (legacy saves). */
function patchActiveListSlices(
  patch: Partial<Pick<NamedWatchlist, "items" | "removed" | "custom">>,
): void {
  // Only once named-lists state exists; before that the legacy slices
  // ARE the main list and migration wraps them on first load.
  if (readScoped(LISTS_KEY) === null) return;
  const state = loadWatchlistLists();
  saveWatchlistLists(updateNamedWatchlistSlices(state, state.activeListId, patch));
}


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
  const keys = [ITEMS_KEY, REMOVED_KEY, CUSTOM_KEY, FLAGS_KEY, COLS_KEY, FAVORITES_KEY, LISTS_KEY];
  if (keys.every((key) => readScoped(key) === null)) return null;
  const { lists, activeListId } = loadWatchlistLists();
  const main = lists.find((l) => l.id === MAIN_WATCHLIST_ID) ?? lists[0]!;
  return JSON.stringify({
    version: 2,
    lists,
    activeListId,
    // Legacy mirror of the main list: older builds reading this snapshot
    // still see a sane single watchlist.
    items: main.items,
    removed: main.removed,
    custom: main.custom,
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
    [FLAGS_KEY, snap.flags],
    [COLS_KEY, snap.cols],
    [FAVORITES_KEY, snap.favorites],
  ];
  for (const [key, slice] of slices) {
    if (slice !== undefined) writeScoped(key, JSON.stringify(slice));
  }
  if (Array.isArray(snap.lists)) {
    // v2 snapshot: store lists, mirror the ACTIVE list into legacy keys.
    const lists = snap.lists
      .map(sanitizeList)
      .filter((l): l is NamedWatchlist => l !== null);
    if (lists.length > 0) {
      const activeListId =
        typeof snap.activeListId === "string" &&
        lists.some((l) => l.id === snap.activeListId)
          ? snap.activeListId
          : MAIN_WATCHLIST_ID;
      writeScoped(LISTS_KEY, JSON.stringify({ lists, activeListId }));
      mirrorListToLegacy(lists.find((l) => l.id === activeListId) ?? lists[0]!);
    }
  } else {
    // Legacy snapshot: slices are the main list; drop any lists state so
    // migration re-wraps them verbatim.
    const legacy: Array<[string, unknown]> = [
      [ITEMS_KEY, snap.items],
      [REMOVED_KEY, snap.removed],
      [CUSTOM_KEY, snap.custom],
    ];
    for (const [key, slice] of legacy) {
      if (slice !== undefined) writeScoped(key, JSON.stringify(slice));
    }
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
  return sanitizeItems(readJson<unknown>(ITEMS_KEY, []));
}

export function saveWatchlistItems(items: WatchlistItem[]): void {
  writeJson(ITEMS_KEY, items);
  patchActiveListSlices({ items });
}

export function loadRemovedSymbols(): string[] {
  const raw = readJson<unknown>(REMOVED_KEY, []);
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === "string") : [];
}

export function saveRemovedSymbols(symbols: string[]): void {
  writeJson(REMOVED_KEY, symbols);
  patchActiveListSlices({ removed: symbols });
}

export function loadCustomSymbols(): string[] {
  const raw = readJson<unknown>(CUSTOM_KEY, []);
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === "string") : [];
}

export function saveCustomSymbols(symbols: string[]): void {
  writeJson(CUSTOM_KEY, symbols);
  patchActiveListSlices({ custom: symbols });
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
