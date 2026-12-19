import { beforeEach, describe, expect, it } from "vitest";
import { readScoped, writeScoped } from "../../../sync/userSync.ts";
import {
  applyWatchlistSnapshot,
  createNamedWatchlist,
  deleteNamedWatchlist,
  getActiveWatchlist,
  loadWatchlistFavorites,
  loadWatchlistItems,
  loadWatchlistLists,
  MAIN_WATCHLIST_ID,
  migrateLegacyToLists,
  readWatchlistSnapshot,
  renameNamedWatchlist,
  saveWatchlistItems,
  saveWatchlistLists,
  switchActiveWatchlist,
  type WatchlistItem,
} from "../watchlistStore.ts";

const SYMBOLS_30 = Array.from({ length: 30 }, (_, i) => `SYM${i}USD`);
const FAVORITES_6 = SYMBOLS_30.slice(0, 6);
const ITEMS_30: WatchlistItem[] = SYMBOLS_30.map((symbol) => ({ type: "symbol", symbol }));

beforeEach(() => {
  localStorage.clear();
});

describe("named watchlists migration", () => {
  it("wraps legacy slices into the seeded main list verbatim", () => {
    const state = migrateLegacyToLists(ITEMS_30, ["OLDUSD"], ["CUSTOM1"]);
    expect(state.activeListId).toBe(MAIN_WATCHLIST_ID);
    const main = getActiveWatchlist(state);
    expect(main.name).toBe("Watchlist");
    expect(main.seeded).toBe(true);
    expect(main.items).toEqual(ITEMS_30);
    expect(main.removed).toEqual(["OLDUSD"]);
    expect(main.custom).toEqual(["CUSTOM1"]);
  });

  it("legacy snapshot apply preserves 30 symbols and 6 favorites", () => {
    applyWatchlistSnapshot(
      JSON.stringify({
        items: ITEMS_30,
        removed: [],
        custom: [],
        flags: {},
        cols: { showBidAsk: true, showSpread: false, showCategory: true },
        favorites: FAVORITES_6,
      }),
    );
    const state = loadWatchlistLists();
    expect(getActiveWatchlist(state).items).toHaveLength(30);
    expect(loadWatchlistFavorites()).toEqual(FAVORITES_6);
    expect(loadWatchlistItems()).toHaveLength(30);
  });

  it("snapshot is v2 and round-trips lists + active selection", () => {
    const { state } = createNamedWatchlist(
      migrateLegacyToLists(ITEMS_30, [], []),
      "London open",
      "flame",
    );
    saveWatchlistLists(state);
    writeScoped("watchlist_favorites", JSON.stringify(FAVORITES_6));
    const snapshot = readWatchlistSnapshot();
    expect(snapshot).not.toBeNull();
    const parsed = JSON.parse(snapshot!) as Record<string, unknown>;
    expect(parsed.version).toBe(2);
    // Legacy mirror still carries the main list for older builds.
    expect(parsed.items).toHaveLength(30);
    expect(parsed.favorites).toEqual(FAVORITES_6);

    localStorage.clear();
    applyWatchlistSnapshot(snapshot!);
    const restored = loadWatchlistLists();
    expect(restored.lists.map((l) => l.name)).toEqual(["Watchlist", "London open"]);
    expect(getActiveWatchlist(restored).name).toBe("London open");
    expect(getActiveWatchlist(restored).icon).toBe("flame");
    expect(loadWatchlistFavorites()).toEqual(FAVORITES_6);
  });
});

describe("named watchlist CRUD", () => {
  it("creates explicit-only lists, renames with icon, deletes back to main", () => {
    const base = migrateLegacyToLists(ITEMS_30, [], []);
    const { state, id } = createNamedWatchlist(base, "Gold only", "target");
    const created = getActiveWatchlist(state);
    expect(created.id).toBe(id);
    expect(created.seeded).toBe(false);
    expect(created.items).toEqual([]);

    const renamed = renameNamedWatchlist(state, id, "XAU desk", "crown");
    expect(getActiveWatchlist(renamed).name).toBe("XAU desk");
    expect(getActiveWatchlist(renamed).icon).toBe("crown");

    const deleted = deleteNamedWatchlist(renamed, id);
    expect(deleted.lists).toHaveLength(1);
    expect(deleted.activeListId).toBe(MAIN_WATCHLIST_ID);
    expect(getActiveWatchlist(deleted).items).toHaveLength(30);
  });

  it("main list cannot be deleted", () => {
    const base = migrateLegacyToLists(ITEMS_30, [], []);
    expect(deleteNamedWatchlist(base, MAIN_WATCHLIST_ID)).toBe(base);
  });

  it("switching mirrors the active list into legacy keys; legacy saves patch it", () => {
    const { state, id } = createNamedWatchlist(
      migrateLegacyToLists(ITEMS_30, [], []),
      "Majors",
      "globe",
    );
    saveWatchlistLists(state);
    switchActiveWatchlist(id);
    expect(loadWatchlistItems()).toEqual([]);

    saveWatchlistItems([{ type: "symbol", symbol: "EURUSD" }]);
    const after = loadWatchlistLists();
    expect(getActiveWatchlist(after).items).toEqual([{ type: "symbol", symbol: "EURUSD" }]);
    // Main list untouched by edits in the user list.
    expect(after.lists.find((l) => l.id === MAIN_WATCHLIST_ID)!.items).toHaveLength(30);

    switchActiveWatchlist(MAIN_WATCHLIST_ID);
    expect(loadWatchlistItems()).toHaveLength(30);
  });
});

describe("anon work survives sign-in", () => {
  it("readScoped adopts the anon value when the account scope is empty", () => {
    localStorage.setItem(
      "kandl:u:anon:kandl_watchlist_items_v1",
      JSON.stringify(ITEMS_30),
    );
    localStorage.setItem("kandl_session_user", JSON.stringify({ id: "usr_123" }));
    expect(readScoped("kandl_watchlist_items_v1")).toBe(JSON.stringify(ITEMS_30));
    expect(loadWatchlistItems()).toHaveLength(30);
  });

  it("account value wins over anon value", () => {
    localStorage.setItem("kandl:u:anon:kandl_watchlist_items_v1", JSON.stringify([]));
    localStorage.setItem("kandl_session_user", JSON.stringify({ id: "usr_123" }));
    writeScoped("kandl_watchlist_items_v1", JSON.stringify(ITEMS_30));
    expect(loadWatchlistItems()).toHaveLength(30);
  });
});
