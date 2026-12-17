import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hub = vi.hoisted(() => ({
  installed: true,
  store: new Map<string, string>(),
  setCalls: [] as Array<[string, string]>,
}));

vi.mock("../../adapter/registry.ts", () => ({
  hasAdapter: () => hub.installed,
  getAdapter: () => ({
    name: "mock-hub",
    storage: {
      get: async (key: string) => hub.store.get(key) ?? null,
      set: async (key: string, value: string) => {
        hub.setCalls.push([key, value]);
        hub.store.set(key, value);
      },
      remove: async (key: string) => {
        hub.store.delete(key);
      },
    },
  }),
}));

type UserSync = typeof import("../userSync.ts");

async function load(): Promise<UserSync> {
  vi.resetModules();
  return import("../userSync.ts");
}

function signIn(id = "usr_123") {
  localStorage.setItem("kandl_session_user", JSON.stringify({ id }));
}

beforeEach(() => {
  localStorage.clear();
  hub.installed = true;
  hub.store.clear();
  hub.setCalls.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("scope resolution", () => {
  it("anon by default, owner with access token, user id when signed in", async () => {
    const sync = await load();
    expect(sync.currentSyncScope()).toBe("anon");
    localStorage.setItem("kandl_access_token", "secret");
    expect(sync.currentSyncScope()).toBe("owner");
    signIn("usr_abc");
    expect(sync.currentSyncScope()).toBe("usr_abc");
  });

  it("corrupt session user falls back instead of throwing", async () => {
    const sync = await load();
    localStorage.setItem("kandl_session_user", "{not json");
    expect(sync.currentSyncScope()).toBe("anon");
    localStorage.setItem("kandl_session_user", JSON.stringify({ id: "" }));
    expect(sync.currentSyncScope()).toBe("anon");
  });
});

describe("scoped cache", () => {
  it("namespaces keys by scope and isolates users", async () => {
    const sync = await load();
    signIn("usr_a");
    expect(sync.scopedStorageKey("prefs")).toBe("kandl:u:usr_a:prefs");
    sync.writeScoped("prefs", "A");
    signIn("usr_b");
    expect(sync.readScoped("prefs")).toBeNull();
    sync.writeScoped("prefs", "B");
    signIn("usr_a");
    expect(sync.readScoped("prefs")).toBe("A");
  });

  it("migrates a legacy unscoped value into the scoped key once", async () => {
    const sync = await load();
    signIn();
    localStorage.setItem("chart_prefs", "legacy");
    expect(sync.readScoped("chart_prefs")).toBe("legacy");
    expect(localStorage.getItem("kandl:u:usr_123:chart_prefs")).toBe("legacy");
    // Scoped value now wins over the legacy copy.
    sync.writeScoped("chart_prefs", "new");
    expect(sync.readScoped("chart_prefs")).toBe("new");
  });
});

describe("bootstrapUserSync", () => {
  it("downloads and applies the server value", async () => {
    const sync = await load();
    signIn();
    hub.store.set("prefs:chart", "remote");
    const applied: string[] = [];
    sync.registerSyncEntity({
      serverKey: "prefs:chart",
      readLocal: () => "local",
      applyRemote: (v) => applied.push(v),
    });
    await sync.bootstrapUserSync();
    expect(applied).toEqual(["remote"]);
    expect(hub.setCalls).toEqual([]);
  });

  it("uploads local value when the server has nothing (copy-on-first-login)", async () => {
    const sync = await load();
    signIn();
    sync.registerSyncEntity({
      serverKey: "watchlist:main",
      readLocal: () => "local-watchlist",
      applyRemote: () => {
        throw new Error("must not apply");
      },
    });
    await sync.bootstrapUserSync();
    expect(hub.store.get("watchlist:main")).toBe("local-watchlist");
  });

  it("anonymous bootstrap does nothing", async () => {
    const sync = await load();
    hub.store.set("prefs:chart", "remote");
    const applied: string[] = [];
    sync.registerSyncEntity({
      serverKey: "prefs:chart",
      readLocal: () => "local",
      applyRemote: (v) => applied.push(v),
    });
    await sync.bootstrapUserSync();
    expect(applied).toEqual([]);
    expect(hub.setCalls).toEqual([]);
  });
});

describe("markSyncDirty", () => {
  it("debounces 800ms then uploads the latest local value", async () => {
    vi.useFakeTimers();
    const sync = await load();
    signIn();
    let local = "v1";
    sync.registerSyncEntity({
      serverKey: "prefs:chart",
      readLocal: () => local,
      applyRemote: () => {},
    });
    sync.markSyncDirty("prefs:chart");
    await vi.advanceTimersByTimeAsync(400);
    local = "v2";
    sync.markSyncDirty("prefs:chart");
    await vi.advanceTimersByTimeAsync(799);
    expect(hub.setCalls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(hub.setCalls).toEqual([["prefs:chart", "v2"]]);
  });

  it("anonymous dirty marks never upload", async () => {
    vi.useFakeTimers();
    const sync = await load();
    sync.registerSyncEntity({
      serverKey: "prefs:chart",
      readLocal: () => "local",
      applyRemote: () => {},
    });
    sync.markSyncDirty("prefs:chart");
    await vi.advanceTimersByTimeAsync(2000);
    expect(hub.setCalls).toEqual([]);
  });
});

describe("logout wipe", () => {
  it("wipeScopedCache removes only that scope's keys", async () => {
    const sync = await load();
    localStorage.setItem("kandl:u:usr_a:prefs", "A");
    localStorage.setItem("kandl:u:usr_a:watchlist", "A");
    localStorage.setItem("kandl:u:usr_b:prefs", "B");
    localStorage.setItem("unrelated", "x");
    sync.wipeScopedCache("usr_a");
    expect(localStorage.getItem("kandl:u:usr_a:prefs")).toBeNull();
    expect(localStorage.getItem("kandl:u:usr_a:watchlist")).toBeNull();
    expect(localStorage.getItem("kandl:u:usr_b:prefs")).toBe("B");
    expect(localStorage.getItem("unrelated")).toBe("x");
  });

  it("auth change to anon wipes the previous user's cache", async () => {
    const sync = await load();
    signIn("usr_a");
    sync.writeScoped("prefs", "A");
    await sync.bootstrapUserSync(); // installs the auth listener
    localStorage.removeItem("kandl_session_user");
    window.dispatchEvent(new Event("kandl-auth-changed"));
    expect(localStorage.getItem("kandl:u:usr_a:prefs")).toBeNull();
  });
});
