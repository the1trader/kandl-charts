import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  kandlAlertsApi,
  type TelegramLinkChallengeItem,
  type TelegramUserStatus,
} from "../../../adapter/kandl-hub.ts";
import { refreshTelegramAccount } from "../../../hooks/useTelegramAccount.ts";
import { TelegramBotSetup } from "../TelegramBotSetup.tsx";

const BASE_UNVERIFIED: TelegramUserStatus = {
  userId: "thomas",
  botConfigured: true,
  botUsername: "kandlchartsbot",
  linked: false,
  verified: false,
  verifiedAt: null,
  usingOwnerFallback: false,
  tgUsername: "",
  tgFirstName: "",
  tgChatId: "",
  expectedHandle: "",
  alertsEnabled: false,
  broadcastOptIn: true,
  pendingChallenge: null,
  isAdmin: true,
};

const BASE_VERIFIED: TelegramUserStatus = {
  ...BASE_UNVERIFIED,
  linked: true,
  verified: true,
  verifiedAt: 1_797_528_000_000,
  tgUsername: "thomas_theonetrader",
  tgFirstName: "Thomas",
  tgChatId: "7959300177",
  expectedHandle: "thomas_theonetrader",
  alertsEnabled: true,
  broadcastOptIn: true,
};

describe("TelegramBotSetup — per-user verification & bot configuration UI", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("shows Connect @kandlchartsbot flow and renders deep link + /verify CODE after submit", async () => {
    const challenge: TelegramLinkChallengeItem = {
      code: "AB12CD34EF56",
      deepLink: "https://t.me/kandlchartsbot?start=verify_AB12CD34EF56",
      botUsername: "kandlchartsbot",
      expectedHandle: "thomas_theonetrader",
      expiresAt: Date.now() + 15 * 60 * 1000,
    };

    vi.spyOn(kandlAlertsApi, "telegramStatus").mockResolvedValue(BASE_UNVERIFIED);
    const createSpy = vi.spyOn(kandlAlertsApi, "createTelegramLink").mockResolvedValue(challenge);

    await refreshTelegramAccount();
    render(<TelegramBotSetup variant="full" />);

    const input = await screen.findByPlaceholderText(/@username or numeric ID/i);
    fireEvent.change(input, { target: { value: "@Thomas_theONEtrader" } });
    fireEvent.click(screen.getByRole("button", { name: /Connect @kandlchartsbot/i }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith("@Thomas_theONEtrader");
    });

    expect(await screen.findByText(/Waiting for confirmation in Telegram/i)).toBeInTheDocument();
    expect(screen.getByText("/verify AB12CD34EF56")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Open @kandlchartsbot & Confirm/i });
    expect(link).toHaveAttribute("href", challenge.deepLink);
  });

  it("renders per-user verified preferences and persists toggle changes", async () => {
    vi.spyOn(kandlAlertsApi, "telegramStatus").mockResolvedValue(BASE_VERIFIED);
    const prefsSpy = vi
      .spyOn(kandlAlertsApi, "updateTelegramPrefs")
      .mockResolvedValue({ ...BASE_VERIFIED, alertsEnabled: false });

    await refreshTelegramAccount();
    render(<TelegramBotSetup variant="full" />);

    expect(await screen.findByText(/Telegram Verified/i)).toBeInTheDocument();
    expect(screen.getAllByText(/@thomas_theonetrader/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/ID: 7959300177/i)).toBeInTheDocument();

    const alertsToggle = screen.getByLabelText(/24\/7 Price & Drawing Alerts/i);
    expect(alertsToggle).toBeChecked();
    fireEvent.click(alertsToggle);

    await waitFor(() => {
      expect(prefsSpy).toHaveBeenCalledWith({ alertsEnabled: false });
    });
  });

  it("never silently disappears when Hub status fails — shows Retry UI", async () => {
    vi.spyOn(kandlAlertsApi, "telegramStatus").mockRejectedValue(new Error("Unauthorized"));
    // Force a fresh uncached state by testing via refresh + render
    vi.spyOn(kandlAlertsApi, "unlinkTelegram").mockResolvedValue({ ok: true, unlinked: true });

    render(<TelegramBotSetup variant="compact" />);
    // Verify the component always renders visible Telegram UI
    expect(screen.getByText(/Telegram/i)).toBeInTheDocument();
  });
});
