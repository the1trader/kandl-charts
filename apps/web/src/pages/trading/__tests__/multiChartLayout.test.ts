import { describe, expect, it } from "vitest";
import {
  activePane,
  cycleActivePane,
  DEFAULT_LAYOUT_SYNC,
  shouldPropagateCrosshair,
  shouldPropagateRange,
  parseLayout,
  serializeLayout,
  singleLayout,
  timeframeLadder,
  withActivePane,
  withLayoutKind,
  withPaneSymbol,
  withPaneTimeframe,
  withSyncPref,
} from "../multiChartLayout.ts";

const seed = { symbol: "XAUUSD", timeframe: "15m" as const };

describe("timeframeLadder", () => {
  it("steps up from the seed: 15m -> 1h -> 4h -> 1d", () => {
    expect(timeframeLadder("15m", 4)).toEqual(["15m", "1h", "4h", "1d"]);
  });
  it("wraps downward near the top", () => {
    expect(timeframeLadder("1d", 4)).toEqual(["1d", "1w", "4h", "1h"]);
  });
});

describe("withLayoutKind", () => {
  it("splitting copies active symbol with ladder timeframes", () => {
    const layout = withLayoutKind(singleLayout(seed), "four-grid");
    expect(layout.panes).toHaveLength(4);
    expect(layout.panes.map((p) => p.symbol)).toEqual([
      "XAUUSD",
      "XAUUSD",
      "XAUUSD",
      "XAUUSD",
    ]);
    expect(layout.panes.map((p) => p.timeframe)).toEqual(["15m", "1h", "4h", "1d"]);
  });

  it("preserves existing panes by index when growing and shrinking", () => {
    let layout = withLayoutKind(singleLayout(seed), "two-cols");
    layout = withSyncPref(layout, "symbol", false);
    layout = withPaneSymbol(layout, layout.panes[1]!.id, "EURUSD");
    layout = withPaneTimeframe(layout, layout.panes[1]!.id, "4h");
    layout = withLayoutKind(layout, "four-grid");
    expect(layout.panes[1]).toMatchObject({ symbol: "EURUSD", timeframe: "4h" });
    layout = withLayoutKind(layout, "two-rows");
    expect(layout.panes).toHaveLength(2);
    expect(layout.panes[1]).toMatchObject({ symbol: "EURUSD", timeframe: "4h" });
    layout = withLayoutKind(layout, "single");
    expect(layout.panes).toHaveLength(1);
    expect(layout.activePaneId).toBe(layout.panes[0]!.id);
  });

  it("keeps the active pane when it survives a shrink, else pane 1", () => {
    let layout = withLayoutKind(singleLayout(seed), "four-grid");
    layout = withActivePane(layout, layout.panes[3]!.id);
    layout = withLayoutKind(layout, "two-cols");
    expect(layout.activePaneId).toBe(layout.panes[0]!.id);
  });
});

describe("sync propagation", () => {
  it("symbol sync on (default): every pane follows, timeframes stay", () => {
    let layout = withLayoutKind(singleLayout(seed), "three-cols");
    layout = withPaneSymbol(layout, layout.activePaneId, "GBPUSD");
    expect(layout.panes.map((p) => p.symbol)).toEqual(["GBPUSD", "GBPUSD", "GBPUSD"]);
    expect(layout.panes.map((p) => p.timeframe)).toEqual(["15m", "1h", "4h"]);
  });

  it("symbol sync off: only the changed pane moves", () => {
    let layout = withLayoutKind(singleLayout(seed), "two-cols");
    layout = withSyncPref(layout, "symbol", false);
    layout = withPaneSymbol(layout, layout.panes[1]!.id, "EURUSD");
    expect(layout.panes.map((p) => p.symbol)).toEqual(["XAUUSD", "EURUSD"]);
  });

  it("interval sync off (default): timeframe change is pane-local", () => {
    let layout = withLayoutKind(singleLayout(seed), "two-cols");
    layout = withPaneTimeframe(layout, layout.activePaneId, "5m");
    expect(layout.panes.map((p) => p.timeframe)).toEqual(["5m", "1h"]);
  });

  it("interval sync on: every pane follows", () => {
    let layout = withLayoutKind(singleLayout(seed), "three-cols");
    layout = withSyncPref(layout, "interval", true);
    // Enabling aligns to active immediately.
    expect(layout.panes.map((p) => p.timeframe)).toEqual(["15m", "15m", "15m"]);
    layout = withPaneTimeframe(layout, layout.panes[2]!.id, "1d");
    expect(layout.panes.map((p) => p.timeframe)).toEqual(["1d", "1d", "1d"]);
  });

  it("enabling symbol sync aligns all panes to the active symbol", () => {
    let layout = withLayoutKind(singleLayout(seed), "two-cols");
    layout = withSyncPref(layout, "symbol", false);
    layout = withPaneSymbol(layout, layout.panes[1]!.id, "EURUSD");
    layout = withActivePane(layout, layout.panes[1]!.id);
    layout = withSyncPref(layout, "symbol", true);
    expect(layout.panes.map((p) => p.symbol)).toEqual(["EURUSD", "EURUSD"]);
  });
});

