import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { HubConfig } from "../config.ts";
import { InstrumentRegistry } from "../instruments.ts";
import { createHubServer } from "../server.ts";
import { AlertEngine } from "../services/alertEngine.ts";
import { BarAggregator } from "../services/barAggregator.ts";
import { FanoutBus } from "../services/fanoutBus.ts";
import { generateLayoutId, SqliteStore } from "../store/sqliteStore.ts";

function makeConfig(dataDir: string, overrides?: Partial<HubConfig>): HubConfig {
  return {
    brandName: "Kandl",
    port: 0,
    host: "127.0.0.1",
    bridgeHost: "127.0.0.1",
    bridgePort: 0,
    bridgeToken: "secret-bridge",
    feedMode: "mt5",
    candleSessionAlignment: "utc",
    ctrader: { env: "demo", clientId: "", clientSecret: "", accessToken: "", refreshToken: "" },
    simFallback: false,
    symbols: ["XAUUSD", "EURUSD"],
    binanceCryptoEnabled: false,
    cryptoSymbols: [],
    dataDir,
    webDistDir: path.join(dataDir, "dist"),
    bridgeFileDir: path.join(dataDir, "mt5-files"),
    bridgeTransport: "tcp",
    remoteHubUrl: "",
    allowedOrigins: [],
    // alice = free, bob = pro, carol = premium (via userTiers below).
    accessTokens: new Map([
      ["alice-secret", "alice"],
      ["bob-secret", "bob"],
      ["carol-secret", "carol"],
    ]),
    allowOpenAccess: false,
    fanoutCoalesceMs: 0,
    telegramBotToken: "",
    telegramBotUsername: "kandlchartsbot",
    telegramChatId: "",
    telegramCooldownSec: 60,
    telegramPollEnabled: false,
    adminUsers: new Set(["owner", "thomas"]),
    userTiers: { bob: "pro", carol: "premium" },
    ...overrides,
  };
}

const tempDirs: string[] = [];
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-layouts-"));
  tempDirs.push(d);
  return d;
}
afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function startServer(overrides?: Partial<HubConfig>) {
  const dir = tmpDir();
  const cfg = makeConfig(dir, overrides);
  const store = new SqliteStore(dir);
  const agg = new BarAggregator(store);
  const srv = createHubServer({
    config: cfg,
    registry: new InstrumentRegistry(cfg.symbols),
    store,
    aggregator: agg,
    bus: new FanoutBus({ coalesceMs: 0 }),
    alerts: new AlertEngine(store, cfg),
    bridge: {
      getStatus: () => ({ connected: true, lastTickAt: Date.now(), lastHeartbeatAt: Date.now() }),
      requestHistory: () => false,
    },
    getFeedSource: () => "exness-mt5",
  });
  await srv.start();
  const base = `http://127.0.0.1:${(srv.server.address() as net.AddressInfo).port}`;
  return {
    base,
    store,
    stop: async () => {
      await srv.stop();
      agg.close();
      store.close();
    },
  };
}

type Json = Record<string, any>;

async function req(
  base: string,
  method: string,
  pathname: string,
  opts: { user?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; json: Json }> {
  const res = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(opts.user ? { Authorization: `Bearer ${opts.user}-secret` } : {}),
      ...opts.headers,
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  return { status: res.status, json: (await res.json()) as Json };
}

const STATE = { v: 1, multi: { kind: "single" }, prefs: { tz: "UTC" }, indicators: [] };
const ID_PATTERN = /^[0-9A-Za-z]{10}$/;

describe("layout id generation", () => {
  it("mints unique 10-char base62 ids", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const id = generateLayoutId();
      expect(id).toMatch(ID_PATTERN);
      ids.add(id);
    }
    expect(ids.size).toBe(1000);
  });
});

