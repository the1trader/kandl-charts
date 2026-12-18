import { useEffect, type MouseEvent, type ReactNode } from "react";
import {
  ArrowRight,
  Bell,
  Check,
  Clock,
  Eye,
  History,
  MonitorSmartphone,
  PenTool,
  SlidersHorizontal,
  Star,
  UserPlus,
} from "lucide-react";
import { KandlMark } from "../components/KandlLogo.tsx";
import { RequestAccessForm } from "./RequestAccessForm.tsx";
import { KANDL_DESKTOP_SCREENSHOT, KANDL_PHONE_SCREENSHOT } from "./screenshots.ts";

/**
 * Public landing page at "/". Light-dominant, mobile-first, one primary CTA
 * per screen (header + hero at most; the sticky header never stacks a third).
 *
 * Access model: watching is free with no account; drawing, favorites and
 * customization need sign-up. CTAs are plain anchors (open-in-new-tab and
 * no-JS friendly); Root intercepts plain clicks for SPA navigation.
 *   primary   -> /chart               (query params forwarded, see route.ts)
 *   secondary -> /chart?auth=signup   (terminal opens the sign-up dialog)
 *
 * No pricing, testimonials, user counts or performance claims: proof here is
 * the product capability itself.
 */

export interface LandingPageProps {
  /** Primary CTA href, already carrying any forwarded query params. */
  chartHref?: string;
  /** Secondary CTA href (/chart?auth=signup + forwarded params). */
  signupHref?: string;
  /** SPA navigation hook from Root; plain clicks only, modifiers untouched. */
  onNavigate?: (href: string) => void;
}

const INK = "#131722";
const GREEN = "#089981";

