import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthApiError, type AccessRequest, type AdminStats } from "../authClient.ts";
import { AdminPage } from "../AdminPage.tsx";

const me = vi.fn();
const getAdminStats = vi.fn();
const listAccessRequests = vi.fn();
const approveAccessRequest = vi.fn();
const rejectAccessRequest = vi.fn();
const listAdminUsers = vi.fn();
const renameAdminUser = vi.fn();
const listInvites = vi.fn();
const listAllowlist = vi.fn();
const createInvite = vi.fn();
const addAllowlist = vi.fn();
const logout = vi.fn(async () => {});

vi.mock("../authClient.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../authClient.ts")>();
  return {
    ...actual,
    getStoredAccessToken: () => "",
    authClient: {
      ...actual.authClient,
      me: (token?: string) => me(token),
      getAdminStats: (token: string) => getAdminStats(token),
      listAccessRequests: (token: string) => listAccessRequests(token),
      approveAccessRequest: (token: string, id: string) => approveAccessRequest(token, id),
      rejectAccessRequest: (token: string, id: string) => rejectAccessRequest(token, id),
      listAdminUsers: (token: string) => listAdminUsers(token),
      renameAdminUser: (token: string, input: unknown) => renameAdminUser(token, input),
      listInvites: (token: string) => listInvites(token),
      listAllowlist: (token: string) => listAllowlist(token),
      createInvite: (token: string, input: unknown) => createInvite(token, input),
      addAllowlist: (token: string, input: unknown) => addAllowlist(token, input),
    },
  };
});

vi.mock("../authStore.ts", () => ({
  getSessionToken: () => "ks1_admin",
  useKandlAuthStore: (selector: (s: { logout: typeof logout }) => unknown) =>
    selector({ logout }),
}));

