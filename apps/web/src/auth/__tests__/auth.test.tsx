import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthGateProvider, useAuthGate } from "../AuthGate.tsx";
import { useKandlAuthStore } from "../authStore.ts";
import { validateAuthForm, validateUsername } from "../validation.ts";

const USER = {
  id: "usr_test-1",
  email: "alice@example.com",
  username: "alice_t",
  emailVerified: true,
  name: "Alice",
  firstName: "Alice",
  lastName: null,
  roles: ["user"],
  status: "active",
  createdAt: "2026-12-17T00:00:00.000Z",
};

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function htmlResponse(status: number): Response {
  return {
    ok: false,
    status,
    json: async () => {
      throw new Error("not json");
    },
  } as unknown as Response;
}

type FetchHandler = (url: string, init?: RequestInit) => Promise<Response>;

function stubFetch(handler: FetchHandler) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    handler(String(input), init),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** Anonymous visitor against a live hub: /me 401s, register/login succeed. */
function liveHubHandler(url: string): Promise<Response> {
  if (url.endsWith("/api/auth/me")) {
    return Promise.resolve(jsonResponse(401, { error: "Unauthorized", code: "UNAUTHORIZED" }));
  }
  if (url.endsWith("/api/auth/register")) {
    return Promise.resolve(
      jsonResponse(201, { token: "ks1_testtoken", accessToken: "ks1_testtoken", expiresAt: Date.now() + 1000, user: USER }),
    );
  }
  if (url.endsWith("/api/auth/login")) {
    return Promise.resolve(
      jsonResponse(200, { token: "ks1_testtoken", accessToken: "ks1_testtoken", expiresAt: Date.now() + 1000, user: USER }),
    );
  }
  if (url.endsWith("/api/auth/logout")) return Promise.resolve(jsonResponse(200, { ok: true }));
  return Promise.resolve(htmlResponse(404));
}

