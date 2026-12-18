import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmationSentView } from "../ConfirmationSent.tsx";
import { VerifyEmailPage } from "../VerifyEmailPage.tsx";

const verifyEmail = vi.fn();
const resendConfirmation = vi.fn();

vi.mock("../authClient.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../authClient.ts")>();
  return {
    ...actual,
    authClient: {
      ...actual.authClient,
      verifyEmail: (token: string) => verifyEmail(token),
      resendConfirmation: (email: string) => resendConfirmation(email),
    },
  };
});

afterEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
  localStorage.clear();
});

describe("VerifyEmailPage", () => {
  it("verifies the token, strips it from the URL, and lands on Email confirmed", async () => {
    verifyEmail.mockResolvedValue({ ok: true, user: { email: "alice@example.com" } });
    window.history.replaceState(null, "", "/verify-email?token=kat_secret");
    render(<VerifyEmailPage token="kat_secret" />);
    expect(screen.getByRole("heading", { name: /Confirming your email/ })).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "Email confirmed" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/alice@example\.com is confirmed/)).toBeInTheDocument();
    // No session on this device: CTA routes through login.
    expect(screen.getByRole("link", { name: /Start your analysis/ })).toHaveAttribute(
      "href",
      "/chart?auth=login",
    );
    expect(window.location.search).toBe("");
    expect(verifyEmail).toHaveBeenCalledWith("kat_secret");
  });

  it("already-verified link says so instead of erroring", async () => {
    verifyEmail.mockResolvedValue({
      ok: true,
      alreadyVerified: true,
      user: { email: "alice@example.com" },
    });
    render(<VerifyEmailPage token="kat_used" />);
    expect(
      await screen.findByRole("heading", { name: "Email confirmed" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/already confirmed/)).toBeInTheDocument();
  });

  it("invalid/expired link offers resend with cooldown", async () => {
    const { AuthApiError } = await import("../authClient.ts");
    verifyEmail.mockRejectedValue(new AuthApiError(400, "INVALID_TOKEN", "Invalid token"));
    resendConfirmation.mockResolvedValue({ ok: true, mailerConfigured: true });
    const user = userEvent.setup();
    render(<VerifyEmailPage token="kat_expired" />);
    expect(
      await screen.findByRole("heading", { name: /didn't work/ }),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText("Account email"), "alice@example.com");
    await user.click(screen.getByRole("button", { name: "Resend confirmation email" }));
    expect(await screen.findByText(/fresh confirmation link is on its way/)).toBeInTheDocument();
    expect(resendConfirmation).toHaveBeenCalledWith("alice@example.com");
    expect(
      screen.getByRole("button", { name: /Resend confirmation email \(30s\)/ }),
    ).toBeDisabled();
  });

  it("missing token goes straight to resend without calling the hub", async () => {
    render(<VerifyEmailPage token={null} />);
    expect(
      screen.getByRole("heading", { name: /missing its token/ }),
    ).toBeInTheDocument();
    expect(verifyEmail).not.toHaveBeenCalled();
  });

  it("hub unavailable keeps the link valid and says so", async () => {
    const { AuthApiError, HUB_UNAVAILABLE_MESSAGE } = await import("../authClient.ts");
    verifyEmail.mockRejectedValue(
      new AuthApiError(0, "HUB_UNAVAILABLE", HUB_UNAVAILABLE_MESSAGE, true),
    );
    render(<VerifyEmailPage token="kat_x" />);
    expect(
      await screen.findByRole("heading", { name: /Couldn't reach the Kandl hub/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/link stays valid/)).toBeInTheDocument();
  });
});

describe("ConfirmationSentView", () => {
  it("mailer on: sent copy, address, spam hint, resend on cooldown", async () => {
    render(
      <ConfirmationSentView
        email="alice@example.com"
        mailerConfigured
        signedIn={false}
        onWrongEmail={vi.fn()}
        onPrimary={vi.fn()}
        primaryLabel="I've confirmed — log in"
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Email confirmation sent" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Check your inbox/)).toBeInTheDocument();
    expect(screen.getByText("alice@example.com")).toBeInTheDocument();
    expect(screen.getByText(/spam \/ promotions/)).toBeInTheDocument();
    expect(screen.getByText(/can't be used until it's confirmed/)).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Resend confirmation email \(30s\)/ }),
      ).toBeDisabled(),
    );
  });
});
