import { beforeEach, describe, expect, it } from "vitest";
import {
  __resetCustomScriptsStoreForTests,
  BUILT_IN_TEMPLATES,
  computePaneMargins,
  createScriptFromTemplate,
  CUSTOM_SCRIPTS_STORAGE_KEY,
  dailyLevels,
  deleteCustomScript,
  executeCustomScript,
  getCustomScripts,
  inSession,
  MAX_BOXES,
  MAX_PLOTS,
  ONE_CLUB_SEEDED_KEY,
  parseSessionWindow,
  saveCustomScript,
  sessionRanges,
  sma,
  ema,
  rma,
  wma,
  rsi,
  atr,
  stdev,
  highest,
  lowest,
  vwap,
  crossover,
  crossunder,
  toTzParts,
  toggleCustomScript,
  updateScriptInput,
  type CandleOHLCV,
} from "../index.ts";
import { safeStorage } from "../../safe-storage.ts";

/**
 * Generate multi-day 15-minute synthetic candles starting at 2026-01-05 00:00:00 UTC
 * (winter EST = UTC-5, deterministic with zero DST ambiguity).
 */
function makeMultiDayCandles(days = 5, stepSec = 900): CandleOHLCV[] {
  const startUtc = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  const totalBars = Math.floor((days * 86400) / stepSec);
  const candles: CandleOHLCV[] = [];
  let price = 21000;

  for (let i = 0; i < totalBars; i++) {
    const time = startUtc + i * stepSec;
    // Oscillating wave + mild drift so EMAs cross and RSI swings across OB/OS.
    const wave = Math.sin(i / 6) * 45 + Math.cos(i / 17) * 30;
    const open = price;
    const close = 21000 + wave + i * 0.15;
    const high = Math.max(open, close) + 12 + (i % 5) * 3;
    const low = Math.min(open, close) - 12 - (i % 4) * 3;
    const volume = 100 + (i % 10) * 25;
    candles.push({ time, open, high, low, close, volume });
    price = close;
  }
  return candles;
}

