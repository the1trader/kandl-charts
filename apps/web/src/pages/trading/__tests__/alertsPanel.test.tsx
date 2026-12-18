import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const listMock = vi.fn();
const historyMock = vi.fn();
vi.mock("../../../adapter/kandl-hub.ts", () => ({
  ALERTS_CHANGED_EVENT: "kandl-alerts-changed",
  kandlAlertsApi: {
    list: () => listMock(),
    history: () => historyMock(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
}));

import { alertsPanelCache } from "../alertsPanelCache.ts";
import { TelegramAlertsPanel } from "../TelegramAlertsPanel.tsx";

const active = {
  id: "a1", userId: "u", symbol: "XAUUSD", condition: "cross" as const,
  targetPrice: 3649.39, note: "entry", enabled: true, oneShot: true,
  lastFiredAt: 0, createdAt: 0,
};
const paused = { ...active, id: "a2", targetPrice: 3652.29, note: "SL", enabled: false };
const done = {
  id: "l1", userId: "u", source: "price_alert" as const, symbol: "XAUUSD",
  price: 3627.57, target: 3627.57, direction: "below" as const, label: "tp",
  timestamp: Date.now(),
};

describe("Alerts panel — management only", () => {
  beforeEach(() => {
    alertsPanelCache.alerts = null;
    alertsPanelCache.logs = null;
    listMock.mockReset();
    historyMock.mockReset();
  });

  it("shows Active/Paused/Done tabs, no telegram or sound UI", async () => {
    listMock.mockResolvedValue([active, paused]);
    historyMock.mockResolvedValue([done]);
    render(
      <TelegramAlertsPanel symbol="XAUUSD" currentPrice={3655.93} pipDigits={2} drawings={[]} />,
    );
    await waitFor(() => expect(screen.getByText(/Active \(1\)/)).toBeTruthy());
    expect(screen.getByText(/Paused \(1\)/)).toBeTruthy();
    expect(screen.getByText(/Done \(1\)/)).toBeTruthy();
    expect(screen.queryByText(/Telegram Verified/)).toBeNull();
    expect(screen.queryByText(/TradingView Chime/)).toBeNull();
    expect(screen.queryByText(/Send Test/)).toBeNull();
    fireEvent.click(screen.getByText(/Paused \(1\)/));
    expect(screen.getByText(/3652\.29/)).toBeTruthy();
    fireEvent.click(screen.getByText(/Done \(1\)/));
    expect(screen.getByText(/3627\.57/)).toBeTruthy();
  });

  it("failed refresh keeps last-known list instead of zeroing", async () => {
    listMock.mockResolvedValueOnce([active, paused]);
    historyMock.mockResolvedValueOnce([done]);
    const first = render(
      <TelegramAlertsPanel symbol="XAUUSD" currentPrice={3655.93} pipDigits={2} drawings={[]} />,
    );
    await waitFor(() => expect(screen.getByText(/Active \(1\)/)).toBeTruthy());
    first.unmount();
    // Remount during a 429 storm: fetches reject, cache must hold.
    listMock.mockRejectedValue(new Error("Too many requests"));
    historyMock.mockRejectedValue(new Error("Too many requests"));
    render(
      <TelegramAlertsPanel symbol="XAUUSD" currentPrice={3655.93} pipDigits={2} drawings={[]} />,
    );
    await waitFor(() => expect(screen.getByText(/showing last known/)).toBeTruthy());
    expect(screen.getByText(/Active \(1\)/)).toBeTruthy();
    expect(screen.getByText(/Paused \(1\)/)).toBeTruthy();
    expect(screen.getByText(/Done \(1\)/)).toBeTruthy();
  });
});