describe("layouts API", () => {
  it("creates with defaults, gets full state, lists metadata only", async () => {
    const { base, stop } = await startServer();
    try {
      const created = await req(base, "POST", "/api/layouts", { user: "alice", body: {} });
      expect(created.status).toBe(201);
      const layout = created.json.layout;
      expect(layout.id).toMatch(ID_PATTERN);
      expect(layout).toMatchObject({ name: "My layout", rev: 1, sharing: false });
      expect(layout.state).toEqual({ v: 1, multi: null, prefs: null, indicators: null });
      expect(layout.createdAt).toBeGreaterThan(0);
      expect(layout.updatedAt).toBe(layout.createdAt);
      expect(layout.lastOpenedAt).toBe(layout.createdAt);

      const named = await req(base, "POST", "/api/layouts", {
        user: "alice",
        body: { name: "  XAU London  ", state: STATE },
      });
      expect(named.status).toBe(201);
      expect(named.json.layout.name).toBe("XAU London");
      expect(named.json.layout.state).toEqual(STATE);
      expect(named.json.layout.id).not.toBe(layout.id);

      const got = await req(base, "GET", `/api/layouts/${named.json.layout.id}`, { user: "alice" });
      expect(got.status).toBe(200);
      expect(got.json.layout.state).toEqual(STATE);
      expect(got.json.layout.rev).toBe(1);

      const list = await req(base, "GET", "/api/layouts", { user: "alice" });
      expect(list.status).toBe(200);
      expect(list.json).toMatchObject({ limit: 2, used: 2, tier: "free" });
      expect(list.json.layouts).toHaveLength(2);
      for (const meta of list.json.layouts) {
        expect(meta).not.toHaveProperty("state");
        expect(meta).not.toHaveProperty("ownerId");
        expect(meta.id).toMatch(ID_PATTERN);
      }
    } finally {
      await stop();
    }
  });

  it("accepts an empty POST body as a default layout", async () => {
    const { base, stop } = await startServer();
    try {
      const res = await fetch(`${base}/api/layouts`, {
        method: "POST",
        headers: { Authorization: "Bearer alice-secret" },
      });
      expect(res.status).toBe(201);
      const json = (await res.json()) as Json;
      expect(json.layout.name).toBe("My layout");
    } finally {
      await stop();
    }
  });

  it("enforces the free limit (2), duplicate counts, delete frees a slot", async () => {
    const { base, stop } = await startServer();
    try {
      const a = await req(base, "POST", "/api/layouts", { user: "alice", body: { name: "A" } });
      const b = await req(base, "POST", "/api/layouts", { user: "alice", body: { name: "B" } });
      expect(a.status).toBe(201);
      expect(b.status).toBe(201);

      const third = await req(base, "POST", "/api/layouts", { user: "alice", body: {} });
      expect(third.status).toBe(403);
      expect(third.json).toMatchObject({
        code: "LAYOUT_LIMIT",
        limit: 2,
        used: 2,
        tier: "free",
      });
      expect(third.json.error).toContain("Layout limit");

      const dup = await req(base, "POST", "/api/layouts", {
        user: "alice",
        body: { fromId: a.json.layout.id },
      });
      expect(dup.status).toBe(403);
      expect(dup.json.code).toBe("LAYOUT_LIMIT");

      const del = await req(base, "DELETE", `/api/layouts/${b.json.layout.id}`, { user: "alice" });
      expect(del.status).toBe(200);
      expect(del.json).toEqual({ ok: true });

      const after = await req(base, "POST", "/api/layouts", { user: "alice", body: {} });
      expect(after.status).toBe(201);
    } finally {
      await stop();
    }
  });

  it("enforces pro (5) and premium (7) limits with tier in the error", async () => {
    const { base, store, stop } = await startServer();
    try {
      for (let i = 0; i < 5; i++) {
        store.createLayout({ ownerId: "bob", name: `B${i}`, stateJson: JSON.stringify(STATE) });
      }
      const proOver = await req(base, "POST", "/api/layouts", { user: "bob", body: {} });
      expect(proOver.status).toBe(403);
      expect(proOver.json).toMatchObject({ code: "LAYOUT_LIMIT", limit: 5, used: 5, tier: "pro" });

      for (let i = 0; i < 7; i++) {
        store.createLayout({ ownerId: "carol", name: `C${i}`, stateJson: JSON.stringify(STATE) });
      }
      const list = await req(base, "GET", "/api/layouts", { user: "carol" });
      expect(list.json).toMatchObject({ limit: 7, used: 7, tier: "premium" });
      const ids = new Set(list.json.layouts.map((l: Json) => l.id));
      expect(ids.size).toBe(7);
      const premiumOver = await req(base, "POST", "/api/layouts", { user: "carol", body: {} });
      expect(premiumOver.status).toBe(403);
      expect(premiumOver.json).toMatchObject({ limit: 7, used: 7, tier: "premium" });
    } finally {
      await stop();
    }
  });

  it("duplicates state and name from fromId; explicit fields win", async () => {
    const { base, stop } = await startServer();
    try {
      const src = await req(base, "POST", "/api/layouts", {
        user: "bob",
        body: { name: "Teaching", state: STATE },
      });
      const copy = await req(base, "POST", "/api/layouts", {
        user: "bob",
        body: { fromId: src.json.layout.id },
      });
      expect(copy.status).toBe(201);
      expect(copy.json.layout.id).not.toBe(src.json.layout.id);
      expect(copy.json.layout.name).toBe("Teaching copy");
      expect(copy.json.layout.state).toEqual(STATE);
      expect(copy.json.layout.rev).toBe(1);

      const renamed = await req(base, "POST", "/api/layouts", {
        user: "bob",
        body: { fromId: src.json.layout.id, name: "Mine", state: { v: 1, multi: null } },
      });
      expect(renamed.status).toBe(201);
      expect(renamed.json.layout.name).toBe("Mine");
      expect(renamed.json.layout.state).toEqual({ v: 1, multi: null });

      const unknown = await req(base, "POST", "/api/layouts", {
        user: "bob",
        body: { fromId: "ZZZZZZZZZZ" },
      });
      expect(unknown.status).toBe(404);
      expect(unknown.json).toEqual({ error: "Layout not found" });

      const foreign = await req(base, "POST", "/api/layouts", {
        user: "alice",
        body: { fromId: src.json.layout.id },
      });
      expect(foreign.status).toBe(404);
      expect(foreign.json).toEqual(unknown.json);
    } finally {
      await stop();
    }
  });

  it("isolates owners: foreign id and made-up id are identical 404s on every verb", async () => {
    const { base, stop } = await startServer();
    try {
      const mine = await req(base, "POST", "/api/layouts", {
        user: "alice",
        body: { name: "Private", state: STATE },
      });
      const id = mine.json.layout.id;
      const verbs: Array<[string, unknown, Record<string, string>?]> = [
        ["GET", undefined],
        ["PUT", { state: STATE }, { "If-Match": "1" }],
        ["PATCH", { name: "Hijacked" }],
        ["DELETE", undefined],
      ];
      for (const [method, body, headers] of verbs) {
        const foreign = await req(base, method, `/api/layouts/${id}`, {
          user: "bob",
          body,
          headers,
        });
        const madeUp = await req(base, method, "/api/layouts/ZZZZZZZZZZ", {
          user: "bob",
          body,
          headers,
        });
        expect(foreign.status).toBe(404);
        expect(foreign.json).toEqual({ error: "Layout not found" });
        expect(madeUp.status).toBe(404);
        expect(madeUp.json).toEqual(foreign.json);
      }
      // Untouched by the foreign attempts.
      const got = await req(base, "GET", `/api/layouts/${id}`, { user: "alice" });
      expect(got.status).toBe(200);
      expect(got.json.layout.name).toBe("Private");
      expect(got.json.layout.rev).toBe(1);
    } finally {
      await stop();
    }
  });

  it("rev flow: correct If-Match increments, stale 409s with current rev, missing 400s", async () => {
    const { base, stop } = await startServer();
    try {
      const created = await req(base, "POST", "/api/layouts", {
        user: "alice",
        body: { state: STATE },
      });
      const id = created.json.layout.id;
      const next = { v: 1, multi: { kind: "split" }, prefs: null, indicators: null };

      const saved = await req(base, "PUT", `/api/layouts/${id}`, {
        user: "alice",
        body: { state: next },
        headers: { "If-Match": "1" },
      });
      expect(saved.status).toBe(200);
      expect(saved.json.ok).toBe(true);
      expect(saved.json.rev).toBe(2);
      expect(saved.json.updatedAt).toBeGreaterThanOrEqual(created.json.layout.updatedAt);

      const stale = await req(base, "PUT", `/api/layouts/${id}`, {
        user: "alice",
        body: { state: STATE },
        headers: { "If-Match": "1" },
      });
      expect(stale.status).toBe(409);
      expect(stale.json).toMatchObject({ code: "REV_CONFLICT", rev: 2 });

      const missing = await req(base, "PUT", `/api/layouts/${id}`, {
        user: "alice",
        body: { state: next },
      });
      expect(missing.status).toBe(400);

      const invalid = await req(base, "PUT", `/api/layouts/${id}`, {
        user: "alice",
        body: { state: next },
        headers: { "If-Match": "abc" },
      });
      expect(invalid.status).toBe(400);

      const quoted = await req(base, "PUT", `/api/layouts/${id}`, {
        user: "alice",
        body: { state: next },
        headers: { "If-Match": '"2"' },
      });
      expect(quoted.status).toBe(200);
      expect(quoted.json.rev).toBe(3);

      const got = await req(base, "GET", `/api/layouts/${id}`, { user: "alice" });
      expect(got.json.layout.rev).toBe(3);
      expect(got.json.layout.state).toEqual(next);
    } finally {
      await stop();
    }
  });

  it("validates state: non-object, wrong v, and >512KB all 400; exactly 512KB passes", async () => {
    const { base, stop } = await startServer();
    try {
      for (const state of ["nope", [1, 2], null, 42, { v: 2 }, { v: "1" }, {}]) {
        const res = await req(base, "POST", "/api/layouts", { user: "bob", body: { state } });
        expect(res.status).toBe(400);
      }
      const tooBig = await req(base, "POST", "/api/layouts", {
        user: "bob",
        body: { state: { v: 1, blob: "x".repeat(530_000) } },
      });
      expect(tooBig.status).toBe(400);
      expect(tooBig.json.error).toContain("512 KB");

      const overhead = JSON.stringify({ v: 1, blob: "" }).length;
      const exact = await req(base, "POST", "/api/layouts", {
        user: "bob",
        body: { state: { v: 1, blob: "x".repeat(512 * 1024 - overhead) } },
      });
      expect(exact.status).toBe(201);

      const id = exact.json.layout.id;
      const badPut = await req(base, "PUT", `/api/layouts/${id}`, {
        user: "bob",
        body: { state: { v: 2 } },
        headers: { "If-Match": "1" },
      });
      expect(badPut.status).toBe(400);
    } finally {
      await stop();
    }
  });

  it("validates rename: trims, rejects empty and >80 chars, allows 80", async () => {
    const { base, stop } = await startServer();
    try {
      const created = await req(base, "POST", "/api/layouts", { user: "alice", body: {} });
      const id = created.json.layout.id;

      const renamed = await req(base, "PATCH", `/api/layouts/${id}`, {
        user: "alice",
        body: { name: "  NY session  " },
      });
      expect(renamed.status).toBe(200);
      expect(renamed.json.layout.name).toBe("NY session");
      expect(renamed.json.layout).not.toHaveProperty("state");

      for (const name of ["", "   ", "x".repeat(81), 42, undefined]) {
        const res = await req(base, "PATCH", `/api/layouts/${id}`, {
          user: "alice",
          body: { name },
        });
        expect(res.status).toBe(400);
      }
      const eighty = await req(base, "PATCH", `/api/layouts/${id}`, {
        user: "alice",
        body: { name: "y".repeat(80) },
      });
      expect(eighty.status).toBe(200);
      expect(eighty.json.layout.name).toHaveLength(80);

      const badCreate = await req(base, "POST", "/api/layouts", {
        user: "alice",
        body: { name: "  " },
      });
      expect(badCreate.status).toBe(400);
    } finally {
      await stop();
    }
  });

  it("requires auth on every layout route (401, same shape as storage)", async () => {
    const { base, stop } = await startServer();
    try {
      const attempts: Array<[string, string, unknown?]> = [
        ["GET", "/api/layouts"],
        ["POST", "/api/layouts", {}],
        ["GET", "/api/layouts/AbC123xYz9"],
        ["PUT", "/api/layouts/AbC123xYz9", { state: STATE }],
        ["PATCH", "/api/layouts/AbC123xYz9", { name: "x" }],
        ["DELETE", "/api/layouts/AbC123xYz9"],
      ];
      for (const [method, pathname, body] of attempts) {
        const res = await req(base, method, pathname, { body });
        expect(res.status).toBe(401);
        expect(res.json).toEqual({ error: "Sign up required", code: "AUTH_REQUIRED" });
      }
      const badToken = await fetch(`${base}/api/layouts`, {
        headers: { Authorization: "Bearer not-a-real-token" },
      });
      expect(badToken.status).toBe(401);
    } finally {
      await stop();
    }
  });

  it("GET stamps last_opened_at without touching updated_at", async () => {
    const { base, store, stop } = await startServer();
    try {
      const created = await req(base, "POST", "/api/layouts", { user: "alice", body: {} });
      const id = created.json.layout.id;
      // Backdate the open stamp so the GET stamp is unambiguous.
      store.touchLayoutOpened(id, "alice", 1_000);

      const got = await req(base, "GET", `/api/layouts/${id}`, { user: "alice" });
      expect(got.status).toBe(200);
      expect(got.json.layout.lastOpenedAt).toBeGreaterThan(1_000);
      expect(got.json.layout.updatedAt).toBe(created.json.layout.updatedAt);

      const list = await req(base, "GET", "/api/layouts", { user: "alice" });
      expect(list.json.layouts[0].lastOpenedAt).toBe(got.json.layout.lastOpenedAt);
      expect(list.json.layouts[0].updatedAt).toBe(created.json.layout.updatedAt);
    } finally {
      await stop();
    }
  });

  it("allows deleting the last layout; it then 404s", async () => {
    const { base, stop } = await startServer();
    try {
      const created = await req(base, "POST", "/api/layouts", { user: "alice", body: {} });
      const id = created.json.layout.id;
      const del = await req(base, "DELETE", `/api/layouts/${id}`, { user: "alice" });
      expect(del.status).toBe(200);
      const list = await req(base, "GET", "/api/layouts", { user: "alice" });
      expect(list.json).toMatchObject({ used: 0, layouts: [] });
      const got = await req(base, "GET", `/api/layouts/${id}`, { user: "alice" });
      expect(got.status).toBe(404);
    } finally {
      await stop();
    }
  });

  it("plan payload carries maxTemplates + maxLayouts and the legacy alias", async () => {
    const { base, stop } = await startServer();
    try {
      const free = await req(base, "GET", "/api/plan", { user: "alice" });
      expect(free.status).toBe(200);
      expect(free.json.limits).toMatchObject({
        maxTemplates: 2,
        maxLayouts: 2,
        maxLayoutSyncs: 2,
      });
      const pro = await req(base, "GET", "/api/plan", { user: "bob" });
      expect(pro.json.limits).toMatchObject({
        maxTemplates: 5,
        maxLayouts: 5,
        maxLayoutSyncs: 5,
      });
    } finally {
      await stop();
    }
  });
});
