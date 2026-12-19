import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DrawingLine } from "../../../../pages/trading/constants";
import { DrawingToolsManager } from "../manager";
import {
  atr,
  clampHandlePrice,
  clampTargetPrice,
  defaultStopDistance,
  lastUsedRiskDistance,
  stopDistanceFromCursor,
} from "../position-placement";

// ── Pure placement geometry ────────────────────────────────────────────────

const flatCandles = (range: number, n = 30, base = 100) =>
  Array.from({ length: n }, (_, i) => ({
    time: 1_700_000_000 + i * 3600,
    open: base,
    high: base + range / 2,
    low: base - range / 2,
    close: base,
  }));

describe("default stop distance derivation", () => {
  it("uses 1× ATR(14) of loaded candles", () => {
    expect(atr(flatCandles(2))).toBe(2);
    expect(defaultStopDistance(100, flatCandles(2), null)).toBe(2);
    // XAUUSD-like: ATR $6 on a $2,650 entry stays $6 (0.23%, inside clamps).
    expect(defaultStopDistance(2650, flatCandles(6, 30, 2650), null)).toBe(6);
  });

  it("clamps ATR to [0.02%, 3%] of entry", () => {
    // Dead tape: ATR 0.001 on 100 → floor 0.02.
    expect(defaultStopDistance(100, flatCandles(0.001), null)).toBeCloseTo(0.02);
    // Weekly-scale volatility: ATR 10 on 100 → cap 3.
    expect(defaultStopDistance(100, flatCandles(10), null)).toBeCloseTo(3);
  });

  it("last-used risk distance wins over ATR, sanity-clamped", () => {
    expect(defaultStopDistance(100, flatCandles(2), 4.5)).toBe(4.5);
    expect(defaultStopDistance(100, flatCandles(2), 80)).toBeCloseTo(25); // 25% cap
    expect(defaultStopDistance(100, flatCandles(2), 0.0001)).toBeCloseTo(0.01); // 0.01% floor
  });

  it("falls back to 0.25% of entry with no candles", () => {
    expect(defaultStopDistance(200, [], null)).toBeCloseTo(0.5);
  });

  it("lastUsedRiskDistance picks the most recent position only", () => {
    const drawings = [
      { id: "a", type: "position", price: 100, stopPrice: 95, color: "#000" },
      { id: "b", type: "trendline", price: 100, color: "#000" },
      { id: "c", type: "position", price: 50, stopPrice: 53, color: "#000" },
    ] as DrawingLine[];
    expect(lastUsedRiskDistance(drawings)).toBe(3);
    expect(lastUsedRiskDistance([])).toBeNull();
  });
});

describe("cross-entry clamp (never flip, never invert)", () => {
  it("long target dragged below entry pins just above entry", () => {
    const tp = clampTargetPrice("long", 100, 90, 2);
    expect(tp).toBeGreaterThan(100);
    expect(tp).toBeCloseTo(100.02); // min distance = 1% of stop distance
  });

  it("short target dragged above entry pins just below entry", () => {
    const tp = clampTargetPrice("short", 100, 110, 2);
    expect(tp).toBeLessThan(100);
    expect(tp).toBeCloseTo(99.98);
  });

  it("profit-side targets pass through untouched", () => {
    expect(clampTargetPrice("long", 100, 106, 2)).toBe(106);
    expect(clampTargetPrice("short", 100, 94, 2)).toBe(94);
  });

  it("shift-drag stop distance clamps to the loss side", () => {
    expect(stopDistanceFromCursor("long", 100, 96)).toBe(4);
    expect(stopDistanceFromCursor("short", 100, 104)).toBe(4);
    // Cursor on the profit side → minimum distance, stop never crosses.
    expect(stopDistanceFromCursor("long", 100, 105)).toBeCloseTo(0.01);
  });

  it("handle clamps keep TP/SL on their own sides", () => {
    expect(clampHandlePrice("long", 100, "target", 90, 5)).toBeCloseTo(100.05);
    expect(clampHandlePrice("long", 100, "stop", 110, 10)).toBeCloseTo(99.9);
    expect(clampHandlePrice("short", 100, "target", 110, 5)).toBeCloseTo(99.95);
    expect(clampHandlePrice("short", 100, "stop", 90, 10)).toBeCloseTo(100.1);
  });
});

// ── Manager placement-drag simulation ──────────────────────────────────────
// Price scale: y = (150 − price) × 4 (entry 100 → y 200, TP 106 → y 176).
// Time scale: x = 100 + bars × 10. Candles: ATR 2 → default stop distance 2.

const T0 = 1_700_000_000;
const yFor = (price: number) => (150 - price) * 4;
const xForBar = (bar: number) => 100 + bar * 10;

interface Harness {
  manager: DrawingToolsManager;
  added: DrawingLine[];
  updated: DrawingLine[];
  finished: () => number;
  down: (x: number, y: number, shift?: boolean) => void;
  move: (x: number, y: number, shift?: boolean) => void;
  up: (x: number, y: number, shift?: boolean) => void;
  contextMenu: (x: number, y: number) => void;
  preview: () => DrawingLine | null;
}

