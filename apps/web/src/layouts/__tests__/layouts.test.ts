import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Layout store tests against an in-memory mock of the hub layouts API
 * (contract: list/create/get/put-If-Match/patch/delete, 403
 * LAYOUT_LIMIT, 409 REV_CONFLICT, 404 unknown).
 */

interface MockLayout {
  id: string;
  name: string;
  rev: number;
  sharing: boolean;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
  state: { v: 1; multi: unknown; prefs: unknown; indicators: unknown };
}

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  headers: Record<string, string>;
}

class MockHub {
  layouts = new Map<string, MockLayout>();
  limit = 2;
  tier = "free";
  calls: Call[] = [];
  listStatus = 200;
  private seq = 0;

  seed(partial: Partial<MockLayout> & { id: string }): MockLayout {
    const layout: MockLayout = {
      name: partial.id,
      rev: 1,
      sharing: false,
      createdAt: 1000,
      updatedAt: 1000,
      lastOpenedAt: 1000,
      state: { v: 1, multi: null, prefs: null, indicators: null },
      ...partial,
    };
    this.layouts.set(layout.id, layout);
    return layout;
  }

  private meta(layout: MockLayout) {
    const { state: _state, ...meta } = layout;
    return meta;
  }

  fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const path = String(url);
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body =
      typeof init?.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : null;
    this.calls.push({ method, path, body, headers });
    const respond = (status: number, payload: unknown): Response =>
      ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => payload,
      }) as Response;

    if (path === "/api/layouts" && method === "GET") {
      if (this.listStatus !== 200) {
        return respond(this.listStatus, { error: "not found" });
      }
      return respond(200, {
        layouts: [...this.layouts.values()].map((l) => this.meta(l)),
        limit: this.limit,
        used: this.layouts.size,
        tier: this.tier,
      });
    }
    if (path === "/api/layouts" && method === "POST") {
      if (this.layouts.size >= this.limit) {
        return respond(403, {
          error: "layout limit",
          code: "LAYOUT_LIMIT",
          limit: this.limit,
          used: this.layouts.size,
          tier: this.tier,
        });
      }
      const from =
        typeof body?.fromId === "string" ? this.layouts.get(body.fromId) : undefined;
      if (typeof body?.fromId === "string" && !from) {
        return respond(404, { error: "not found" });
      }
      this.seq += 1;
      const id = `layout${String(this.seq).padStart(4, "0")}`;
      const layout: MockLayout = {
        id,
        name:
          typeof body?.name === "string" ? body.name : `${from?.name ?? "My layout"} copy`,
        rev: 1,
        sharing: false,
        createdAt: 2000,
        updatedAt: 2000,
        lastOpenedAt: 2000,
        state: (body?.state as MockLayout["state"]) ??
          from?.state ?? { v: 1, multi: null, prefs: null, indicators: null },
      };
      this.layouts.set(id, layout);
      return respond(201, { layout });
    }
    const match = /^\/api\/layouts\/([^/]+)$/.exec(path);
    if (match) {
      const layout = this.layouts.get(match[1] as string);
      if (!layout) return respond(404, { error: "not found" });
      if (method === "GET") return respond(200, { layout });
      if (method === "PUT") {
        if (Number(headers["If-Match"]) !== layout.rev) {
          return respond(409, {
            error: "rev conflict",
            code: "REV_CONFLICT",
            rev: layout.rev,
          });
        }
        layout.state = body?.state as MockLayout["state"];
        layout.rev += 1;
        layout.updatedAt = 3000;
        return respond(200, { ok: true, rev: layout.rev, updatedAt: layout.updatedAt });
      }
      if (method === "PATCH") {
        layout.name = String(body?.name ?? layout.name);
        return respond(200, { layout: this.meta(layout) });
      }
      if (method === "DELETE") {
        this.layouts.delete(layout.id);
        return respond(200, { ok: true });
      }
    }
    return respond(404, { error: "not found" });
  };
}

