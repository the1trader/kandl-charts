import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccessRequest, AdminStats } from "../authClient.ts";
import { InvitesSection } from "../InvitesSection.tsx";

const getAdminStats = vi.fn();
const listAccessRequests = vi.fn();
const approveAccessRequest = vi.fn();
const rejectAccessRequest = vi.fn();
const listInvites = vi.fn();
const listAllowlist = vi.fn();

vi.mock("../authClient.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../authClient.ts")>();
  return {
    ...actual,
    authClient: {
      ...actual.authClient,
      getAdminStats: (token: string) => getAdminStats(token),
      listAccessRequests: (token: string) => listAccessRequests(token),
      approveAccessRequest: (token: string, id: string) => approveAccessRequest(token, id),
      rejectAccessRequest: (token: string, id: string) => rejectAccessRequest(token, id),
      listInvites: (token: string) => listInvites(token),
      listAllowlist: (token: string) => listAllowlist(token),
    },
  };
});

function statsFixture(overrides: Partial<AdminStats> = {}): AdminStats {
  return {
    generatedAt: "2026-12-18T16:00:00.000Z",
    users: { total: 42, verified: 40, signupsToday: 3 },
    requests: { pending: 1, today: 2, total: 9, approved: 5, rejected: 3 },
    invites: { issued: 12, used: 7, unused: 4, expired: 1 },
    online: { connections: 5, users: 3 },
    alerts: { active: 18 },
    hub: { uptimeSec: 90_061, memoryRssBytes: 190_000_000, bridgeConnected: true },
    recentSignups: [
      {
        username: "alice_t",
        email: "alice@example.com",
        createdAt: "2026-12-18T15:30:00.000Z",
        verified: true,
      },
    ],
    recentRequests: [],
    ...overrides,
  };
}

const PENDING: AccessRequest = {
  id: "req-1",
  name: "Bob Trader",
  email: "bob@example.com",
  telegram: "@bob",
  note: "Gold scalper, sent by Alice.",
  status: "pending",
  createdAt: "2026-12-18T14:00:00.000Z",
  decidedAt: null,
};

beforeEach(() => {
  window.localStorage.setItem("kandl_session_token", "ks1_admin");
  listInvites.mockResolvedValue({ invites: [] });
  listAllowlist.mockResolvedValue({ allowlist: [] });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  window.localStorage.clear();
});

describe("AdminStatsSection (above Club invites)", () => {
  it("renders the stats grid, recent sign-ups and pending requests", async () => {
    getAdminStats.mockResolvedValue(statsFixture());
    listAccessRequests.mockResolvedValue({ requests: [PENDING] });
    render(<InvitesSection />);

    expect(await screen.findByText("Live stats")).toBeInTheDocument();
    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText("40 verified")).toBeInTheDocument();
    expect(screen.getByText("7 / 4")).toBeInTheDocument();
    expect(screen.getByText("1d 1h")).toBeInTheDocument();
    expect(screen.getByText(/Price bridge connected/)).toBeInTheDocument();
    expect(screen.getByText("alice_t")).toBeInTheDocument();

    expect(screen.getByText("Bob Trader")).toBeInTheDocument();
    expect(screen.getByText("bob@example.com")).toBeInTheDocument();
    expect(screen.getByText("Telegram: @bob")).toBeInTheDocument();
    expect(screen.getByText("Gold scalper, sent by Alice.")).toBeInTheDocument();

    // Invite tools still render below the stats.
    expect(screen.getByRole("button", { name: "Generate" })).toBeInTheDocument();
  });

  it("approves only after inline confirm and reports the emailed invite", async () => {
    getAdminStats.mockResolvedValue(statsFixture());
    listAccessRequests
      .mockResolvedValueOnce({ requests: [PENDING] })
      .mockResolvedValue({ requests: [{ ...PENDING, status: "approved" }] });
    approveAccessRequest.mockResolvedValue({
      ok: true,
      invite: {
        id: "inv-1",
        url: "https://kandl.one/invite?code=abc",
        email: "bob@example.com",
        expiresAt: "2026-12-25T00:00:00.000Z",
      },
      emailSent: true,
    });
    const user = userEvent.setup();
    render(<InvitesSection />);

    await user.click(await screen.findByRole("button", { name: "Approve" }));
    expect(approveAccessRequest).not.toHaveBeenCalled();
    expect(screen.getByText(/An invite will be emailed to bob@example\.com/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Confirm approve" }));
    expect(
      await screen.findByText("Invite emailed to bob@example.com."),
    ).toBeInTheDocument();
    expect(approveAccessRequest).toHaveBeenCalledWith("ks1_admin", "req-1");
    expect(screen.queryByText("Bob Trader")).not.toBeInTheDocument();
  });

  it("shows a copyable invite link when the email was not sent", async () => {
    getAdminStats.mockResolvedValue(statsFixture());
    listAccessRequests
      .mockResolvedValueOnce({ requests: [PENDING] })
      .mockResolvedValue({ requests: [] });
    approveAccessRequest.mockResolvedValue({
      ok: true,
      invite: {
        id: "inv-1",
        url: "https://kandl.one/invite?code=abc",
        email: "bob@example.com",
        expiresAt: "2026-12-25T00:00:00.000Z",
      },
      emailSent: false,
    });
    const user = userEvent.setup();
    render(<InvitesSection />);

    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approve" }));
    expect(
      await screen.findByText(/Invite link \(email not sent\) for bob@example\.com/),
    ).toBeInTheDocument();
    expect(screen.getByText("https://kandl.one/invite?code=abc")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy invite link" })).toBeInTheDocument();
  });

  it("rejects after inline confirm", async () => {
    getAdminStats.mockResolvedValue(statsFixture());
    listAccessRequests
      .mockResolvedValueOnce({ requests: [PENDING] })
      .mockResolvedValue({ requests: [] });
    rejectAccessRequest.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<InvitesSection />);

    await user.click(await screen.findByRole("button", { name: "Reject" }));
    expect(rejectAccessRequest).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Confirm reject" }));
    expect(
      await screen.findByText("Rejected Bob Trader (bob@example.com)."),
    ).toBeInTheDocument();
    expect(rejectAccessRequest).toHaveBeenCalledWith("ks1_admin", "req-1");
  });

  it("polls every 5s and updates numbers in place", async () => {
    vi.useFakeTimers();
    getAdminStats
      .mockResolvedValueOnce(statsFixture())
      .mockResolvedValue(
        statsFixture({ users: { total: 43, verified: 41, signupsToday: 4 } }),
      );
    listAccessRequests.mockResolvedValue({ requests: [] });
    render(<InvitesSection />);

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText("42")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(screen.getByText("43")).toBeInTheDocument();
    expect(getAdminStats.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("shows an error with retry when the first load fails", async () => {
    getAdminStats.mockRejectedValue(new Error("Hub said no."));
    listAccessRequests.mockRejectedValue(new Error("Hub said no."));
    const user = userEvent.setup();
    render(<InvitesSection />);

    expect(await screen.findByText("Hub said no.")).toBeInTheDocument();
    getAdminStats.mockResolvedValue(statsFixture());
    listAccessRequests.mockResolvedValue({ requests: [] });
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("42")).toBeInTheDocument();
  });
});
