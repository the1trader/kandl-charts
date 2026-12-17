import { lazy, Suspense, useEffect, useState } from "react";
import { createDemoAdapter } from "./adapter/demo.ts";
import { createKandlHubAdapter, getHubBaseUrl } from "./adapter/kandl-hub.ts";
import { OpenChartsProvider } from "./adapter/provider.tsx";
import type { OpenChartsAdapter } from "./adapter/types.ts";
import { chooseAdapter } from "./adapterChoice.ts";
import { LandingPage } from "./landing/LandingPage.tsx";
import {
  CHART_DESCRIPTION,
  CHART_TITLE,
  LANDING_DESCRIPTION,
  LANDING_TITLE,
  isUnknownPath,
  openChartHref,
  resolveRoute,
  signupHref,
  type AppRoute,
} from "./landing/route.ts";
import { Terminal } from "./terminal/Terminal.tsx";
import { AuthGateProvider } from "./auth/index.ts";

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
  const [gatingEnabled, setGatingEnabled] = useState(false);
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
        // Sign-up gating only where accounts exist (hub). Demo fallback is
        // a free local playground — no hub means sign-up is impossible.
        setGatingEnabled(r.ok);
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
      <AuthGateProvider enabled={gatingEnabled}>
        <Terminal />
      </AuthGateProvider>
    </OpenChartsProvider>
  );
}

function TerminalRoute() {
  if (choice === "hyperliquid") {
    return (
      <Suspense fallback={<Loading />}>
        <HyperliquidApp />
      </Suspense>
    );
  }
  return <StandardTerminal />;
}

/**
 * "/" is the public landing page, "/chart" is the terminal (unchanged).
 * Unknown paths show the landing page and normalize to "/" (query and hash
 * preserved). Query params (?hub=, ?token=, ?auth=signup) are forwarded into
 * the chart through the landing CTAs — see landing/route.ts.
 */
export function Root() {
  const [route, setRoute] = useState<AppRoute>(() =>
    resolveRoute(window.location.pathname),
  );
  const [search, setSearch] = useState(window.location.search);

  useEffect(() => {
    const sync = () => {
      if (isUnknownPath(window.location.pathname)) {
        window.history.replaceState(
          null,
          "",
          `/${window.location.search}${window.location.hash}`,
        );
      }
      setRoute(resolveRoute(window.location.pathname));
      setSearch(window.location.search);
    };
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  useEffect(() => {
    document.title = route === "chart" ? CHART_TITLE : LANDING_TITLE;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "description";
      document.head.appendChild(meta);
    }
    meta.content = route === "chart" ? CHART_DESCRIPTION : LANDING_DESCRIPTION;
  }, [route]);

  const navigate = (href: string) => {
    window.history.pushState(null, "", href);
    setRoute(resolveRoute(window.location.pathname));
    setSearch(window.location.search);
  };

  if (route === "chart") return <TerminalRoute />;

  // Every stylesheet rule is scoped under `.opencharts` at build time
  // (postcss.config.js), and the page shell is overflow:hidden — so the
  // landing renders inside the scope with its own scroll container. The
  // `light` class pins the light theme variables regardless of terminal
  // theme state.
  return (
    <div className="opencharts light" style={{ height: "100%", width: "100%" }}>
      <LandingPage
        chartHref={openChartHref(search)}
        signupHref={signupHref(search)}
        onNavigate={navigate}
      />
    </div>
  );
}
