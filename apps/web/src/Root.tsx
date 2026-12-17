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
  const hasExplicitHub = choice === "kandl" && Boolean(getHubBaseUrl());
  const [adapter, setAdapter] = useState<OpenChartsAdapter | null>(() => {
    if (wantsBinance) return null;
    if (choice === "demo") return createDemoAdapter();
    // When VITE_HUB_URL or ?hub= is explicitly configured (e.g. production Vercel -> Fly.io Hub),
    // always bind directly to Kandl Hub — never silently downgrade to the crypto-only demo adapter.
    if (hasExplicitHub) return createKandlHubAdapter();
    return null; // same-origin probe below decides hub vs demo fallback
  });

  // Same-origin static hosting with no VITE_HUB_URL: probe /api/health and fall
  // back to bundled demo data instead of a dead error screen.
  useEffect(() => {
    if (wantsBinance || choice !== "kandl" || hasExplicitHub) return;
    let cancelled = false;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2500);
    fetch(`/api/health`, { signal: ctrl.signal })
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
  }, [wantsBinance, hasExplicitHub]);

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
