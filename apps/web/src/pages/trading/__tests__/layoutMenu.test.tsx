import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LayoutMeta, UseLayoutsResult } from "../../../layouts/index.ts";
import { LayoutMenu } from "../LayoutMenu.tsx";
import { formatTabTitle } from "../tabTitle.ts";

const NOW = Date.now();

function layout(id: string, name: string, updatedAt: number): LayoutMeta {
  return {
    id,
    name,
    rev: 1,
    sharing: false,
    createdAt: updatedAt,
    updatedAt,
    lastOpenedAt: updatedAt,
  };
}

const mock = vi.hoisted(() => ({
  state: null as unknown as UseLayoutsResult,
}));

vi.mock("../../../layouts/index.ts", () => ({
  useLayouts: () => mock.state,
}));

function setState(overrides: Partial<UseLayoutsResult> = {}): UseLayoutsResult {
  mock.state = {
    status: "ready",
    layouts: [
      layout("lay0000001", "XAU London", NOW - 5 * 60_000),
      layout("lay0000002", "Teaching layout", NOW - 2 * 3_600_000),
    ],
    currentId: "lay0000001",
    currentName: "XAU London",
    limit: 2,
    used: 2,
    tier: "free",
    switchLayout: vi.fn(async () => {}),
    createLayout: vi.fn(async () => ({ ok: true })),
    renameLayout: vi.fn(async () => {}),
    duplicateLayout: vi.fn(async () => ({ ok: true })),
    deleteLayout: vi.fn(async () => {}),
    copyLink: vi.fn(async () => {}),
    ...overrides,
  };
  return mock.state;
}

function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: "Layout: XAU London" }));
}

beforeEach(() => {
  setState();
});

describe("LayoutMenu toolbar button", () => {
  it.each(["loading", "fallback", "anon"] as const)("renders nothing when %s", (status) => {
    setState({ status, currentName: null, currentId: null, layouts: [] });
    const { container } = render(<LayoutMenu />);
    expect(container.firstChild).toBeNull();
  });

  it("shows the current layout name when ready", () => {
    render(<LayoutMenu />);
    expect(screen.getByRole("button", { name: "Layout: XAU London" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Layouts" })).toBeNull();
  });
});

describe("LayoutMenu list", () => {
  it("lists layouts with relative updated time and marks the current one", () => {
    setState({
      layouts: [
        layout("lay0000001", "XAU London", NOW - 5 * 60_000),
        layout("lay0000002", "Teaching layout", NOW - 2 * 3_600_000),
        layout("lay0000003", "Fresh", NOW - 10_000),
        layout("lay0000004", "Old", NOW - 2 * 86_400_000),
      ],
    });
    render(<LayoutMenu />);
    openMenu();
    const current = screen.getByRole("button", { name: /XAU London 5m ago/ });
    const other = screen.getByRole("button", { name: /Teaching layout 2h ago/ });
    expect(current.getAttribute("aria-current")).toBe("true");
    expect(other.getAttribute("aria-current")).toBeNull();
    expect(screen.getByText("5m ago")).toBeTruthy();
    expect(screen.getByText("2h ago")).toBeTruthy();
    expect(screen.getByText("just now")).toBeTruthy();
    expect(screen.getByText("2d ago")).toBeTruthy();
  });

  it("switches layout on click and closes", () => {
    const state = mock.state;
    render(<LayoutMenu />);
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: /Teaching layout/ }));
    expect(state.switchLayout).toHaveBeenCalledWith("lay0000002");
    expect(screen.queryByRole("dialog", { name: "Layouts" })).toBeNull();
  });

  it("closes on Escape and on outside click", () => {
    render(<LayoutMenu />);
    openMenu();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Layouts" })).toBeNull();
    openMenu();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("dialog", { name: "Layouts" })).toBeNull();
  });
});

