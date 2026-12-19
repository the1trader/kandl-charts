import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChartToolbar } from "../ChartToolbar.tsx";

// Thomas 2026-12-19: profile name stays in the toolbar; log out and the
// other profile settings live under that name. No standalone Log out.

const logout = vi.fn(async () => {});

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
    status: "authenticated",
    user: { name: "ThomasK", username: "the1trader", email: "thomas@example.com" },
    openAuth: () => {},
    logout,
  }),
}));

vi.mock("../../../auth/authClient.ts", () => ({
  authClient: { me: async () => ({ isAdmin: true }) },
}));

vi.mock("../../../auth/authStore.ts", () => ({
  getSessionToken: () => "test-token",
}));

vi.mock("../../../hooks/useTelegramAccount.ts", () => ({
  useTelegramAccount: () => ({ status: null, challenge: null }),
}));

function renderToolbar(onOpenTelegramAlerts = () => {}) {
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
    />,
  );
}

describe("toolbar profile menu", () => {
  it("shows the profile name with no standalone Log out in the toolbar", () => {
    renderToolbar();
    expect(screen.getByRole("button", { name: /ThomasK/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Log out" })).not.toBeInTheDocument();
    expect(screen.queryByText("Log out")).not.toBeInTheDocument();
  });

  it("opens email, settings, invites, telegram and log out under the name", async () => {
    const onTelegram = vi.fn();
    renderToolbar(onTelegram);
    fireEvent.click(screen.getByRole("button", { name: /ThomasK/ }));
    expect(screen.getByRole("menu", { name: "Account" })).toBeInTheDocument();
    expect(screen.getByText("thomas@example.com")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Profile settings" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Telegram alerts" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Log out" })).toBeInTheDocument();
    // Admin-only entry appears once the me() check resolves.
    await waitFor(() =>
      expect(
        screen.getByRole("menuitem", { name: "Club invites & stats" }),
      ).toBeInTheDocument(),
    );
    // Club invites & stats navigates to the /admin page (no modal).
    const assign = vi.fn();
    Object.defineProperty(window, "location", {
      value: { ...window.location, assign },
      writable: true,
    });
    fireEvent.click(screen.getByRole("menuitem", { name: "Club invites & stats" }));
    expect(assign).toHaveBeenCalledWith("/admin");

    fireEvent.click(screen.getByRole("button", { name: /ThomasK/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Telegram alerts" }));
    expect(onTelegram).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu", { name: "Account" })).not.toBeInTheDocument();
  });

  it("closes on Escape and logs out from the menu", () => {
    renderToolbar();
    fireEvent.click(screen.getByRole("button", { name: /ThomasK/ }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Account" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /ThomasK/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Log out" }));
    expect(logout).toHaveBeenCalled();
  });
});
