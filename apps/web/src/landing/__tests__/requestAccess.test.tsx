import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthApiError } from "../../auth/authClient.ts";
import { LandingPage } from "../LandingPage.tsx";
import { RequestAccessForm } from "../RequestAccessForm.tsx";

const requestAccess = vi.fn();

vi.mock("../../auth/authClient.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../auth/authClient.ts")>();
  return {
    ...actual,
    authClient: {
      ...actual.authClient,
      requestAccess: (input: unknown) => requestAccess(input),
    },
  };
});

afterEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("RequestAccessForm", () => {
  it("validates name and email client-side without calling the hub", async () => {
    const user = userEvent.setup();
    render(<RequestAccessForm />);
    await user.click(screen.getByRole("button", { name: "Request access" }));
    expect(screen.getByText("Enter your name.")).toBeInTheDocument();
    expect(screen.getByText("Enter your email address.")).toBeInTheDocument();
    expect(requestAccess).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Name"), "Alice");
    await user.type(screen.getByLabelText("Email"), "not-an-email");
    await user.click(screen.getByRole("button", { name: "Request access" }));
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(requestAccess).not.toHaveBeenCalled();
  });

  it("submits with the honeypot field and shows the server success message", async () => {
    requestAccess.mockResolvedValue({ ok: true, message: "Thanks — request received." });
    const user = userEvent.setup();
    const { container } = render(<RequestAccessForm />);

    const honeypot = container.querySelector<HTMLInputElement>('input[name="website"]');
    expect(honeypot).not.toBeNull();
    expect(honeypot?.tabIndex).toBe(-1);
    expect(honeypot?.getAttribute("autocomplete")).toBe("off");
    expect(honeypot?.closest("[aria-hidden='true']")).not.toBeNull();

    await user.type(screen.getByLabelText("Name"), "Alice");
    await user.type(screen.getByLabelText("Email"), "alice@example.com");
    await user.type(screen.getByLabelText(/Telegram/), "@alice");
    await user.type(screen.getByLabelText(/Note/), "Trading gold for two years.");
    await user.click(screen.getByRole("button", { name: "Request access" }));

    expect(await screen.findByText("Thanks — request received.")).toBeInTheDocument();
    expect(requestAccess).toHaveBeenCalledWith({
      name: "Alice",
      email: "alice@example.com",
      telegram: "@alice",
      note: "Trading gold for two years.",
      website: "",
    });
    expect(screen.queryByRole("button", { name: "Request access" })).not.toBeInTheDocument();
  });

  it("shows the server error and keeps the form", async () => {
    requestAccess.mockRejectedValue(new AuthApiError(400, "AUTH_FAILED", "Email looks invalid."));
    const user = userEvent.setup();
    render(<RequestAccessForm />);
    await user.type(screen.getByLabelText("Name"), "Alice");
    await user.type(screen.getByLabelText("Email"), "alice@example.com");
    await user.click(screen.getByRole("button", { name: "Request access" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Email looks invalid.");
    expect(screen.getByRole("button", { name: "Request access" })).toBeInTheDocument();
  });

  it("shows a retry hint on 429", async () => {
    const err = new AuthApiError(429, "AUTH_FAILED", "Too many requests.");
    err.retryAfterSec = 120;
    requestAccess.mockRejectedValue(err);
    const user = userEvent.setup();
    render(<RequestAccessForm />);
    await user.type(screen.getByLabelText("Name"), "Alice");
    await user.type(screen.getByLabelText("Email"), "alice@example.com");
    await user.click(screen.getByRole("button", { name: "Request access" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Too many requests\. Please wait about 2 minutes/,
    );
  });

  it("says plainly when the hub is unreachable instead of faking success", async () => {
    requestAccess.mockRejectedValue(new AuthApiError(0, "HUB_UNAVAILABLE", "down", true));
    const user = userEvent.setup();
    render(<RequestAccessForm />);
    await user.type(screen.getByLabelText("Name"), "Alice");
    await user.type(screen.getByLabelText("Email"), "alice@example.com");
    await user.click(screen.getByRole("button", { name: "Request access" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/wasn't sent/);
  });
});

describe("LandingPage request-access section", () => {
  it("renders the section and scrolls to it when arriving with the hash", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    window.history.replaceState(null, "", "/#request-access");
    const { container } = render(<LandingPage />);
    expect(container.querySelector("#request-access")).not.toBeNull();
    expect(
      screen.getByRole("heading", { level: 2, name: "Request access" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/no promised timeline/)).toBeInTheDocument();
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
  });
});
