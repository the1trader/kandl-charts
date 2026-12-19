import { useAuthGate } from "../../auth/index.ts";
import {
  lazy,
  Suspense,
  useState,
  useCallback,
  useMemo,
  useRef,
  useEffect,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Crown,
  Diamond,
  Flag,
  Flame,
  FolderPlus,
  Globe,
  GripVertical,
  LineChart,
  List,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Rocket,
  RotateCcw,
  Search,
  Star,
  Target,
  Trash2,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { kandlSymbolsApi, type HubSymbolSearchItem } from "../../adapter/kandl-hub.ts";
import { getAdapter, hasAdapter } from "../../adapter/registry.ts";
import { matchesPairSearch, rankPairSearch } from "../../lib/symbolSearch.ts";
import { usePlaceOrder } from "../../services/queries.ts";
import { useTradingStore } from "../../services/store.tsx";
import { formatNumber, cn } from "../../lib/utils.ts";
import { formatSpreadPips, getPipDigits } from "./utils.ts";
import { toast } from "../../services/toast.ts";
import { isHyperliquidMode } from "../../hyperliquid/ui/mode.ts";
import {
  createNamedWatchlist,
  DEFAULT_WATCHLIST_COLS,
  deleteNamedWatchlist,
  getActiveWatchlist,
  insertWatchlistSection,
  loadWatchlistLists,
  MAIN_WATCHLIST_ID,
  renameNamedWatchlist,
  saveWatchlistLists,
  switchActiveWatchlist,
  WATCHLIST_ICONS,
  loadCustomSymbols,
  loadRemovedSymbols,
  loadWatchlistCols,
  loadWatchlistFlags,
  loadWatchlistFavorites,
  loadWatchlistItems,
  reconcileWatchlistItems,
  reorderWatchlistItems,
  saveCustomSymbols,
  saveRemovedSymbols,
  saveWatchlistCols,
  saveWatchlistFavorites,
  saveWatchlistFlags,
  saveWatchlistItems,
  WATCHLIST_FLAG_COLORS,
  type WatchlistColumnPrefs,
  type WatchlistFlagColor,
  type WatchlistIconId,
  type WatchlistItem,
  type WatchlistListsState,
} from "./watchlistStore.ts";

const WATCHLIST_ICON_COMPONENTS: Record<WatchlistIconId, LucideIcon> = {
  list: List,
  star: Star,
  bolt: Zap,
  flame: Flame,
  target: Target,
  globe: Globe,
  diamond: Diamond,
  chart: LineChart,
  flag: Flag,
  bookmark: Bookmark,
  crown: Crown,
  rocket: Rocket,
};

export function WatchlistListIcon({
  icon,
  className,
}: {
  icon: WatchlistIconId;
  className?: string;
}) {
  const Icon = WATCHLIST_ICON_COMPONENTS[icon] ?? List;
  return <Icon className={className ?? "h-3.5 w-3.5"} />;
}

// The Hyperliquid watchlist (categories, search, windowing, risk badges) is
// loaded on demand so it never reaches the default demo bundle.
const HlWatchlist = lazy(() =>
  import("../../hyperliquid/ui/HlWatchlist.tsx").then((m) => ({ default: m.HlWatchlist })),
);

export interface WatchlistSymbolMeta {
  id?: string;
  name: string;
  displayName?: string | null;
  assetClass?: string;
  category?: string;
  digits?: number;
  tickSize?: number;
  isActive?: boolean;
}

export interface WatchlistPanelProps {
  symbols: WatchlistSymbolMeta[];
  ticks: Record<string, { bid: number; ask: number; timestamp: number }>;
  selectedSymbol: string;
  onSelect: (s: string) => void;
  oneClick?: boolean;
  accountId?: string | null;
  isFeedConnected?: boolean;
  onAddAlert?: (symbol: string) => void;
}

type SortKey = "custom" | "name-asc" | "name-desc" | "price-desc" | "price-asc";

type ContextTarget =
  | { kind: "symbol"; symbol: string; index: number; x: number; y: number }
  | { kind: "section"; id: string; title: string; index: number; x: number; y: number };

const FLAG_HEX_MAP = new Map(WATCHLIST_FLAG_COLORS.map((f) => [f.id, f.hex]));

/** The instrument list: the Hyperliquid variant when that adapter is installed, else the generic one. */
export function WatchlistPanel(props: WatchlistPanelProps) {
  if (isHyperliquidMode()) {
    return (
      <Suspense fallback={null}>
        <HlWatchlist {...props} />
      </Suspense>
    );
  }
  return <GenericWatchlistPanel {...props} />;
}

function GenericWatchlistPanel({
  symbols,
  ticks,
  selectedSymbol,
  onSelect,
  oneClick,
  accountId,
  isFeedConnected = true,
  onAddAlert,
}: WatchlistPanelProps) {
  const [filter, setFilter] = useState("");
  const [selectedCat, setSelectedCat] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>("custom");
  const [showAddModal, setShowAddModal] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const [remoteCatalog, setRemoteCatalog] = useState<HubSymbolSearchItem[]>([]);
  const [isSearchingRemote, setIsSearchingRemote] = useState(false);
  const [subscribingAddSym, setSubscribingAddSym] = useState<string | null>(null);
  const isHubAdapter = hasAdapter() && getAdapter().name === "kandl-hub";
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [ctxMenu, setCtxMenu] = useState<ContextTarget | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);
  const placeOrder = usePlaceOrder();
  const settingsRef = useRef<HTMLDivElement>(null);

  const [favorites, setFavorites] = useState<Set<string>>(
    () => new Set(loadWatchlistFavorites()),
  );

  const [flags, setFlags] = useState<Record<string, WatchlistFlagColor>>(() =>
    loadWatchlistFlags(),
  );
  const [cols, setCols] = useState<WatchlistColumnPrefs>(() => loadWatchlistCols());
  const [customSymbols, setCustomSymbols] = useState<string[]>(() => loadCustomSymbols());
  const [removedSymbols, setRemovedSymbols] = useState<string[]>(() => loadRemovedSymbols());
  const [persistedItems, setPersistedItems] = useState<WatchlistItem[]>(() => loadWatchlistItems());
  const [listsState, setListsState] = useState<WatchlistListsState>(() => loadWatchlistLists());
  const [showListMenu, setShowListMenu] = useState(false);
  const [listEditor, setListEditor] = useState<{
    mode: "create" | "rename";
    name: string;
    icon: WatchlistIconId;
  } | null>(null);
  const [confirmDeleteList, setConfirmDeleteList] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const listMenuRef = useRef<HTMLDivElement>(null);
  const activeList = getActiveWatchlist(listsState);

  // Cross-device sync applied a new watchlist snapshot: reload live.
  useEffect(() => {
    const onChanged = () => {
      setFlags(loadWatchlistFlags());
      setCols(loadWatchlistCols());
      setCustomSymbols(loadCustomSymbols());
      setRemovedSymbols(loadRemovedSymbols());
      setPersistedItems(loadWatchlistItems());
      setListsState(loadWatchlistLists());
      setFavorites(new Set(loadWatchlistFavorites()));
    };
    window.addEventListener("kandl-watchlist-changed", onChanged);
    return () => window.removeEventListener("kandl-watchlist-changed", onChanged);
  }, []);

  // Close settings popover on click-outside
  useEffect(() => {
    if (!showSettingsMenu) return;
    const onDown = (e: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setShowSettingsMenu(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [showSettingsMenu]);

  useEffect(() => {
    if (!showListMenu) return;
    const onDown = (e: MouseEvent) => {
      if (listMenuRef.current && !listMenuRef.current.contains(e.target as Node)) {
        setShowListMenu(false);
        setListEditor(null);
        setConfirmDeleteList(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [showListMenu]);

  // Close context menu on Escape
  useEffect(() => {
    if (!ctxMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCtxMenu(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctxMenu]);

  // Smoothly keep the active symbol visible when navigating Watchlist via ArrowUp/ArrowDown.
  useEffect(() => {
    if (!selectedSymbol || typeof document === "undefined") return;
    const row = document.querySelector(
      `[data-watchlist-symbol="${CSS.escape(selectedSymbol)}"]`,
    );
    if (row instanceof HTMLElement && typeof row.scrollIntoView === "function") {
      row.scrollIntoView({ block: "nearest" });
    }
  }, [selectedSymbol]);

  const activeFeedSymbols = useMemo(
    () => symbols.filter((s) => s.isActive !== false),
    [symbols],
  );

  const symbolMap = useMemo(() => {
    const map = new Map<string, WatchlistSymbolMeta>();
    for (const s of activeFeedSymbols) {
      map.set(s.name, s);
    }
    for (const cs of customSymbols) {
      if (!map.has(cs)) {
        map.set(cs, { name: cs, category: "Custom", isActive: true });
      }
    }
    return map;
  }, [activeFeedSymbols, customSymbols]);

  const removedSet = useMemo(() => new Set(removedSymbols), [removedSymbols]);

  const orderedItems = useMemo(
    () =>
      activeList.seeded
        ? reconcileWatchlistItems(
            persistedItems,
            activeFeedSymbols.map((s) => s.name),
            customSymbols,
            removedSet,
          )
        : // User lists are explicit-only: never refill with the whole feed.
          reconcileWatchlistItems(persistedItems, [], [], removedSet),
    [persistedItems, activeFeedSymbols, customSymbols, removedSet, activeList.seeded],
  );

  const watchlistSymbolSet = useMemo(() => {
    const set = new Set<string>();
    for (const item of orderedItems) {
      if (item.type === "symbol") set.add(item.symbol);
    }
    return set;
  }, [orderedItems]);

  const { requireAuth } = useAuthGate();
  const commitItems = useCallback((next: WatchlistItem[]) => {
    setPersistedItems(next);
    saveWatchlistItems(next);
  }, []);

  const handleSwitchList = useCallback((id: string) => {
    setListsState(switchActiveWatchlist(id));
    setShowListMenu(false);
    setListEditor(null);
    setSelectedCat(null);
    setFilter("");
    setSortKey("custom");
  }, []);

  const handleSaveListEditor = useCallback(() => {
    if (!listEditor) return;
    if (listEditor.mode === "create") {
      const { state, id } = createNamedWatchlist(listsState, listEditor.name, listEditor.icon);
      saveWatchlistLists(state);
      setListsState(state);
      handleSwitchList(id);
      toast.success("Watchlist", `Created “${listEditor.name.trim() || "New list"}”`);
    } else {
      const next = renameNamedWatchlist(
        listsState,
        listsState.activeListId,
        listEditor.name,
        listEditor.icon,
      );
      saveWatchlistLists(next);
      setListsState(next);
      setListEditor(null);
      setShowListMenu(false);
    }
  }, [listEditor, listsState, handleSwitchList]);

  const handleDeleteActiveList = useCallback(() => {
    const next = deleteNamedWatchlist(listsState, listsState.activeListId);
    saveWatchlistLists(next);
    setConfirmDeleteList(false);
    setListsState(switchActiveWatchlist(next.activeListId));
    setShowListMenu(false);
    toast.info("Watchlist", "List deleted");
  }, [listsState]);

  const toggleFavorite = useCallback((name: string) => {
    requireAuth("Sign up to save favorites", () => {
    setFavorites((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      saveWatchlistFavorites([...next]);
      return next;
    });
    });
  }, [requireAuth]);

  const setSymbolFlag = useCallback((name: string, color: WatchlistFlagColor | null) => {
    setFlags((prev) => {
      const next = { ...prev };
      if (!color) delete next[name];
      else next[name] = color;
      saveWatchlistFlags(next);
      return next;
    });
  }, []);

  const updateCols = useCallback((patch: Partial<WatchlistColumnPrefs>) => {
    setCols((prev) => {
      const next = { ...prev, ...patch };
      saveWatchlistCols(next);
      return next;
    });
  }, []);

  const handleAddSectionAt = useCallback(
    (index: number, defaultTitle = "NEW SECTION") => {
      const { items, sectionId } = insertWatchlistSection(orderedItems, index, defaultTitle);
      commitItems(items);
      setSortKey("custom");
      setSelectedCat(null);
      setFilter("");
      setEditingSectionId(sectionId);
      setEditingTitle(defaultTitle);
    },
    [orderedItems, commitItems],
  );

  const handleCommitSectionRename = useCallback(
    (id: string) => {
      const clean = editingTitle.trim() || "SECTION";
      const next = orderedItems.map((item) =>
        item.type === "section" && item.id === id ? { ...item, title: clean } : item,
      );
      commitItems(next);
      setEditingSectionId(null);
    },
    [editingTitle, orderedItems, commitItems],
  );

  const handleToggleSectionCollapse = useCallback(
    (id: string) => {
      const next = orderedItems.map((item) =>
        item.type === "section" && item.id === id
          ? { ...item, collapsed: !item.collapsed }
          : item,
      );
      commitItems(next);
    },
    [orderedItems, commitItems],
  );

  const handleDeleteSection = useCallback(
    (id: string) => {
      commitItems(orderedItems.filter((item) => !(item.type === "section" && item.id === id)));
    },
    [orderedItems, commitItems],
  );

  const handleAddSymbolToWatchlist = useCallback(
    async (rawSym: string) => {
      const sym = rawSym.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (!sym) return;

      // If this pair isn't yet active on the Hub, subscribe it live from cTrader
      if (isHubAdapter && !symbolMap.has(sym)) {
        setSubscribingAddSym(sym);
        try {
          const spec = await kandlSymbolsApi.subscribe(sym);
          useTradingStore.getState().upsertSymbol(spec);
        } catch {
          toast.warning(
            "No live feed",
            `${sym} added without live prices — the broker may not carry it`,
          );
        } finally {
          setSubscribingAddSym(null);
        }
      }

      if (removedSet.has(sym)) {
        const nextRemoved = removedSymbols.filter((s) => s !== sym);
        setRemovedSymbols(nextRemoved);
        saveRemovedSymbols(nextRemoved);
      }
      if (!symbolMap.has(sym) && !customSymbols.includes(sym)) {
        const nextCustom = [...customSymbols, sym];
        setCustomSymbols(nextCustom);
        saveCustomSymbols(nextCustom);
      }
      if (!watchlistSymbolSet.has(sym)) {
        commitItems([...orderedItems, { type: "symbol", symbol: sym }]);
      }
      toast.success("Watchlist", `Added ${sym}`);
    },
    [
      isHubAdapter,
      removedSet,
      removedSymbols,
      symbolMap,
      customSymbols,
      watchlistSymbolSet,
      orderedItems,
      commitItems,
    ],
  );

  const handleRemoveSymbolFromWatchlist = useCallback(
    (sym: string) => {
      const nextItems = orderedItems.filter(
        (item) => !(item.type === "symbol" && item.symbol === sym),
      );
      commitItems(nextItems);
      if (!removedSet.has(sym)) {
        const nextRemoved = [...removedSymbols, sym];
        setRemovedSymbols(nextRemoved);
        saveRemovedSymbols(nextRemoved);
      }
      toast.info("Removed", `${sym} removed from watchlist`);
    },
    [orderedItems, commitItems, removedSet, removedSymbols],
  );

  const handleResetWatchlist = useCallback(() => {
    setRemovedSymbols([]);
    saveRemovedSymbols([]);
    setCustomSymbols([]);
    saveCustomSymbols([]);
    commitItems(activeFeedSymbols.map((s) => ({ type: "symbol", symbol: s.name })));
    setSortKey("custom");
    setSelectedCat(null);
    setFilter("");
    toast.success("Watchlist", "Reset to default symbols");
  }, [activeFeedSymbols, commitItems]);

  const handleMoveItem = useCallback(
    (index: number, targetIndex: number) => {
      commitItems(reorderWatchlistItems(orderedItems, index, targetIndex));
      setSortKey("custom");
    },
    [orderedItems, commitItems],
  );

  const categories = useMemo(() => {
    const cats = new Set<string>();
    for (const sym of watchlistSymbolSet) {
      cats.add(symbolMap.get(sym)?.category || "Other");
    }
    return Array.from(cats).sort();
  }, [watchlistSymbolSet, symbolMap]);

  const flaggedCount = useMemo(
    () => Object.keys(flags).filter((s) => watchlistSymbolSet.has(s)).length,
    [flags, watchlistSymbolSet],
  );

  // Whether we are showing the structured section view (custom order, no active filter/category)
  const isStructuredView = !filter && !selectedCat && sortKey === "custom";

  // Count symbols per section for display badges
  const sectionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let currentSec: string | null = null;
    for (const item of orderedItems) {
      if (item.type === "section") {
        currentSec = item.id;
        counts.set(currentSec, 0);
      } else if (currentSec) {
        counts.set(currentSec, (counts.get(currentSec) ?? 0) + 1);
      }
    }
    return counts;
  }, [orderedItems]);

  // Flat filtered/sorted symbols when filtering or sorting
  const flatFilteredSymbols = useMemo(() => {
    const syms: WatchlistSymbolMeta[] = [];
    for (const item of orderedItems) {
      if (item.type !== "symbol") continue;
      const meta = symbolMap.get(item.symbol) ?? { name: item.symbol, category: "Custom" };
      if (filter && !matchesPairSearch(meta, filter)) continue;
      if (selectedCat === "★" && !favorites.has(meta.name)) continue;
      if (selectedCat === "⚑" && !flags[meta.name]) continue;
      if (
        selectedCat &&
        selectedCat !== "★" &&
        selectedCat !== "⚑" &&
        (meta.category || "Other") !== selectedCat
      ) {
        continue;
      }
      syms.push(meta);
    }

    if (sortKey === "name-asc") {
      syms.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sortKey === "name-desc") {
      syms.sort((a, b) => b.name.localeCompare(a.name));
    } else if (sortKey === "price-desc") {
      syms.sort((a, b) => (ticks[b.name]?.bid ?? -1) - (ticks[a.name]?.bid ?? -1));
    } else if (sortKey === "price-asc") {
      syms.sort((a, b) => (ticks[a.name]?.bid ?? Infinity) - (ticks[b.name]?.bid ?? Infinity));
    }
    return syms;
  }, [orderedItems, symbolMap, filter, selectedCat, favorites, flags, sortKey, ticks]);

  useEffect(() => {
    if (!showAddModal || !isHubAdapter) return;
    let cancelled = false;
    const delayMs = addQuery.trim() ? 120 : 0;
    const timer = setTimeout(() => {
      setIsSearchingRemote(true);
      kandlSymbolsApi
        .search(addQuery, 60)
        .then((items) => {
          if (!cancelled) setRemoteCatalog(items);
        })
        .catch(() => {
          /* ignore remote errors; local active symbols remain searchable */
        })
        .finally(() => {
          if (!cancelled) setIsSearchingRemote(false);
        });
    }, delayMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showAddModal, addQuery, isHubAdapter]);

  // Add-symbol modal catalog (active feed symbols + full live cTrader catalog)
  const addCatalog = useMemo(() => {
    const merged = new Map<
      string,
      WatchlistSymbolMeta & { subscribed?: boolean; description?: string }
    >();
    for (const s of activeFeedSymbols) {
      merged.set(s.name.toUpperCase(), { ...s, subscribed: true });
    }
    for (const c of remoteCatalog) {
      const key = c.name.toUpperCase();
      if (merged.has(key)) continue;
      merged.set(key, {
        id: c.id || key,
        name: key,
        displayName: c.displayName,
        category: c.category,
        description: c.description,
        subscribed: c.subscribed,
      });
    }
    return Array.from(merged.values())
      .filter((s) => matchesPairSearch(s, addQuery))
      .sort((a, b) => {
        const ra = rankPairSearch(a, addQuery);
        const rb = rankPairSearch(b, addQuery);
        if (ra !== rb) return ra - rb;
        return a.name.localeCompare(b.name);
      });
  }, [activeFeedSymbols, remoteCatalog, addQuery]);

  const cycleNameSort = () => {
    setSortKey((prev) =>
      prev === "name-asc" ? "name-desc" : prev === "name-desc" ? "custom" : "name-asc",
    );
  };

  const cyclePriceSort = () => {
    setSortKey((prev) =>
      prev === "price-desc" ? "price-asc" : prev === "price-asc" ? "custom" : "price-desc",
    );
  };

  const handleQuickTrade = useCallback(
    (symbolName: string, side: "BUY" | "SELL") => {
      if (!isFeedConnected) {
        toast.warning("No Data Feed", "Cannot trade while disconnected");
        return;
      }
      if (!accountId) {
        toast.warning("No Account", "Select an account first");
        return;
      }
      placeOrder.mutate(
        {
          accountId,
          symbol: symbolName,
          side,
          type: "MARKET",
          quantity: 0.1,
        },
        {
          onSuccess: () => toast.success("Quick Trade", `${side} 0.1 ${symbolName}`),
          onError: (err: unknown) =>
            toast.error("Trade Failed", (err as { message?: string })?.message || "Failed"),
        },
      );
    },
    [isFeedConnected, accountId, placeOrder],
  );

  const renderSymbolRow = (s: WatchlistSymbolMeta, orderedIndex: number | null) => {
    const t = ticks[s.name];
    const isFav = favorites.has(s.name);
    const flagColor = flags[s.name];
    const flagHex = flagColor ? FLAG_HEX_MAP.get(flagColor) : undefined;
    const decimals = getPipDigits(s, s.name);
    const spread = t ? formatSpreadPips(t.bid, t.ask, s, s.name) : null;
    const isDragging = orderedIndex != null && dragIdx === orderedIndex;
    const isDropTarget = orderedIndex != null && dropIdx === orderedIndex && dragIdx !== orderedIndex;

    const onDragStart = (e: DragEvent<HTMLDivElement>) => {
      if (orderedIndex == null) return;
      setDragIdx(orderedIndex);
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(orderedIndex));
    };

    const onDragOver = (e: DragEvent<HTMLDivElement>) => {
      if (orderedIndex == null || dragIdx == null) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (dropIdx !== orderedIndex) setDropIdx(orderedIndex);
    };

    const onDrop = (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      if (orderedIndex != null && dragIdx != null && dragIdx !== orderedIndex) {
        handleMoveItem(dragIdx, orderedIndex);
      }
      setDragIdx(null);
      setDropIdx(null);
    };

    const onRowContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      const idx =
        orderedIndex ??
        orderedItems.findIndex((it) => it.type === "symbol" && it.symbol === s.name);
      setCtxMenu({
        kind: "symbol",
        symbol: s.name,
        index: idx >= 0 ? idx : 0,
        x: Math.min(e.clientX, window.innerWidth - 210),
        y: Math.min(e.clientY, window.innerHeight - 280),
      });
    };

    return (
      <div
        key={s.id || s.name}
        data-watchlist-symbol={s.name}
        draggable={orderedIndex != null}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onDragEnd={() => {
          setDragIdx(null);
          setDropIdx(null);
        }}
        onContextMenu={onRowContextMenu}
        onClick={() => onSelect(s.name)}
        className={cn(
          "relative w-full flex items-center justify-between px-2.5 py-2.5 sm:py-2 text-[13px] cursor-pointer hover:bg-secondary border-b border-border group transition-colors",
          s.name === selectedSymbol && "bg-secondary",
          isDragging && "opacity-40",
          isDropTarget && "border-t-2 border-t-primary",
        )}
      >
        {/* TradingView left-edge bookmark flag */}
        {flagHex && (
          <span
            className="absolute left-0 top-1 bottom-1 w-[3px] rounded-r"
            style={{ backgroundColor: flagHex }}
          />
        )}

        <div className="flex items-center gap-1 min-w-0 flex-1">
          {orderedIndex != null && (
            <GripVertical className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-foreground-secondary cursor-grab" />
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleFavorite(s.name);
            }}
            title={isFav ? "Remove from favorites" : "Add to favorites"}
            className={cn(
              "shrink-0",
              isFav ? "text-warning" : "text-muted-foreground hover:text-warning/70",
            )}
          >
            <Star className="h-3.5 w-3.5" fill={isFav ? "currentColor" : "none"} />
          </button>
          <div
            onClick={() => onSelect(s.name)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") onSelect(s.name);
            }}
            className="text-left flex-1 min-w-0 cursor-pointer pl-0.5"
          >
            <div className="font-semibold truncate leading-tight">{s.name}</div>
            {cols.showCategory && (
              <div className="text-[11px] text-muted-foreground truncate leading-tight flex items-center gap-1.5">
                <span>{s.category || "Market"}</span>
                {cols.showSpread && spread && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {spread}p
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {t ? (
            <div className="flex items-center gap-1 cursor-pointer" onClick={() => onSelect(s.name)}>
              <div className="text-right font-mono tabular-nums leading-tight">
                {cols.showBidAsk ? (
                  <>
                    <div className="text-buy text-xs font-medium">{formatNumber(t.bid, decimals)}</div>
                    <div className="text-sell text-[11px]">
                      {formatNumber(t.ask, decimals)}
                    </div>
                  </>
                ) : (
                  <div className="text-foreground text-xs font-medium">
                    {formatNumber(t.bid, decimals)}
                  </div>
                )}
              </div>
              {oneClick && accountId && (
                <div className="hidden group-hover:flex flex-col gap-0.5 ml-0.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleQuickTrade(s.name, "BUY");
                    }}
                    className="px-1 py-0.5 text-[8px] rounded bg-buy/20 text-buy hover:bg-buy/30 font-semibold"
                  >
                    B
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleQuickTrade(s.name, "SELL");
                    }}
                    className="px-1 py-0.5 text-[8px] rounded bg-sell/20 text-sell hover:bg-sell/30 font-semibold"
                  >
                    S
                  </button>
                </div>
              )}
            </div>
          ) : (
            <span className="text-muted-foreground font-mono text-xs">--</span>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleRemoveSymbolFromWatchlist(s.name);
            }}
            title={`Remove ${s.name}`}
            aria-label={`Remove ${s.name}`}
            className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-muted-foreground hover:text-sell hover:bg-sell/10 transition-opacity"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full select-none relative">
      {/* ── TradingView-style Watchlist Header ── */}
      <div className="px-2.5 py-2 border-b border-border bg-secondary/70">
        <div className="flex items-center justify-between gap-1 mb-1.5">
          <div ref={listMenuRef} className="relative min-w-0">
            <button
              type="button"
              onClick={() => setShowListMenu((v) => !v)}
              title="Switch watchlist"
              aria-label="Switch watchlist"
              aria-haspopup="menu"
              aria-expanded={showListMenu}
              className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-left hover:bg-card transition-colors min-w-0"
            >
              <WatchlistListIcon
                icon={activeList.icon}
                className="h-4 w-4 shrink-0 text-primary"
              />
              <span className="text-[13px] font-semibold text-foreground truncate">
                {activeList.name}
              </span>
              <span className="text-[11px] font-mono text-muted-foreground">
                ({watchlistSymbolSet.size})
              </span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            </button>
            {showListMenu && (
              <div className="absolute left-0 top-full mt-1 z-40 w-64 rounded-lg border border-border-strong bg-card py-1 shadow-2xl text-[13px]">
                {listEditor ? (
                  <div className="px-3 py-2">
                    <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {listEditor.mode === "create" ? "New watchlist" : "Rename watchlist"}
                    </div>
                    <input
                      autoFocus
                      value={listEditor.name}
                      onChange={(e) =>
                        setListEditor({ ...listEditor, name: e.target.value })
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleSaveListEditor();
                        if (e.key === "Escape") setListEditor(null);
                      }}
                      placeholder="List name (e.g. London open)"
                      aria-label="Watchlist name"
                      className="w-full rounded-md border border-border-strong bg-input px-2.5 py-1.5 text-[13px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
                    />
                    <div className="mt-2.5 flex flex-wrap gap-1">
                      {WATCHLIST_ICONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          title={opt.label}
                          aria-label={`Icon: ${opt.label}`}
                          onClick={() => setListEditor({ ...listEditor, icon: opt.id })}
                          className={cn(
                            "flex h-8 w-8 items-center justify-center rounded-md border transition-colors",
                            listEditor.icon === opt.id
                              ? "border-primary bg-primary/15 text-primary"
                              : "border-border text-foreground-secondary hover:bg-secondary hover:text-foreground",
                          )}
                        >
                          <WatchlistListIcon icon={opt.id} className="h-4 w-4" />
                        </button>
                      ))}
                    </div>
                    <div className="mt-3 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setListEditor(null)}
                        className="rounded-md border border-border-strong px-3 py-1.5 text-[13px] font-medium text-foreground hover:bg-secondary"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveListEditor}
                        className="rounded-md bg-primary px-3 py-1.5 text-[13px] font-semibold text-primary-foreground hover:bg-primary/90"
                      >
                        {listEditor.mode === "create" ? "Create" : "Save"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {listsState.lists.map((list) => (
                      <button
                        key={list.id}
                        type="button"
                        onClick={() => handleSwitchList(list.id)}
                        className={cn(
                          "flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-secondary",
                          list.id === listsState.activeListId && "bg-secondary",
                        )}
                      >
                        <WatchlistListIcon
                          icon={list.icon}
                          className={cn(
                            "h-4 w-4 shrink-0",
                            list.id === listsState.activeListId
                              ? "text-primary"
                              : "text-foreground-secondary",
                          )}
                        />
                        <span className="flex-1 truncate font-medium text-foreground">
                          {list.name}
                        </span>
                        <span className="text-[11px] font-mono text-muted-foreground">
                          {list.items.filter((i) => i.type === "symbol").length}
                        </span>
                        {list.id === listsState.activeListId && (
                          <Check className="h-4 w-4 shrink-0 text-primary" />
                        )}
                      </button>
                    ))}
                    <div className="my-1 border-t border-border" />
                    <button
                      type="button"
                      onClick={() =>
                        setListEditor({ mode: "create", name: "", icon: "star" })
                      }
                      className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-foreground hover:bg-secondary"
                    >
                      <Plus className="h-4 w-4 text-primary" />
                      <span>New watchlist…</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setListEditor({
                          mode: "rename",
                          name: activeList.name,
                          icon: activeList.icon,
                        })
                      }
                      className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-foreground hover:bg-secondary"
                    >
                      <Pencil className="h-4 w-4 text-foreground-secondary" />
                      <span>Rename / change icon…</span>
                    </button>
                    {activeList.id !== MAIN_WATCHLIST_ID && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!confirmDeleteList) {
                            setConfirmDeleteList(true);
                            return;
                          }
                          handleDeleteActiveList();
                        }}
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sell hover:bg-sell/10"
                      >
                        <Trash2 className="h-4 w-4" />
                        <span>
                          {confirmDeleteList
                            ? `Tap again to delete “${activeList.name}”`
                            : `Delete “${activeList.name}”`}
                        </span>
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => {
                setAddQuery("");
                setShowAddModal(true);
              }}
              title="Add symbol to watchlist"
              aria-label="Add symbol to watchlist"
              className="flex h-9 w-9 sm:h-7 sm:w-7 items-center justify-center rounded text-foreground-secondary hover:bg-card hover:text-foreground transition-colors"
            >
              <Plus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => handleAddSectionAt(0, "SECTION")}
              title="Add section divider"
              aria-label="Add section divider"
              className="flex h-9 w-9 sm:h-7 sm:w-7 items-center justify-center rounded text-foreground-secondary hover:bg-card hover:text-foreground transition-colors"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
            <div ref={settingsRef} className="relative">
              <button
                type="button"
                onClick={() => setShowSettingsMenu((v) => !v)}
                title="Watchlist settings"
                aria-label="Watchlist settings"
                className="flex h-9 w-9 sm:h-7 sm:w-7 items-center justify-center rounded text-foreground-secondary hover:bg-card hover:text-foreground transition-colors"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
              {showSettingsMenu && (
                <div className="absolute right-0 top-full mt-1 z-40 w-52 rounded-lg border border-border-strong bg-card py-1 shadow-2xl text-[13px]">
                  <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Customize Columns
                  </div>
                  <button
                    type="button"
                    onClick={() => updateCols({ showBidAsk: !cols.showBidAsk })}
                    className="flex w-full items-center justify-between px-3 py-2 hover:bg-secondary"
                  >
                    <span>Show Bid / Ask</span>
                    {cols.showBidAsk && <Check className="h-3.5 w-3.5 text-primary" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => updateCols({ showSpread: !cols.showSpread })}
                    className="flex w-full items-center justify-between px-3 py-2 hover:bg-secondary"
                  >
                    <span>Show Spread (pips)</span>
                    {cols.showSpread && <Check className="h-3.5 w-3.5 text-primary" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => updateCols({ showCategory: !cols.showCategory })}
                    className="flex w-full items-center justify-between px-3 py-2 hover:bg-secondary"
                  >
                    <span>Show Category</span>
                    {cols.showCategory && <Check className="h-3.5 w-3.5 text-primary" />}
                  </button>
                  <div className="my-1 border-t border-border" />
                  <button
                    type="button"
                    onClick={() => {
                      handleAddSectionAt(orderedItems.length, "SECTION");
                      setShowSettingsMenu(false);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 hover:bg-secondary"
                  >
                    <FolderPlus className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>Add section at bottom</span>
                  </button>
                  {flaggedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setFlags({});
                        saveWatchlistFlags({});
                        setShowSettingsMenu(false);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 hover:bg-secondary"
                    >
                      <Flag className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>Clear all flags</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (!confirmReset) {
                        setConfirmReset(true);
                        return;
                      }
                      setConfirmReset(false);
                      updateCols(DEFAULT_WATCHLIST_COLS);
                      handleResetWatchlist();
                      setShowSettingsMenu(false);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-foreground-secondary hover:bg-secondary hover:text-foreground"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{confirmReset ? "Tap again to confirm reset" : "Reset default list"}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
          <input
            placeholder="Filter symbols…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="w-full rounded-md border border-border-strong bg-input pl-7 pr-6 py-2 sm:py-1.5 text-[13px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
          />
          {filter && (
            <button
              type="button"
              onClick={() => setFilter("")}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* ── Filter Tabs (All / ★ / ⚑ / Categories) ── */}
      <div className="flex gap-1 px-2 py-1.5 border-b border-border overflow-x-auto text-[11px] font-medium">
        <button
          type="button"
          onClick={() => setSelectedCat(null)}
          className={cn(
            "px-2.5 py-1 rounded-md whitespace-nowrap text-foreground-secondary transition-colors",
            !selectedCat ? "bg-primary text-primary-foreground" : "hover:bg-secondary",
          )}
        >
          All
        </button>
        <button
          type="button"
          onClick={() => setSelectedCat("★")}
          className={cn(
            "px-2.5 py-1 rounded-md whitespace-nowrap flex items-center gap-1 transition-colors",
            selectedCat === "★"
              ? "bg-primary text-primary-foreground"
              : "hover:bg-secondary text-warning",
          )}
        >
          <Star className="h-2.5 w-2.5" fill="currentColor" />
          {favorites.size > 0 && <span className="text-[10px]">{favorites.size}</span>}
        </button>
        {flaggedCount > 0 && (
          <button
            type="button"
            onClick={() => setSelectedCat("⚑")}
            className={cn(
              "px-2.5 py-1 rounded-md whitespace-nowrap flex items-center gap-1 transition-colors",
              selectedCat === "⚑"
                ? "bg-primary text-primary-foreground"
                : "hover:bg-secondary text-sell",
            )}
          >
            <Flag className="h-2.5 w-2.5" fill="currentColor" />
            <span className="text-[10px]">{flaggedCount}</span>
          </button>
        )}
        {categories.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setSelectedCat(c)}
            className={cn(
              "px-2.5 py-1 rounded-md whitespace-nowrap text-foreground-secondary transition-colors",
              selectedCat === c ? "bg-primary text-primary-foreground" : "hover:bg-secondary",
            )}
          >
            {c}
          </button>
        ))}
      </div>

      {/* ── Sortable Column Header ── */}
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border bg-secondary/50 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        <button
          type="button"
          onClick={cycleNameSort}
          className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
        >
          <span>Symbol</span>
          {sortKey === "name-asc" && <ArrowUp className="h-2.5 w-2.5 text-primary" />}
          {sortKey === "name-desc" && <ArrowDown className="h-2.5 w-2.5 text-primary" />}
        </button>
        <button
          type="button"
          onClick={cyclePriceSort}
          className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
        >
          <span>{cols.showBidAsk ? "Bid / Ask" : "Last"}</span>
          {sortKey === "price-desc" && <ArrowDown className="h-2.5 w-2.5 text-primary" />}
          {sortKey === "price-asc" && <ArrowUp className="h-2.5 w-2.5 text-primary" />}
        </button>
      </div>

      {/* ── Watchlist Rows (Structured with Sections OR Flat Filtered/Sorted) ── */}
      <div className="flex-1 overflow-y-auto">
        {watchlistSymbolSet.size === 0 ? (
          <div className="px-4 py-8 text-center">
            <WatchlistListIcon
              icon={activeList.icon}
              className="mx-auto h-6 w-6 text-muted-foreground"
            />
            <p className="mt-2 text-[13px] font-medium text-foreground">
              “{activeList.name}” is empty
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Tap + above to add symbols to this list.
            </p>
          </div>
        ) : isStructuredView ? (
          (() => {
            let currentCollapsed = false;
            return orderedItems.map((item, idx) => {
              if (item.type === "section") {
                currentCollapsed = Boolean(item.collapsed);
                const isEditing = editingSectionId === item.id;
                const count = sectionCounts.get(item.id) ?? 0;
                const isDragging = dragIdx === idx;
                const isDropTarget = dropIdx === idx && dragIdx !== idx;

                return (
                  <div
                    key={item.id}
                    draggable={!isEditing}
                    onDragStart={(e) => {
                      setDragIdx(idx);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", String(idx));
                    }}
                    onDragOver={(e) => {
                      if (dragIdx == null) return;
                      e.preventDefault();
                      if (dropIdx !== idx) setDropIdx(idx);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragIdx != null && dragIdx !== idx) {
                        handleMoveItem(dragIdx, idx);
                      }
                      setDragIdx(null);
                      setDropIdx(null);
                    }}
                    onDragEnd={() => {
                      setDragIdx(null);
                      setDropIdx(null);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setCtxMenu({
                        kind: "section",
                        id: item.id,
                        title: item.title,
                        index: idx,
                        x: Math.min(e.clientX, window.innerWidth - 200),
                        y: Math.min(e.clientY, window.innerHeight - 200),
                      });
                    }}
                    className={cn(
                      "flex items-center gap-1 px-2 py-1.5 bg-secondary border-y border-border text-[11px] font-semibold uppercase tracking-wider text-foreground-secondary group",
                      isDragging && "opacity-40",
                      isDropTarget && "border-t-2 border-t-primary",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleSectionCollapse(item.id)}
                      className="text-muted-foreground hover:text-foreground"
                      title={item.collapsed ? "Expand section" : "Collapse section"}
                    >
                      {item.collapsed ? (
                        <ChevronRight className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                    </button>

                    {isEditing ? (
                      <input
                        autoFocus
                        value={editingTitle}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onBlur={() => handleCommitSectionRename(item.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleCommitSectionRename(item.id);
                          if (e.key === "Escape") setEditingSectionId(null);
                        }}
                        className="flex-1 min-w-0 rounded bg-input px-1.5 py-1 text-[11px] font-semibold uppercase text-foreground border border-primary focus:outline-none"
                      />
                    ) : (
                      <span
                        onDoubleClick={() => {
                          setEditingSectionId(item.id);
                          setEditingTitle(item.title);
                        }}
                        className="flex-1 truncate cursor-pointer text-foreground/85"
                        title="Double-click to rename section"
                      >
                        {item.title}
                        <span className="ml-1.5 font-mono text-[10px] text-muted-foreground">
                          {count}
                        </span>
                      </span>
                    )}

                    {!isEditing && (
                      <div className="hidden group-hover:flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSectionId(item.id);
                            setEditingTitle(item.title);
                          }}
                          title="Rename section"
                          className="p-0.5 rounded hover:bg-card hover:text-foreground"
                        >
                          <Pencil className="h-2.5 w-2.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSection(item.id)}
                          title="Delete section (keeps symbols)"
                          className="p-0.5 rounded hover:bg-sell/10 hover:text-sell"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              }

              if (currentCollapsed) return null;
              const meta = symbolMap.get(item.symbol) ?? {
                name: item.symbol,
                category: "Custom",
              };
              return renderSymbolRow(meta, idx);
            });
          })()
        ) : flatFilteredSymbols.length > 0 ? (
          flatFilteredSymbols.map((s) => renderSymbolRow(s, null))
        ) : (
          <div className="px-3 py-6 text-center text-[13px] text-muted-foreground">
            No symbols match filter.
          </div>
        )}
      </div>

      {/* ── Add Symbol Modal (TradingView "+" button) ── */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setShowAddModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-border-strong bg-card shadow-2xl overflow-hidden flex flex-col max-h-[75vh]"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-border">
              <h4 className="text-sm font-semibold text-foreground">Add symbol to {activeList.name}</h4>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 rounded text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-3 border-b border-border flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <input
                  autoFocus
                  placeholder="Search pair or name (XAUUSD, Gold, EUR/JPY, US500)..."
                  value={addQuery}
                  onChange={(e) => setAddQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setShowAddModal(false);
                    if (e.key === "Enter" && addQuery.trim()) {
                      const exact = addCatalog[0];
                      void handleAddSymbolToWatchlist(exact ? exact.name : addQuery);
                      setAddQuery("");
                    }
                  }}
                  className="w-full rounded-md border border-border-strong bg-input pl-8 pr-8 py-2 text-[13px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
                />
                {isSearchingRemote && (
                  <Loader2 className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 animate-spin text-muted-foreground" />
                )}
              </div>
              {addQuery.trim() &&
                !addCatalog.some(
                  (s) => s.name.toLowerCase() === addQuery.trim().toLowerCase(),
                ) && (
                  <button
                    type="button"
                    onClick={() => {
                      void handleAddSymbolToWatchlist(addQuery);
                      setAddQuery("");
                    }}
                    className="shrink-0 rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    + Add “{addQuery.trim().toUpperCase()}”
                  </button>
                )}
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-border/40">
              {addCatalog.map((s) => {
                const inList = watchlistSymbolSet.has(s.name);
                const isAddingThis = subscribingAddSym === s.name.toUpperCase();
                return (
                  <button
                    key={s.id || s.name}
                    type="button"
                    disabled={Boolean(subscribingAddSym)}
                    onClick={() => {
                      if (inList) handleRemoveSymbolFromWatchlist(s.name);
                      else void handleAddSymbolToWatchlist(s.name);
                    }}
                    className="flex w-full items-center justify-between px-4 py-2.5 text-left text-[13px] hover:bg-secondary transition-colors"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-foreground">{s.name}</span>
                        {s.category && (
                          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-secondary text-foreground-secondary">
                            {s.category}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-muted-foreground truncate">
                        {s.displayName || s.category || "Instrument"}
                      </div>
                    </div>
                    <span
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors",
                        inList
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border text-muted-foreground hover:border-foreground hover:text-foreground",
                      )}
                    >
                      {isAddingThis ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                      ) : inList ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                    </span>
                  </button>
                );
              })}
              {addCatalog.length === 0 && (
                <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">
                  No catalog match. Press Enter to add{" "}
                  <span className="font-mono font-semibold text-foreground">
                    {addQuery.trim().toUpperCase()}
                  </span>{" "}
                  as a custom symbol.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Right-click Context Menu (Symbol or Section) ── */}
      {ctxMenu && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setCtxMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setCtxMenu(null);
            }}
          />
          <div
            style={{ left: ctxMenu.x, top: ctxMenu.y }}
            className="fixed z-50 w-56 rounded-lg border border-border-strong bg-card py-1 shadow-2xl text-[13px]"
          >
            {ctxMenu.kind === "symbol" ? (
              <>
                <div className="px-3 py-1 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Flag {ctxMenu.symbol}
                  </span>
                  {flags[ctxMenu.symbol] && (
                    <button
                      type="button"
                      onClick={() => {
                        setSymbolFlag(ctxMenu.symbol, null);
                        setCtxMenu(null);
                      }}
                      className="text-[11px] text-foreground-secondary hover:text-foreground"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="px-3 pb-1.5 flex items-center gap-1.5">
                  {WATCHLIST_FLAG_COLORS.map((fc) => (
                    <button
                      key={fc.id}
                      type="button"
                      title={fc.label}
                      onClick={() => {
                        setSymbolFlag(
                          ctxMenu.symbol,
                          flags[ctxMenu.symbol] === fc.id ? null : fc.id,
                        );
                        setCtxMenu(null);
                      }}
                      className={cn(
                        "h-4 w-4 rounded-full border transition-transform hover:scale-110",
                        flags[ctxMenu.symbol] === fc.id
                          ? "border-white ring-2 ring-primary"
                          : "border-transparent",
                      )}
                      style={{ backgroundColor: fc.hex }}
                    />
                  ))}
                </div>
                <div className="my-1 border-t border-border" />
                <button
                  type="button"
                  onClick={() => {
                    handleAddSectionAt(ctxMenu.index, "SECTION");
                    setCtxMenu(null);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 hover:bg-secondary"
                >
                  <FolderPlus className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Add section above</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleAddSectionAt(ctxMenu.index + 1, "SECTION");
                    setCtxMenu(null);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 hover:bg-secondary"
                >
                  <FolderPlus className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Add section below</span>
                </button>
                <div className="my-1 border-t border-border" />
                <button
                  type="button"
                  onClick={() => {
                    toggleFavorite(ctxMenu.symbol);
                    setCtxMenu(null);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 hover:bg-secondary"
                >
                  <Star className="h-3.5 w-3.5 text-warning" />
                  <span>
                    {favorites.has(ctxMenu.symbol) ? "Remove favorite" : "Add to favorites"}
                  </span>
                </button>
                {onAddAlert && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(ctxMenu.symbol);
                      onAddAlert(ctxMenu.symbol);
                      setCtxMenu(null);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 hover:bg-secondary"
                  >
                    <Bell className="h-3.5 w-3.5 text-amber-400" />
                    <span>Add alert on {ctxMenu.symbol}…</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    handleMoveItem(ctxMenu.index, 0);
                    setCtxMenu(null);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 hover:bg-secondary"
                >
                  <ArrowUp className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Move to top</span>
                </button>
                <div className="my-1 border-t border-border" />
                <button
                  type="button"
                  onClick={() => {
                    handleRemoveSymbolFromWatchlist(ctxMenu.symbol);
                    setCtxMenu(null);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-sell hover:bg-sell/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Remove {ctxMenu.symbol}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setEditingSectionId(ctxMenu.id);
                    setEditingTitle(ctxMenu.title);
                    setCtxMenu(null);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 hover:bg-secondary"
                >
                  <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Rename section</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleAddSectionAt(ctxMenu.index, "SECTION");
                    setCtxMenu(null);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 hover:bg-secondary"
                >
                  <FolderPlus className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Add section above</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleAddSectionAt(ctxMenu.index + 1, "SECTION");
                    setCtxMenu(null);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 hover:bg-secondary"
                >
                  <FolderPlus className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Add section below</span>
                </button>
                <div className="my-1 border-t border-border" />
                <button
                  type="button"
                  onClick={() => {
                    handleDeleteSection(ctxMenu.id);
                    setCtxMenu(null);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-sell hover:bg-sell/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete section</span>
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
