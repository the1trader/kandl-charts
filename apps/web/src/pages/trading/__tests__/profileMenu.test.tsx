import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChartToolbar } from "../ChartToolbar.tsx";

// Thomas 2026-12-19: profile name stays in the toolbar; log out and the
// other profile settings live under that name. No standalone Log out.
// Chart settings, the light/dark switch and Help / shortcuts live
// there too, above Log out; anonymous sessions reach them from the
// "Settings and help" menu next to Log in / Sign up.

const auth = vi.hoisted(() => ({
  status: "authenticated" as string,
  isAdmin: true,
  logout: vi.fn(async () => {}),
}));

vi.mock("../../../layouts/index.ts", () => ({
  useLayouts: () => ({
    status: "fallback",
    layouts: [],
    currentId: null,
    currentName: null,
    limit: null,
    used: 0,
    tier: null,
    switchLayout: async () => {},
    createLayout: async () => ({ ok: false }),
    renameLayout: async () => {},
    duplicateLayout: async () => ({ ok: false }),
    deleteLayout: async () => {},
    copyLink: async () => {},
  }),
}));

vi.mock("../../../auth/index.ts", () => ({
  useAuthGate: () => ({
    status: auth.status,
    user:
      auth.status === "authenticated"
        ? { name: "ThomasK", username: "the1trader", email: "thomas@example.com" }
        : null,
    openAuth: () => {},
    logout: auth.logout,
  }),
}));

vi.mock("../../../auth/authClient.ts", () => ({
  authClient: { me: async () => ({ isAdmin: auth.isAdmin }) },
}));

vi.mock("../../../auth/authStore.ts", () => ({
  getSessionToken: () => "test-token",
}));

vi.mock("../../../hooks/useTelegramAccount.ts", () => ({
  useTelegramAccount: () => ({ status: null, challenge: null }),
}));

function renderToolbar({
  onOpenTelegramAlerts = () => {},
  onOpenShortcuts = () => {},
  isDark = true,
}: {
  onOpenTelegramAlerts?: () => void;
  onOpenShortcuts?: () => void;
  isDark?: boolean;
} = {}) {
  return render(
    <ChartToolbar
      selectedSymbol="XAUUSD"
      symbols={[{ name: "XAUUSD" }]}
      onSymbolChange={() => {}}
      timeframe="15m"
      onTimeframeChange={() => {}}
      activeIndicators={[]}
      onToggleIndicator={() => {}}
      showIndicatorMenu={false}
      onToggleIndicatorMenu={() => {}}
      drawingTool="none"
      onDrawingTool={() => {}}
      drawings={[]}
      onClearDrawings={() => {}}
      rightPanel="watchlist"
      onRightPanel={() => {}}
      showRightPanel={false}
      onToggleRightPanel={() => {}}
      onToggleBarReplay={() => {}}
      onOpenCreateAlert={() => {}}
      onOpenTelegramAlerts={onOpenTelegramAlerts}
      onOpenShortcuts={onOpenShortcuts}
      isDark={isDark}
    />,
  );
}

beforeEach(() => {
  auth.status = "authenticated";
  auth.isAdmin = true;
  auth.logout.mockClear();
  localStorage.clear();
  document.documentElement.classList.remove("light");
});

