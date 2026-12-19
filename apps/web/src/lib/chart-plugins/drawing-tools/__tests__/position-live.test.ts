import { describe, expect, it } from "vitest";
import {
  createPositionLiveEvaluator,
  effectivePositionLevels,
  evaluatePosition,
  formatR,
  mergeLiveCandle,
  type PositionCandle,
} from "../position-live";

// Long: entry 100, SL 95 (risk 5), TP 110 (RR 2). Short mirrors it.
const long = { side: "long" as const, price: 100, stopPrice: 95, targetPrice: 110, time: 1000 };
const short = { side: "short" as const, price: 100, stopPrice: 105, targetPrice: 90, time: 1000 };

const bar = (
  time: number,
  open: number,
  high: number,
  low: number,
  close: number,
): PositionCandle => ({ time, open, high, low, close });

describe("position live state machine", () => {
  it("long TP-first: wick touch completes at TP with realized RR", () => {
    const s = evaluatePosition(long, [
      bar(1000, 100, 103, 99, 102),
      bar(1060, 102, 111, 101, 108), // TP wick
      bar(1120, 108, 109, 90, 92), // later SL plunge must not count
    ])!;
    expect(s.status).toBe("tp-hit");
    expect(s.hit).toEqual({ kind: "tp", time: 1060, price: 110, gap: false });
    expect(s.rMultiple).toBeCloseTo(2);
    expect(s.currentPrice).toBe(110);
    expect(s.barsEvaluated).toBe(2);
    // MAE from the pre-hit bar only (low 99 = -0.2R); hit bar's low excluded.
    expect(s.maeR).toBeCloseTo(-0.2);
    expect(s.mfeR).toBeCloseTo(2);
  });

  it("long SL-first completes at -1R", () => {
    const s = evaluatePosition(long, [
      bar(1000, 100, 104, 98, 103),
      bar(1060, 103, 104, 94.5, 96),
      bar(1120, 96, 120, 96, 118),
    ])!;
    expect(s.status).toBe("sl-hit");
    expect(s.hit?.kind).toBe("sl");
    expect(s.rMultiple).toBeCloseTo(-1);
    expect(s.mfeR).toBeCloseTo(0.8);
  });

  it("short TP-first and SL-first mirror the long rules", () => {
    const tp = evaluatePosition(short, [bar(1000, 100, 101, 89, 92)])!;
    expect(tp.status).toBe("tp-hit");
    expect(tp.rMultiple).toBeCloseTo(2);
    const sl = evaluatePosition(short, [bar(1000, 100, 106, 99, 104)])!;
    expect(sl.status).toBe("sl-hit");
    expect(sl.rMultiple).toBeCloseTo(-1);
  });

  it("same candle touching both TP and SL is ambiguous, never a faked winner", () => {
    const s = evaluatePosition(long, [
      bar(1000, 100, 102, 99, 101),
      bar(1060, 101, 112, 93, 105), // both wicks, open between levels
    ])!;
    expect(s.status).toBe("ambiguous");
    expect(s.hit).toBeNull();
    expect(s.ambiguousTime).toBe(1060);
    expect(s.rMultiple).toBeNull();
    expect(s.mfeR).toBeCloseTo(2.4);
    expect(s.maeR).toBeCloseTo(-1.4);
  });

  it("gap-through TP counts as hit at the gap open, beating the opposite wick", () => {
    const s = evaluatePosition(long, [
      bar(1000, 100, 102, 99, 101),
      bar(1060, 112, 113, 90, 95), // opens beyond TP, then crashes through SL
    ])!;
    expect(s.status).toBe("tp-hit");
    expect(s.hit).toEqual({ kind: "tp", time: 1060, price: 112, gap: true });
    expect(s.rMultiple).toBeCloseTo(2.4);
  });

  it("gap-through SL realizes worse than -1R at the gap open", () => {
    const s = evaluatePosition(long, [bar(1000, 100, 101, 99, 100), bar(1060, 92, 93, 91, 92)])!;
    expect(s.status).toBe("sl-hit");
    expect(s.hit?.gap).toBe(true);
    expect(s.rMultiple).toBeCloseTo(-1.6);
  });

  it("open position reports unrealized R, %, zone fraction, MFE/MAE from live tick", () => {
    const s = evaluatePosition(
      long,
      [bar(1000, 100, 104, 97.5, 103), bar(1060, 103, 105, 102, 104)],
      { livePrice: 106, liveTime: 1100 },
    )!;
    expect(s.status).toBe("open");
    expect(s.inProfit).toBe(true);
    expect(s.rMultiple).toBeCloseTo(1.2);
    expect(s.pct).toBeCloseTo(6);
    expect(s.zoneFraction).toBeCloseTo(0.6);
    expect(s.mfeR).toBeCloseTo(1.2);
    expect(s.maeR).toBeCloseTo(-0.5);
  });

  it("live tick crossing TP/SL completes the position at the tick", () => {
    const candles = [bar(1000, 100, 103, 99, 102)];
    const tp = evaluatePosition(long, candles, { livePrice: 110.5, liveTime: 1030 })!;
    expect(tp.status).toBe("tp-hit");
    expect(tp.hit).toEqual({ kind: "tp", time: 1030, price: 110.5, gap: false });
    const sl = evaluatePosition(short, candles, { livePrice: 105, liveTime: 1030 })!;
    expect(sl.status).toBe("sl-hit");
  });

  it("future entry stays pending; pre-entry candles are ignored", () => {
    const future = { ...long, time: 5000 };
    const s = evaluatePosition(
      future,
      [bar(1000, 100, 120, 80, 110), bar(1060, 110, 115, 90, 112)],
      { livePrice: 112, liveTime: 1120 },
    )!;
    expect(s.status).toBe("pending");
    expect(s.rMultiple).toBeNull();
    expect(s.currentPrice).toBeNull();
    expect(s.barsEvaluated).toBe(0);
  });

  it("mid-candle entry anchor skips the containing candle's wicks", () => {
    const mid = { ...long, time: 1030 }; // inside the 1000 bar
    const s = evaluatePosition(mid, [
      bar(1000, 100, 115, 85, 101), // both levels, but may predate entry
      bar(1060, 101, 104, 100, 103),
    ])!;
    expect(s.status).toBe("open");
    expect(s.barsEvaluated).toBe(1);
    expect(s.rMultiple).toBeCloseTo(0.6);
  });

  it("entry placed seconds ago (no candle yet) is driven by the tick alone", () => {
    const s = evaluatePosition(
      { ...long, time: 1090 },
      [bar(1000, 100, 103, 99, 102)],
      { livePrice: 102.5, liveTime: 1100 },
    )!;
    expect(s.status).toBe("open");
    expect(s.rMultiple).toBeCloseTo(0.5);
  });

  it("replay cutoff: candles and ticks past the cursor never evaluate", () => {
    const candles = [
      bar(1000, 100, 103, 99, 102),
      bar(1060, 102, 104, 101, 103),
      bar(1120, 103, 115, 102, 114), // TP after the cursor
    ];
    const s = evaluatePosition(long, candles, {
      cutoffTime: 1060,
      livePrice: 114,
      liveTime: 1120,
    })!;
    expect(s.status).toBe("open");
    expect(s.currentPrice).toBe(103);
    expect(s.rMultiple).toBeCloseTo(0.6);
    expect(s.barsEvaluated).toBe(2);
  });

  it("market closed: last close drives state with no tick", () => {
    const s = evaluatePosition(long, [
      bar(1000, 100, 102, 99, 101),
      bar(1060, 101, 103, 100, 98), // Friday close in drawdown
    ])!;
    expect(s.status).toBe("open");
    expect(s.inProfit).toBe(false);
    expect(s.rMultiple).toBeCloseTo(-0.4);
    expect(s.zoneFraction).toBeCloseTo(-0.4);
  });

  it("missing geometry returns null", () => {
    expect(evaluatePosition({ ...long, stopPrice: undefined }, [])).toBeNull();
    expect(evaluatePosition({ ...long, stopPrice: 100 }, [])).toBeNull();
  });

  it("evaluator memoizes the scan and overlays ticks without mutating geometry", () => {
    const ev = createPositionLiveEvaluator();
    const d = { id: "p1", ...long };
    const candles = [bar(1000, 100, 103, 99, 102)];
    const a = ev.evaluate(d, candles, { livePrice: 104, liveTime: 1030 })!;
    const b = ev.evaluate(d, candles, { livePrice: 97.5, liveTime: 1040 })!;
    expect(a.rMultiple).toBeCloseTo(0.8);
    expect(b.rMultiple).toBeCloseTo(-0.5);
    expect(b.mfeR).toBeCloseTo(0.6); // candle high, tick overlay per call
    expect(d).toEqual({ id: "p1", ...long });
    // Geometry edit rescans: tighter TP now hit by the same candle.
    const c = ev.evaluate({ ...d, targetPrice: 102.5 }, candles)!;
    expect(c.status).toBe("tp-hit");
  });

  it("mergeLiveCandle widens the forming bar and preserves identity when unchanged", () => {
    const candles = [bar(1000, 100, 103, 99, 102)];
    expect(mergeLiveCandle(candles, bar(1000, 100, 102, 100, 102))).toBe(candles);
    const merged = mergeLiveCandle(candles, bar(1000, 100, 105, 98, 104));
    expect(merged[0]).toEqual(bar(1000, 100, 105, 98, 104));
    expect(mergeLiveCandle(candles, bar(1060, 102, 104, 101, 103))).toHaveLength(2);
    expect(mergeLiveCandle(candles, null)).toBe(candles);
  });

  it("formatR signs R multiples", () => {
    expect(formatR(0.85)).toBe("+0.85R");
    expect(formatR(-1)).toBe("−1.00R");
    expect(formatR(0)).toBe("0.00R");
  });
});

