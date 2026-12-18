import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Eye, EyeOff, KeyRound, Lock } from "lucide-react";
import { useEffect, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { ErrorBoundary } from "../components/ErrorBoundary.tsx";
import { KandlMark } from "../components/KandlLogo.tsx";
import { MarketDataBridge } from "../components/MarketDataBridge.tsx";
import { ToastViewport } from "../components/ToastViewport.tsx";
import { TooltipProvider } from "../components/ui/tooltip.tsx";
import { cn } from "../lib/utils.ts";
import { useAuthStore, useTradingStore } from "../services/store.tsx";
import { wsClient } from "../services/ws.ts";
import { getHubAccessToken, HubAuthError, setHubAccessToken } from "./kandl-hub.ts";
import { setAdapter } from "./registry.ts";
import type { OpenChartsAdapter } from "./types.ts";

/**
 * The OpenCharts runtime.
 *
 * ```tsx
 * <OpenChartsProvider adapter={myAdapter}>
 *   <Terminal />
 * </OpenChartsProvider>
 * ```
 *
 * That is the whole integration. The provider installs the adapter, opens the
 * market-data stream, loads instruments (and accounts, when the adapter trades),
 * and supplies everything the panels depend on — a query cache, tooltips, the
 * bridge that turns stream events into state, notifications and an error
 * boundary. None of it has to be assembled by the host.
 *
 * It also renders the `.opencharts` element every stylesheet rule is scoped
 * to, so the terminal's styles cannot leak onto the host page.
 */

export interface OpenChartsProviderProps {
  adapter: OpenChartsAdapter;
  children: ReactNode;
  /** Shown while the adapter's instruments and accounts load. */
  fallback?: ReactNode;
  /** Extra classes for the scoping element, e.g. to size it. */
  className?: string;
  style?: CSSProperties;
  /**
   * Use an existing TanStack Query client. By default the terminal keeps its
   * own, so its cache never mixes with the host application's.
   */
  queryClient?: QueryClient;
  /**
   * Render the built-in notifications. Turn off to route them into your own
   * notification system via `onNotification()`.
   */
  showNotifications?: boolean;
}

function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: 2, refetchOnWindowFocus: false, staleTime: 5_000 },
    },
  });
}

/** A minimal local session; identity belongs to the host application. */
const LOCAL_USER = {
  id: "local-user",
  email: "",
  firstName: "Trader",
  lastName: "",
  roles: ["trader"],
  status: "ACTIVE",
  createdAt: new Date(0).toISOString(),
};

type BootState = { status: "loading" } | { status: "ready" } | { status: "error"; error: Error };

/**
 * Connect the stream and load what every panel needs before rendering them.
 * Re-runs when the adapter changes.
 */
function useBoot(adapter: OpenChartsAdapter, attempt: number): BootState {
  const [state, setState] = useState<{
    adapter: OpenChartsAdapter | null;
    attempt: number;
    boot: BootState;
  }>({
    adapter: null,
    attempt: -1,
    boot: { status: "loading" },
  });

  useEffect(() => {
    let cancelled = false;

    // The terminal gates trading behind a demo flag inherited from the
    // original platform; an installed adapter is a real session by definition.
    useAuthStore.setState({
      isDemo: false,
      user: LOCAL_USER as never,
      accessToken: "local",
    });

    const load = async () => {
      const { loadSymbols, loadAccounts } = useTradingStore.getState();
      // A 429 at boot (hub restart + multi-tab reload burst) is transient:
      // honor the server's retry delay and self-heal instead of landing
      // on a dead error screen the user must manually retry. Bounded:
      // ~8 tries, delay from the error ("retry in Ns") capped at 65s.
      for (let tries = 0; ; tries += 1) {
        try {
          await loadSymbols();
          if (adapter.trading) await loadAccounts();
          return;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const match = /too many requests|retry in (\d+)s/i.exec(message);
          if (!match || tries >= 8 || cancelled) throw err;
          const waitSec = Math.min(65, Math.max(2, Number(match[1]) || 5) + 1);
          await new Promise((resolve) => setTimeout(resolve, waitSec * 1000));
          if (cancelled) throw err;
        }
      }
    };

    load()
      .then(() => {
        if (cancelled) return;
        wsClient.connect();
        setState({ adapter, attempt, boot: { status: "ready" } });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        wsClient.disconnect();
        const error = err instanceof Error ? err : new Error(String(err));
        console.error("[opencharts] adapter failed to load", error);
        setState({ adapter, attempt, boot: { status: "error", error } });
      });

    return () => {
      cancelled = true;
      wsClient.disconnect();
    };
  }, [adapter, attempt]);

  // A boot result belongs to the adapter + attempt that produced it.
  return state.adapter === adapter && state.attempt === attempt
    ? state.boot
    : { status: "loading" };
}

