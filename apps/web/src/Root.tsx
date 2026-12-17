import { lazy, Suspense, useEffect, useState } from "react";
import { createDemoAdapter } from "./adapter/demo.ts";
import { createKandlHubAdapter, getHubBaseUrl } from "./adapter/kandl-hub.ts";
import { OpenChartsProvider } from "./adapter/provider.tsx";
import type { OpenChartsAdapter } from "./adapter/types.ts";
import { chooseAdapter } from "./adapterChoice.ts";
import { Terminal } from "./terminal/Terminal.tsx";

const choice = chooseAdapter(import.meta.env);

const HyperliquidApp = lazy(() => import("./hyperliquid/ui/HyperliquidApp.tsx"));

function Loading() {
  return (
    <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
      Loading…
    </div>
  );
}

function StandardTerminal() {
  const wantsBinance = choice === "binance";
  const [adapter, setAdapter] = useState<OpenChartsAdapter | null>(() => {
    if (wantsBinance) return null;
    if (choice === "demo") return createDemoAdapter();
    return null; // hub probe below decides hub vs demo fallback
  });

  // Static hosting (Vercel preview) has no hub same-origin: probe /api/health
  // and fall back to bundled demo data instead of a dead error screen. Live
  // data (cTrader/MT5 via hub) needs the hub running at a reachable URL.
  useEffect(() => {
    if (wantsBinance || choice !== "kandl") return;
    let cancelled = false;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2500);
    fetch(`${getHubBaseUrl()}/api/health`, { signal: ctrl.signal })
      .then((r) => {
        if (cancelled) return;
        setAdapter(r.ok ? createKandlHubAdapter() : createDemoAdapter());
      })
      .catch(() => {
        if (!cancelled) setAdapter(createDemoAdapter());
      })
      .finally(() => clearTimeout(timer));
    return () => {
      cancelled = true;
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [wantsBinance]);

  useEffect(() => {
    if (!wantsBinance) return;
    import("../examples/binance-adapter/binance-adapter.ts")
      .then(({ createBinancePaperAdapter }) => createBinancePaperAdapter())
      .then(setAdapter)
      .catch((err: unknown) => {
        console.error("[kandl] failed to load the Binance adapter; falling back", err);
        setAdapter(createDemoAdapter());
      });
  }, [wantsBinance]);

  if (!adapter) return null;
  return (
    <OpenChartsProvider adapter={adapter}>
      <Terminal />
    </OpenChartsProvider>
  );
}

export function Root() {
  if (choice === "hyperliquid") {
    return (
      <Suspense fallback={<Loading />}>
        <HyperliquidApp />
      </Suspense>
    );
  }
  return <StandardTerminal />;
}