describe("ta-helpers: pure TA math", () => {
  it("computes sma, ema, rma, wma aligned to input length", () => {
    const src = [10, 20, 30, 40, 50];

    const s = sma(src, 3);
    expect(s).toEqual([null, null, 20, 30, 40]);

    const e = ema(src, 3);
    expect(e[0]).toBeNull();
    expect(e[1]).toBeNull();
    expect(e[2]).toBeCloseTo(20, 6);
    expect(e[3]).toBeCloseTo(30, 6); // alpha = 0.5 -> 40*0.5 + 20*0.5 = 30
    expect(e[4]).toBeCloseTo(40, 6);

    const r = rma(src, 3);
    expect(r[2]).toBeCloseTo(20, 6);
    expect(r[3]).toBeCloseTo((20 * 2 + 40) / 3, 6);

    const w = wma(src, 3);
    // (30*3 + 20*2 + 10*1) / 6 = 140/6
    expect(w[2]).toBeCloseTo(140 / 6, 6);
    expect(w[4]).toBeCloseTo((50 * 3 + 40 * 2 + 30 * 1) / 6, 6);
  });

  it("computes rsi bounded in [0, 100] and handles flat series as 50", () => {
    const flat = [100, 100, 100, 100, 100, 100];
    const rFlat = rsi(flat, 3);
    expect(rFlat[3]).toBe(50);

    const up = [10, 11, 12, 13, 14, 15];
    const rUp = rsi(up, 3);
    expect(rUp[3]).toBe(100);

    const candles = makeMultiDayCandles(2);
    const rSeries = rsi(
      candles.map((c) => c.close),
      14,
    );
    expect(rSeries.length).toBe(candles.length);
    expect(rSeries[13]).toBeNull();
    for (let i = 14; i < rSeries.length; i++) {
      expect(rSeries[i]).not.toBeNull();
      expect(rSeries[i]!).toBeGreaterThanOrEqual(0);
      expect(rSeries[i]!).toBeLessThanOrEqual(100);
    }
  });

  it("computes atr, stdev, highest, and lowest accurately", () => {
    const candles = makeMultiDayCandles(1);
    const a = atr(candles, 14);
    expect(a.length).toBe(candles.length);
    expect(a[12]).toBeNull();
    expect(a[13]!).toBeGreaterThan(0);

    const sd = stdev([2, 4, 4, 4, 5, 5, 7, 9], 8);
    expect(sd[7]).toBeCloseTo(2, 6);

    expect(highest([1, 5, 3, 9, 2], 3)).toEqual([null, null, 5, 9, 9]);
    expect(lowest([1, 5, 3, 9, 2], 3)).toEqual([null, null, 1, 3, 2]);
  });

  it("computes daily-resetting vwap in specified timezone", () => {
    // Two UTC days, 2 bars each.
    const day1 = Date.UTC(2026, 0, 5, 22, 0, 0) / 1000;
    const day2 = Date.UTC(2026, 0, 6, 0, 0, 0) / 1000;
    const bars: CandleOHLCV[] = [
      { time: day1, open: 100, high: 100, low: 100, close: 100, volume: 10 },
      { time: day1 + 3600, open: 110, high: 110, low: 110, close: 110, volume: 30 },
      { time: day2, open: 200, high: 200, low: 200, close: 200, volume: 5 },
    ];
    const v = vwap(bars, "UTC");
    expect(v[0]).toBeCloseTo(100, 6);
    expect(v[1]).toBeCloseTo((100 * 10 + 110 * 30) / 40, 6);
    // Resets cleanly on UTC midnight!
    expect(v[2]).toBeCloseTo(200, 6);
  });

  it("detects crossover and crossunder for both series and scalar thresholds", () => {
    const fast = [10, 15, 25, 20, 12];
    const slow = [15, 15, 20, 20, 18];
    expect(crossover(fast, slow)).toEqual([false, false, true, false, false]);
    expect(crossunder(fast, slow)).toEqual([false, false, false, false, true]);

    expect(crossover([25, 30, 35], 30)).toEqual([false, false, true]);
    expect(crossunder([75, 70, 65], 70)).toEqual([false, false, true]);
  });
});