function CtaLink({
  href,
  onNavigate,
  variant,
  children,
  className = "",
}: {
  href: string;
  onNavigate?: (href: string) => void;
  variant: "primary" | "secondary" | "primaryLight" | "ghostLight";
  children: ReactNode;
  className?: string;
}) {
  const styles = {
    primary:
      "bg-[#089981] text-white shadow-sm hover:bg-[#067a68] focus-visible:ring-[#089981]/40",
    secondary:
      "bg-white text-slate-900 border border-slate-300 hover:border-slate-400 hover:bg-slate-50 focus-visible:ring-slate-400/40",
    primaryLight:
      "bg-white text-slate-900 shadow-sm hover:bg-slate-100 focus-visible:ring-white/50",
    ghostLight:
      "text-white border border-white/35 hover:bg-white/10 focus-visible:ring-white/50",
  }[variant];
  return (
    <a
      href={href}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        if (!onNavigate) return;
        if (e.defaultPrevented || e.button !== 0) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onNavigate(href);
      }}
      className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-6 text-[15px] font-semibold transition-colors focus:outline-none focus-visible:ring-4 ${styles} ${className}`}
    >
      {children}
    </a>
  );
}

const SYMBOLS = [
  { symbol: "XAUUSD", name: "Gold" },
  { symbol: "EURUSD", name: "Euro / US Dollar" },
  { symbol: "GBPUSD", name: "Pound / US Dollar" },
  { symbol: "EURJPY", name: "Euro / Yen" },
  { symbol: "GBPJPY", name: "Pound / Yen" },
];

const FEATURES = [
  {
    icon: PenTool,
    title: "Full drawing toolset",
    body: "Trend lines, Fibonacci, channels, pitchforks, path and brush, callouts, long/short position tools, measure and date/price range — draw the way you already analyze.",
  },
  {
    icon: Clock,
    title: "Sessions by ONE club",
    body: "Built-in Asian, London and New York session boxes on the chart, so the session you are trading is always in frame — no indicator hunt, no setup.",
  },
  {
    icon: History,
    title: "Bar replay",
    body: "Step back through past bars and practice reading the market as it unfolded, one candle at a time.",
  },
  {
    icon: Bell,
    title: "Alerts",
    body: "Set alerts on price and let the chart watch the level for you instead of staring at the screen.",
  },
  {
    icon: SlidersHorizontal,
    title: "Make it yours",
    body: "Chart settings and customization for how you like to see price — your layout, your favorites, your way of working.",
  },
  {
    icon: MonitorSmartphone,
    title: "One feed, every device",
    body: "A single live upstream fanned out to your devices, so phone and desktop show the same moving market.",
  },
];

const DRAWING_TOOLS = [
  "Trend line",
  "Horizontal ray",
  "Fib retracement",
  "Channel",
  "Pitchfork",
  "Path",
  "Brush",
  "Callout",
  "Long / short position",
  "Measure",
  "Date & price range",
];

const STEPS = [
  {
    icon: Eye,
    title: "Watch free",
    body: "Open the chart and follow live forex and metals prices. No account, nothing to install.",
  },
  {
    icon: UserPlus,
    title: "Create a free account",
    body: "When you want to do more than watch, sign up in the chart — it takes a moment.",
  },
  {
    icon: Star,
    title: "Draw, favorite, customize",
    body: "Your drawings, favorite symbols and chart settings belong to your account, ready every time you come back.",
  },
];

function SectionHeading({
  eyebrow,
  title,
  body,
}: {
  eyebrow: string;
  title: string;
  body?: string;
}) {
  return (
    <div className="mx-auto max-w-2xl text-center">
      <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#067a68]">{eyebrow}</p>
      <h2 className="mt-3 text-[28px] font-bold leading-tight tracking-tight text-slate-900 sm:text-4xl">
        {title}
      </h2>
      {body ? <p className="mt-3 text-base leading-relaxed text-slate-600">{body}</p> : null}
    </div>
  );
}

export function LandingPage({
  chartHref = "/chart",
  signupHref = "/chart?auth=signup",
  onNavigate,
}: LandingPageProps) {
  const year = new Date().getFullYear();

  // Arriving with a hash (e.g. /#request-access from the sign-up dialog on
  // /chart) must land on that section: the browser's own anchor jump runs
  // before React renders, and the scroll container is this page's div, so
  // scroll explicitly on mount and on hash change.
  useEffect(() => {
    const scrollToHash = () => {
      const id = window.location.hash.slice(1);
      if (!id) return;
      document.getElementById(id)?.scrollIntoView?.();
    };
    const raf = requestAnimationFrame(scrollToHash);
    window.addEventListener("hashchange", scrollToHash);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("hashchange", scrollToHash);
    };
  }, []);
  return (
    <div className="h-full w-full overflow-x-hidden overflow-y-auto bg-[#f6f7f4] font-sans text-slate-900">
      {/* Header — primary CTA lives here and in the hero, never a third copy. */}
      <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/85 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <a
            href="/"
            aria-label="Kandl Charts home"
            className="flex min-h-[44px] items-center gap-2.5 text-slate-900"
          >
            <KandlMark className="h-7 w-7" />
            <span className="text-[17px] font-bold tracking-tight">
              Kandl <span className="font-semibold text-slate-500">Charts</span>
            </span>
          </a>
          <nav aria-label="Landing" className="hidden items-center gap-6 text-sm font-medium md:flex">
            <a href="#features" className="text-slate-600 hover:text-slate-900">
              Features
            </a>
            <a href="#access" className="text-slate-600 hover:text-slate-900">
              How it works
            </a>
            <a href="#request-access" className="text-slate-600 hover:text-slate-900">
              Request access
            </a>
          </nav>
          <div className="flex items-center gap-2 sm:gap-4">
            <a
              href={signupHref}
              onClick={(e) => {
                if (!onNavigate || e.button !== 0 || e.metaKey || e.ctrlKey) return;
                e.preventDefault();
                onNavigate(signupHref);
              }}
              className="hidden min-h-[44px] items-center text-sm font-semibold text-slate-700 hover:text-slate-900 sm:inline-flex"
            >
              Create free account
            </a>
            <CtaLink
              href={chartHref}
              onNavigate={onNavigate}
              variant="primary"
              className="min-h-[44px] rounded-lg px-4 text-sm sm:px-5"
            >
              Open the chart
            </CtaLink>
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="mx-auto w-full max-w-6xl px-4 pb-10 pt-10 sm:px-6 sm:pt-16">
          <div className="mx-auto max-w-3xl text-center">
            <p className="inline-flex items-center gap-2 rounded-full border border-[#089981]/30 bg-[#089981]/10 px-3.5 py-1.5 text-xs font-bold uppercase tracking-[0.12em] text-[#067a68]">
              <span className="h-2 w-2 rounded-full bg-[#089981]" aria-hidden="true" />
              Live forex &amp; metals · Free to watch
            </p>
            <h1 className="mt-5 text-[38px] font-bold leading-[1.05] tracking-tight text-slate-900 sm:text-6xl">
              Your own chart.
              <br />
              <span style={{ color: GREEN }}>TradingView-level tools.</span>
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
              Kandl Charts is a full charting terminal for forex and metals — live prices, a
              complete drawing toolset, session boxes and alerts. Watch the market free, no
              account. Sign up when you want to draw, favorite and customize.
            </p>
            <div className="mt-7 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
              <CtaLink href={chartHref} onNavigate={onNavigate} variant="primary">
                Open the chart
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </CtaLink>
              <CtaLink href={signupHref} onNavigate={onNavigate} variant="secondary">
                Create free account
              </CtaLink>
            </div>
            <p className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-[13px] font-medium text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-4 w-4 text-[#089981]" aria-hidden="true" /> No account to watch
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-4 w-4 text-[#089981]" aria-hidden="true" /> Works on your phone
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-4 w-4 text-[#089981]" aria-hidden="true" /> Sign up to draw
              </span>
            </p>
          </div>

          {/* Real terminal screenshot */}
          <figure className="mx-auto mt-10 max-w-5xl sm:mt-12">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-[#131722] shadow-[0_24px_60px_-24px_rgba(19,23,34,0.35)]">
              <img
                src={KANDL_DESKTOP_SCREENSHOT}
                alt="Kandl Charts terminal showing XAUUSD on the 15-minute timeframe with Sessions by ONE club session boxes, drawing tools and watchlist"
                width={1600}
                height={866}
                className="block h-auto w-full"
                loading="eager"
              />
            </div>
            <figcaption className="mt-3 text-center text-[13px] text-slate-500">
              The actual Kandl terminal — XAUUSD 15m with Sessions by ONE club. Open the chart
              for live prices.
            </figcaption>
          </figure>

          {/* Symbol strip */}
          <div className="mx-auto mt-8 flex max-w-4xl flex-wrap items-center justify-center gap-2">
            {SYMBOLS.map((s) => (
              <span
                key={s.symbol}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-slate-200 bg-white px-4 text-sm"
              >
                <span className="font-bold tracking-tight">{s.symbol}</span>
                <span className="text-slate-500">{s.name}</span>
              </span>
            ))}
          </div>
          <p className="mt-3 text-center text-[13px] text-slate-500">
            Built around the symbols forex and metals traders watch most.
          </p>
        </section>

        {/* Features */}
        <section id="features" className="scroll-mt-20 bg-white py-14 sm:py-20">
          <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
            <SectionHeading
              eyebrow="The terminal"
              title="Everything you reach for on a chart"
              body="A serious toolset in a clean terminal — drawings, sessions, replay and alerts, without the clutter."
            />
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((f) => (
                <article
                  key={f.title}
                  className="rounded-2xl border border-slate-200 bg-[#fbfcfa] p-6"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#089981]/10 text-[#067a68]">
                    <f.icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 text-lg font-bold tracking-tight">{f.title}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-slate-600">{f.body}</p>
                </article>
              ))}
            </div>
            <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-6">
              <p className="text-center text-xs font-bold uppercase tracking-[0.16em] text-slate-500">
                In the drawing toolbox
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {DRAWING_TOOLS.map((tool) => (
                  <span
                    key={tool}
                    className="rounded-full bg-slate-100 px-3.5 py-1.5 text-[13px] font-medium text-slate-700"
                  >
                    {tool}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* How access works */}
        <section id="access" className="scroll-mt-20 py-14 sm:py-20">
          <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
            <SectionHeading
              eyebrow="How it works"
              title="Free to watch. Yours when you sign up."
              body="No wall in front of the price. An account is only for the things that are yours — drawings, favorites and settings."
            />
            <ol className="mt-10 grid gap-4 md:grid-cols-3">
              {STEPS.map((step, i) => (
                <li
                  key={step.title}
                  className="relative rounded-2xl border border-slate-200 bg-white p-6"
                >
                  <span className="absolute right-5 top-5 text-4xl font-bold tracking-tight text-slate-100">
                    {i + 1}
                  </span>
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#089981] text-white">
                    <step.icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 text-lg font-bold tracking-tight">{step.title}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-slate-600">{step.body}</p>
                </li>
              ))}
            </ol>
            <figure className="mx-auto mt-12 max-w-[320px]">
              <div className="overflow-hidden rounded-[28px] border border-slate-200 bg-[#131722] shadow-[0_24px_60px_-24px_rgba(19,23,34,0.35)]">
                <img
                  src={KANDL_PHONE_SCREENSHOT}
                  alt="Kandl Charts on a phone showing XAUUSD candles with a Sessions by ONE club session box and drawing tools"
                  width={640}
                  height={1148}
                  className="block h-auto w-full"
                  loading="lazy"
                />
              </div>
              <figcaption className="mt-3 text-center text-[13px] text-slate-500">
                Same chart, same account, on your phone.
              </figcaption>
            </figure>
          </div>
        </section>

        {/* Club access request */}
        <section id="request-access" className="scroll-mt-20 bg-white py-14 sm:py-20">
          <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
            <SectionHeading
              eyebrow="Club access"
              title="Request access"
              body="Kandl Charts is for club members — watching is free for everyone, but drawing, favorites and customization need an invite. Send a request and Thomas reviews it personally. If approved, your invite arrives by email. Reviews happen as time allows, so there's no promised timeline."
            />
            <div className="mt-10">
              <RequestAccessForm />
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="mx-auto w-full max-w-6xl px-4 pb-16 pt-14 sm:px-6 sm:pb-20 sm:pt-20">
          <div
            className="rounded-3xl px-6 py-12 text-center text-white sm:px-12 sm:py-16"
            style={{ backgroundColor: INK }}
          >
            <KandlMark className="mx-auto h-10 w-10 text-white" />
            <h2 className="mx-auto mt-5 max-w-2xl text-[28px] font-bold leading-tight tracking-tight sm:text-4xl">
              The market is moving. Watch it on your own chart.
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-base leading-relaxed text-white/70">
              Open Kandl Charts and follow live prices right now — free, no account. Create your
              account when you are ready to draw.
            </p>
            <div className="mt-7 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
              <CtaLink href={chartHref} onNavigate={onNavigate} variant="primaryLight">
                Open the chart
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </CtaLink>
              <CtaLink href={signupHref} onNavigate={onNavigate} variant="ghostLight">
                Create free account
              </CtaLink>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center gap-4 px-4 py-8 text-center sm:flex-row sm:justify-between sm:px-6 sm:text-left">
          <div className="flex items-center gap-2.5">
            <KandlMark className="h-6 w-6" />
            <div>
              <p className="text-sm font-bold tracking-tight">Kandl Charts</p>
              <p className="text-[13px] text-slate-500">Live charting for forex and metals.</p>
            </div>
          </div>
          <nav aria-label="Footer" className="flex items-center gap-5 text-sm font-medium">
            <a
              href={chartHref}
              onClick={(e) => {
                if (!onNavigate || e.button !== 0 || e.metaKey || e.ctrlKey) return;
                e.preventDefault();
                onNavigate(chartHref);
              }}
              className="inline-flex min-h-[44px] items-center text-slate-600 hover:text-slate-900"
            >
              Open the chart
            </a>
            <a
              href={signupHref}
              onClick={(e) => {
                if (!onNavigate || e.button !== 0 || e.metaKey || e.ctrlKey) return;
                e.preventDefault();
                onNavigate(signupHref);
              }}
              className="inline-flex min-h-[44px] items-center text-slate-600 hover:text-slate-900"
            >
              Create free account
            </a>
            <a
              href="#request-access"
              className="inline-flex min-h-[44px] items-center text-slate-600 hover:text-slate-900"
            >
              Request access
            </a>
          </nav>
        </div>
        <div className="border-t border-slate-100">
          <p className="mx-auto w-full max-w-6xl px-4 py-4 text-center text-xs leading-relaxed text-slate-400 sm:px-6 sm:text-left">
            © {year} Kandl Charts. Charts are for market analysis, not financial advice.
          </p>
        </div>
      </footer>
    </div>
  );
}