function makeHarness(candles = flatCandles(2)): Harness {
  const containerHandlers = new Map<string, (e: never) => void>();
  const windowHandlers = new Map<string, (e: never) => void>();
  const container = {
    style: {} as Record<string, string>,
    addEventListener: (type: string, fn: (e: never) => void) => containerHandlers.set(type, fn),
    removeEventListener: (type: string) => containerHandlers.delete(type),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 620 }),
  };
  (globalThis as Record<string, unknown>).window = {
    addEventListener: (type: string, fn: (e: never) => void) => windowHandlers.set(type, fn),
    removeEventListener: (type: string) => windowHandlers.delete(type),
    setTimeout,
    clearTimeout,
  };
  const timeScale = {
    width: () => 800,
    height: () => 20,
    timeToCoordinate: (t: number) => xForBar((t - T0) / 3600),
    coordinateToTime: (x: number) => T0 + ((x - 100) / 10) * 3600,
    logicalToCoordinate: (l: number) => xForBar(l),
    coordinateToLogical: (x: number) => (x - 100) / 10,
  };
  const series = {
    data: () => candles,
    coordinateToPrice: (y: number) => 150 - y / 4,
    priceToCoordinate: (p: number) => yFor(p),
    priceFormatter: () => ({ format: (p: number) => p.toFixed(2) }),
    attachPrimitive: () => {},
    detachPrimitive: () => {},
  };
  const added: DrawingLine[] = [];
  const updated: DrawingLine[] = [];
  let finishedCount = 0;
  const manager = new DrawingToolsManager({
    chart: { timeScale: () => timeScale } as never,
    series: series as never,
    container: container as never,
    intervalSec: 3600,
    timeframe: "60",
    callbacks: {
      onAdd: (d) => added.push(d),
      onUpdate: (d) => updated.push(d),
      onRemove: () => {},
      onToolFinished: () => finishedCount++,
    },
  });
  const evt = (x: number, y: number, shift = false) =>
    ({
      button: 0,
      clientX: x,
      clientY: y,
      shiftKey: shift,
      metaKey: false,
      ctrlKey: false,
      preventDefault: () => {},
      stopPropagation: () => {},
    }) as never;
  return {
    manager,
    added,
    updated,
    finished: () => finishedCount,
    down: (x, y, shift) => containerHandlers.get("mousedown")!(evt(x, y, shift)),
    move: (x, y, shift) => windowHandlers.get("mousemove")!(evt(x, y, shift)),
    up: (x, y, shift) => windowHandlers.get("mouseup")!(evt(x, y, shift)),
    contextMenu: (x, y) => containerHandlers.get("contextmenu")!(evt(x, y)),
    preview: () =>
      (manager as unknown as { primitive: { _preview: DrawingLine | null } }).primitive._preview,
  };
}