describe("ta-helpers: timezone & session helpers", () => {
  it("parses HH:MM and HHMM session strings including midnight wraps", () => {
    expect(parseSessionWindow("07:30-11:00")).toEqual({
      startMin: 450,
      endMin: 660,
      wrapsMidnight: false,
    });
    expect(parseSessionWindow("2000-0000")).toEqual({
      startMin: 1200,
      endMin: 0,
      wrapsMidnight: true,
    });
    expect(parseSessionWindow("19:00-02:00")).toEqual({
      startMin: 1140,
      endMin: 120,
      wrapsMidnight: true,
    });
    expect(parseSessionWindow("bad")).toBeNull();
  });

  it("evaluates inSession correctly across EST midnight wraps", () => {
    // Jan 5 2026 in America/New_York is EST (UTC-5).
    const ny1945 = Date.UTC(2026, 0, 6, 0, 45, 0) / 1000; // 19:45 EST
    const ny2000 = Date.UTC(2026, 0, 6, 1, 0, 0) / 1000; // 20:00 EST
    const ny2345 = Date.UTC(2026, 0, 6, 4, 45, 0) / 1000; // 23:45 EST
    const ny0000 = Date.UTC(2026, 0, 6, 5, 0, 0) / 1000; // 00:00 EST
    const ny0130 = Date.UTC(2026, 0, 6, 6, 30, 0) / 1000; // 01:30 EST

    expect(toTzParts(ny2000, "America/New_York").hhmm).toBe("20:00");
    expect(toTzParts(ny0000, "America/New_York").hhmm).toBe("00:00");

    // Asia 20:00-00:00 EST
    expect(inSession(ny1945, "20:00-00:00", "America/New_York")).toBe(false);
    expect(inSession(ny2000, "20:00-00:00", "America/New_York")).toBe(true);
    expect(inSession(ny2345, "20:00-00:00", "America/New_York")).toBe(true);
    expect(inSession(ny0000, "20:00-00:00", "America/New_York")).toBe(false);

    // Midnight-crossing 19:00-02:00 EST
    expect(inSession(ny1945, "19:00-02:00", "America/New_York")).toBe(true);
    expect(inSession(ny0000, "19:00-02:00", "America/New_York")).toBe(true);
    expect(inSession(ny0130, "19:00-02:00", "America/New_York")).toBe(true);
  });

  it("groups multi-day sessionRanges cleanly including midnight wraps", () => {
    const candles = makeMultiDayCandles(4, 900); // 4 full days of 15m bars

    const asia = sessionRanges(candles, "20:00-00:00", "America/New_York");
    expect(asia.length).toBeGreaterThanOrEqual(3);
    for (const r of asia) {
      expect(r.high).toBeGreaterThanOrEqual(r.low);
      expect(r.mid).toBeCloseTo((r.high + r.low) / 2, 6);
      expect(r.endIndex).toBeGreaterThan(r.startIndex);
    }

    // Overnight session 19:00-02:00 EST spans 7 hours = 28 fifteen-minute bars per occurrence.
    const overnight = sessionRanges(candles, "19:00-02:00", "America/New_York");
    const fullOccurrences = overnight.filter((r) => r.endIndex - r.startIndex + 1 === 28);
    expect(fullOccurrences.length).toBeGreaterThanOrEqual(3);
  });

  it("aggregates dailyLevels with prior day H/L/C", () => {
    const candles = makeMultiDayCandles(3, 3600);
    const days = dailyLevels(candles, "UTC");
    expect(days.length).toBe(3);
    expect(days[0]!.prevHigh).toBeNull();
    expect(days[0]!.prevLow).toBeNull();
    expect(days[1]!.prevHigh).toBe(days[0]!.high);
    expect(days[1]!.prevLow).toBe(days[0]!.low);
    expect(days[2]!.prevClose).toBe(days[1]!.close);
  });
});