function statsFixture(overrides: Partial<AdminStats> = {}): AdminStats {
  return {
    generatedAt: "2026-12-19T06:00:00.000Z",
    users: { total: 7, verified: 6, signupsToday: 0 },
    requests: { pending: 1, today: 1, total: 3, approved: 1, rejected: 1 },
    invites: { issued: 2, used: 1, unused: 1, expired: 0 },
    online: { connections: 2, users: 1 },
    alerts: { active: 1 },
    hub: { uptimeSec: 37_620, memoryRssBytes: 90_000_000, bridgeConnected: true },
    recentSignups: [
      {
        username: "kandldupetest1218",
        email: "myominkhant5776+kandldupetest1218@example.com",
        createdAt: "2026-12-18T14:20:00.000Z",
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
  email: "bob.trader.long.address@example.com",
  telegram: "@bob",
  note: "Gold scalper, sent by Alice.",
  status: "pending",
  createdAt: "2026-12-19T05:00:00.000Z",
  decidedAt: null,
};

const USERS = [
  {
    username: "ThomasK",
    email: "kogg4321@gmail.com",
    createdAt: Date.parse("2026-12-18T10:00:00.000Z"),
    verified: true,
    isAdmin: true,
  },
  {
    username: "the1trader",
    email: "holder@example.com",
    createdAt: Date.parse("2026-12-18T11:00:00.000Z"),
    verified: true,
    isAdmin: true,
  },
];

beforeEach(() => {
  me.mockResolvedValue({
    user: { email: "kogg4321@gmail.com", username: "ThomasK" },
    isAdmin: true,
  });
  getAdminStats.mockResolvedValue(statsFixture());
  listAccessRequests.mockResolvedValue({ requests: [PENDING] });
  listAdminUsers.mockResolvedValue({ users: USERS, adminUsers: [], adminEmails: [] });
  listInvites.mockResolvedValue({ invites: [] });
  listAllowlist.mockResolvedValue({ allowlist: [] });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("AdminPage gating", () => {
  it("unauthenticated sees a sign-in prompt and no data", async () => {
    me.mockRejectedValue(new AuthApiError(401, "UNAUTHORIZED", "Unauthorized"));
    render(<AdminPage />);
    expect(await screen.findByText("Sign in to view Kandl Admin")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go to chart sign-in" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Members" })).not.toBeInTheDocument();
    expect(getAdminStats).not.toHaveBeenCalled();
  });

  it("signed-in non-admin sees no-access and no data", async () => {
    me.mockResolvedValue({ user: { email: "member@example.com" }, isAdmin: false });
    render(<AdminPage />);
    expect(await screen.findByText("No admin access")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Members" })).not.toBeInTheDocument();
    expect(getAdminStats).not.toHaveBeenCalled();
  });
});

describe("AdminPage sections", () => {
  it("renders overview, requests, members, invites and recent sign-ups with full emails", async () => {
    render(<AdminPage />);
    expect(await screen.findByText("6 verified")).toBeInTheDocument();
    expect(screen.getByText("Overview")).toBeInTheDocument();
    expect(screen.getByText("Online now")).toBeInTheDocument();
    expect(screen.getByText("Price bridge connected · refreshes every 5 seconds")).toBeInTheDocument();

    expect(screen.getByText("Access requests (1 pending)")).toBeInTheDocument();
    expect(screen.getByText("bob.trader.long.address@example.com")).toBeInTheDocument();
    expect(screen.getByText("Gold scalper, sent by Alice.")).toBeInTheDocument();

    expect(screen.getByRole("heading", { name: "Members" })).toBeInTheDocument();
    expect(screen.getAllByText("kogg4321@gmail.com").length).toBeGreaterThan(0);
    expect(screen.getByText("@the1trader")).toBeInTheDocument();
    expect(screen.getAllByText("Admin · Premium").length).toBe(2);

    expect(screen.getByRole("heading", { name: "Invites" })).toBeInTheDocument();
    expect(screen.getByText("Recent sign-ups")).toBeInTheDocument();
    expect(
      screen.getByText("myominkhant5776+kandldupetest1218@example.com"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Log out" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back to chart" })).toBeInTheDocument();
  });

  it("approve requires confirm and shows the emailed result", async () => {
    approveAccessRequest.mockResolvedValue({
      ok: true,
      emailSent: true,
      invite: { id: "inv-1", url: "https://kandl.one/invite?code=x", email: PENDING.email, expiresAt: 0 },
    });
    const user = userEvent.setup();
    render(<AdminPage />);
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    expect(screen.getByText(/An invite will be emailed/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirm approve" }));
    expect(
      await screen.findByText(`Approved — invite emailed to ${PENDING.email}.`),
    ).toBeInTheDocument();
    expect(approveAccessRequest).toHaveBeenCalledWith("ks1_admin", "req-1");
  });

  it("reject requires confirm", async () => {
    rejectAccessRequest.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<AdminPage />);
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    await user.click(screen.getByRole("button", { name: "Confirm reject" }));
    expect(await screen.findByText(/Rejected Bob Trader/)).toBeInTheDocument();
  });

  it("rename 409 explains the holder and release retries with releaseHolder", async () => {
    renameAdminUser
      .mockRejectedValueOnce(new AuthApiError(409, "USERNAME_TAKEN", "That username is taken. Pick another."))
      .mockResolvedValueOnce({
        ok: true,
        user: { email: "kogg4321@gmail.com", username: "the1trader" },
        releasedHolderEmail: "holder@example.com",
      });
    const user = userEvent.setup();
    render(<AdminPage />);
    await screen.findByRole("heading", { name: "Members" });
    await user.type(screen.getByLabelText("Account email"), "kogg4321@gmail.com");
    await user.type(screen.getByLabelText("New username"), "the1trader");
    await user.click(screen.getByRole("button", { name: "Rename account" }));
    expect(
      await screen.findByText(/@the1trader is held by holder@example.com/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Release name & rename/ }));
    expect(
      await screen.findByText(/kogg4321@gmail.com is now @the1trader/),
    ).toBeInTheDocument();
    expect(renameAdminUser).toHaveBeenLastCalledWith("ks1_admin", {
      email: "kogg4321@gmail.com",
      username: "the1trader",
      releaseHolder: true,
    });
  });

  it("polls stats every 5s and keeps last numbers with a stale note on failure", async () => {
    vi.useFakeTimers();
    render(<AdminPage />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("Overview")).toBeInTheDocument();
    const callsAfterLoad = getAdminStats.mock.calls.length;
    getAdminStats.mockRejectedValue(new Error("hub down"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(getAdminStats.mock.calls.length).toBeGreaterThan(callsAfterLoad);
    expect(screen.getByText(/Couldn't refresh — showing last numbers/)).toBeInTheDocument();
    expect(screen.getByText("6 verified")).toBeInTheDocument();
  });
});
