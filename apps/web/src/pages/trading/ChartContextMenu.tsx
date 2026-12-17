import {
  ArrowDownToLine,
  ArrowUpDown,
  ArrowUpFromLine,
  Bell,
  Check,
  ClipboardCopy,
  Eye,
  EyeOff,
  ListTree,
  Lock,
  LockOpen,
  Minus,
  PanelLeft,
  RotateCcw,
  Settings,
  Trash2,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  type ChartPreferences,
  updateChartPreferences,
} from "../../hooks/useChartPreferences.ts";
import { cn } from "../../lib/utils.ts";

// ── Chart context menu (TradingView-style right-click menu) ──────────────────
// Rendered by ChartPanel at the cursor position when the user right-clicks
// empty chart space (right-clicks on a drawing open the drawing menu instead,
// and right-clicks on the right price axis open PriceScaleContextMenu).

export interface ChartContextMenuProps {
  x: number;
  y: number;
  /** Price under the cursor (null when the click landed off the price scale). */
  price: number | null;
  pipDigits: number;
  symbol: string;
  tick?: { bid: number; ask: number };
  drawingsCount: number;
  indicatorsCount: number;
  prefs?: ChartPreferences;
  onClose: () => void;
  onResetView: () => void;
  onCopyPrice: (price: number) => void;
  onAddAlert?: (price: number) => void;
  onDrawHorizontalLine?: (price: number) => void;
  onQuickOrder?: (side: "BUY" | "SELL", type: "LIMIT" | "STOP", price: number) => void;
  onOpenObjectTree: () => void;
  onRemoveAllDrawings?: () => void;
  onClearIndicators?: () => void;
  onOpenSettings: () => void;
}

function MenuItem({
  icon,
  label,
  shortcut,
  checked,
  onClick,
  danger = false,
}: {
  icon?: ReactNode;
  label: string;
  shortcut?: string;
  checked?: boolean;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-xs transition-colors",
        danger ? "text-red-400 hover:bg-red-500/10" : "text-foreground hover:bg-secondary",
      )}
    >
      <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
        {icon}
      </span>
      <span className="flex-1 truncate">{label}</span>
      {shortcut && <span className="text-[10px] text-muted-foreground/60">{shortcut}</span>}
      {checked !== undefined && (
        <span
          className={cn(
            "flex h-3.5 w-3.5 items-center justify-center rounded border",
            checked ? "border-primary bg-primary text-primary-foreground" : "border-border",
          )}
        >
          {checked && <Check className="h-2.5 w-2.5" />}
        </span>
      )}
    </button>
  );
}

function Separator() {
  return <div className="my-1 border-t border-border" />;
}

/** A resting order below the ask buys cheaper (limit); above it is a breakout stop. */
function buyOrderType(price: number, ask: number): "LIMIT" | "STOP" {
  return price <= ask ? "LIMIT" : "STOP";
}

/** A resting order above the bid sells dearer (limit); below it is a breakdown stop. */
function sellOrderType(price: number, bid: number): "LIMIT" | "STOP" {
  return price >= bid ? "LIMIT" : "STOP";
}

function TradeSection({
  price,
  pipDigits,
  symbol,
  tick,
  onQuickOrder,
  onAddAlert,
  onDrawHorizontalLine,
  onClose,
}: Pick<
  ChartContextMenuProps,
  "pipDigits" | "symbol" | "tick" | "onQuickOrder" | "onAddAlert" | "onDrawHorizontalLine" | "onClose"
> & { price: number }) {
  const p = price.toFixed(pipDigits);
  return (
    <>
      {onAddAlert && (
        <MenuItem
          icon={<Bell className="h-3.5 w-3.5 text-amber-400" />}
          label={`Add alert on ${symbol} at ${p}`}
          shortcut="Alt+A"
          onClick={() => {
            onAddAlert(price);
            onClose();
          }}
        />
      )}
      {onDrawHorizontalLine && (
        <MenuItem
          icon={<Minus className="h-3.5 w-3.5 text-primary" />}
          label={`Draw horizontal line at ${p}`}
          shortcut="Alt+H"
          onClick={() => {
            onDrawHorizontalLine(price);
            onClose();
          }}
        />
      )}
      {onQuickOrder && tick && (
        <>
          <MenuItem
            icon={<ArrowUpFromLine className="h-3.5 w-3.5 text-[#089981]" />}
            label={`Buy 1 ${symbol} @ ${p} ${buyOrderType(price, tick.ask).toLowerCase()}`}
            onClick={() => {
              onQuickOrder("BUY", buyOrderType(price, tick.ask), price);
              onClose();
            }}
          />
          <MenuItem
            icon={<ArrowDownToLine className="h-3.5 w-3.5 text-[#f23645]" />}
            label={`Sell 1 ${symbol} @ ${p} ${sellOrderType(price, tick.bid).toLowerCase()}`}
            onClick={() => {
              onQuickOrder("SELL", sellOrderType(price, tick.bid), price);
              onClose();
            }}
          />
        </>
      )}
    </>
  );
}