describe("runtime: sandbox security & execution guarantees", () => {
  const candles = makeMultiDayCandles(1, 3600);

  it.each([
    ["window access", "const x = window.location;"],
    ["fetch call", "fetch('https://example.com');"],
    ["eval call", "eval('1 + 1');"],
    ["document access", "const c = document.cookie;"],
    ["constructor escape", "const fn = ({}).constructor.constructor('return 1');"],
    ["bracket constructor escape", "const k = ({})['constructor'];"],
    ["__proto__ access", "const p = ({}).__proto__;"],
    ["globalThis access", "const g = globalThis;"],
    ["Function constructor", "new Function('return 1')();"],
    ["localStorage access", "localStorage.setItem('a', 'b');"],
    ["unicode escape bypass", "const x = \\u0065val('1');"],
    ["dynamic import", "import('fs');"],
  ])("rejects forbidden construct: %s", (_label, badCode) => {
    const res = executeCustomScript(badCode, candles);
    expect(res.ok).toBe(false);
    expect(res.error).toBeTruthy();
    expect(res.errorLine).toBe(1);
  });

  it("allows comments mentioning 'window' while executing safely", () => {
    const code = `
      // Define a session window safely in a comment
      const len = input.number("len", "Window Length", 5, { min: 2, max: 50 });
      plot(ta.sma(close, len), { id: "sma", title: "SMA", color: "#38bdf8" });
    `;
    const res = executeCustomScript(code, candles, { len: 10 });
    expect(res.ok).toBe(true);
    expect(res.declaredInputs).toHaveLength(1);
    expect(res.declaredInputs[0]!.id).toBe("len");
    expect(res.scene.plots).toHaveLength(1);
    expect(res.scene.plots[0]!.data.length).toBe(candles.length - 9);
  });

  it("enforces hard output caps so runaway scripts cannot freeze the browser", () => {
    const code = `
      for (let i = 0; i < 2000; i++) {
        box({
          startTime: candles[0].time,
          endTime: candles[1].time,
          high: 21100,
          low: 20900,
          fillColor: "#38bdf822",
        });
      }
      for (let p = 0; p < 25; p++) {
        plot(close, { id: "p_" + p, color: "#fff" });
      }
    `;
    const res = executeCustomScript(code, candles);
    expect(res.ok).toBe(true);
    expect(res.scene.boxes.length).toBe(MAX_BOXES);
    expect(res.scene.plots.length).toBe(MAX_PLOTS);
  });

  it("reports runtime errors cleanly with ok: false and errorLine", () => {
    const code = `const a = 1;\nconst b = 2;\nthrow new Error("boom");`;
    const res = executeCustomScript(code, candles);
    expect(res.ok).toBe(false);
    expect(res.error).toContain("boom");
    expect(res.errorLine).toBe(3);
  });

  it("aborts infinite loops cleanly via step counter with exact errorLine", () => {
    const whileCode = `let n = 0;\nwhile (true) {\n  n++;\n}`;
    const res1 = executeCustomScript(whileCode, candles);
    expect(res1.ok).toBe(false);
    expect(res1.error).toBe("Execution step limit exceeded (possible infinite loop)");
    expect(res1.errorLine).toBeGreaterThanOrEqual(2);

    const forCode = `for (;;) {\n  const x = 1;\n}`;
    const res2 = executeCustomScript(forCode, candles);
    expect(res2.ok).toBe(false);
    expect(res2.error).toBe("Execution step limit exceeded (possible infinite loop)");
  });

  it("blocks runtime computed prototype-chain access (__proto__, constructor, prototype)", () => {
    const c1 = `const k = "con" + "structor";\nconst fn = ({})[k];`;
    const r1 = executeCustomScript(c1, candles);
    expect(r1.ok).toBe(false);
    expect(r1.error).toContain("constructor");
    expect(r1.errorLine).toBe(2);

    const c2 = `const p = "__pro" + "to__";\nconst v = ({})[p];`;
    const r2 = executeCustomScript(c2, candles);
    expect(r2.ok).toBe(false);
    expect(r2.error).toContain("__proto__");
    expect(r2.errorLine).toBe(2);

    const c3 = `const pr = "proto" + "type";\nconst v = Array[pr];`;
    const r3 = executeCustomScript(c3, candles);
    expect(r3.ok).toBe(false);
    expect(r3.error).toContain("prototype");
    expect(r3.errorLine).toBe(2);
  });

  it("supports arrow functions, closures, hoisting, and default parameters", () => {
    const code = `
      const base = computeBase(5);
      function computeBase(a, b = 10) {
        return a + b;
      }

      const makeAdder = (offset) => (x) => x + offset;
      const addBase = makeAdder(base);

      const getters = [];
      for (let i = 0; i < 3; i++) {
        getters.push(() => i);
      }
      const sumIdx = getters.map((g) => g()).reduce((acc, v) => acc + v, 0);

      const series = close.map((c) => addBase(c) + sumIdx);
      plot(series, { id: "shifted", title: "Shifted", color: "#38bdf8" });
    `;
    const res = executeCustomScript(code, candles);
    expect(res.ok).toBe(true);
    expect(res.scene.plots).toHaveLength(1);
    expect(res.scene.plots[0]!.data[0]!.value).toBeCloseTo(candles[0]!.close + 15 + 3, 6);
  });

  it("supports object/array destructuring, spread, optional chaining, and template literals", () => {
    const code = `
      const [first, second, ...rest] = close;
      let a = 1, b = 2;
      [a, b] = [b, a];

      const cfg = { title: "Spread", nested: { mult: 2 }, extra: 42 };
      const { title: rawTitle, missing = "OK", nested: { mult }, ...leftover } = cfg;
      const merged = { ...leftover, swappedA: a, swappedB: b };
      const maybe = null;
      const safe = maybe?.deep?.prop ?? mult;
      const fullTitle = \`\${rawTitle}-\${missing}-\${safe}-\${merged.swappedA}-\${rest.length}\`;

      const maxClose = Math.max(...close);
      hline(maxClose, { title: fullTitle, color: "#f59e0b" });
      hline(first + second, { title: \`Sum \${Math.round(first + second)}\`, color: "#22c55e" });
    `;
    const res = executeCustomScript(code, candles);
    expect(res.ok).toBe(true);
    expect(res.scene.hlines).toHaveLength(2);
    expect(res.scene.hlines[0]!.title).toBe(`Spread-OK-2-2-${candles.length - 2}`);
    expect(res.scene.hlines[0]!.price).toBeCloseTo(Math.max(...candles.map((c) => c.close)), 6);
    expect(res.scene.hlines[1]!.title).toBe(
      `Sum ${Math.round(candles[0]!.close + candles[1]!.close)}`,
    );
  });

  it("reports syntax errors with exact 1-based errorLine", () => {
    const code = `const a = 1;\nconst b = 2;\nconst c = (1 + );`;
    const res = executeCustomScript(code, candles);
    expect(res.ok).toBe(false);
    expect(res.error).toContain("Syntax error");
    expect(res.errorLine).toBe(3);
  });

  it("runs custom NY Macro script with destructuring, template literals, and bgcolor/box/label", () => {
    const multiDay = makeMultiDayCandles(4, 900);
    const nyMacroCode = `
      // Custom ICT NY Macro Windows (09:50-10:10 & 10:50-11:10 EST)
      const tz = input.select("tz", "Timezone", "America/New_York", ["America/New_York", "UTC"]);
      const showBg = input.bool("showBg", "Highlight Macro Zone", true);
      const macros = [
        { name: "NY Macro 1", spec: "09:45-10:15", color: "#10b981" },
        { name: "NY Macro 2", spec: "10:45-11:15", color: "#f59e0b" },
      ];

      for (const { name, spec, color } of macros) {
        const ranges = sessions.sessionRanges(candles, spec, tz);
        for (const { startTime, endTime, high: hi, low: lo, mid, isActive } of ranges) {
          if (showBg) {
            bgcolor(startTime, endTime, \`\${color}18\`, { label: name, labelColor: color });
          }
          box({
            startTime,
            endTime,
            high: hi,
            low: lo,
            fillColor: \`\${color}22\`,
            borderColor: color,
            midlineColor: \`\${color}88\`,
            label: \`\${name} (\${(hi - lo).toFixed(1)})\`,
            labelColor: color,
            extendRight: isActive,
          });
          label({
            time: endTime,
            price: mid,
            text: \`EQ \${mid.toFixed(1)}\`,
            color,
          });
        }
      }
    `;
    const res = executeCustomScript(nyMacroCode, multiDay);
    expect(res.ok).toBe(true);
    expect(res.declaredInputs).toHaveLength(2);
    expect(res.scene.boxes.length).toBeGreaterThanOrEqual(6);
    expect(res.scene.bgZones.length).toBe(res.scene.boxes.length);
    expect(res.scene.labels.length).toBe(res.scene.boxes.length);
    expect(res.scene.boxes.some((b) => b.label?.startsWith("NY Macro 1 ("))).toBe(true);
    expect(res.scene.boxes.some((b) => b.label?.startsWith("NY Macro 2 ("))).toBe(true);
    expect(res.scene.labels.every((l) => l.text.startsWith("EQ "))).toBe(true);
  });
});

