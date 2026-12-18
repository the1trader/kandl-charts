/**
 * Browser tab title, TradingView-style (studied 2026-12-17 in Thomas's
 * Chrome): "XAUUSD 3,671.31 ▲ +0.36% 🦅Futures" — symbol, live price,
 * arrow + signed day-change %, layout name. No timeframe, no exchange.
 * Ours ends with the brand instead of a layout name: "… Kandl Charts".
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
}): string {
  const { symbol, price, prevDayClose, pipDigits } = args;
  if (price == null || !Number.isFinite(price) || price <= 0) {
    return `${symbol} · Kandl Charts`;
  }
  const digits = tabPriceDigits(symbol, pipDigits);
  const priceText = price.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  if (prevDayClose == null || !Number.isFinite(prevDayClose) || prevDayClose <= 0) {
    return `${symbol} ${priceText} Kandl Charts`;
  }
  const pct = ((price - prevDayClose) / prevDayClose) * 100;
  const arrow = pct >= 0 ? "▲" : "▼";
  // TV trims a trailing zero: +2.3% not +2.30%.
  const pctText = `${pct >= 0 ? "+" : "-"}${Math.abs(pct).toFixed(2).replace(/0$/, "")}%`;
  return `${symbol} ${priceText} ${arrow} ${pctText} Kandl Charts`;
}