export function ChartContextMenu(props: ChartContextMenuProps) {
  const {
    x,
    y,
    price,
    pipDigits,
    drawingsCount,
    indicatorsCount,
    prefs,
    onClose,
    onResetView,
    onCopyPrice,
    onOpenObjectTree,
    onRemoveAllDrawings,
    onClearIndicators,
    onOpenSettings,
  } = props;

  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });

  // Clamp into the viewport once the real menu size is known.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPos({
      x: Math.min(x, window.innerWidth - rect.width - 8),
      y: Math.min(y, window.innerHeight - rect.height - 8),
    });
  }, [x, y]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      {/* click-away backdrop (also swallows the next right-click) */}
      <div
        className="fixed inset-0 z-40"
        onClick={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <div
        ref={menuRef}
        style={{ left: pos.x, top: pos.y }}
        className="fixed z-50 min-w-[250px] rounded-lg border border-border bg-card/95 py-1 shadow-2xl backdrop-blur-xl"
      >
        <MenuItem
          icon={<RotateCcw className="h-3.5 w-3.5" />}
          label="Reset chart view"
          shortcut="Alt+R"
          onClick={() => {
            onResetView();
            onClose();
          }}
        />
        {price != null && (
          <>
            <Separator />
            <MenuItem
              icon={<ClipboardCopy className="h-3.5 w-3.5" />}
              label={`Copy price ${price.toFixed(pipDigits)}`}
              onClick={() => {
                onCopyPrice(price);
                onClose();
              }}
            />
            <Separator />
            <TradeSection {...props} price={price} />
          </>
        )}
        {prefs && (
          <>
            <Separator />
            <MenuItem
              icon={<PanelLeft className="h-3.5 w-3.5" />}
              label={prefs.showDrawingRail ? "Hide drawing toolbar" : "Show drawing toolbar"}
              shortcut="Alt+D"
              onClick={() => {
                updateChartPreferences({ showDrawingRail: !prefs.showDrawingRail });
                onClose();
              }}
            />
            <MenuItem
              icon={
                prefs.hideAllDrawings ? (
                  <Eye className="h-3.5 w-3.5" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5" />
                )
              }
              label={prefs.hideAllDrawings ? "Show drawings" : "Hide drawings"}
              onClick={() => {
                updateChartPreferences({ hideAllDrawings: !prefs.hideAllDrawings });
                onClose();
              }}
            />
            <MenuItem
              icon={
                prefs.hideAllIndicators ? (
                  <Eye className="h-3.5 w-3.5" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5" />
                )
              }
              label={prefs.hideAllIndicators ? "Show indicators" : "Hide indicators"}
              onClick={() => {
                updateChartPreferences({ hideAllIndicators: !prefs.hideAllIndicators });
                onClose();
              }}
            />
            <MenuItem
              icon={
                prefs.lockAllDrawings ? (
                  <LockOpen className="h-3.5 w-3.5" />
                ) : (
                  <Lock className="h-3.5 w-3.5" />
                )
              }
              label={prefs.lockAllDrawings ? "Unlock all drawings" : "Lock all drawings"}
              onClick={() => {
                updateChartPreferences({ lockAllDrawings: !prefs.lockAllDrawings });
                onClose();
              }}
            />
            <MenuItem
              icon={<ArrowUpDown className="h-3.5 w-3.5" />}
              label="Invert price scale"
              shortcut="Alt+I"
              checked={prefs.priceScaleInverted}
              onClick={() => {
                updateChartPreferences({ priceScaleInverted: !prefs.priceScaleInverted });
                onClose();
              }}
            />
          </>
        )}
        <Separator />
        <MenuItem
          icon={<ListTree className="h-3.5 w-3.5" />}
          label="Object tree"
          onClick={() => {
            onOpenObjectTree();
            onClose();
          }}
        />
        {(drawingsCount > 0 || indicatorsCount > 0) && <Separator />}
        {drawingsCount > 0 && onRemoveAllDrawings && (
          <MenuItem
            icon={<Trash2 className="h-3.5 w-3.5" />}
            label={`Remove ${drawingsCount} drawing${drawingsCount === 1 ? "" : "s"}`}
            danger
            onClick={() => {
              onRemoveAllDrawings();
              onClose();
            }}
          />
        )}
        {indicatorsCount > 0 && onClearIndicators && (
          <MenuItem
            icon={<Trash2 className="h-3.5 w-3.5" />}
            label={`Remove ${indicatorsCount} indicator${indicatorsCount === 1 ? "" : "s"}`}
            danger
            onClick={() => {
              onClearIndicators();
              onClose();
            }}
          />
        )}
        <Separator />
        <MenuItem
          icon={<Settings className="h-3.5 w-3.5" />}
          label="Chart Settings…"
          onClick={() => {
            onOpenSettings();
            onClose();
          }}
        />
      </div>
    </>
  );
}