type Store = typeof import("../store.ts");
type UserSync = typeof import("../../sync/userSync.ts");

let hub: MockHub;
let toasts: Array<{ type: string; title: string; message: string }>;

async function load(): Promise<{
  store: Store;
  sync: UserSync;
  prefs: typeof import("../../hooks/useChartPreferences.ts");
  multi: typeof import("../../pages/trading/multiChartLayout.ts");
  route: typeof import("../../landing/route.ts");
}> {
  vi.resetModules();
  const registry = await import("../../adapter/registry.ts");
  const demo = await import("../../adapter/demo.ts");
  registry.setAdapter(demo.createDemoAdapter());
  const register = await import("../../sync/registerEntities.ts");
  register.registerAllSyncEntities();
  const toastMod = await import("../../services/toast.ts");
  toasts = [];
  toastMod.toast.subscribe((t) => toasts.push(t));
  return {
    store: await import("../store.ts"),
    sync: await import("../../sync/userSync.ts"),
    prefs: await import("../../hooks/useChartPreferences.ts"),
    multi: await import("../../pages/trading/multiChartLayout.ts"),
    route: await import("../../landing/route.ts"),
  };
}

function signIn(id = "usr_1") {
  localStorage.setItem("kandl_session_user", JSON.stringify({ id }));
  localStorage.setItem("kandl_session_token", "ks1_test");
}

