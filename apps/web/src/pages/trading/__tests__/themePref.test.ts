import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Theme preference: device copy (`theme`, first paint) + scoped cache
// + debounced account upload as hub KV `prefs:theme`; the account
// copy applies live on sign-in bootstrap.

const hub = vi.hoisted(() => ({
  store: new Map<string, string>(),
  setCalls: [] as Array<[string, string]>,
}));

vi.mock("../../../adapter/registry.ts", () => ({
  hasAdapter: () => true,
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

async function load() {
  vi.resetModules();
  const theme = await import("../themePref.ts");
  const sync = await import("../../../sync/userSync.ts");
  return { theme, sync };
}

beforeEach(() => {
  localStorage.clear();
  hub.store.clear();
  hub.setCalls.length = 0;
  document.documentElement.classList.remove("light");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("theme preference", () => {
  it("applies instantly and persists the device copy", async () => {
    const { theme } = await load();
    const events: boolean[] = [];
    const listener = (e: Event) =>
      events.push((e as CustomEvent<{ isDark: boolean }>).detail.isDark);
    window.addEventListener("kandl:theme-changed", listener);
    try {
      theme.setThemePreference("light");
      expect(document.documentElement.classList.contains("light")).toBe(true);
      expect(localStorage.getItem("theme")).toBe("light");
      expect(theme.loadTheme()).toBe("light");
      expect(events).toEqual([false]);

      theme.setThemePreference("dark");
      expect(document.documentElement.classList.contains("light")).toBe(false);
      expect(localStorage.getItem("theme")).toBe("dark");
      expect(events).toEqual([false, true]);
    } finally {
      window.removeEventListener("kandl:theme-changed", listener);
    }
  });

  it("uploads prefs:theme to the account store after the sync debounce", async () => {
    vi.useFakeTimers();
    localStorage.setItem("kandl_session_user", JSON.stringify({ id: "usr_1" }));
    const { theme, sync } = await load();
    sync.registerSyncEntity({
      serverKey: theme.THEME_SYNC_KEY,
      readLocal: theme.readThemeSyncValue,
      applyRemote: theme.applyThemeSyncValue,
    });

    theme.setThemePreference("light");
    // Scoped cache is written immediately; upload is debounced.
    expect(localStorage.getItem("kandl:u:usr_1:kandl_theme_v1")).toBe("light");
    expect(hub.setCalls).toEqual([]);
    await vi.advanceTimersByTimeAsync(900);
    expect(hub.setCalls).toEqual([["prefs:theme", "light"]]);

    theme.setThemePreference("dark");
    await vi.advanceTimersByTimeAsync(900);
    expect(hub.setCalls).toEqual([
      ["prefs:theme", "light"],
      ["prefs:theme", "dark"],
    ]);
  });

  it("anonymous theme stays local — nothing uploads", async () => {
    vi.useFakeTimers();
    const { theme, sync } = await load();
    sync.registerSyncEntity({
      serverKey: theme.THEME_SYNC_KEY,
      readLocal: theme.readThemeSyncValue,
      applyRemote: theme.applyThemeSyncValue,
    });
    theme.setThemePreference("light");
    await vi.advanceTimersByTimeAsync(2000);
    expect(hub.setCalls).toEqual([]);
    expect(localStorage.getItem("theme")).toBe("light");
  });

  it("applyRemote applies the account copy live; corrupt values are ignored", async () => {
    localStorage.setItem("kandl_session_user", JSON.stringify({ id: "usr_1" }));
    const { theme } = await load();
    theme.applyThemeSyncValue("light");
    expect(document.documentElement.classList.contains("light")).toBe(true);
    expect(localStorage.getItem("theme")).toBe("light");
    expect(localStorage.getItem("kandl:u:usr_1:kandl_theme_v1")).toBe("light");

    theme.applyThemeSyncValue("sepia");
    theme.applyThemeSyncValue("");
    expect(document.documentElement.classList.contains("light")).toBe(true);
    expect(theme.readThemeSyncValue()).toBe("light");
  });

  it("readLocal falls back to the legacy device copy for first-login upload", async () => {
    const { theme } = await load();
    expect(theme.readThemeSyncValue()).toBeNull();
    localStorage.setItem("theme", "light");
    expect(theme.readThemeSyncValue()).toBe("light");
  });
});