describe("LayoutMenu actions", () => {
  it("new layout creates and closes", async () => {
    setState({ used: 1, limit: 5, tier: "pro" });
    const state = mock.state;
    render(<LayoutMenu />);
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "New layout" }));
    expect(state.createLayout).toHaveBeenCalledWith();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Layouts" })).toBeNull());
  });

  it("surfaces a create error in the menu instead of failing silently", async () => {
    setState({
      used: 1,
      limit: 5,
      tier: "pro",
      createLayout: vi.fn(async () => ({ ok: false, error: "Layout limit reached." })),
    });
    render(<LayoutMenu />);
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "New layout" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("Layout limit reached.")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Layouts" })).toBeTruthy();
  });

  it("rename commits on Enter", async () => {
    const state = mock.state;
    render(<LayoutMenu />);
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    const input = screen.getByLabelText("Layout name") as HTMLInputElement;
    expect(input.value).toBe("XAU London");
    fireEvent.change(input, { target: { value: "XAU New York" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(state.renameLayout).toHaveBeenCalledWith("lay0000001", "XAU New York"),
    );
    expect(screen.queryByLabelText("Layout name")).toBeNull();
  });

  it("rename cancels on Escape without closing the menu", () => {
    const state = mock.state;
    render(<LayoutMenu />);
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByLabelText("Layout name")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Layouts" })).toBeTruthy();
    expect(state.renameLayout).not.toHaveBeenCalled();
  });

  it("duplicate acts on the current layout and surfaces errors", async () => {
    setState({
      used: 1,
      limit: 5,
      tier: "pro",
      duplicateLayout: vi.fn(async () => ({ ok: false, error: "Could not duplicate." })),
    });
    const state = mock.state;
    render(<LayoutMenu />);
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
    expect(state.duplicateLayout).toHaveBeenCalledWith("lay0000001");
    expect(await screen.findByText("Could not duplicate.")).toBeTruthy();
  });

  it("copy link copies the current layout and shows transient feedback", async () => {
    const state = mock.state;
    render(<LayoutMenu />);
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(state.copyLink).toHaveBeenCalledWith("lay0000001");
    expect(await screen.findByRole("button", { name: "Link copied" })).toBeTruthy();
  });

  it("delete needs a second confirming click", async () => {
    const state = mock.state;
    render(<LayoutMenu />);
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(state.deleteLayout).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: 'Delete "XAU London"?' }));
    await waitFor(() => expect(state.deleteLayout).toHaveBeenCalledWith("lay0000001"));
    expect(screen.queryByRole("dialog", { name: "Layouts" })).toBeNull();
  });
});

describe("LayoutMenu plan limit", () => {
  it("at the limit, New and Duplicate are disabled with limit + upgrade copy", () => {
    render(<LayoutMenu />); // default state: 2 of 2, free
    openMenu();
    expect(screen.getByText(/2 of 2 layouts · Basic Free/)).toBeTruthy();
    expect(screen.getByText(/upgrade for more \(Free: 2, Pro: 5, Premium: 7\)/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "New layout" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole("button", { name: "Duplicate" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    // Rename / copy / delete stay available at the limit.
    expect((screen.getByRole("button", { name: "Rename" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("below the limit, New and Duplicate are enabled", () => {
    setState({ used: 1, limit: 5, tier: "pro" });
    render(<LayoutMenu />);
    openMenu();
    expect(screen.getByText(/1 of 5 layouts · Pro/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "New layout" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect((screen.getByRole("button", { name: "Duplicate" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });
});

describe("tab title with layout name", () => {
  it("appends the layout name instead of the brand", () => {
    expect(
      formatTabTitle({
        symbol: "XAUUSD",
        price: 3655.6,
        prevDayClose: 3690.3,
        pipDigits: 3,
        layoutName: "My layout",
      }),
    ).toBe("XAUUSD 3,655.60 ▼ -0.94% · My layout");
  });

  it("keeps the brand suffix without a layout name", () => {
    expect(
      formatTabTitle({
        symbol: "XAUUSD",
        price: 3655.6,
        prevDayClose: 3690.3,
        pipDigits: 3,
        layoutName: null,
      }),
    ).toBe("XAUUSD 3,655.60 ▼ -0.94% Kandl Charts");
    expect(
      formatTabTitle({ symbol: "BTCUSD", price: null, prevDayClose: null, pipDigits: 2 }),
    ).toBe("BTCUSD · Kandl Charts");
    expect(
      formatTabTitle({
        symbol: "BTCUSD",
        price: null,
        prevDayClose: null,
        pipDigits: 2,
        layoutName: "My layout",
      }),
    ).toBe("BTCUSD · My layout");
  });
});
