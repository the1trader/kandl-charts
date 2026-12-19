import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LandingPage } from "../LandingPage.tsx";
import { isUnknownPath, openChartHref, resolveRoute, signupHref } from "../route.ts";
import { Root } from "../../Root.tsx";

describe("resolveRoute", () => {
  it("maps / to the landing page", () => {
    expect(resolveRoute("/")).toBe("landing");
    expect(resolveRoute("")).toBe("landing");
  });

  it("maps /chart (with or without trailing slash) to the terminal", () => {
    expect(resolveRoute("/chart")).toBe("chart");
    expect(resolveRoute("/chart/")).toBe("chart");
  });

  it("maps /verify-email to the confirmation landing page", () => {
    expect(resolveRoute("/verify-email")).toBe("verify-email");
    expect(resolveRoute("/verify-email/")).toBe("verify-email");
    expect(isUnknownPath("/verify-email")).toBe(false);
  });

  it("maps /forgot-password and /reset-password to the reset pages", () => {
    expect(resolveRoute("/forgot-password")).toBe("forgot-password");
    expect(resolveRoute("/forgot-password/")).toBe("forgot-password");
    expect(resolveRoute("/reset-password")).toBe("reset-password");
    expect(resolveRoute("/reset-password/")).toBe("reset-password");
    expect(isUnknownPath("/forgot-password")).toBe(false);
    expect(isUnknownPath("/reset-password")).toBe(false);
  });

  it("maps /admin to the admin page", () => {
    expect(resolveRoute("/admin")).toBe("admin");
    expect(resolveRoute("/admin/")).toBe("admin");
    expect(isUnknownPath("/admin")).toBe(false);
  });

  it("falls back to the landing page for unknown paths", () => {
    expect(resolveRoute("/nope")).toBe("landing");
    expect(resolveRoute("/chart/extra")).toBe("chart"); // malformed layout ID = bare /chart
    expect(isUnknownPath("/nope")).toBe(true);
    expect(isUnknownPath("/")).toBe(false);
    expect(isUnknownPath("/chart")).toBe(false);
  });
});

describe("chart href query passthrough", () => {
  it("forwards ?hub= and ?token= into the chart", () => {
    expect(openChartHref("?hub=https%3A%2F%2Fhub.example&token=abc")).toBe(
      "/chart?hub=https%3A%2F%2Fhub.example&token=abc",
    );
    expect(openChartHref("")).toBe("/chart");
  });

  it("adds auth=signup for the sign-up CTA without dropping forwarded params", () => {
    expect(signupHref("")).toBe("/chart?auth=signup");
    expect(signupHref("?token=abc")).toBe("/chart?token=abc&auth=signup");
    // An explicit sign-up request wins over a stale forwarded auth value.
    expect(signupHref("?auth=login")).toBe("/chart?auth=signup");
  });
});

describe("LandingPage", () => {
  it("renders the hero with primary and secondary CTAs", () => {
    render(<LandingPage chartHref="/chart?token=abc" signupHref="/chart?token=abc&auth=signup" />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Your own chart/);
    const open = screen.getAllByRole("link", { name: /Open the chart/ });
    expect(open.length).toBeGreaterThan(0);
    for (const link of open) expect(link).toHaveAttribute("href", "/chart?token=abc");
    const signup = screen.getAllByRole("link", { name: /Create free account/ });
    expect(signup.length).toBeGreaterThan(0);
    for (const link of signup) {
      expect(link).toHaveAttribute("href", "/chart?token=abc&auth=signup");
    }
  });

  it("states the access model and lists the focus symbols", () => {
    render(<LandingPage />);
    expect(screen.getByText(/Free to watch\. Yours when you sign up\./)).toBeInTheDocument();
    for (const symbol of ["XAUUSD", "EURUSD", "GBPUSD", "EURJPY", "GBPJPY"]) {
      expect(screen.getAllByText(symbol).length).toBeGreaterThan(0);
    }
    expect(screen.getByText("Sessions by ONE club", { selector: "h3" })).toBeInTheDocument();
  });

  it("routes plain CTA clicks through onNavigate for SPA navigation", async () => {
    const onNavigate = vi.fn();
    render(<LandingPage onNavigate={onNavigate} />);
    const user = userEvent.setup();
    await user.click(screen.getAllByRole("link", { name: /Open the chart/ })[0]!);
    expect(onNavigate).toHaveBeenCalledWith("/chart");
  });
});

describe("Root routing", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
  });

  it("renders the landing page at / and sets the landing title", () => {
    window.history.replaceState(null, "", "/?token=abc");
    render(<Root />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Your own chart/);
    expect(document.title).toMatch(/Kandl Charts/);
    // The personal-link token is forwarded into the chart CTA, not dropped.
    expect(screen.getAllByRole("link", { name: /Open the chart/ })[0]).toHaveAttribute(
      "href",
      "/chart?token=abc",
    );
  });

  it("mounts the terminal route (not the landing) at /chart", () => {
    // Hub probe never resolves, so StandardTerminal stays in its loading
    // state; the assertion is the mount decision, not terminal internals.
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    window.history.replaceState(null, "", "/chart?auth=signup");
    render(<Root />);
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    expect(document.title).toBe("Kandl Charts — Live Chart");
  });

  it("normalizes unknown paths to / and shows the landing page", () => {
    window.history.replaceState(null, "", "/whatever?token=abc");
    render(<Root />);
    expect(window.location.pathname).toBe("/");
    expect(window.location.search).toBe("?token=abc");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Your own chart/);
  });
});
