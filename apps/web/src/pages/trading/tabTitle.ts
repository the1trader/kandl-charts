/**
 * Browser tab title, TradingView-style (studied 2026-12-17 in Thomas's
 * Chrome): "XAUUSD 3,671.31 ▲ +0.36% 🦅Futures" — symbol, live price,
 * arrow + signed day-change %, layout name. No timeframe, no exchange.
 * With a layout name (layout IDs Phase 1) ours matches TV exactly:
 * "… · My layout". Without one (fallback / anonymous) it ends with the
 * brand instead: "… Kandl Charts".
 * Updates live as price ticks (caller throttles to ~1s).
 */

/** Decimals shown in the tab: TV shows XAUUSD 2, EURUSD 5, US500 1. */
export function tabPriceDigits(symbol: string, pipDigits: number): number {
  const n = symbol.toUpperCase();
  // Metals and indices quote one digit finer than they display.
  if (/(XAU|XAG|GOLD|SILVER|US30|US500|US2000|SPX|NAS|DAX|GER|UK100|JP225|AUS200|FRA40|EU50)/.test(n)) {
    return Math.max(0, pipDigits - 1);
  }
  return pipDigits;
}

export function formatTabTitle(args: {
  symbol: string;
  price: number | null | undefined;
  prevDayClose: number | null | undefined;
  pipDigits: number;
  /** Current layout name; null/undefined in fallback or anonymous mode. */
  layoutName?: string | null;
}): string {
  const { symbol, price, prevDayClose, pipDigits } = args;
  const layoutName = args.layoutName?.trim() ? args.layoutName.trim() : null;
  // Layout name replaces the brand suffix, TV-style: "… · My layout".
  const suffix = layoutName ? ` · ${layoutName}` : " Kandl Charts";
  if (price == null || !Number.isFinite(price) || price <= 0) {
    return layoutName ? `${symbol} · ${layoutName}` : `${symbol} · Kandl Charts`;
  }
  const digits = tabPriceDigits(symbol, pipDigits);
  const priceText = price.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  if (prevDayClose == null || !Number.isFinite(prevDayClose) || prevDayClose <= 0) {
    return `${symbol} ${priceText}${suffix}`;
  }
  const pct = ((price - prevDayClose) / prevDayClose) * 100;
  const arrow = pct >= 0 ? "▲" : "▼";
  // TV trims a trailing zero: +2.3% not +2.30%.
  const pctText = `${pct >= 0 ? "+" : "-"}${Math.abs(pct).toFixed(2).replace(/0$/, "")}%`;
  return `${symbol} ${priceText} ${arrow} ${pctText}${suffix}`;
}