describe("position placement drag (manager simulation)", () => {
  let h: Harness;
  beforeEach(() => {
    h = makeHarness();
  });
  afterEach(() => {
    h.manager.destroy();
    delete (globalThis as Record<string, unknown>).window;
  });

  it("long: SL stays fixed at entry − ATR while TP drags; release commits", () => {
    h.manager.setTool("long-position");
    h.down(xForBar(5), yFor(100)); // click entry
    const stops: Array<number | undefined> = [];
    for (const tp of [101, 103, 106, 110, 104]) {
      h.move(xForBar(15), yFor(tp));
      stops.push(h.preview()?.stopPrice);
      expect(h.preview()?.targetPrice).toBeCloseTo(tp);
      expect(h.preview()?.price).toBe(100);
    }
    // SL never followed the target (old 1:1 mirror would read 99, 97, 94…).
    expect(stops).toEqual([98, 98, 98, 98, 98]);
    h.up(xForBar(15), yFor(104));
    expect(h.added).toHaveLength(1);
    expect(h.added[0]).toMatchObject({
      type: "position",
      side: "long",
      price: 100,
      stopPrice: 98,
      targetPrice: 104,
    });
    expect(h.finished()).toBe(1);
  });

  it("short: SL stays fixed at entry + ATR while TP drags down", () => {
    h.manager.setTool("short-position");
    h.down(xForBar(5), yFor(100));
    for (const tp of [99, 97, 94, 90]) {
      h.move(xForBar(15), yFor(tp));
      expect(h.preview()?.stopPrice).toBe(102);
      expect(h.preview()?.targetPrice).toBeCloseTo(tp);
    }
    h.up(xForBar(15), yFor(90));
    expect(h.added[0]).toMatchObject({ side: "short", price: 100, stopPrice: 102, targetPrice: 90 });
  });

  it("click-move-click commits at the second click, SL still fixed", () => {
    h.manager.setTool("long-position");
    h.down(xForBar(5), yFor(100));
    h.up(xForBar(5), yFor(100)); // no drag → stays placing
    expect(h.added).toHaveLength(0);
    h.move(xForBar(20), yFor(108));
    expect(h.preview()?.stopPrice).toBe(98);
    h.down(xForBar(20), yFor(108));
    expect(h.added[0]).toMatchObject({ price: 100, stopPrice: 98, targetPrice: 108 });
  });

  it("dragging across entry clamps TP, never flips or inverts", () => {
    h.manager.setTool("long-position");
    h.down(xForBar(5), yFor(100));
    h.move(xForBar(15), yFor(92)); // well below entry
    expect(h.preview()?.side).toBe("long");
    expect(h.preview()?.targetPrice).toBeGreaterThan(100);
    expect(h.preview()?.stopPrice).toBe(98);
    h.up(xForBar(15), yFor(92));
    expect(h.added[0]!.targetPrice!).toBeGreaterThan(h.added[0]!.price);
    expect(h.added[0]!.stopPrice!).toBeLessThan(h.added[0]!.price);
  });

  it("shift-drag during placement sets SL only, TP untouched", () => {
    h.manager.setTool("long-position");
    h.down(xForBar(5), yFor(100));
    h.move(xForBar(15), yFor(106)); // TP 106, SL 98
    h.move(xForBar(15), yFor(95), true); // shift: SL → 95
    expect(h.preview()?.stopPrice).toBeCloseTo(95);
    expect(h.preview()?.targetPrice).toBeCloseTo(106);
    h.move(xForBar(15), yFor(109)); // plain drag again: TP moves, SL holds 95
    expect(h.preview()?.stopPrice).toBeCloseTo(95);
    expect(h.preview()?.targetPrice).toBeCloseTo(109);
    h.up(xForBar(15), yFor(109));
    expect(h.added[0]).toMatchObject({ price: 100, stopPrice: 95, targetPrice: 109 });
  });

  it("right-click abandons a half-placed position (nothing drops)", () => {
    h.manager.setTool("long-position");
    h.down(xForBar(5), yFor(100));
    h.move(xForBar(15), yFor(106));
    h.contextMenu(xForBar(15), yFor(106));
    expect(h.added).toHaveLength(0);
    expect(h.preview()).toBeNull();
    expect(h.finished()).toBe(1);
  });

  it("last-used risk distance from an existing position beats ATR", () => {
    h.manager.setDrawings([
      {
        id: "old",
        type: "position",
        side: "long",
        price: 90,
        stopPrice: 85.5, // risk distance 4.5, ATR would give 2
        targetPrice: 99,
        time: T0,
        time2: T0 + 36000,
        color: "#089981",
      },
    ]);
    h.manager.setTool("long-position");
    h.down(xForBar(5), yFor(100));
    h.move(xForBar(15), yFor(110));
    expect(h.preview()?.stopPrice).toBeCloseTo(95.5);
    h.up(xForBar(15), yFor(110));
    expect(h.added[0]?.stopPrice).toBeCloseTo(95.5);
  });

  it("after placement TP/SL/entry handles move independently", () => {
    // Place long 100 / SL 98 / TP 106, box bars 5→15 (mid-x = bar 10).
    h.manager.setTool("long-position");
    h.down(xForBar(5), yFor(100));
    h.move(xForBar(15), yFor(106));
    h.up(xForBar(15), yFor(106));
    const placed = h.added[0]!;
    h.manager.setDrawings([placed]);

    // Drag TP handle 106 → 112: SL and entry unchanged.
    h.down(xForBar(10), yFor(106));
    h.move(xForBar(10), yFor(112));
    h.up(xForBar(10), yFor(112));
    let last = h.updated[h.updated.length - 1]!;
    expect(last).toMatchObject({ price: 100, stopPrice: 98, targetPrice: 112 });

    // Drag SL handle 98 → 96: TP and entry unchanged.
    h.manager.setDrawings([last]);
    h.down(xForBar(10), yFor(98));
    h.move(xForBar(10), yFor(96));
    h.up(xForBar(10), yFor(96));
    last = h.updated[h.updated.length - 1]!;
    expect(last).toMatchObject({ price: 100, stopPrice: 96, targetPrice: 112 });

    // Drag entry handle 100 → 101: TP and SL unchanged.
    h.manager.setDrawings([last]);
    h.down(xForBar(10), yFor(100));
    h.move(xForBar(10), yFor(101));
    h.up(xForBar(10), yFor(101));
    last = h.updated[h.updated.length - 1]!;
    expect(last).toMatchObject({ price: 101, stopPrice: 96, targetPrice: 112 });

    // TP handle dragged across entry clamps instead of inverting.
    h.manager.setDrawings([last]);
    h.down(xForBar(10), yFor(112));
    h.move(xForBar(10), yFor(90));
    h.up(xForBar(10), yFor(90));
    last = h.updated[h.updated.length - 1]!;
    expect(last.targetPrice!).toBeGreaterThan(last.price);
    expect(last.stopPrice).toBe(96);
  });
});