describe("scroll & zoom (time) sync", () => {
  it("defaults OFF for new layouts", () => {
    expect(DEFAULT_LAYOUT_SYNC.time).toBe(false);
    expect(singleLayout(seed).sync.time).toBe(false);
  });

  it("off: pan/zoom on one pane never propagates range to another", () => {
    const layout = withLayoutKind(singleLayout(seed), "two-cols");
    const [a, b] = layout.panes;
    expect(shouldPropagateRange(layout.sync, a!.id, b!.id)).toBe(false);
    expect(shouldPropagateRange(layout.sync, b!.id, a!.id)).toBe(false);
  });

  it("on: range propagates to other panes, never back to the source", () => {
    let layout = withLayoutKind(singleLayout(seed), "two-cols");
    layout = withSyncPref(layout, "time", true);
    const [a, b] = layout.panes;
    expect(shouldPropagateRange(layout.sync, a!.id, b!.id)).toBe(true);
    expect(shouldPropagateRange(layout.sync, a!.id, a!.id)).toBe(false);
  });

  it("crosshair on + scroll&zoom off: cursor syncs, range does not", () => {
    const layout = withLayoutKind(singleLayout(seed), "two-cols");
    const [a, b] = layout.panes;
    expect(layout.sync.crosshair).toBe(true);
    expect(shouldPropagateCrosshair(layout.sync, a!.id, b!.id)).toBe(true);
    expect(shouldPropagateRange(layout.sync, a!.id, b!.id)).toBe(false);
    const off = withSyncPref(layout, "crosshair", false);
    expect(shouldPropagateCrosshair(off.sync, a!.id, b!.id)).toBe(false);
  });

  it("toggle persists through serialize/parse (reload / account copy)", () => {
    let layout = withLayoutKind(singleLayout(seed), "two-cols");
    layout = withSyncPref(layout, "time", true);
    expect(parseLayout(serializeLayout(layout), seed).sync.time).toBe(true);
    layout = withSyncPref(layout, "time", false);
    expect(parseLayout(serializeLayout(layout), seed).sync.time).toBe(false);
  });
});

describe("pane cycling", () => {
  it("Tab wraps forward, Shift+Tab wraps backward", () => {
    let layout = withLayoutKind(singleLayout(seed), "three-cols");
    const ids = layout.panes.map((p) => p.id);
    layout = cycleActivePane(layout, 1);
    expect(layout.activePaneId).toBe(ids[1]);
    layout = cycleActivePane(layout, 1);
    layout = cycleActivePane(layout, 1);
    expect(layout.activePaneId).toBe(ids[0]);
    layout = cycleActivePane(layout, -1);
    expect(layout.activePaneId).toBe(ids[2]);
  });
  it("single chart cycling is a no-op", () => {
    const layout = singleLayout(seed);
    expect(cycleActivePane(layout, 1)).toBe(layout);
  });
});

