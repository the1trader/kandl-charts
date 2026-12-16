import { useState, useEffect, useRef } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Globe,
  History,
  Newspaper,
  TrendingUp,
} from "lucide-react";
import {
  updateChartPreferences,
  useChartPreferences,
} from "../../hooks/useChartPreferences.ts";
import { useAuthStore } from "../../services/store.tsx";
import { useTradingStore } from "../../services/store.tsx";
import {
  useCancelOrder,
  useClosePosition,
  useCloseAllPositions,
  useClosedPositions,
} from "../../services/queries.ts";
import type {
  JournalEntry,
  CreateJournalEntryInput,
  UpdateJournalEntryInput,
} from "../../services/api/journal.ts";
import type { Account, Candle, ClosedPosition, Order, Position } from "../../services/schemas.ts";
import { Button } from "../../components/ui/button.tsx";
import { TradeJournalPanel } from "../../components/TradingDialogs.tsx";
import {
  TradingViewEconomicCalendar,
  isTradingViewAllowed,
} from "../../components/TradingViewWidgets.tsx";
import { toast } from "../../services/toast.ts";
import { formatCurrency, formatNumber, formatDate, cn, pnlClass } from "../../lib/utils.ts";
import { MOCK_EVENTS, MOCK_NEWS, type Timeframe } from "./constants.ts";
import { useCustomScripts } from "../../lib/custom-indicators/store.ts";
import { ScriptEditorPanel } from "./ScriptEditorPanel.tsx";
import { PositionsTable } from "./PositionsTable.tsx";
import { OrdersTable } from "./OrdersTable.tsx";
import { computeLivePnl, computeLivePrice } from "../../lib/livePnl.ts";
import { safeStorage } from "../../lib/safe-storage.ts";
import { isHyperliquidMode } from "../../hyperliquid/ui/mode.ts";

type TradingActionError = {
  error?: { message?: string };
  message?: string;
};

/** Closed positions from adapters that report the platform fee separately (Hyperliquid). */
type ClosedWithPlatformFee = ClosedPosition & { platformFee?: number };

type AccountOption = Pick<Account, "id"> & { label?: string | null };

function getErrorMessage(error: unknown): string {
  const actionError = error as TradingActionError;
  return actionError.error?.message || actionError.message || "Request failed";
}

export interface BottomPanelProps {
  tab: "positions" | "orders" | "history" | "journal" | "scripts" | "calendar" | "news";
  onTabChange: (t: BottomPanelProps["tab"]) => void;
  positions: Position[];
  orders: Order[];
  accountId: string | null;
  onModifyPosition?: (position: Position) => void;
  onModifyOrder?: (order: Order) => void;
  onSelectPositionSymbol?: (symbolName: string) => void;
  onSelectOrderSymbol?: (symbolName: string) => void;
  journalEntries: JournalEntry[];
  journalLoading: boolean;
  onCreateJournal: (data: CreateJournalEntryInput) => void;
  onUpdateJournal: (id: string, data: UpdateJournalEntryInput) => void;
  onDeleteJournal: (id: string) => void;
  height?: number;
  isFeedConnected?: boolean;
  hasTrading?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  candles?: Candle[];
  selectedSymbol?: string;
  timeframe?: Timeframe;
}

const TZ_CHOICES: Array<{ id: string; label: string; short: string }> = [
  { id: "UTC", label: "UTC", short: "UTC" },
  { id: "America/New_York", label: "New York (EST/EDT)", short: "NY" },
  { id: "Europe/London", label: "London (GMT/BST)", short: "LDN" },
  { id: "Asia/Yangon", label: "Yangon (UTC+6:30)", short: "MMT" },
  { id: "Asia/Bangkok", label: "Bangkok (UTC+7)", short: "ICT" },
  { id: "Asia/Tokyo", label: "Tokyo (UTC+9)", short: "JST" },
  { id: "local", label: "Local Browser Time", short: "LOCAL" },
];