function DefaultFallback() {
  return (
    <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
      Loading Kandl Charts…
    </div>
  );
}

function isAuthError(error: Error): boolean {
  return error instanceof HubAuthError || /\bunauthorized\b/i.test(error.message);
}

function AccessKeyLogin({
  hadStoredToken,
  onSubmit,
}: {
  hadStoredToken: boolean;
  onSubmit: (token: string) => void;
}) {
  const [tokenInput, setTokenInput] = useState("");
  const [showKey, setShowKey] = useState(false);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = tokenInput.trim();
    if (!trimmed) return;
    setHubAccessToken(trimmed);
    onSubmit(trimmed);
  };

  return (
    <div
      role="region"
      aria-label="Kandl access key sign in"
      className="flex h-full w-full items-center justify-center bg-background p-6"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-2xl space-y-4"
      >
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <KandlMark className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-sm font-semibold text-foreground tracking-tight">
              Sign in to Kandl Charts
            </h1>
            <p className="text-[11px] text-muted-foreground">
              Enter your access key to stream live FX, metals &amp; markets
            </p>
          </div>
        </div>

        {hadStoredToken && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
          >
            <Lock className="h-3.5 w-3.5 shrink-0" />
            <span>Access key was rejected. Please enter a valid key.</span>
          </div>
        )}

        <div className="space-y-1.5">
          <label
            htmlFor="kandl-access-key-input"
            className="block text-[11px] font-medium text-muted-foreground"
          >
            Personal Access Key
          </label>
          <div className="relative flex items-center">
            <KeyRound className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-muted-foreground" />
            <input
              id="kandl-access-key-input"
              type={showKey ? "text" : "password"}
              autoFocus
              autoComplete="current-password"
              placeholder="Paste your access key…"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              className="w-full rounded-lg border border-border bg-background pl-9 pr-9 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              aria-label={showKey ? "Hide access key" : "Show access key"}
              className="absolute right-2.5 p-1 text-muted-foreground hover:text-foreground"
            >
              {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={!tokenInput.trim()}
          className="w-full rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
        >
          Connect to Live Feed
        </button>

        <p className="text-[11px] leading-relaxed text-muted-foreground text-center">
          Saved locally on this device. You can also open your personal{" "}
          <span className="font-mono text-foreground/80">?token=…</span> link directly.
        </p>
      </form>
    </div>
  );
}

function BootError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  if (isAuthError(error)) {
    const hadStoredToken = Boolean(getHubAccessToken());
    return <AccessKeyLogin hadStoredToken={hadStoredToken} onSubmit={() => onRetry()} />;
  }

  return (
    <div
      role="alert"
      className="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center"
    >
      <p className="text-sm font-semibold text-foreground">The market data adapter failed to load</p>
      <p className="max-w-md break-words text-xs text-muted-foreground">{error.message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-1 rounded-md border border-border px-3 py-1 text-xs text-foreground hover:bg-secondary"
      >
        Retry
      </button>
    </div>
  );
}

function Runtime({
  adapter,
  fallback,
  children,
}: {
  adapter: OpenChartsAdapter;
  fallback: ReactNode;
  children: ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  const boot = useBoot(adapter, attempt);

  if (boot.status === "error") {
    return <BootError error={boot.error} onRetry={() => setAttempt((n) => n + 1)} />;
  }
  if (boot.status === "loading") return <>{fallback}</>;
  return <>{children}</>;
}

export function OpenChartsProvider({
  adapter,
  children,
  fallback = <DefaultFallback />,
  className,
  style,
  queryClient,
  showNotifications = true,
}: OpenChartsProviderProps) {
  const [ownClient] = useState(createQueryClient);
  const client = queryClient ?? ownClient;

  // Install the adapter during render (the documented "adjust state when a
  // prop changes" pattern) so children never render against the wrong one.
  const [installed, setInstalled] = useState<OpenChartsAdapter | null>(null);
  if (installed !== adapter) {
    setAdapter(adapter);
    setInstalled(adapter);
  }

  useEffect(() => {
    // Restore whatever was installed before on unmount, so tests and nested
    // hosts never leak an adapter into each other.
    return setAdapter(adapter);
  }, [adapter]);

  return (
    <QueryClientProvider client={client}>
      <TooltipProvider delayDuration={300}>
        <div
          className={cn("opencharts", className)}
          style={{ position: "relative", height: "100%", width: "100%", ...style }}
        >
          {installed === adapter && (
            <>
              <MarketDataBridge />
              <ErrorBoundary>
                <Runtime adapter={adapter} fallback={fallback}>
                  {children}
                </Runtime>
              </ErrorBoundary>
              {showNotifications && <ToastViewport />}
            </>
          )}
        </div>
      </TooltipProvider>
    </QueryClientProvider>
  );
}