beforeEach(() => {
  localStorage.clear();
  hub = new MockHub();
  vi.stubGlobal("fetch", hub.fetch);
  window.history.replaceState(null, "", "/chart");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("routing parse", () => {
  it("parses valid IDs, treats malformed as bare /chart", async () => {
    const { route } = await load();
    expect(route.parseLayoutId("/chart/aB3xY9kQ2z")).toBe("aB3xY9kQ2z");
    expect(route.parseLayoutId("/chart/aB3xY9kQ2z/")).toBe("aB3xY9kQ2z");
    expect(route.parseLayoutId("/chart")).toBeNull();
    expect(route.parseLayoutId("/chart/extra")).toBeNull();
    expect(route.parseLayoutId("/chart/aB3xY9kQ2zZ")).toBeNull(); // 11 chars
    expect(route.parseLayoutId("/chart/aB3xY9kQ2!")).toBeNull();
    expect(route.resolveRoute("/chart/aB3xY9kQ2z")).toBe("chart");
    expect(route.resolveRoute("/chart/extra")).toBe("chart");
    expect(route.resolveRoute("/chart/a/b")).toBe("landing");
    expect(route.isUnknownPath("/chart/aB3xY9kQ2z")).toBe(false);
    expect(route.isUnknownPath("/chart/a/b")).toBe(true);
  });
});

describe("migration", () => {
  it("creates layout #1 from singleton state, opens it, keeps singleton keys", async () => {
    signIn();
    const { store, multi } = await load();
    const multiBlob = multi.serializeLayout(
      multi.singleLayout({ symbol: "EURUSD", timeframe: "15m" }),
    );
    localStorage.setItem("kandl:u:usr_1:kandl_multi_layout_v1", multiBlob);
    localStorage.setItem(
      "kandl:u:usr_1:trader_prefs",
      JSON.stringify({ showGrid: "false" }),
    );
    localStorage.setItem(
      "kandl:u:usr_1:kandl_indicator_overrides_v1",
      JSON.stringify({ RSI: { params: { period: 21 } } }),
    );

    await store.initLayouts();

    const snap = store.getLayoutsSnapshot();
    expect(snap.status).toBe("ready");
    expect(snap.layouts).toHaveLength(1);
    expect(snap.layouts[0]?.name).toBe("My layout");
    expect(window.location.pathname).toBe(`/chart/${snap.currentId}`);
    const post = hub.calls.find((c) => c.method === "POST");
    const state = post?.body?.state as MockLayout["state"];
    expect(state.v).toBe(1);
    expect((state.prefs as Record<string, string>).showGrid).toBe("false");
    expect(JSON.stringify(state.multi)).toContain("EURUSD");
    expect(JSON.stringify(state.indicators)).toContain("RSI");
    // Rollback copy untouched.
    expect(localStorage.getItem("kandl:u:usr_1:trader_prefs")).toBe(
      JSON.stringify({ showGrid: "false" }),
    );
  });

  it("edits autosave to the layout (PUT If-Match), never dual-write singleton", async () => {
    vi.useFakeTimers();
    signIn();
    hub.seed({ id: "aaaaaaaaaa", name: "A", rev: 3 });
    const { store, prefs } = await load();
    await store.initLayouts();
    expect(store.getCurrentLayoutId()).toBe("aaaaaaaaaa");

    prefs.updateChartPreferences({ showGrid: false });
    await vi.advanceTimersByTimeAsync(800);

    const put = hub.calls.find((c) => c.method === "PUT");
    expect(put?.path).toBe("/api/layouts/aaaaaaaaaa");
    expect(put?.headers["If-Match"]).toBe("3");
    const state = put?.body?.state as MockLayout["state"];
    expect((state.prefs as Record<string, string>).showGrid).toBe("false");
    // Layout-scoped cache written; singleton scoped key untouched.
    expect(
      localStorage.getItem("kandl:u:usr_1:layout:aaaaaaaaaa:trader_prefs"),
    ).toContain("showGrid");
    expect(localStorage.getItem("kandl:u:usr_1:trader_prefs")).toBeNull();
    // No singleton upload to demo storage.
    expect(localStorage.getItem("prefs:chart")).toBeNull();
  });
});

describe("open / switch", () => {
  it("bare /chart opens last-opened and replaceStates, preserving query", async () => {
    signIn();
    hub.seed({ id: "aaaaaaaaaa", name: "Old", lastOpenedAt: 5000 });
    hub.seed({ id: "bbbbbbbbbb", name: "Recent", lastOpenedAt: 9000 });
    window.history.replaceState(null, "", "/chart?auth=signup");
    const { store } = await load();
    await store.initLayouts();
    expect(store.getCurrentLayoutId()).toBe("bbbbbbbbbb");
    expect(window.location.pathname).toBe("/chart/bbbbbbbbbb");
    expect(window.location.search).toBe("?auth=signup");
  });

  it("unknown URL id falls back to last-opened with toast + corrected URL", async () => {
    signIn();
    hub.seed({ id: "aaaaaaaaaa", name: "Mine", lastOpenedAt: 5000 });
    window.history.replaceState(null, "", "/chart/zzzzzzzzzz");
    const { store } = await load();
    await store.initLayouts();
    expect(store.getCurrentLayoutId()).toBe("aaaaaaaaaa");
    expect(window.location.pathname).toBe("/chart/aaaaaaaaaa");
    expect(toasts.some((t) => t.title === "Layout not found")).toBe(true);
  });

  it("switch applies sections, pushStates, caches stay per-layout; popstate switches back", async () => {
    signIn();
    hub.seed({
      id: "aaaaaaaaaa",
      name: "A",
      lastOpenedAt: 9000,
      state: { v: 1, multi: null, prefs: { showGrid: "true" }, indicators: null },
    });
    hub.seed({
      id: "bbbbbbbbbb",
      name: "B",
      lastOpenedAt: 1000,
      state: { v: 1, multi: null, prefs: { showGrid: "false" }, indicators: null },
    });
    const { store, prefs } = await load();
    await store.initLayouts();
    expect(prefs.getChartPreferencesFromStorage().showGrid).toBe(true);

    await store.switchLayout("bbbbbbbbbb");
    expect(window.location.pathname).toBe("/chart/bbbbbbbbbb");
    expect(prefs.getChartPreferencesFromStorage().showGrid).toBe(false);
    expect(
      localStorage.getItem("kandl:u:usr_1:layout:aaaaaaaaaa:trader_prefs"),
    ).toContain('"true"');
    expect(
      localStorage.getItem("kandl:u:usr_1:layout:bbbbbbbbbb:trader_prefs"),
    ).toContain('"false"');

    // Back button: URL already at A, popstate switches without reload.
    window.history.replaceState(null, "", "/chart/aaaaaaaaaa");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await vi.waitFor(() => expect(store.getCurrentLayoutId()).toBe("aaaaaaaaaa"));
    expect(prefs.getChartPreferencesFromStorage().showGrid).toBe(true);
  });
});

describe("create / duplicate / delete / rename / copy", () => {
  it("limit error surfaces on create and duplicate", async () => {
    signIn();
    hub.limit = 2;
    hub.seed({ id: "aaaaaaaaaa", lastOpenedAt: 9000 });
    hub.seed({ id: "bbbbbbbbbb", lastOpenedAt: 1000 });
    const { store } = await load();
    await store.initLayouts();
    const created = await store.createLayout("Third");
    expect(created.ok).toBe(false);
    expect(created.error).toContain("2 layouts");
    const dup = await store.duplicateLayout("aaaaaaaaaa");
    expect(dup.ok).toBe(false);
    expect(store.getLayoutsSnapshot().layouts).toHaveLength(2);
  });

  it("create opens the new layout; rename and copyLink work", async () => {
    signIn();
    hub.limit = 5;
    hub.seed({ id: "aaaaaaaaaa", name: "A", lastOpenedAt: 9000 });
    const { store } = await load();
    await store.initLayouts();
    const res = await store.createLayout("Teaching");
    expect(res.ok).toBe(true);
    const snap = store.getLayoutsSnapshot();
    expect(snap.layouts).toHaveLength(2);
    expect(snap.layouts.find((l) => l.id === snap.currentId)?.name).toBe("Teaching");
    expect(window.location.pathname).toBe(`/chart/${snap.currentId}`);

    await store.renameLayout("aaaaaaaaaa", "London");
    expect(
      store.getLayoutsSnapshot().layouts.find((l) => l.id === "aaaaaaaaaa")?.name,
    ).toBe("London");

    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    await store.copyLink("aaaaaaaaaa");
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/chart/aaaaaaaaaa`,
    );
  });

  it("deleting the open layout opens the remaining one; deleting the last recreates a default", async () => {
    signIn();
    hub.seed({ id: "aaaaaaaaaa", name: "A", lastOpenedAt: 9000 });
    hub.seed({ id: "bbbbbbbbbb", name: "B", lastOpenedAt: 1000 });
    const { store } = await load();
    await store.initLayouts();
    expect(store.getCurrentLayoutId()).toBe("aaaaaaaaaa");

    await store.deleteLayout("aaaaaaaaaa");
    expect(store.getCurrentLayoutId()).toBe("bbbbbbbbbb");
    expect(window.location.pathname).toBe("/chart/bbbbbbbbbb");

    await store.deleteLayout("bbbbbbbbbb");
    const snap = store.getLayoutsSnapshot();
    expect(snap.status).toBe("ready");
    expect(snap.layouts).toHaveLength(1);
    expect(snap.layouts[0]?.name).toBe("My layout");
    expect(window.location.pathname).toBe(`/chart/${snap.currentId}`);
  });
});

describe("fallback / anon", () => {
  it("list 404 -> fallback, bare /chart, singleton sync still uploads", async () => {
    vi.useFakeTimers();
    signIn();
    hub.listStatus = 404;
    window.history.replaceState(null, "", "/chart/aaaaaaaaaa");
    const { store, prefs } = await load();
    await store.initLayouts();
    expect(store.getLayoutsSnapshot().status).toBe("fallback");
    expect(store.getCurrentLayoutId()).toBeNull();
    expect(window.location.pathname).toBe("/chart");

    prefs.updateChartPreferences({ showGrid: false });
    await vi.advanceTimersByTimeAsync(800);
    // Singleton entity upload via adapter storage (demo = localStorage).
    expect(localStorage.getItem("prefs:chart")).toContain("showGrid");
    expect(hub.calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("anonymous -> anon status, no hub call, bare /chart", async () => {
    window.history.replaceState(null, "", "/chart/aaaaaaaaaa");
    const { store } = await load();
    await store.initLayouts();
    expect(store.getLayoutsSnapshot().status).toBe("anon");
    expect(hub.calls).toHaveLength(0);
    expect(window.location.pathname).toBe("/chart");
  });
});

describe("conflicts", () => {
  it("409 refetches and re-applies the server copy with a toast", async () => {
    vi.useFakeTimers();
    signIn();
    hub.seed({
      id: "aaaaaaaaaa",
      rev: 1,
      state: { v: 1, multi: null, prefs: { showGrid: "true" }, indicators: null },
    });
    const { store, prefs } = await load();
    await store.initLayouts();

    // Another tab saves first: rev moves, prefs flip server-side.
    const server = hub.layouts.get("aaaaaaaaaa") as MockLayout;
    server.rev = 2;
    server.state = { v: 1, multi: null, prefs: { showGrid: "false" }, indicators: null };

    prefs.updateChartPreferences({ showGrid: true });
    await vi.advanceTimersByTimeAsync(800);

    expect(prefs.getChartPreferencesFromStorage().showGrid).toBe(false);
    expect(toasts.some((t) => t.title === "Layout updated in another tab")).toBe(true);
    // Next edit saves against the fresh rev.
    prefs.updateChartPreferences({ showGrid: true });
    await vi.advanceTimersByTimeAsync(800);
    const puts = hub.calls.filter((c) => c.method === "PUT");
    expect(puts[puts.length - 1]?.headers["If-Match"]).toBe("2");
  });

  it("PUT 404 (deleted elsewhere) falls back to remaining layout with toast", async () => {
    vi.useFakeTimers();
    signIn();
    hub.seed({ id: "aaaaaaaaaa", name: "A", lastOpenedAt: 9000 });
    hub.seed({ id: "bbbbbbbbbb", name: "B", lastOpenedAt: 1000 });
    const { store, prefs } = await load();
    await store.initLayouts();
    expect(store.getCurrentLayoutId()).toBe("aaaaaaaaaa");

    hub.layouts.delete("aaaaaaaaaa"); // deleted in another tab
    prefs.updateChartPreferences({ showGrid: false });
    await vi.advanceTimersByTimeAsync(800);

    expect(store.getCurrentLayoutId()).toBe("bbbbbbbbbb");
    expect(window.location.pathname).toBe("/chart/bbbbbbbbbb");
    expect(toasts.some((t) => t.title === "Layout deleted")).toBe(true);
  });
});

describe("cache scoping", () => {
  it("section caches are per user+layout and logout wipe covers them", async () => {
    signIn("usr_1");
    const { sync } = await load();
    sync.setLayoutSyncScope("aaaaaaaaaa", () => {});
    sync.writeSectionScoped("trader_prefs", "A");
    expect(sync.readSectionScoped("trader_prefs")).toBe("A");
    expect(localStorage.getItem("kandl:u:usr_1:layout:aaaaaaaaaa:trader_prefs")).toBe("A");

    sync.setLayoutSyncScope("bbbbbbbbbb", () => {});
    expect(sync.readSectionScoped("trader_prefs")).toBeNull();
    sync.writeSectionScoped("trader_prefs", "B");

    // Account switch: previous registration must not capture reads.
    signIn("usr_2");
    expect(sync.activeLayoutScopeId()).toBeNull();
    expect(sync.readSectionScoped("trader_prefs")).toBeNull();

    // Logout wipe prefix covers layout caches.
    sync.wipeScopedCache("usr_1");
    expect(localStorage.getItem("kandl:u:usr_1:layout:aaaaaaaaaa:trader_prefs")).toBeNull();
    expect(localStorage.getItem("kandl:u:usr_1:layout:bbbbbbbbbb:trader_prefs")).toBeNull();
  });
});