function LiveTimezoneClock() {
  const prefs = useChartPreferences();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const tz = prefs.timezone;
  const formatted = (() => {
    try {
      const opts: Intl.DateTimeFormatOptions = {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      };
      if (tz !== "local") opts.timeZone = tz;
      return new Intl.DateTimeFormat("en-GB", opts).format(new Date(nowMs));
    } catch {
      return new Date(nowMs).toISOString().slice(11, 19);
    }
  })();
  const shortLabel = TZ_CHOICES.find((c) => c.id === tz)?.short ?? tz;

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Click to switch chart timezone"
        className="flex items-center gap-1 px-2 py-0.5 rounded hover:bg-card text-[11px] font-mono text-muted-foreground hover:text-foreground tabular-nums transition-colors"
      >
        <Clock className="h-3 w-3 opacity-70" />
        <span>{formatted}</span>
        <span className="text-[10px] font-sans font-medium opacity-80">{shortLabel}</span>
      </button>
      {open && (
        <div className="absolute bottom-full right-0 mb-1.5 z-50 w-48 rounded-lg border border-border bg-card shadow-2xl py-1">
          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Chart Timezone
          </div>
          {TZ_CHOICES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => {
                updateChartPreferences({ timezone: c.id });
                setOpen(false);
              }}
              className={cn(
                "w-full flex items-center justify-between px-2.5 py-1.5 text-xs hover:bg-secondary text-left",
                tz === c.id && "bg-primary/15 text-primary font-medium",
              )}
            >
              <span>{c.label}</span>
              <span className="text-[10px] font-mono opacity-70">{c.short}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function BottomPanel({
  tab,
  onTabChange,
  positions,
  orders,
  accountId,
  onModifyPosition,
  onModifyOrder,
  onSelectPositionSymbol,
  onSelectOrderSymbol,
  journalEntries,
  journalLoading,
  onCreateJournal,
  onUpdateJournal,
  onDeleteJournal,
  height = 220,
  isFeedConnected = true,
  hasTrading = true,
  collapsed = false,
  onToggleCollapse,
  candles = [],
  selectedSymbol = "XAUUSD",
  timeframe = "15m",
}: BottomPanelProps) {
  const isDemo = useAuthStore((s) => s.isDemo);
  const cancelOrder = useCancelOrder();
  const closePosition = useClosePosition();
  const closeAllPositions = useCloseAllPositions();
  const accounts = useTradingStore((s) => s.accounts as AccountOption[]);
  const activeAccount = accounts.find((account) => account.id === accountId);

  const handleCancel = (orderId: string) => {
    if (!accountId || isDemo) {
      if (isDemo) toast.warning("Demo Mode", "Trading actions are disabled in demo mode");
      return;
    }
    if (!isFeedConnected) {
      toast.warning("No Data Feed", "Cannot cancel orders while disconnected");
      return;
    }
    if (cancelOrder.isPending) return;
    cancelOrder.mutate(
      { orderId, accountId },
      {
        onSuccess: () => toast.info("Order Cancelled", "Pending order has been cancelled"),
        onError: (err: unknown) => toast.error("Cancel Failed", getErrorMessage(err)),
      },
    );
  };

  const handleClosePosition = (positionId: string) => {
    if (!accountId || isDemo) {
      if (isDemo) toast.warning("Demo Mode", "Trading actions are disabled in demo mode");
      return;
    }
    if (!isFeedConnected) {
      toast.warning("No Data Feed", "Cannot close positions while disconnected");
      return;
    }
    if (closePosition.isPending) return;
    closePosition.mutate(
      { positionId, accountId },
      {
        onSuccess: () => toast.success("Position Closed", "Position has been closed"),
        onError: (err: unknown) => toast.error("Close Failed", getErrorMessage(err)),
      },
    );
  };

  const handlePartialClose = (positionId: string, quantity: number) => {
    if (!accountId || isDemo) {
      if (isDemo) toast.warning("Demo Mode", "Trading actions are disabled in demo mode");
      return;
    }
    if (!isFeedConnected) {
      toast.warning("No Data Feed", "Cannot close positions while disconnected");
      return;
    }
    if (closePosition.isPending) return;
    closePosition.mutate(
      { positionId, accountId, quantity },
      {
        onSuccess: () => toast.success("Partial Close", `Closed ${quantity} of the position`),
        onError: (err: unknown) => toast.error("Partial Close Failed", getErrorMessage(err)),
      },
    );
  };

  const handleCloseAll = () => {
    if (!accountId || isDemo) {
      if (isDemo) toast.warning("Demo Mode", "Trading actions are disabled in demo mode");
      return;
    }
    if (!isFeedConnected) {
      toast.warning("No Data Feed", "Cannot close positions while disconnected");
      return;
    }
    closeAllPositions.mutate(accountId, {
      onSuccess: () => toast.success("All Closed", "All positions have been closed"),
      onError: (err: unknown) => toast.error("Close All Failed", getErrorMessage(err)),
    });
  };

  const ticks = useTradingStore((s) => s.ticks);
  const openPositions = positions
    .filter((position) => position.quantity > 0)
    .map((p) => {
      const tick = ticks[p.symbolName];
      if (!tick) return p;
      return {
        ...p,
        currentPrice: computeLivePrice(p, tick),
        unrealizedPnl: computeLivePnl(p, tick),
      };
    });
  const pendingOrders = orders.filter(
    (order) => order.status === "PENDING" || order.status === "NEW",
  );
  const totalPnl = openPositions.reduce((sum, position) => sum + (position.unrealizedPnl || 0), 0);
  const customScripts = useCustomScripts();
  const enabledScriptCount = customScripts.filter((s) => s.enabled).length;

  const tabs: {
    key: typeof tab;
    label: string;
    icon: typeof Clock;
    count?: number;
  }[] = [
    {
      key: "positions",
      label: "Positions",
      icon: TrendingUp,
      count: openPositions.length,
    },
    {
      key: "orders",
      label: "Orders",
      icon: Clock,
      count: pendingOrders.length,
    },
    { key: "history", label: "Trade History", icon: History },
    {
      key: "journal",
      label: "Journal",
      icon: BookOpen,
      count: journalEntries.length,
    },
    {
      key: "scripts",
      label: "Kandl Script",
      icon: Code2,
      count: enabledScriptCount,
    },
    { key: "calendar", label: "Calendar", icon: Globe },
    { key: "news", label: "News", icon: Newspaper },
  ];
  // Hide trading-only & sample/third-party tabs when running in pure charting + alerts mode.
  const visibleTabs = !hasTrading
    ? tabs.filter((t) => t.key === "journal" || t.key === "scripts")
    : isHyperliquidMode()
      ? tabs.filter((t) => t.key !== "calendar" && t.key !== "news")
      : tabs;

  const effectiveHeight = tab === "scripts" ? Math.max(height, 320) : height;

  return (
    <div
      className={cn(
        "border-t border-border flex flex-col shrink-0 bg-card",
        collapsed
          ? "h-8"
          : tab === "scripts"
            ? "max-h-[60vh] md:max-h-none"
            : "max-h-[150px] md:max-h-none",
      )}
      style={collapsed ? undefined : { height: effectiveHeight }}
    >
      {/* Tab bar */}
      <div className="flex items-center gap-0.5 px-2 py-1 border-b border-border/80 bg-secondary/90 text-xs shrink-0 h-8">
        {visibleTabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => {
              onTabChange(t.key);
              if (collapsed && onToggleCollapse) onToggleCollapse();
            }}
            className={cn(
              "flex items-center gap-1 px-2.5 py-0.5 rounded shrink-0 whitespace-nowrap transition-colors",
              !collapsed && tab === t.key
                ? "bg-card text-foreground shadow-sm font-medium"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <t.icon className="h-3 w-3" />
            <span className="hidden md:inline">{t.label}</span>
            {t.count !== undefined && t.count > 0 && (
              <span className="bg-primary text-primary-foreground rounded-full px-1.5 text-[9px]">
                {t.count}
              </span>
            )}
          </button>
        ))}

        <div className="ml-auto flex items-center gap-1.5 shrink-0">
          {!collapsed && tab === "positions" && openPositions.length > 0 && (
            <div className="flex items-center gap-2">
              <span className={cn("font-mono text-xs font-semibold", pnlClass(totalPnl))}>
                P&L: {totalPnl >= 0 ? "+" : ""}
                {formatCurrency(totalPnl)}
              </span>
              <Button
                variant="destructive"
                size="sm"
                onClick={handleCloseAll}
                className="text-[10px] h-5"
                disabled={closeAllPositions.isPending || isDemo || !isFeedConnected}
              >
                Close All
              </Button>
            </div>
          )}

          {!collapsed &&
            activeAccount &&
            (tab === "positions" || tab === "orders" || tab === "history") &&
            !(tab === "positions" && openPositions.length > 0) && (
              <span className="text-[10px] text-muted-foreground font-mono px-2">
                {activeAccount.label || accountId?.slice(0, 8)}
              </span>
            )}

          <LiveTimezoneClock />

          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title={collapsed ? "Expand bottom panel" : "Collapse bottom panel"}
              aria-label={collapsed ? "Expand bottom panel" : "Collapse bottom panel"}
              className="p-1 rounded hover:bg-card text-muted-foreground hover:text-foreground transition-colors"
            >
              {collapsed ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Content */}
      {!collapsed && (
        <div className="flex-1 min-h-0 overflow-auto">
          {tab === "positions" && (
            <PositionsTable
              positions={openPositions}
              onClose={handleClosePosition}
              onModify={onModifyPosition as unknown as ((p: { id: string }) => void) | undefined}
              onPartialClose={handlePartialClose}
              onSelectSymbol={onSelectPositionSymbol}
            />
          )}
          {tab === "orders" && (
            <OrdersTable
              orders={pendingOrders}
              onCancel={handleCancel}
              onModify={onModifyOrder as unknown as ((order: { id: string }) => void) | undefined}
              onSelectSymbol={onSelectOrderSymbol}
            />
          )}
          {tab === "history" && <TradeHistoryTable accountId={accountId} />}
          {tab === "journal" && (
            <TradeJournalPanel
              entries={journalEntries}
              isLoading={journalLoading}
              accountId={accountId}
              onCreateEntry={
                onCreateJournal as unknown as (
                  data: Partial<{ notes: string; tags: string[] }> & {
                    notes: string;
                    tags: string[];
                  },
                ) => void
              }
              onUpdateEntry={
                onUpdateJournal as unknown as (
                  id: string,
                  data: Partial<{ notes: string; tags: string[] }> & {
                    notes: string;
                    tags: string[];
                  },
                ) => void
              }
              onDeleteEntry={onDeleteJournal}
            />
          )}
          {tab === "scripts" && (
            <ScriptEditorPanel
              candles={candles}
              symbol={selectedSymbol}
              timeframe={timeframe}
            />
          )}
          {tab === "calendar" && <EconomicCalendar />}
          {tab === "news" && <NewsFeed />}
        </div>
      )}
    </div>
  );
}

// ── Trade History Table ──────────────────────────────────────
function TradeHistoryTable({ accountId }: { accountId: string | null }) {
  const [page, setPage] = useState(1);
  const { data: closedData, isLoading } = useClosedPositions(accountId, page);
  const trades: ClosedWithPlatformFee[] = closedData?.data || [];
  const showPlatformFee = trades.some((t) => t.platformFee !== undefined);
  const totalPages = closedData?.totalPages || 1;
  const accounts = useTradingStore((s) => s.accounts as AccountOption[]);
  const activeAccount = accounts.find((account) => account.id === accountId);

  const prevAccRef = useRef(accountId);
  useEffect(() => {
    if (prevAccRef.current !== accountId) {
      setPage(1);
      prevAccRef.current = accountId;
    }
  }, [accountId]);

  if (!accountId)
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-xs">
        Select an account
      </div>
    );
  if (isLoading)
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-xs">
        Loading...
      </div>
    );
  if (trades.length === 0)
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-xs">
        No trade history yet
        {activeAccount ? ` for ${activeAccount.label || accountId?.slice(0, 8)}` : ""}
      </div>
    );

  return (
    <div className="flex flex-col h-full">
      <table className="w-full text-[11px]">
        <thead className="sticky top-0 bg-card z-10">
          <tr>
            <th>Closed</th>
            <th>Symbol</th>
            <th>Side</th>
            <th>Volume</th>
            <th>Entry</th>
            <th>Exit</th>
            <th>{showPlatformFee ? "Fees" : "Commission"}</th>
            <th>Gross P&L</th>
            <th>Net P&L</th>
          </tr>
        </thead>
        <tbody>
          {trades.map((t) => {
            const platform = t.platformFee ?? 0;
            const comm = (t.commission ?? 0) + platform;
            const gross = t.realizedPnl ?? 0;
            const net = gross - comm;
            return (
              <tr key={t.id} className="hover:bg-secondary/30">
                <td className="text-muted-foreground font-mono">
                  {formatDate(t.closedAt || t.openedAt)}
                </td>
                <td className="font-semibold">{t.symbolName}</td>
                <td className={t.side === "LONG" ? "text-buy" : "text-sell"}>{t.side}</td>
                <td className="font-mono">{t.quantity}</td>
                <td className="font-mono">{t.entryPrice ? formatNumber(t.entryPrice, 5) : "--"}</td>
                <td className="font-mono">{t.exitPrice ? formatNumber(t.exitPrice, 5) : "--"}</td>
                <td
                  className="font-mono text-muted-foreground"
                  title={
                    showPlatformFee
                      ? `Exchange fee ${(t.commission ?? 0).toFixed(4)} + platform fee ${platform.toFixed(4)} (closing fills only)`
                      : undefined
                  }
                >
                  {comm > 0 ? `-${comm.toFixed(2)}` : "0.00"}
                </td>
                <td
                  className={cn(
                    "font-mono",
                    gross >= 0 ? "text-success/70" : "text-destructive/70",
                  )}
                >
                  {`${gross >= 0 ? "+" : ""}${gross.toFixed(2)}`}
                </td>
                <td className={cn("font-mono font-semibold", pnlClass(net))}>
                  {`${net >= 0 ? "+" : ""}${net.toFixed(2)}`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2 py-1 border-t border-border text-[10px]">
          <button
            onClick={() => setPage(Math.max(1, page - 1))}
            disabled={page <= 1}
            className="px-1.5 py-0.5 rounded bg-secondary hover:bg-secondary/80 disabled:opacity-40"
          >
            Prev
          </button>
          <span className="text-muted-foreground">
            {page} / {totalPages}
          </span>
          <button
            onClick={() => setPage(Math.min(totalPages, page + 1))}
            disabled={page >= totalPages}
            className="px-1.5 py-0.5 rounded bg-secondary hover:bg-secondary/80 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}

// ── Economic Calendar ────────────────────────────────────────
function EconomicCalendar() {
  // Hyperliquid mode never loads third-party TradingView scripts (see TradingViewWidgets.tsx).
  const tvAllowed = isTradingViewAllowed();
  const [tvPref, setUseTvCalendar] = useState(
    () => safeStorage.getItem("tvEconCalendar") !== "false",
  );
  const useTvCalendar = tvAllowed && tvPref;
  const isDark = !document.documentElement.classList.contains("light");

  const impactColor = {
    low: "bg-muted text-muted-foreground",
    medium: "bg-warning/20 text-warning",
    high: "bg-destructive/20 text-destructive",
  };

  return (
    <div className="h-full flex flex-col">
      <div className="flex items-center gap-2 px-2 py-1 border-b border-border/40 shrink-0">
        <button
          onClick={() => {
            setUseTvCalendar(false);
            safeStorage.setItem("tvEconCalendar", "false");
          }}
          className={cn(
            "px-2 py-0.5 rounded text-[10px] font-medium",
            !useTvCalendar
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-secondary",
          )}
        >
          Sim Data
        </button>
        {tvAllowed && (
          <button
            onClick={() => {
              setUseTvCalendar(true);
              safeStorage.setItem("tvEconCalendar", "true");
            }}
            className={cn(
              "px-2 py-0.5 rounded text-[10px] font-medium",
              useTvCalendar
                ? "bg-[#2962ff] text-white"
                : "text-muted-foreground hover:bg-secondary",
            )}
          >
            TradingView Live
          </button>
        )}
      </div>
      {useTvCalendar ? (
        <div className="flex-1 min-h-0">
          <TradingViewEconomicCalendar
            theme={isDark ? "dark" : "light"}
            width="100%"
            height="100%"
          />
        </div>
      ) : (
        <table className="w-full text-[11px]">
          <thead className="sticky top-0 bg-card z-10">
            <tr>
              <th>Time</th>
              <th>Currency</th>
              <th>Impact</th>
              <th>Event</th>
              <th>Forecast</th>
              <th>Previous</th>
              <th>Actual</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td
                colSpan={7}
                className="px-3 py-1.5 bg-secondary/40 text-[10px] text-muted-foreground"
              >
                <span className="font-medium uppercase tracking-wide">Sample data</span>
                {tvAllowed ? " — switch the TradingView calendar back on for live events." : null}
              </td>
            </tr>
            {MOCK_EVENTS.map((ev, i) => (
              <tr key={i} className="hover:bg-secondary/30">
                <td className="text-muted-foreground">{ev.time}</td>
                <td className="font-semibold">{ev.currency}</td>
                <td>
                  <span
                    className={cn(
                      "px-1.5 py-0.5 rounded text-[9px] font-medium",
                      impactColor[ev.impact],
                    )}
                  >
                    {ev.impact.toUpperCase()}
                  </span>
                </td>
                <td>{ev.event}</td>
                <td className="font-mono">{ev.forecast || "--"}</td>
                <td className="font-mono text-muted-foreground">{ev.previous || "--"}</td>
                <td className="font-mono font-semibold">{ev.actual || "--"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ── News Feed ────────────────────────────────────────────────
function NewsFeed() {
  const impactStyle = {
    bullish: "text-buy",
    bearish: "text-sell",
    neutral: "text-muted-foreground",
  };

  return (
    <div className="divide-y divide-border/30">
      <div className="px-3 py-1.5 bg-secondary/40 text-[10px] text-muted-foreground flex items-center gap-1.5">
        <span className="font-medium uppercase tracking-wide">Sample data</span>
        <span>— OpenCharts ships no news feed; connect a provider to make this live.</span>
      </div>
      {MOCK_NEWS.map((item, i) => (
        <div key={i} className="px-3 py-2 hover:bg-secondary/30 cursor-pointer">
          <div className="flex items-center gap-2 text-[10px] text-muted-foreground mb-0.5">
            <span>{item.time}</span>
            <span className="text-muted-foreground">|</span>
            <span>{item.source}</span>
            <span className={cn("font-semibold", impactStyle[item.impact])}>
              {item.impact.toUpperCase()}
            </span>
          </div>
          <p className="text-xs leading-snug">{item.title}</p>
        </div>
      ))}
    </div>
  );
}