function GateProbe({ onAction }: { onAction: () => void }) {
  const { requireAuth, status, isAuthed } = useAuthGate();
  return (
    <div>
      <span data-testid="status">{status}</span>
      <span data-testid="authed">{String(isAuthed)}</span>
      <button type="button" onClick={() => requireAuth("Sign up to draw on the chart", onAction)}>
        Draw trend line
      </button>
    </div>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  useKandlAuthStore.setState({ status: "unknown", user: null, identity: null, hubAvailable: null, emailVerificationRequired: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("validateAuthForm", () => {
  it("flags bad email and short sign-up password, accepts valid input", () => {
    expect(validateAuthForm("signup", { name: "", email: "nope", password: "short" })).toEqual({
      email: "Enter a valid email address.",
      password: "Password must be at least 8 characters.",
    });
    expect(validateAuthForm("signup", { name: "Alice", email: "alice@example.com", password: "password-123" })).toEqual({});
    // Login does not re-impose the sign-up length rule.
    expect(validateAuthForm("login", { name: "", email: "alice@example.com", password: "short" })).toEqual({});
  });
});

describe("AuthGateProvider", () => {
  it("blocks anonymous gated actions, opens sign-up with the reason, resumes after sign-up", async () => {
    stubFetch(liveHubHandler);
    const onAction = vi.fn();
    const user = userEvent.setup();
    render(
      <AuthGateProvider>
        <GateProbe onAction={onAction} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("anonymous"));

    await user.click(screen.getByRole("button", { name: "Draw trend line" }));
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/Sign up to draw on the chart/)).toBeInTheDocument();
    expect(screen.getByText(/Watching the chart is always free/)).toBeInTheDocument();

    await user.type(screen.getByLabelText("Email"), "alice@example.com");
    await user.type(screen.getByLabelText("Password"), "password-123");
    await user.click(screen.getByRole("button", { name: "Sign up free" }));

    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("status")).toHaveTextContent("authenticated");
    expect(window.localStorage.getItem("kandl_session_token")).toBe("ks1_testtoken");

    // Now authed: gated action runs immediately, no dialog.
    await user.click(screen.getByRole("button", { name: "Draw trend line" }));
    expect(onAction).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("cancelling the dialog drops the pending action", async () => {
    stubFetch(liveHubHandler);
    const onAction = vi.fn();
    const user = userEvent.setup();
    render(
      <AuthGateProvider>
        <GateProbe onAction={onAction} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("anonymous"));
    await user.click(screen.getByRole("button", { name: "Draw trend line" }));
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onAction).not.toHaveBeenCalled();
  });

  it("shows field validation errors and does not call the hub", async () => {
    const fetchMock = stubFetch(liveHubHandler);
    const user = userEvent.setup();
    render(
      <AuthGateProvider>
        <GateProbe onAction={vi.fn()} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("anonymous"));
    await user.click(screen.getByRole("button", { name: "Draw trend line" }));
    await user.type(screen.getByLabelText("Email"), "not-an-email");
    await user.type(screen.getByLabelText("Password"), "short");
    await user.click(screen.getByRole("button", { name: "Sign up free" }));
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(screen.getByText("Password must be at least 8 characters.")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/register"))).toBe(false);
  });

  it("switches login <-> signup and surfaces hub credential errors", async () => {
    stubFetch((url) => {
      if (url.endsWith("/api/auth/login")) {
        return Promise.resolve(
          jsonResponse(401, { error: "Invalid email or password.", code: "INVALID_CREDENTIALS" }),
        );
      }
      return liveHubHandler(url);
    });
    const user = userEvent.setup();
    render(
      <AuthGateProvider>
        <GateProbe onAction={vi.fn()} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("anonymous"));
    await user.click(screen.getByRole("button", { name: "Draw trend line" }));
    await user.click(screen.getByRole("button", { name: "Log in" }));
    expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Email"), "alice@example.com");
    await user.type(screen.getByLabelText("Password"), "wrong-password");
    await user.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password.");
    expect(screen.getByTestId("status")).toHaveTextContent("anonymous");
  });

  it("owner access token passes the gate without an account", async () => {
    window.localStorage.setItem("kandl_access_token", "owner-secret");
    stubFetch((url) => {
      if (url.endsWith("/api/auth/me")) {
        return Promise.resolve(jsonResponse(200, { user: null, identity: "owner", via: "access-token" }));
      }
      return liveHubHandler(url);
    });
    const onAction = vi.fn();
    const user = userEvent.setup();
    render(
      <AuthGateProvider>
        <GateProbe onAction={onAction} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("owner"));
    await user.click(screen.getByRole("button", { name: "Draw trend line" }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("no hub reachable: dialog says accounts need the hub and never fakes sign-up", async () => {
    // Static hosting: every /api/* is an HTML 404.
    stubFetch(() => Promise.resolve(htmlResponse(404)));
    const onAction = vi.fn();
    const user = userEvent.setup();
    render(
      <AuthGateProvider>
        <GateProbe onAction={onAction} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("anonymous"));
    await user.click(screen.getByRole("button", { name: "Draw trend line" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/need a connection to the Kandl hub/);
    expect(screen.getByRole("button", { name: "Sign up free" })).toBeDisabled();
    expect(onAction).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("kandl_session_token")).toBeNull();
  });

  it("restores a persisted session and logs out", async () => {
    window.localStorage.setItem("kandl_session_token", "ks1_testtoken");
    window.localStorage.setItem("kandl_session_user", JSON.stringify(USER));
    stubFetch((url, init) => {
      if (url.endsWith("/api/auth/me")) {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        return Promise.resolve(
          headers.Authorization === "Bearer ks1_testtoken"
            ? jsonResponse(200, { user: USER, identity: USER.id, via: "session" })
            : jsonResponse(401, { error: "Unauthorized", code: "UNAUTHORIZED" }),
        );
      }
      return liveHubHandler(url);
    });
    render(
      <AuthGateProvider>
        <GateProbe onAction={vi.fn()} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"));
    await act(async () => {
      await useKandlAuthStore.getState().logout();
    });
    expect(useKandlAuthStore.getState().status).toBe("anonymous");
    expect(window.localStorage.getItem("kandl_session_token")).toBeNull();
  });

  it("blocks DevTools localStorage.kandl_access_token tampering when Hub rejects with 401", async () => {
    window.localStorage.setItem("kandl_access_token", "fake-devtools-token");
    stubFetch(liveHubHandler);
    const onAction = vi.fn();
    const user = userEvent.setup();
    render(
      <AuthGateProvider>
        <GateProbe onAction={onAction} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("anonymous"));
    expect(window.localStorage.getItem("kandl_access_token")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Draw trend line" }));
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("username + account flows", () => {
  it("validates usernames like the hub", () => {
    expect(validateUsername("alice_t")).toBeUndefined();
    expect(validateUsername("")).toBeUndefined();
    expect(validateUsername("ab")).toMatch(/3–20/);
    expect(validateUsername("Alice!")).toMatch(/3–20/);
    expect(
      validateAuthForm("signup", { name: "", username: "bad name", email: "a@b.co", password: "password-123" }).username,
    ).toMatch(/3–20/);
  });

  it("sign-up with confirmation required shows check-email state, honest when mailer is off", async () => {
    stubFetch((url) => {
      if (url.endsWith("/api/auth/register")) {
        return Promise.resolve(
          jsonResponse(201, {
            user: { ...USER, emailVerified: false },
            emailVerificationRequired: true,
            mailerConfigured: false,
          }),
        );
      }
      return liveHubHandler(url);
    });
    const user = userEvent.setup();
    render(
      <AuthGateProvider>
        <GateProbe onAction={vi.fn()} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("anonymous"));
    await user.click(screen.getByRole("button", { name: "Draw trend line" }));
    await user.type(screen.getByLabelText(/Username/), "alice_t");
    await user.type(screen.getByLabelText("Email"), "alice@example.com");
    await user.type(screen.getByLabelText("Password"), "password-123");
    await user.click(screen.getByRole("button", { name: "Sign up free" }));
    expect(
      await screen.findByRole("heading", { name: "Email confirmation pending" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/no confirmation link has been sent/)).toBeInTheDocument();
    expect(screen.getByText(/can't be used until the email is confirmed/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resend confirmation email" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Wrong email/ })).toBeInTheDocument();
    // No session was issued, so still anonymous.
    expect(screen.getByTestId("status")).toHaveTextContent("anonymous");
  });

  it("sign-up with confirmation gate off signs in immediately, no confirm state", async () => {
    stubFetch((url) => {
      if (url.endsWith("/api/auth/register")) {
        return Promise.resolve(
          jsonResponse(201, {
            ok: true,
            token: "ks1_testtoken",
            accessToken: "ks1_testtoken",
            expiresAt: Date.now() + 1000,
            user: USER,
            emailVerificationRequired: false,
            confirmationEmailSent: false,
            mailerConfigured: false,
          }),
        );
      }
      return liveHubHandler(url);
    });
    const onAction = vi.fn();
    const user = userEvent.setup();
    render(
      <AuthGateProvider>
        <GateProbe onAction={onAction} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("anonymous"));
    await user.click(screen.getByRole("button", { name: "Draw trend line" }));
    await user.type(screen.getByLabelText("Email"), "alice@example.com");
    await user.type(screen.getByLabelText("Password"), "password-123");
    await user.click(screen.getByRole("button", { name: "Sign up free" }));
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText(/Confirm your email/)).not.toBeInTheDocument();
    expect(useKandlAuthStore.getState().emailVerificationRequired).toBe(false);
  });

  it("unverified banner hidden when gate off, shown when gate on", async () => {
    window.localStorage.setItem("kandl_session_token", "ks1_testtoken");
    const unverified = { ...USER, emailVerified: false };
    stubFetch((url) => {
      if (url.endsWith("/api/auth/me")) {
        return Promise.resolve(
          jsonResponse(200, {
            user: unverified,
            identity: USER.id,
            via: "session",
            emailVerificationRequired: false,
          }),
        );
      }
      return liveHubHandler(url);
    });
    const { unmount } = render(
      <AuthGateProvider>
        <GateProbe onAction={vi.fn()} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"));
    expect(screen.queryByText(/Confirm your email to secure/)).not.toBeInTheDocument();
    unmount();

    useKandlAuthStore.setState({ status: "unknown", user: null, identity: null, hubAvailable: null, emailVerificationRequired: true });
    stubFetch((url) => {
      if (url.endsWith("/api/auth/me")) {
        return Promise.resolve(
          jsonResponse(200, {
            user: unverified,
            identity: USER.id,
            via: "session",
            emailVerificationRequired: true,
          }),
        );
      }
      return liveHubHandler(url);
    });
    render(
      <AuthGateProvider>
        <GateProbe onAction={vi.fn()} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"));
    expect(screen.getByText(/Confirm your email to secure/)).toBeInTheDocument();
  });

  it("forgot password uses enumeration-safe copy", async () => {
    stubFetch((url) => {
      if (url.endsWith("/api/auth/forgot-password")) {
        return Promise.resolve(jsonResponse(200, { ok: true }));
      }
      return liveHubHandler(url);
    });
    const user = userEvent.setup();
    render(
      <AuthGateProvider>
        <GateProbe onAction={vi.fn()} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("anonymous"));
    await user.click(screen.getByRole("button", { name: "Draw trend line" }));
    await user.click(screen.getByRole("button", { name: "Log in" }));
    await user.click(screen.getByRole("button", { name: "Forgot password?" }));
    await user.type(screen.getByLabelText("Email"), "nobody@example.com");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByText(/If an account exists for/)).toBeInTheDocument();
  });

  it("reset deep link opens set-new-password and completes", async () => {
    window.history.replaceState(null, "", "/chart?reset=tok123");
    const calls: string[] = [];
    stubFetch((url) => {
      calls.push(url);
      if (url.endsWith("/api/auth/reset-password")) {
        return Promise.resolve(jsonResponse(200, { ok: true }));
      }
      return liveHubHandler(url);
    });
    const user = userEvent.setup();
    render(
      <AuthGateProvider>
        <GateProbe onAction={vi.fn()} />
      </AuthGateProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Set a new password" })).toBeInTheDocument();
    expect(window.location.search).not.toContain("reset=");
    await user.type(screen.getByLabelText("New password"), "new-password-123");
    await user.click(screen.getByRole("button", { name: "Set new password" }));
    expect(await screen.findByRole("heading", { name: "Password updated" })).toBeInTheDocument();
    expect(calls.some((u) => u.endsWith("/api/auth/reset-password"))).toBe(true);
    window.history.replaceState(null, "", "/");
  });

  it("profile dialog edits username and shows verified email", async () => {
    window.localStorage.setItem("kandl_session_token", "ks1_testtoken");
    window.localStorage.setItem("kandl_session_user", JSON.stringify(USER));
    stubFetch((url, init) => {
      if (url.endsWith("/api/auth/me")) {
        return Promise.resolve(jsonResponse(200, { user: USER, identity: USER.id, via: "session" }));
      }
      if (url.endsWith("/api/auth/profile") && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { username?: string };
        return Promise.resolve(jsonResponse(200, { user: { ...USER, username: body.username } }));
      }
      if (url.endsWith("/api/auth/profile")) {
        return Promise.resolve(jsonResponse(200, { user: USER }));
      }
      return liveHubHandler(url);
    });
    const user = userEvent.setup();
    render(
      <AuthGateProvider>
        <GateProbe onAction={vi.fn()} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"));
    act(() => {
      window.dispatchEvent(new CustomEvent("kandl:open-profile"));
    });
    expect(await screen.findByRole("heading", { name: "Your profile" })).toBeInTheDocument();
    expect(screen.getByText("Verified")).toBeInTheDocument();
    const usernameInput = screen.getByLabelText("Username");
    await user.clear(usernameInput);
    await user.type(usernameInput, "alice_new");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByText("Profile saved.")).toBeInTheDocument();
    expect(useKandlAuthStore.getState().user?.username).toBe("alice_new");
  });
});

describe("refresh tokens", () => {
  it("login stores access + refresh + expiries", async () => {
    stubFetch((url) => {
      if (url.endsWith("/api/auth/login")) {
        return Promise.resolve(
          jsonResponse(200, {
            token: "ks1_access1",
            accessToken: "ks1_access1",
            expiresAt: Date.now() + 45 * 60_000,
            accessExpiresAt: Date.now() + 45 * 60_000,
            refreshToken: "kr1_refresh1",
            refreshExpiresAt: Date.now() + 30 * 24 * 3600_000,
            user: USER,
          }),
        );
      }
      return liveHubHandler(url);
    });
    await act(async () => {
      await useKandlAuthStore.getState().login({ email: "alice@example.com", password: "password-123" });
    });
    expect(window.localStorage.getItem("kandl_session_token")).toBe("ks1_access1");
    expect(window.localStorage.getItem("kandl_refresh_token")).toBe("kr1_refresh1");
    expect(useKandlAuthStore.getState().status).toBe("authenticated");
  });

  it("restore with expired access silently refreshes before /me, no anonymous flicker", async () => {
    window.localStorage.setItem("kandl_session_token", "ks1_oldaccess");
    window.localStorage.setItem("kandl_refresh_token", "kr1_oldrefresh");
    window.localStorage.setItem(
      "kandl_session_expiry",
      JSON.stringify({ accessExpiresAt: Date.now() - 1000, refreshExpiresAt: Date.now() + 86400_000 }),
    );
    const calls: string[] = [];
    stubFetch((url, init) => {
      calls.push(url);
      if (url.endsWith("/api/auth/refresh")) {
        const body = JSON.parse(String(init?.body)) as { refreshToken?: string };
        expect(body.refreshToken).toBe("kr1_oldrefresh");
        return Promise.resolve(
          jsonResponse(200, {
            token: "ks1_newaccess",
            accessToken: "ks1_newaccess",
            accessExpiresAt: Date.now() + 45 * 60_000,
            refreshToken: "kr1_newrefresh",
            refreshExpiresAt: Date.now() + 86400_000,
            user: USER,
          }),
        );
      }
      if (url.endsWith("/api/auth/me")) {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        return Promise.resolve(
          headers.Authorization === "Bearer ks1_newaccess"
            ? jsonResponse(200, { user: USER, identity: USER.id, via: "session" })
            : jsonResponse(401, { error: "Unauthorized", code: "UNAUTHORIZED" }),
        );
      }
      return liveHubHandler(url);
    });
    render(
      <AuthGateProvider>
        <GateProbe onAction={vi.fn()} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"));
    expect(calls.findIndex((u) => u.endsWith("/api/auth/refresh"))).toBeLessThan(
      calls.findIndex((u) => u.endsWith("/api/auth/me")),
    );
    expect(window.localStorage.getItem("kandl_session_token")).toBe("ks1_newaccess");
    expect(window.localStorage.getItem("kandl_refresh_token")).toBe("kr1_newrefresh");
  });

  it("legacy token migrates to a family on restore", async () => {
    window.localStorage.setItem("kandl_session_token", "ks1_legacytoken");
    stubFetch((url, init) => {
      if (url.endsWith("/api/auth/refresh")) {
        const body = JSON.parse(String(init?.body)) as { refreshToken?: string };
        expect(body.refreshToken).toBe("ks1_legacytoken");
        return Promise.resolve(
          jsonResponse(200, {
            token: "ks1_migrated",
            accessToken: "ks1_migrated",
            accessExpiresAt: Date.now() + 45 * 60_000,
            refreshToken: "kr1_migrated",
            refreshExpiresAt: Date.now() + 86400_000,
            user: USER,
          }),
        );
      }
      if (url.endsWith("/api/auth/me")) {
        return Promise.resolve(jsonResponse(200, { user: USER, identity: USER.id, via: "session" }));
      }
      return liveHubHandler(url);
    });
    render(
      <AuthGateProvider>
        <GateProbe onAction={vi.fn()} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"));
    expect(window.localStorage.getItem("kandl_refresh_token")).toBe("kr1_migrated");
  });

  it("dead refresh token on restore lands anonymous with tokens cleared", async () => {
    window.localStorage.setItem("kandl_session_token", "ks1_oldaccess");
    window.localStorage.setItem("kandl_refresh_token", "kr1_deadrefresh");
    window.localStorage.setItem(
      "kandl_session_expiry",
      JSON.stringify({ accessExpiresAt: Date.now() - 1000, refreshExpiresAt: Date.now() - 1000 }),
    );
    stubFetch((url) => {
      if (url.endsWith("/api/auth/refresh")) {
        return Promise.resolve(jsonResponse(401, { error: "Session expired", code: "INVALID_REFRESH_TOKEN" }));
      }
      return liveHubHandler(url);
    });
    render(
      <AuthGateProvider>
        <GateProbe onAction={vi.fn()} />
      </AuthGateProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("anonymous"));
    expect(window.localStorage.getItem("kandl_session_token")).toBeNull();
    expect(window.localStorage.getItem("kandl_refresh_token")).toBeNull();
  });

  it("401 on an authed call refreshes once and retries with the new access token", async () => {
    window.localStorage.setItem("kandl_session_token", "ks1_staleaccess");
    window.localStorage.setItem("kandl_refresh_token", "kr1_refresh1");
    window.localStorage.setItem(
      "kandl_session_expiry",
      JSON.stringify({ accessExpiresAt: Date.now() + 45 * 60_000, refreshExpiresAt: Date.now() + 86400_000 }),
    );
    let profileCalls = 0;
    stubFetch((url, init) => {
      if (url.endsWith("/api/auth/refresh")) {
        return Promise.resolve(
          jsonResponse(200, {
            token: "ks1_freshaccess",
            accessToken: "ks1_freshaccess",
            accessExpiresAt: Date.now() + 45 * 60_000,
            refreshToken: "kr1_refresh2",
            refreshExpiresAt: Date.now() + 86400_000,
            user: USER,
          }),
        );
      }
      if (url.endsWith("/api/auth/profile")) {
        profileCalls += 1;
        const headers = (init?.headers ?? {}) as Record<string, string>;
        return Promise.resolve(
          headers.Authorization === "Bearer ks1_freshaccess"
            ? jsonResponse(200, { user: USER })
            : jsonResponse(401, { error: "Unauthorized", code: "UNAUTHORIZED" }),
        );
      }
      return liveHubHandler(url);
    });
    const { authClient } = await import("../authClient.ts");
    const { user } = await authClient.getProfile("ks1_staleaccess");
    expect(user.email).toBe(USER.email);
    expect(profileCalls).toBe(2);
    expect(window.localStorage.getItem("kandl_refresh_token")).toBe("kr1_refresh2");
  });
});