describe("toolbar profile menu", () => {
  it("shows the profile name with no standalone Log out in the toolbar", () => {
    renderToolbar();
    expect(screen.getByRole("button", { name: /ThomasK/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Log out" })).not.toBeInTheDocument();
    expect(screen.queryByText("Log out")).not.toBeInTheDocument();
  });

  it("opens account rows, settings, theme, help and log out in order (admin)", async () => {
    const onTelegram = vi.fn();
    renderToolbar({ onOpenTelegramAlerts: onTelegram });
    fireEvent.click(screen.getByRole("button", { name: /ThomasK/ }));
    const menu = screen.getByRole("menu", { name: "Account" });
    expect(within(menu).getByText("thomas@example.com")).toBeInTheDocument();
    // Admin-only entry appears once the me() check resolves.
    await waitFor(() =>
      expect(
        within(menu).getByRole("menuitem", { name: "Club invites & stats" }),
      ).toBeInTheDocument(),
    );
    const rows = within(menu)
      .getAllByRole("menuitem")
      .map((el) => el.textContent);
    expect(rows).toEqual([
      "Profile settings",
      "Club invites & stats",
      "Telegram alerts",
      "Chart settings",
      "Help / Keyboard shortcuts",
      "Log out",
    ]);
    // Theme switch sits between Chart settings and Help.
    const themeGroup = within(menu).getByRole("group", { name: "Theme" });
    expect(within(themeGroup).getByRole("button", { name: "Light" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(within(themeGroup).getByRole("button", { name: "Dark" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Club invites & stats navigates to the /admin page (no modal).
    const assign = vi.fn();
    Object.defineProperty(window, "location", {
      value: { ...window.location, assign },
      writable: true,
    });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Club invites & stats" }));
    expect(assign).toHaveBeenCalledWith("/admin");

    fireEvent.click(screen.getByRole("button", { name: /ThomasK/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Telegram alerts" }));
    expect(onTelegram).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu", { name: "Account" })).not.toBeInTheDocument();
  });

  it("hides club invites for non-admins, keeps settings/theme/help", async () => {
    auth.isAdmin = false;
    renderToolbar();
    fireEvent.click(screen.getByRole("button", { name: /ThomasK/ }));
    const menu = screen.getByRole("menu", { name: "Account" });
    // Give the me() check a chance to resolve before asserting absence.
    await waitFor(() => expect(auth.isAdmin).toBe(false));
    expect(
      within(menu).queryByRole("menuitem", { name: "Club invites & stats" }),
    ).not.toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Chart settings" })).toBeInTheDocument();
    expect(within(menu).getByRole("group", { name: "Theme" })).toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: "Help / Keyboard shortcuts" }),
    ).toBeInTheDocument();
    const rows = within(menu)
      .getAllByRole("menuitem")
      .map((el) => el.textContent);
    expect(rows[rows.length - 1]).toBe("Log out");
  });

  it("chart settings and help entries fire their open actions and close", () => {
    const onShortcuts = vi.fn();
    const settingsEvents: string[] = [];
    const listener = () => settingsEvents.push("open-settings");
    window.addEventListener("kandl:open-settings", listener);
    try {
      renderToolbar({ onOpenShortcuts: onShortcuts });
      fireEvent.click(screen.getByRole("button", { name: /ThomasK/ }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Chart settings" }));
      expect(settingsEvents).toEqual(["open-settings"]);
      expect(screen.queryByRole("menu", { name: "Account" })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /ThomasK/ }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Help / Keyboard shortcuts" }));
      expect(onShortcuts).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("menu", { name: "Account" })).not.toBeInTheDocument();
    } finally {
      window.removeEventListener("kandl:open-settings", listener);
    }
  });

  it("theme switch applies instantly, persists, and keeps the menu open", async () => {
    const themeEvents: boolean[] = [];
    const listener = (e: Event) =>
      themeEvents.push((e as CustomEvent<{ isDark: boolean }>).detail.isDark);
    window.addEventListener("kandl:theme-changed", listener);
    try {
      renderToolbar({ isDark: true });
      fireEvent.click(screen.getByRole("button", { name: /ThomasK/ }));
      await act(async () => {}); // flush the lazy admin check
      const menu = screen.getByRole("menu", { name: "Account" });
      fireEvent.click(within(menu).getByRole("button", { name: "Light" }));
      expect(document.documentElement.classList.contains("light")).toBe(true);
      expect(localStorage.getItem("theme")).toBe("light");
      expect(themeEvents).toEqual([false]);
      // Menu stays open so the switch result is visible in place.
      expect(screen.getByRole("menu", { name: "Account" })).toBeInTheDocument();

      fireEvent.click(within(menu).getByRole("button", { name: "Dark" }));
      expect(document.documentElement.classList.contains("light")).toBe(false);
      expect(localStorage.getItem("theme")).toBe("dark");
      expect(themeEvents).toEqual([false, true]);
    } finally {
      window.removeEventListener("kandl:theme-changed", listener);
    }
  });

  it("anonymous: settings, theme and help reachable next to Log in / Sign up", () => {
    auth.status = "anonymous";
    const onShortcuts = vi.fn();
    renderToolbar({ onOpenShortcuts: onShortcuts });
    expect(screen.getByRole("button", { name: "Log in" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign up" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Settings and help" }));
    const menu = screen.getByRole("menu", { name: "Settings and help" });
    const rows = within(menu)
      .getAllByRole("menuitem")
      .map((el) => el.textContent);
    expect(rows).toEqual(["Chart settings", "Help / Keyboard shortcuts"]);
    expect(within(menu).getByRole("group", { name: "Theme" })).toBeInTheDocument();
    expect(within(menu).queryByText("Log out")).not.toBeInTheDocument();

    fireEvent.click(within(menu).getByRole("button", { name: "Light" }));
    expect(localStorage.getItem("theme")).toBe("light");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Help / Keyboard shortcuts" }));
    expect(onShortcuts).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape and logs out from the menu", () => {
    renderToolbar();
    fireEvent.click(screen.getByRole("button", { name: /ThomasK/ }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Account" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /ThomasK/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Log out" }));
    expect(auth.logout).toHaveBeenCalled();
  });
});
