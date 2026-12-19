import { lazy, Suspense, useEffect, useState } from "react";
import { createDemoAdapter } from "./adapter/demo.ts";
import { createKandlHubAdapter, getHubBaseUrl } from "./adapter/kandl-hub.ts";
import { OpenChartsProvider } from "./adapter/provider.tsx";
import type { OpenChartsAdapter } from "./adapter/types.ts";
import { chooseAdapter } from "./adapterChoice.ts";
import { LandingPage } from "./landing/LandingPage.tsx";
import {
  ADMIN_DESCRIPTION,
  ADMIN_TITLE,
  CHART_DESCRIPTION,
  CHART_TITLE,
  FORGOT_PASSWORD_DESCRIPTION,
  INVITE_DESCRIPTION,
  INVITE_TITLE,
  FORGOT_PASSWORD_TITLE,
  LANDING_DESCRIPTION,
  LANDING_TITLE,
  RESET_PASSWORD_DESCRIPTION,
  RESET_PASSWORD_TITLE,
  VERIFY_EMAIL_DESCRIPTION,
  VERIFY_EMAIL_TITLE,
  isUnknownPath,
  openChartHref,
  resolveRoute,
  signupHref,
  type AppRoute,
} from "./landing/route.ts";
import { Terminal } from "./terminal/Terminal.tsx";
import { AuthGateProvider } from "./auth/index.ts";
import { ForgotPasswordPage } from "./auth/ForgotPasswordPage.tsx";
import { ResetPasswordPage } from "./auth/ResetPasswordPage.tsx";
import { VerifyEmailPage } from "./auth/VerifyEmailPage.tsx";
import { AdminPage } from "./auth/AdminPage.tsx";
import { captureInviteCode } from "./auth/invite.ts";
import { registerAllSyncEntities } from "./sync/registerEntities.ts";
import { bootstrapUserSync } from "./sync/userSync.ts";
import { initLayouts } from "./layouts/index.ts";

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
  // Sign-up gating only where accounts exist (hub). Explicit hub (production
  // VITE_HUB_URL / ?hub=) gates immediately; same-origin probe decides below.
  const [gatingEnabled, setGatingEnabled] = useState(hasExplicitHub);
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
 * "/" is the public landing page, "/chart" is the terminal,
 * "/verify-email" is the confirmation-link landing page,
 * "/forgot-password" + "/reset-password" are the password-reset pages.
 * Unknown paths show the landing page and normalize to "/" (query and hash
 * preserved). Query params (?hub=, ?token=, ?auth=signup) are forwarded into
 * the chart through the landing CTAs — see landing/route.ts.
 */
export function Root() {
  // User sync: register entities once, bootstrap the account copy,
  // then resolve the open layout (migration/fallback inside; it
  // awaits the same bootstrap before reading singleton state).
  useEffect(() => {
    registerAllSyncEntities();
    void bootstrapUserSync();
    void initLayouts();
  }, []);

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
    document.title =
      route === "chart"
        ? CHART_TITLE
        : route === "verify-email"
          ? VERIFY_EMAIL_TITLE
          : route === "forgot-password"
            ? FORGOT_PASSWORD_TITLE
            : route === "reset-password"
              ? RESET_PASSWORD_TITLE
              : route === "invite"
                ? INVITE_TITLE
                : route === "admin"
                  ? ADMIN_TITLE
                  : LANDING_TITLE;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "description";
      document.head.appendChild(meta);
    }
    meta.content =
      route === "chart"
        ? CHART_DESCRIPTION
        : route === "verify-email"
          ? VERIFY_EMAIL_DESCRIPTION
          : route === "forgot-password"
            ? FORGOT_PASSWORD_DESCRIPTION
            : route === "reset-password"
              ? RESET_PASSWORD_DESCRIPTION
              : route === "invite"
                ? INVITE_DESCRIPTION
                : route === "admin"
                  ? ADMIN_DESCRIPTION
                  : LANDING_DESCRIPTION;
  }, [route]);

  const navigate = (href: string) => {
    window.history.pushState(null, "", href);
    setRoute(resolveRoute(window.location.pathname));
    setSearch(window.location.search);
  };

  if (route === "invite") {
    // Capture the one-time code to sessionStorage, strip it from the URL
    // (never leave it in history/logs), and open sign-up in the terminal.
    captureInviteCode(window.location.search);
    const params = new URLSearchParams(window.location.search);
    params.delete("code");
    params.set("auth", "signup");
    window.history.replaceState(null, "", `/chart?${params.toString()}`);
    return <TerminalRoute />;
  }

  if (route === "chart") return <TerminalRoute />;

  if (route === "admin") {
    return (
      <div className="opencharts" style={{ height: "100%", width: "100%" }}>
        <AdminPage onNavigate={navigate} />
      </div>
    );
  }

  if (route === "forgot-password") {
    return (
      <div className="opencharts light" style={{ height: "100%", width: "100%" }}>
        <ForgotPasswordPage onNavigate={navigate} />
      </div>
    );
  }

  if (route === "reset-password") {
    return (
      <div className="opencharts light" style={{ height: "100%", width: "100%" }}>
        <ResetPasswordPage
          token={new URLSearchParams(search).get("token")}
          onNavigate={navigate}
        />
      </div>
    );
  }

  if (route === "verify-email") {
    return (
      <div className="opencharts light" style={{ height: "100%", width: "100%" }}>
        <VerifyEmailPage
          token={new URLSearchParams(search).get("token")}
          onNavigate={navigate}
        />
      </div>
    );
  }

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
