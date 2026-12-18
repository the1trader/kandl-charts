import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ForgotPasswordPage } from "../ForgotPasswordPage.tsx";
import { ResetPasswordPage } from "../ResetPasswordPage.tsx";

const forgotPassword = vi.fn();
const resetPassword = vi.fn();

vi.mock("../authClient.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../authClient.ts")>();
  return {
    ...actual,
    authClient: {
      ...actual.authClient,
      forgotPassword: (email: string) => forgotPassword(email),
      resetPassword: (token: string, password: string) => resetPassword(token, password),
    },
  };
});

afterEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("ResetPasswordPage", () => {
  it("strips the token from the URL, validates, and lands on Password updated", async () => {
    resetPassword.mockResolvedValue({ ok: true });
    window.history.replaceState(null, "", "/reset-password?token=kat_secret");
    const user = userEvent.setup();
    render(<ResetPasswordPage token="kat_secret" />);
    expect(window.location.pathname).toBe("/reset-password");
    expect(window.location.search).toBe("");

    // Mismatched confirm never reaches the hub.
    await user.type(screen.getByLabelText("New password"), "password-123");
    await user.type(screen.getByLabelText("Confirm new password"), "password-456");
    await user.click(screen.getByRole("button", { name: "Set new password" }));
    expect(await screen.findByText("Passwords don't match.")).toBeInTheDocument();
    expect(resetPassword).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText("Confirm new password"));
    await user.type(screen.getByLabelText("Confirm new password"), "password-123");
    await user.click(screen.getByRole("button", { name: "Set new password" }));
    expect(
      await screen.findByRole("heading", { name: "Password updated" }),
    ).toBeInTheDocument();
    expect(resetPassword).toHaveBeenCalledWith("kat_secret", "password-123");
    expect(
      screen.getByRole("link", { name: /Log in — start your analysis/ }),
    ).toHaveAttribute("href", "/chart?auth=login");
  });

  it("short password is rejected client-side with the shared rule", async () => {
    const user = userEvent.setup();
    render(<ResetPasswordPage token="kat_x" />);
    await user.type(screen.getByLabelText("New password"), "short");
    await user.type(screen.getByLabelText("Confirm new password"), "short");
    await user.click(screen.getByRole("button", { name: "Set new password" }));
    expect(
      await screen.findByText("Password must be at least 8 characters."),
    ).toBeInTheDocument();
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it("missing token offers a fresh reset link without calling the hub", () => {
    render(<ResetPasswordPage token={null} />);
    expect(screen.getByRole("heading", { name: /missing its token/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Request a new reset link/ })).toHaveAttribute(
      "href",
      "/forgot-password",
    );
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it("invalid/expired token offers a fresh reset link", async () => {
    const { AuthApiError } = await import("../authClient.ts");
    resetPassword.mockRejectedValue(new AuthApiError(400, "INVALID_TOKEN", "Invalid token"));
    const user = userEvent.setup();
    render(<ResetPasswordPage token="kat_expired" />);
    await user.type(screen.getByLabelText("New password"), "password-123");
    await user.type(screen.getByLabelText("Confirm new password"), "password-123");
    await user.click(screen.getByRole("button", { name: "Set new password" }));
    expect(
      await screen.findByRole("heading", { name: /reset link didn't work/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Request a new reset link/ })).toHaveAttribute(
      "href",
      "/forgot-password",
    );
  });

  it("hub unavailable is honest and keeps the form retryable", async () => {
    const { AuthApiError, HUB_UNAVAILABLE_MESSAGE } = await import("../authClient.ts");
    resetPassword.mockRejectedValueOnce(
      new AuthApiError(0, "HUB_UNAVAILABLE", HUB_UNAVAILABLE_MESSAGE, true),
    );
    resetPassword.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<ResetPasswordPage token="kat_x" />);
    await user.type(screen.getByLabelText("New password"), "password-123");
    await user.type(screen.getByLabelText("Confirm new password"), "password-123");
    await user.click(screen.getByRole("button", { name: "Set new password" }));
    expect(
      await screen.findByRole("heading", { name: /Couldn't reach the Kandl hub/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/hasn't been used/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await user.click(screen.getByRole("button", { name: "Set new password" }));
    expect(
      await screen.findByRole("heading", { name: "Password updated" }),
    ).toBeInTheDocument();
  });
});

describe("ForgotPasswordPage", () => {
  it("sends and shows the enumeration-safe sent state", async () => {
    forgotPassword.mockResolvedValue({ ok: true, mailerConfigured: true });
    const user = userEvent.setup();
    render(<ForgotPasswordPage />);
    await user.type(screen.getByLabelText("Account email"), "alice@example.com");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(
      await screen.findByRole("heading", { name: "Check your email" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/If an account exists for/)).toBeInTheDocument();
    expect(screen.getByText("alice@example.com")).toBeInTheDocument();
    expect(forgotPassword).toHaveBeenCalledWith("alice@example.com");
    expect(screen.getByRole("link", { name: /Back to log in/ })).toHaveAttribute(
      "href",
      "/chart?auth=login",
    );
  });

  it("invalid email never reaches the hub; mailer-off is honest", async () => {
    forgotPassword.mockResolvedValue({ ok: true, mailerConfigured: false });
    const user = userEvent.setup();
    render(<ForgotPasswordPage />);
    await user.type(screen.getByLabelText("Account email"), "not-an-email");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByText("Enter a valid email address.")).toBeInTheDocument();
    expect(forgotPassword).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText("Account email"));
    await user.type(screen.getByLabelText("Account email"), "alice@example.com");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(
      await screen.findByText(/Email sending isn't configured/),
    ).toBeInTheDocument();
  });
});