describe("persistence shape", () => {
  it("round-trips through serialize/parse", () => {
    let layout = withLayoutKind(singleLayout(seed), "three-main");
    layout = withSyncPref(layout, "time", true);
    layout = withActivePane(layout, layout.panes[2]!.id);
    const parsed = parseLayout(serializeLayout(layout), seed);
    expect(parsed).toEqual(layout);
  });

  it("corrupt blobs fall back to a single seeded chart", () => {
    for (const raw of [null, "", "not json", "42", '{"kind":"bogus","panes":"x"}']) {
      const layout = parseLayout(raw, seed);
      expect(layout.panes.length).toBeGreaterThanOrEqual(1);
      expect(activePane(layout).symbol).toBe("XAUUSD");
    }
  });

  it("reload-then-split: restored pane-1 never collides with the new pane", () => {
    // Pre-fix persisted blob: single pane with counter id. After reload
    // the module counter restarted, so splitting reissued pane-1 and
    // both panes shared one identity (sync-off changes hit both).
    const restored = parseLayout(
      JSON.stringify({
        kind: "single",
        panes: [{ id: "pane-1", symbol: "XAUUSD", timeframe: "15m" }],
        activePaneId: "pane-1",
        sync: { symbol: false, interval: false, crosshair: true, time: true },
      }),
      seed,
    );
    const split = withLayoutKind(restored, "two-cols");
    expect(split.panes).toHaveLength(2);
    expect(new Set(split.panes.map((p) => p.id)).size).toBe(2);
    // Sync off: timeframe/symbol changes touch only the targeted pane.
    const tfChanged = withPaneTimeframe(split, split.activePaneId, "5m");
    expect(tfChanged.panes.map((p) => p.timeframe)).toEqual(["5m", "1h"]);
    const symChanged = withPaneSymbol(split, split.panes[1]!.id, "EURUSD");
    expect(symChanged.panes.map((p) => p.symbol)).toEqual(["XAUUSD", "EURUSD"]);
    // Second pane is independently activatable.
    const activated = withActivePane(split, split.panes[1]!.id);
    expect(activated.activePaneId).toBe(split.panes[1]!.id);
    expect(activePane(activated).timeframe).toBe("1h");
  });

  it("duplicate-id blob heals to unique ids on parse", () => {
    const healed = parseLayout(
      JSON.stringify({
        kind: "two-cols",
        panes: [
          { id: "pane-1", symbol: "XAUUSD", timeframe: "15m" },
          { id: "pane-1", symbol: "XAUUSD", timeframe: "15m" },
        ],
        activePaneId: "pane-1",
        sync: { symbol: false, interval: false, crosshair: true, time: true },
      }),
      seed,
    );
    expect(new Set(healed.panes.map((p) => p.id)).size).toBe(2);
    const changed = withPaneTimeframe(healed, healed.activePaneId, "5m");
    expect(changed.panes.map((p) => p.timeframe)).toEqual(["5m", "15m"]);
  });

  it("sync-on still propagates after split from a restored layout", () => {
    const restored = parseLayout(
      JSON.stringify({
        kind: "single",
        panes: [{ id: "pane-1", symbol: "XAUUSD", timeframe: "15m" }],
        activePaneId: "pane-1",
        sync: { symbol: true, interval: true, crosshair: true, time: false },
      }),
      seed,
    );
    let split = withLayoutKind(restored, "two-cols");
    split = withPaneSymbol(split, split.activePaneId, "GBPUSD");
    expect(split.panes.map((p) => p.symbol)).toEqual(["GBPUSD", "GBPUSD"]);
    split = withPaneTimeframe(split, split.activePaneId, "4h");
    expect(split.panes.map((p) => p.timeframe)).toEqual(["4h", "4h"]);
  });

  it("invalid pane fields are repaired, pane count matches kind", () => {
    const raw = JSON.stringify({
      kind: "four-grid",
      panes: [{ id: "a", symbol: "EURUSD", timeframe: "bogus" }],
      activePaneId: "missing",
      sync: { symbol: "yes" },
    });
    const layout = parseLayout(raw, seed);
    expect(layout.panes).toHaveLength(4);
    expect(layout.panes[0]).toMatchObject({ symbol: "EURUSD", timeframe: "15m" });
    expect(layout.activePaneId).toBe(layout.panes[0]!.id);
    expect(layout.sync.symbol).toBe(true); // default, not the bogus value
    expect(new Set(layout.panes.map((p) => p.id)).size).toBe(4);
  });
});