describe("built-in templates: all 5 execute cleanly on multi-day candles", () => {
  const candles = makeMultiDayCandles(5, 900); // 480 bars (covers EMA 200 + 5 NY sessions)

  it("runs Sessions by ONE club template with his exact windows, titles off", () => {
    const tpl = BUILT_IN_TEMPLATES.find((t) => t.id === "one-club-sessions")!;
    expect(tpl.name).toBe("Sessions by ONE club");
    const res = executeCustomScript(tpl.code, candles, tpl.defaultInputs);
    expect(res.ok).toBe(true);
    expect(res.scene.boxes.length).toBeGreaterThanOrEqual(9);
    expect(res.scene.boxes.every((b) => b.label === undefined)).toBe(true);
    expect(res.scene.boxes.every((b) => b.borderColor === "transparent")).toBe(true);
  });

  it("Sessions by ONE club carries all 15 thefreechart inputs with his defaults", () => {
    const tpl = BUILT_IN_TEMPLATES.find((t) => t.id === "one-club-sessions")!;
    const res = executeCustomScript(tpl.code, candles, tpl.defaultInputs);
    expect(res.ok).toBe(true);
    expect(res.declaredInputs.map((i) => i.id)).toEqual([
      "showAsian", "asianSess", "asianColor",
      "showLondon", "londonSess", "londonColor",
      "showNy", "nySess", "nyColor",
      "timezone", "useUtcOffset", "utcOffsetHours",
      "maxBoxes", "fillAlpha", "showTitles",
    ]);
    expect(tpl.defaultInputs).toEqual({
      showAsian: true, asianSess: "20:00-00:00", asianColor: "#4b79a1",
      showLondon: true, londonSess: "02:00-05:30", londonColor: "#4b8781",
      showNy: true, nySess: "07:30-11:00", nyColor: "#8d6267",
      timezone: "America/New_York", useUtcOffset: false, utcOffsetHours: 0,
      maxBoxes: 51, fillAlpha: 0.15, showTitles: false,
    });
    // Default fills are his colours at 0.15 opacity (0x26 alpha).
    const fills = new Set(res.scene.boxes.map((b) => b.fillColor));
    expect(fills).toEqual(new Set(["#4b79a126", "#4b878126", "#8d626726"]));
  });

  it("Sessions by ONE club settings actually move the boxes", () => {
    const tpl = BUILT_IN_TEMPLATES.find((t) => t.id === "one-club-sessions")!;
    const base = executeCustomScript(tpl.code, candles, tpl.defaultInputs);

    // Sessions Count caps the total across all three sessions, newest kept.
    const capped = executeCustomScript(tpl.code, candles, { ...tpl.defaultInputs, maxBoxes: 3 });
    expect(capped.scene.boxes).toHaveLength(3);
    const baseStarts = base.scene.boxes.map((b) => b.startTime).sort((a, b) => a - b);
    expect(capped.scene.boxes.map((b) => b.startTime).sort((a, b) => a - b))
      .toEqual(baseStarts.slice(-3));

    // Custom session time + colour + titles flow through.
    const custom = executeCustomScript(tpl.code, candles, {
      ...tpl.defaultInputs,
      showLondon: false, showNy: false,
      asianSess: "21:00-23:00", asianColor: "#ff0000",
      fillAlpha: 0.5, showTitles: true,
    });
    expect(custom.scene.boxes.length).toBeGreaterThan(0);
    expect(custom.scene.boxes.every((b) => b.fillColor === "#ff000080")).toBe(true);
    expect(custom.scene.boxes.every((b) => b.label === "Asian")).toBe(true);
    expect(custom.scene.boxes[0]!.startTime).not.toBe(base.scene.boxes[0]!.startTime);

    // Fixed UTC+7 reads Asian 20:00-00:00 as 13:00-17:00 UTC, identical
    // to running that window directly in UTC.
    const fixed = executeCustomScript(tpl.code, candles, {
      ...tpl.defaultInputs, showLondon: false, showNy: false,
      useUtcOffset: true, utcOffsetHours: 7,
    });
    const direct = executeCustomScript(tpl.code, candles, {
      ...tpl.defaultInputs, showLondon: false, showNy: false,
      asianSess: "13:00-17:00", timezone: "UTC",
    });
    expect(fixed.scene.boxes.map((b) => [b.startTime, b.endTime]))
      .toEqual(direct.scene.boxes.map((b) => [b.startTime, b.endTime]));
  });

  it("runs ICT Killzones & Trading Sessions template", () => {
    const tpl = BUILT_IN_TEMPLATES.find((t) => t.id === "ict-sessions")!;
    const res = executeCustomScript(tpl.code, candles, tpl.defaultInputs);
    expect(res.ok).toBe(true);
    expect(res.declaredInputs.length).toBeGreaterThanOrEqual(12);
    expect(res.scene.boxes.length).toBeGreaterThanOrEqual(12);
    expect(res.scene.boxes.some((b) => b.label === "Asia")).toBe(true);
    expect(res.scene.boxes.some((b) => b.label === "London")).toBe(true);
    expect(res.scene.boxes.some((b) => b.label === "NY AM")).toBe(true);
    expect(res.scene.boxes.some((b) => b.label === "NY PM")).toBe(true);
  });

  it("runs NY Midnight Open & Prev Day H/L template", () => {
    const tpl = BUILT_IN_TEMPLATES.find((t) => t.id === "midnight-pdhl")!;
    const res = executeCustomScript(tpl.code, candles, tpl.defaultInputs);
    expect(res.ok).toBe(true);
    expect(res.declaredInputs.length).toBeGreaterThanOrEqual(6);
    expect(res.scene.lines.some((l) => l.label === "00:00 Open")).toBe(true);
    expect(res.scene.lines.some((l) => l.label === "PDH")).toBe(true);
    expect(res.scene.lines.some((l) => l.label === "PDL")).toBe(true);
    expect(res.scene.hlines.some((h) => h.axisLabel === true)).toBe(true);
  });

  it("runs EMA Ribbon (9 / 21 / 50 / 200) template", () => {
    const tpl = BUILT_IN_TEMPLATES.find((t) => t.id === "ema-ribbon")!;
    const res = executeCustomScript(tpl.code, candles, tpl.defaultInputs);
    expect(res.ok).toBe(true);
    expect(res.scene.plots).toHaveLength(4);
    for (const p of res.scene.plots) {
      expect(p.pane).toBe("main");
      expect(p.data.length).toBeGreaterThan(200);
    }
    expect(res.scene.markers.length).toBeGreaterThan(0);
  });

  it("runs Session VWAP + StdDev Bands template", () => {
    const tpl = BUILT_IN_TEMPLATES.find((t) => t.id === "session-vwap")!;
    const res = executeCustomScript(tpl.code, candles, tpl.defaultInputs);
    expect(res.ok).toBe(true);
    expect(res.scene.plots).toHaveLength(5);
    expect(res.scene.plots[0]!.data.length).toBe(candles.length);
  });

  it("runs Custom RSI Oscillator (Sub-pane) template", () => {
    const tpl = BUILT_IN_TEMPLATES.find((t) => t.id === "custom-rsi")!;
    const res = executeCustomScript(tpl.code, candles, tpl.defaultInputs);
    expect(res.ok).toBe(true);
    expect(res.scene.oscScaleRange).toEqual([0, 100]);
    expect(res.scene.plots).toHaveLength(1);
    expect(res.scene.plots[0]!.pane).toBe("osc");
    expect(res.scene.hlines).toHaveLength(3);
    expect(res.scene.hlines.every((h) => h.pane === "osc")).toBe(true);
  });
});

