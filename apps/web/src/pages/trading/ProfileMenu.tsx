import {
  ChevronDown,
  Keyboard,
  LogOut,
  Moon,
  MoreHorizontal,
  Send,
  SlidersHorizontal,
  Sun,
  User,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAuthGate } from "../../auth/index.ts";
import { authClient } from "../../auth/authClient.ts";
import { getSessionToken } from "../../auth/authStore.ts";
import { cn } from "../../lib/utils.ts";
import type { ThemeName } from "./themePref.ts";

/**
 * Profile menu under the account name (Thomas 2026-12-19): profile
 * settings, club invites (admins), Telegram alerts, then chart
 * settings, the light/dark theme switch and Help / keyboard
 * shortcuts, with Log out last. No standalone Log out in the toolbar.
 *
 * Anonymous and owner sessions have no account rows, but chart
 * settings, theme and help stay reachable from the same quiet menu
 * (the "…" button next to Log in / Sign up).
 */

export interface ProfileMenuProps {
  onOpenTelegramAlerts?: () => void;
  onOpenShortcuts?: () => void;
  isDark: boolean;
  onSetTheme: (theme: ThemeName) => void;
}

const ITEM_CLASS =
  "flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] text-foreground transition-colors hover:bg-secondary";
const ICON_CLASS = "h-4 w-4 shrink-0 text-muted-foreground";
const MENU_CLASS =
  "absolute right-0 top-full z-50 mt-1 w-64 max-w-[calc(100vw-16px)] rounded-lg border border-border bg-card py-1 text-card-foreground shadow-2xl";

function MenuItem({
  icon: Icon,
  label,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
}) {
  return (
    <button type="button" role="menuitem" className={ITEM_CLASS} onClick={onClick}>
      <Icon className={ICON_CLASS} aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}

function Divider() {
  return <div aria-hidden className="my-1 border-t border-border" />;
}

/** Segmented Light/Dark switch; the menu stays open so the change is visible. */
function ThemeToggle({
  isDark,
  onSetTheme,
}: {
  isDark: boolean;
  onSetTheme: (theme: ThemeName) => void;
}) {
  const segment = (theme: ThemeName, label: string, Icon: LucideIcon) => {
    const active = isDark === (theme === "dark");
    return (
      <button
        type="button"
        aria-pressed={active}
        onClick={() => onSetTheme(theme)}
        className={cn(
          "inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors",
          active
            ? "bg-card text-foreground shadow-sm"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <Icon className="h-3.5 w-3.5" aria-hidden />
        {label}
      </button>
    );
  };
  return (
    <div className="flex items-center gap-2.5 px-3 py-2">
      {isDark ? (
        <Moon className={ICON_CLASS} aria-hidden />
      ) : (
        <Sun className={ICON_CLASS} aria-hidden />
      )}
      <span className="text-[13px] text-foreground">Theme</span>
      <div
        role="group"
        aria-label="Theme"
        className="ml-auto flex w-32 rounded-lg border border-border bg-secondary p-0.5"
      >
        {segment("light", "Light", Sun)}
        {segment("dark", "Dark", Moon)}
      </div>
    </div>
  );
}

/** Chart settings / theme / help — shared by every session state. */
function UtilityItems({
  onOpenShortcuts,
  isDark,
  onSetTheme,
  close,
}: ProfileMenuProps & { close: () => void }) {
  return (
    <>
      <MenuItem
        icon={SlidersHorizontal}
        label="Chart settings"
        onClick={() => {
          close();
          window.dispatchEvent(new CustomEvent("kandl:open-settings"));
        }}
      />
      <ThemeToggle isDark={isDark} onSetTheme={onSetTheme} />
      {onOpenShortcuts && (
        <MenuItem
          icon={Keyboard}
          label="Help / Keyboard shortcuts"
          onClick={() => {
            close();
            onOpenShortcuts();
          }}
        />
      )}
    </>
  );
}

export function ProfileMenu(props: ProfileMenuProps) {
  const { status, user, openAuth, logout } = useAuthGate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = () => setMenuOpen(false);

  // Club invites / admin stats exist only for admins; learn that
  // lazily on first open, same check ProfileDialog does.
  useEffect(() => {
    if (!menuOpen || status !== "authenticated") return;
    let cancelled = false;
    authClient
      .me(getSessionToken() || undefined)
      .then((me) => {
        if (!cancelled) setIsAdmin(Boolean(me.isAdmin));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [menuOpen, status]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  if (status === "unknown") return null;

  if (status === "authenticated" && user) {
    const displayName = user.name || (user.username ? `@${user.username}` : user.email);
    return (
      <div ref={menuRef} className="relative shrink-0">
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title={`${user.email} — account menu`}
          className="inline-flex max-w-[104px] items-center gap-0.5 truncate rounded-md px-1.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-secondary sm:max-w-[140px]"
        >
          <span className="truncate">{displayName}</span>
          <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
        </button>
        {menuOpen && (
          <div role="menu" aria-label="Account" className={MENU_CLASS}>
            <div className="border-b border-border px-3 pb-2 pt-1.5">
              <div className="truncate text-[13px] font-medium text-foreground">
                {displayName}
              </div>
              <div className="truncate text-xs text-muted-foreground">{user.email}</div>
            </div>
            <MenuItem
              icon={User}
              label="Profile settings"
              onClick={() => {
                close();
                window.dispatchEvent(new CustomEvent("kandl:open-profile"));
              }}
            />
            {isAdmin && (
              <MenuItem
                icon={Users}
                label="Club invites & stats"
                onClick={() => {
                  close();
                  window.location.assign("/admin");
                }}
              />
            )}
            {props.onOpenTelegramAlerts && (
              <MenuItem
                icon={Send}
                label="Telegram alerts"
                onClick={() => {
                  close();
                  props.onOpenTelegramAlerts?.();
                }}
              />
            )}
            <Divider />
            <UtilityItems {...props} close={close} />
            <Divider />
            <MenuItem
              icon={LogOut}
              label="Log out"
              onClick={() => {
                close();
                void logout();
              }}
            />
          </div>
        )}
      </div>
    );
  }

  // Anonymous / owner: no account rows, but settings, theme and help
  // stay one tap away next to Log in / Sign up.
  return (
    <div className="flex items-center gap-1">
      <div ref={menuRef} className="relative shrink-0">
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label="Settings and help"
          title="Settings and help"
          className="inline-flex items-center rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden />
        </button>
        {menuOpen && (
          <div role="menu" aria-label="Settings and help" className={MENU_CLASS}>
            <UtilityItems {...props} close={close} />
          </div>
        )}
      </div>
      {status === "anonymous" && (
        <>
          <button
            type="button"
            onClick={() => openAuth("login")}
            className="hidden rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground sm:block"
          >
            Log in
          </button>
          <button
            type="button"
            onClick={() => openAuth("signup")}
            className="min-h-9 rounded-md bg-foreground px-2 py-1 text-[13px] font-medium text-background transition-opacity hover:opacity-85 sm:px-2.5"
          >
            Sign up
          </button>
        </>
      )}
    </div>
  );
}
