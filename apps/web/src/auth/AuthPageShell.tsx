import type { ReactNode } from "react";
import { KandlMark } from "../components/KandlLogo.tsx";

/**
 * Shared shell for the standalone account pages (/forgot-password,
 * /reset-password), mirroring VerifyEmailPage: light, quiet, one card.
 * Rendered inside Root's light `.opencharts` wrapper.
 */
export function AuthPageShell({
  onNavigate,
  children,
}: {
  onNavigate?: (href: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="h-full overflow-y-auto bg-[#f7f8fa] text-[#131722]">
      <div className="mx-auto flex min-h-full w-full max-w-md flex-col items-center justify-center px-4 py-12">
        <a
          href="/"
          onClick={(e) => {
            if (!onNavigate) return;
            e.preventDefault();
            onNavigate("/");
          }}
          className="mb-6 flex items-center gap-2 text-sm font-semibold tracking-tight"
        >
          <KandlMark className="h-6 w-6" />
          Kandl Charts
        </a>
        <div className="w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          {children}
        </div>
        <p className="mt-6 text-center text-xs text-slate-400">
          Watching the chart is always free — no account needed.
        </p>
      </div>
    </div>
  );
}

/** Primary CTA link in the standalone-page language (verify-email style). */
export function AuthPageCta({
  href,
  onNavigate,
  children,
}: {
  href: string;
  onNavigate?: (href: string) => void;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      onClick={(e) => {
        if (!onNavigate) return;
        e.preventDefault();
        onNavigate(href);
      }}
      className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#089981] px-6 text-[15px] font-semibold text-white shadow-sm transition-colors hover:bg-[#067a68]"
    >
      {children}
    </a>
  );
}

/** Secondary (outline) CTA link in the standalone-page language. */
export function AuthPageSecondaryCta({
  href,
  onNavigate,
  children,
}: {
  href: string;
  onNavigate?: (href: string) => void;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      onClick={(e) => {
        if (!onNavigate) return;
        e.preventDefault();
        onNavigate(href);
      }}
      className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-6 text-[15px] font-semibold text-slate-900 transition-colors hover:bg-slate-50"
    >
      {children}
    </a>
  );
}