/**
 * TradingView-style Price Scale Right-Click Menu.
 * Opens when right-clicking directly on the right price axis strip.
 */
export function PriceScaleContextMenu({
  x,
  y,
  prefs,
  onClose,
  onResetScale,
  onOpenSettings,
}: {
  x: number;
  y: number;
  prefs: ChartPreferences;
  onClose: () => void;
  onResetScale: () => void;
  onOpenSettings: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPos({
      x: Math.min(x, window.innerWidth - rect.width - 8),
      y: Math.min(y, window.innerHeight - rect.height - 8),
    });
  }, [x, y]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      <div
        className="fixed inset-0 z-40"
        onClick={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <div
        ref={menuRef}
        style={{ left: pos.x, top: pos.y }}
        className="fixed z-50 min-w-[235px] rounded-lg border border-border bg-card/98 py-1 shadow-2xl backdrop-blur-xl"
      >
        <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
          Price Scale
        </div>
        <MenuItem
          icon={<RotateCcw className="h-3.5 w-3.5" />}
          label="Reset price scale"
          shortcut="Alt+R"
          onClick={() => {
            onResetScale();
            onClose();
          }}
        />
        <Separator />
        <MenuItem
          label="Regular"
          checked={prefs.priceScaleMode === "normal"}
          onClick={() => updateChartPreferences({ priceScaleMode: "normal" })}
        />
        <MenuItem
          label="Logarithmic"
          shortcut="Alt+L"
          checked={prefs.priceScaleMode === "log"}
          onClick={() =>
            updateChartPreferences({
              priceScaleMode: prefs.priceScaleMode === "log" ? "normal" : "log",
            })
          }
        />
        <MenuItem
          label="Percentage"
          shortcut="Alt+P"
          checked={prefs.priceScaleMode === "percentage"}
          onClick={() =>
            updateChartPreferences({
              priceScaleMode: prefs.priceScaleMode === "percentage" ? "normal" : "percentage",
            })
          }
        />
        <MenuItem
          icon={<ArrowUpDown className="h-3.5 w-3.5" />}
          label="Invert scale"
          shortcut="Alt+I"
          checked={prefs.priceScaleInverted}
          onClick={() => updateChartPreferences({ priceScaleInverted: !prefs.priceScaleInverted })}
        />
        <Separator />
        <MenuItem
          label="Plus button"
          checked={prefs.showPlusButton}
          onClick={() => updateChartPreferences({ showPlusButton: !prefs.showPlusButton })}
        />
        <MenuItem
          label="Countdown to bar close"
          checked={prefs.showCountdownOnScale}
          onClick={() =>
            updateChartPreferences({ showCountdownOnScale: !prefs.showCountdownOnScale })
          }
        />
        <MenuItem
          label="High and low price lines"
          checked={prefs.showHighLowLines}
          onClick={() => updateChartPreferences({ showHighLowLines: !prefs.showHighLowLines })}
        />
        <MenuItem
          label="Previous day close line"
          checked={prefs.showPrevDayCloseLine}
          onClick={() =>
            updateChartPreferences({ showPrevDayCloseLine: !prefs.showPrevDayCloseLine })
          }
        />
        <MenuItem
          label="Symbol price line"
          checked={prefs.showSymbolLastPriceLine}
          onClick={() =>
            updateChartPreferences({
              showSymbolLastPriceLine: !prefs.showSymbolLastPriceLine,
            })
          }
        />
        <MenuItem
          label="Bid & Ask lines"
          checked={prefs.showBidLine || prefs.showAskLine}
          onClick={() => {
            const next = !(prefs.showBidLine || prefs.showAskLine);
            updateChartPreferences({ showBidLine: next, showAskLine: next });
          }}
        />
        <MenuItem
          label="Alert lines"
          checked={prefs.showAlertLines}
          onClick={() => updateChartPreferences({ showAlertLines: !prefs.showAlertLines })}
        />
        <Separator />
        <MenuItem
          icon={<Settings className="h-3.5 w-3.5" />}
          label="Price scale settings…"
          onClick={() => {
            onOpenSettings();
            onClose();
          }}
        />
      </div>
    </>
  );
}