describe("pane-layout & store", () => {
  beforeEach(() => {
    safeStorage.removeItem(CUSTOM_SCRIPTS_STORAGE_KEY);
    safeStorage.removeItem(ONE_CLUB_SEEDED_KEY);
    __resetCustomScriptsStoreForTests();
  });

  it("computes non-overlapping vertical margins for multiple stacked sub-panes", () => {
    const none = computePaneMargins([], true);
    expect(none.right).toEqual({ top: 0.06, bottom: 0.18 });
    expect(none.volume).toEqual({ top: 0.85, bottom: 0 });

    const two = computePaneMargins(["rsi", "custom:my_osc"], true);
    const rsiM = two.subPanes["rsi"]!;
    const customM = two.subPanes["custom:my_osc"]!;

    // Bottom pane sits below top sub-pane with a clean gap.
    expect(customM.bottom).toBe(0);
    expect(rsiM.bottom).toBeGreaterThan(1 - customM.top);
    // Main price pane stays strictly above both sub-panes and volume.
    expect(1 - two.right.bottom).toBeLessThan(two.volume.top);
    expect(two.volume.bottom).toBeGreaterThan(1 - rsiM.top);
  });

  it("seeds Sessions by ONE club enabled, others disabled, supports CRUD & input updates", () => {
    const initial = getCustomScripts();
    expect(initial.length).toBe(3);
    expect(initial[0]!.name).toBe("Sessions by ONE club");
    expect(initial[0]!.enabled).toBe(true);
    expect(initial.slice(1).every((s) => s.enabled === false)).toBe(true);

    const ict = initial.find((s) => s.builtInTemplateId === "ict-sessions")!;
    const toggled = toggleCustomScript(ict.id);
    expect(toggled?.enabled).toBe(true);

    const updated = updateScriptInput(ict.id, "asiaWin", "19:30-00:00");
    expect(updated?.inputs.asiaWin).toBe("19:30-00:00");

    const created = createScriptFromTemplate("custom-rsi", { name: "My RSI" });
    expect(created.name).toBe("My RSI");
    expect(getCustomScripts().length).toBe(4);

    const edited = saveCustomScript({ ...created, name: "Renamed RSI" });
    expect(edited.name).toBe("Renamed RSI");
    expect(getCustomScripts().find((s) => s.id === created.id)?.name).toBe("Renamed RSI");

    deleteCustomScript(created.id);
    expect(getCustomScripts().length).toBe(3);
  });

  it("upgrades a stored old 8-input Sessions by ONE club in place", () => {
    const oldCode = [
      'const fillOpacity = input.number("fillOpacity", "Fill Opacity", 0.15, {});',
      'const showTitles = input.bool("showTitles", "Show Titles", false, {});',
    ].join("\n");
    safeStorage.setItem(CUSTOM_SCRIPTS_STORAGE_KEY, JSON.stringify([{
      id: "seed-one-club-sessions",
      name: "Sessions by ONE club",
      code: oldCode,
      enabled: true,
      inputs: {
        showAsian: true, asianColor: "#ff0000",
        showLondon: false, londonColor: "#1f8a8a",
        showNy: true, nyColor: "#b0534f",
        fillOpacity: 0.3, showTitles: true,
      },
      updatedAt: 1,
      builtInTemplateId: "one-club-sessions",
    }]));
    __resetCustomScriptsStoreForTests();

    const scripts = getCustomScripts();
    expect(scripts).toHaveLength(1);
    const one = scripts[0]!;
    expect(one.enabled).toBe(true);
    expect(one.code).toContain('input.session("asianSess"');
    // Trader-changed values survive; old default colours become his originals.
    expect(one.inputs.asianColor).toBe("#ff0000");
    expect(one.inputs.showLondon).toBe(false);
    expect(one.inputs.fillAlpha).toBe(0.3);
    expect(one.inputs.showTitles).toBe(true);
    expect(one.inputs.londonColor).toBe("#4b8781");
    expect(one.inputs.nyColor).toBe("#8d6267");
    expect(one.inputs.asianSess).toBe("20:00-00:00");
    expect(one.inputs.timezone).toBe("America/New_York");
    expect(one.inputs.maxBoxes).toBe(51);
  });

  it("seeds Sessions by ONE club once into a pre-existing list; deletion sticks", () => {
    safeStorage.setItem(CUSTOM_SCRIPTS_STORAGE_KEY, JSON.stringify([{
      id: "seed-ict-sessions", name: "ICT Killzones & Trading Sessions",
      code: "// ict", enabled: false, inputs: {}, updatedAt: 1,
      builtInTemplateId: "ict-sessions",
    }]));
    __resetCustomScriptsStoreForTests();

    const scripts = getCustomScripts();
    expect(scripts.map((s) => s.name)).toEqual([
      "Sessions by ONE club", "ICT Killzones & Trading Sessions",
    ]);
    expect(scripts[0]!.enabled).toBe(true);

    deleteCustomScript(scripts[0]!.id);
    __resetCustomScriptsStoreForTests();
    expect(getCustomScripts().map((s) => s.name)).toEqual(["ICT Killzones & Trading Sessions"]);
  });
});