describe("inverted-anchor legacy drawings (direction normalization)", () => {
  // Long dragged DOWN at placement: target saved below entry, stop above.
  const invLong = { side: "long" as const, price: 100, stopPrice: 110, targetPrice: 95, time: 1000 };
  // Short dragged UP: target saved above entry, stop below.
  const invShort = { side: "short" as const, price: 100, stopPrice: 90, targetPrice: 105, time: 1000 };

  it("effective levels swap identities, geometry/prices unchanged", () => {
    expect(effectivePositionLevels(invLong)).toEqual({
      side: "long", entry: 100, stop: 95, target: 110, swapped: true,
    });
    expect(effectivePositionLevels(invShort)).toEqual({
      side: "short", entry: 100, stop: 105, target: 90, swapped: true,
    });
    expect(effectivePositionLevels(long)).toEqual({
      side: "long", entry: 100, stop: 95, target: 110, swapped: false,
    });
    expect(effectivePositionLevels(short)).toEqual({
      side: "short", entry: 100, stop: 105, target: 90, swapped: false,
    });
    expect(effectivePositionLevels({ ...long, stopPrice: undefined })).toBeNull();
  });

  it("inverted long: rising to the upper level is TP hit, not SL hit", () => {
    const tp = evaluatePosition(invLong, [bar(1000, 100, 111, 99, 108)])!;
    expect(tp.status).toBe("tp-hit");
    expect(tp.hit?.price).toBe(110);
    expect(tp.rMultiple).toBeCloseTo(2);
    const sl = evaluatePosition(invLong, [bar(1000, 100, 101, 94, 96)])!;
    expect(sl.status).toBe("sl-hit");
    expect(sl.rMultiple).toBeCloseTo(-1);
  });

  it("inverted short: falling to the lower level is TP hit, not SL hit", () => {
    const tp = evaluatePosition(invShort, [bar(1000, 100, 101, 89, 92)])!;
    expect(tp.status).toBe("tp-hit");
    expect(tp.rMultiple).toBeCloseTo(2);
    const sl = evaluatePosition(invShort, [bar(1000, 100, 106, 99, 104)])!;
    expect(sl.status).toBe("sl-hit");
    expect(sl.rMultiple).toBeCloseTo(-1);
  });

  it("inverted open/pending states report direction-correct R", () => {
    const open = evaluatePosition(invLong, [bar(1000, 100, 104, 99, 105)])!;
    expect(open.status).toBe("open");
    expect(open.inProfit).toBe(true);
    expect(open.rMultiple).toBeCloseTo(1);
    expect(open.zoneFraction).toBeCloseTo(0.5);
    const openShort = evaluatePosition(invShort, [bar(1000, 100, 101, 96, 95)])!;
    expect(openShort.inProfit).toBe(true);
    expect(openShort.rMultiple).toBeCloseTo(1);
    const pending = evaluatePosition({ ...invLong, time: 5000 }, [bar(1000, 100, 120, 80, 110)])!;
    expect(pending.status).toBe("pending");
    expect(pending.target).toBe(110);
    expect(pending.stop).toBe(95);
  });

  it("live tick crossing the profit-side level completes inverted long as TP", () => {
    const s = evaluatePosition(invLong, [bar(1000, 100, 103, 99, 102)], {
      livePrice: 110.5,
      liveTime: 1030,
    })!;
    expect(s.status).toBe("tp-hit");
  });
});
