/**
 * Built-in Kandl Script templates — ready-to-run examples covering ICT trading
 * sessions, daily key levels, trend overlays, anchored VWAP, and sub-pane
 * oscillators.
 */

import type { BuiltInScriptTemplate, ScriptDefinition } from "./types.ts";

const ICT_SESSIONS_CODE = `// ICT Killzones & Trading Sessions
// Draws shaded High/Low range boxes, 50% equilibrium midlines, and session labels.

const tz = input.select("tz", "Timezone", "America/New_York", [
  "America/New_York",
  "UTC",
  "Europe/London",
  "Asia/Tokyo",
], { group: "General" });

const showMidline = input.bool("showMidline", "Show 50% Midline", true, { group: "General" });
const showLabels = input.bool("showLabels", "Show Labels", true, { group: "General" });
const extendActive = input.bool("extendActive", "Extend Active Box Right", false, { group: "General" });

const showAsia = input.bool("showAsia", "Enable Asia", true, { group: "Asia" });
const asiaWin = input.session("asiaWin", "Asia Window", "20:00-00:00", { group: "Asia" });
const asiaColor = input.color("asiaColor", "Asia Color", "#8b5cf6", { group: "Asia" });

const showLondon = input.bool("showLondon", "Enable London", true, { group: "London" });
const londonWin = input.session("londonWin", "London Window", "02:00-05:00", { group: "London" });
const londonColor = input.color("londonColor", "London Color", "#3b82f6", { group: "London" });

const showNyAm = input.bool("showNyAm", "Enable NY AM", true, { group: "NY AM" });
const nyAmWin = input.session("nyAmWin", "NY AM Window", "07:30-11:00", { group: "NY AM" });
const nyAmColor = input.color("nyAmColor", "NY AM Color", "#10b981", { group: "NY AM" });

const showNyPm = input.bool("showNyPm", "Enable NY PM", true, { group: "NY PM" });
const nyPmWin = input.session("nyPmWin", "NY PM Window", "13:30-16:00", { group: "NY PM" });
const nyPmColor = input.color("nyPmColor", "NY PM Color", "#f59e0b", { group: "NY PM" });

const defs = [
  { enabled: showAsia, spec: asiaWin, color: asiaColor, name: "Asia" },
  { enabled: showLondon, spec: londonWin, color: londonColor, name: "London" },
  { enabled: showNyAm, spec: nyAmWin, color: nyAmColor, name: "NY AM" },
  { enabled: showNyPm, spec: nyPmWin, color: nyPmColor, name: "NY PM" },
];

function withAlpha(hex, alphaHex) {
  if (typeof hex === "string" && hex.startsWith("#") && hex.length === 7) {
    return hex + alphaHex;
  }
  return hex;
}

for (const def of defs) {
  if (!def.enabled) continue;
  const ranges = sessions.sessionRanges(candles, def.spec, tz);
  for (const r of ranges) {
    box({
      startTime: r.startTime,
      endTime: r.endTime,
      high: r.high,
      low: r.low,
      fillColor: withAlpha(def.color, "22"),
      borderColor: withAlpha(def.color, "b3"),
      borderWidth: 1,
      borderStyle: "solid",
      midlineColor: showMidline ? withAlpha(def.color, "88") : undefined,
      label: showLabels ? def.name : undefined,
      labelColor: def.color,
      labelPosition: "top",
      extendRight: extendActive && r.isActive,
    });
  }
}
`;

const MIDNIGHT_PDHL_CODE = `// NY Midnight Open & Previous Day High / Low (PDH / PDL)
// Plots each day's 00:00 open and carries prior-day High/Low levels forward.

const tz = input.select("tz", "Session Timezone", "America/New_York", [
  "America/New_York",
  "UTC",
  "Europe/London",
], { group: "General" });

const daysBack = input.number("daysBack", "Days to Display", 5, {
  min: 1,
  max: 30,
  step: 1,
  group: "General",
});

const showMidnight = input.bool("showMidnight", "Show Midnight Open", true, { group: "Levels" });
const midnightColor = input.color("midnightColor", "Midnight Open Color", "#f59e0b", { group: "Levels" });

const showPdhl = input.bool("showPdhl", "Show PDH / PDL", true, { group: "Levels" });
const pdhColor = input.color("pdhColor", "PDH Color", "#ef4444", { group: "Levels" });
const pdlColor = input.color("pdlColor", "PDL Color", "#22c55e", { group: "Levels" });
const showAxisLabels = input.bool("showAxisLabels", "Current Day Price-Axis Labels", true, { group: "Levels" });

const days = sessions.dailyLevels(candles, tz);
const sliceStart = Math.max(0, days.length - Math.floor(daysBack));

for (let i = sliceStart; i < days.length; i++) {
  const d = days[i];
  const isToday = i === days.length - 1;

  if (showMidnight) {
    line({
      startTime: d.startTime,
      endTime: d.endTime,
      startPrice: d.open,
      endPrice: d.open,
      color: midnightColor,
      lineWidth: isToday ? 1.5 : 1,
      lineStyle: "dashed",
      label: "00:00 Open",
    });
    if (isToday && showAxisLabels) {
      hline(d.open, {
        color: midnightColor,
        lineWidth: 1,
        lineStyle: "dotted",
        title: "NY Midnight",
        axisLabel: true,
      });
    }
  }

  if (showPdhl && d.prevHigh !== null && d.prevLow !== null) {
    line({
      startTime: d.startTime,
      endTime: d.endTime,
      startPrice: d.prevHigh,
      endPrice: d.prevHigh,
      color: pdhColor,
      lineWidth: isToday ? 1.5 : 1,
      lineStyle: "solid",
      label: "PDH",
    });
    line({
      startTime: d.startTime,
      endTime: d.endTime,
      startPrice: d.prevLow,
      endPrice: d.prevLow,
      color: pdlColor,
      lineWidth: isToday ? 1.5 : 1,
      lineStyle: "solid",
      label: "PDL",
    });

    if (isToday && showAxisLabels) {
      hline(d.prevHigh, {
        color: pdhColor,
        lineWidth: 1,
        lineStyle: "dotted",
        title: "PDH",
        axisLabel: true,
      });
      hline(d.prevLow, {
        color: pdlColor,
        lineWidth: 1,
        lineStyle: "dotted",
        title: "PDL",
        axisLabel: true,
      });
    }
  }
}
`;

const EMA_RIBBON_CODE = `// EMA Ribbon (9 / 21 / 50 / 200)
// Four configurable exponential moving averages with optional fast/mid cross markers.

const len1 = input.number("len1", "Fast EMA", 9, { min: 2, max: 500, step: 1, group: "Lengths" });
const len2 = input.number("len2", "Medium EMA", 21, { min: 2, max: 500, step: 1, group: "Lengths" });
const len3 = input.number("len3", "Slow EMA", 50, { min: 2, max: 500, step: 1, group: "Lengths" });
const len4 = input.number("len4", "Trend EMA", 200, { min: 2, max: 500, step: 1, group: "Lengths" });

const col1 = input.color("col1", "Fast Color", "#38bdf8", { group: "Style" });
const col2 = input.color("col2", "Medium Color", "#818cf8", { group: "Style" });
const col3 = input.color("col3", "Slow Color", "#f59e0b", { group: "Style" });
const col4 = input.color("col4", "Trend Color", "#f43f5e", { group: "Style" });
const showCross = input.bool("showCross", "Show Fast/Med Cross Markers", true, { group: "Style" });

const e1 = ta.ema(close, len1);
const e2 = ta.ema(close, len2);
const e3 = ta.ema(close, len3);
const e4 = ta.ema(close, len4);

plot(e1, { id: "ema1", title: "EMA " + len1, color: col1, lineWidth: 1.5, pane: "main" });
plot(e2, { id: "ema2", title: "EMA " + len2, color: col2, lineWidth: 1.5, pane: "main" });
plot(e3, { id: "ema3", title: "EMA " + len3, color: col3, lineWidth: 1.5, pane: "main" });
plot(e4, { id: "ema4", title: "EMA " + len4, color: col4, lineWidth: 2, pane: "main" });

if (showCross) {
  const bull = ta.crossover(e1, e2);
  const bear = ta.crossunder(e1, e2);
  for (let i = 0; i < candles.length; i++) {
    if (bull[i]) {
      marker({
        time: candles[i].time,
        position: "belowBar",
        shape: "arrowUp",
        color: "#22c55e",
        text: "Bull",
      });
    } else if (bear[i]) {
      marker({
        time: candles[i].time,
        position: "aboveBar",
        shape: "arrowDown",
        color: "#ef4444",
        text: "Bear",
      });
    }
  }
}
`;

const SESSION_VWAP_CODE = `// Session VWAP + Standard Deviation Bands
// Anchors VWAP daily in the selected timezone with +/-1σ and +/-2σ volatility bands.

const tz = input.select("tz", "Reset Timezone", "America/New_York", [
  "America/New_York",
  "UTC",
  "Europe/London",
], { group: "VWAP" });

const stdevLen = input.number("stdevLen", "Band StdDev Length", 20, {
  min: 5,
  max: 200,
  step: 1,
  group: "Bands",
});
const mult1 = input.number("mult1", "Inner Band Mult", 1, { min: 0.25, max: 5, step: 0.25, group: "Bands" });
const mult2 = input.number("mult2", "Outer Band Mult", 2, { min: 0.5, max: 6, step: 0.25, group: "Bands" });
const showOuter = input.bool("showOuter", "Show Outer Bands", true, { group: "Bands" });

const vwapColor = input.color("vwapColor", "VWAP Color", "#fbbf24", { group: "Style" });
const band1Color = input.color("band1Color", "Inner Band Color", "#38bdf8", { group: "Style" });
const band2Color = input.color("band2Color", "Outer Band Color", "#a855f7", { group: "Style" });

const v = ta.vwap(candles, tz);
const dev = ta.stdev(close, stdevLen);

const u1 = v.map((val, i) => (val !== null && dev[i] !== null ? val + dev[i] * mult1 : null));
const l1 = v.map((val, i) => (val !== null && dev[i] !== null ? val - dev[i] * mult1 : null));

plot(v, { id: "vwap", title: "Session VWAP", color: vwapColor, lineWidth: 2, pane: "main" });
plot(u1, { id: "vwap_u1", title: "+1σ", color: band1Color, lineWidth: 1, lineStyle: "dashed", pane: "main" });
plot(l1, { id: "vwap_l1", title: "-1σ", color: band1Color, lineWidth: 1, lineStyle: "dashed", pane: "main" });

if (showOuter) {
  const u2 = v.map((val, i) => (val !== null && dev[i] !== null ? val + dev[i] * mult2 : null));
  const l2 = v.map((val, i) => (val !== null && dev[i] !== null ? val - dev[i] * mult2 : null));
  plot(u2, { id: "vwap_u2", title: "+2σ", color: band2Color, lineWidth: 1, lineStyle: "dotted", pane: "main" });
  plot(l2, { id: "vwap_l2", title: "-2σ", color: band2Color, lineWidth: 1, lineStyle: "dotted", pane: "main" });
}
`;

const CUSTOM_RSI_CODE = `// Custom RSI Oscillator (Sub-pane)
// Wilder's RSI plotted in a dedicated oscillator sub-pane with OB/OS levels & signals.

const len = input.number("len", "RSI Length", 14, { min: 2, max: 100, step: 1, group: "RSI" });
const ob = input.number("ob", "Overbought", 70, { min: 55, max: 95, step: 1, group: "Levels" });
const os = input.number("os", "Oversold", 30, { min: 5, max: 45, step: 1, group: "Levels" });
const lineColor = input.color("lineColor", "RSI Line Color", "#a855f7", { group: "Style" });
const showSignals = input.bool("showSignals", "Show Reversal Markers", true, { group: "Style" });

const rsiSeries = ta.rsi(close, len);

setOscRange(0, 100);
plot(rsiSeries, { id: "rsi", title: "RSI(" + len + ")", color: lineColor, lineWidth: 1.5, pane: "osc" });
hline(ob, { color: "#ef4444", lineWidth: 1, lineStyle: "dashed", title: "OB " + ob, pane: "osc" });
hline(50, { color: "#64748b", lineWidth: 1, lineStyle: "dotted", title: "Mid 50", pane: "osc" });
hline(os, { color: "#22c55e", lineWidth: 1, lineStyle: "dashed", title: "OS " + os, pane: "osc" });

if (showSignals) {
  const crossUp = ta.crossover(rsiSeries, os);
  const crossDown = ta.crossunder(rsiSeries, ob);
  for (let i = 0; i < candles.length; i++) {
    if (crossUp[i]) {
      marker({
        time: candles[i].time,
        position: "belowBar",
        shape: "circle",
        color: "#22c55e",
        text: "OS",
      });
    } else if (crossDown[i]) {
      marker({
        time: candles[i].time,
        position: "aboveBar",
        shape: "circle",
        color: "#ef4444",
        text: "OB",
      });
    }
  }
}
`;


const ONE_CLUB_SESSIONS_CODE = `// Sessions by ONE club
// Ported 1:1 from the thefreechart.com original: Asian 20:00-00:00,
// London 02:00-05:30, New York 07:30-11:00 in America/New_York time
// (DST-aware). High/Low-bounded session boxes, fill only, no border,
// titles off by default. All 15 settings are customizable below.

const showAsian = input.bool("showAsian", "Show Asian Session", true, { group: "Asian" });
const asianSess = input.session("asianSess", "Asian Session", "20:00-00:00", { group: "Asian" });
const asianColor = input.color("asianColor", "Asian Color", "#4b79a1", { group: "Asian" });
const showLondon = input.bool("showLondon", "Show London Session", true, { group: "London" });
const londonSess = input.session("londonSess", "London Session", "02:00-05:30", { group: "London" });
const londonColor = input.color("londonColor", "London Color", "#4b8781", { group: "London" });
const showNy = input.bool("showNy", "Show New York Session", true, { group: "New York" });
const nySess = input.session("nySess", "New York Session", "07:30-11:00", { group: "New York" });
const nyColor = input.color("nyColor", "New York Color", "#8d6267", { group: "New York" });
const sessionTz = input.select("timezone", "Session Timezone", "America/New_York", [
  "America/New_York",
  "Europe/London",
  "UTC",
  "Asia/Tokyo",
  "Asia/Bangkok",
], { group: "Timezone" });
const useUtcOffset = input.bool("useUtcOffset", "Use Fixed UTC Offset", false, { group: "Timezone" });
const utcOffsetHours = input.number("utcOffsetHours", "UTC Offset Hours (only if Use Fixed UTC Offset is on)", 0, {
  min: -12,
  max: 14,
  step: 1,
  group: "Timezone",
});
const maxBoxes = input.number("maxBoxes", "Sessions Count", 51, {
  min: 1,
  max: 200,
  step: 1,
  group: "Appearance",
});
const fillAlpha = input.number("fillAlpha", "Fill Opacity", 0.15, {
  min: 0.01,
  max: 1,
  step: 0.01,
  group: "Appearance",
});
const showTitles = input.bool("showTitles", "Show Session Titles", false, { group: "Appearance" });

// Fixed UTC offset mode: shift the wall-clock session window into UTC
// and read it in UTC, so the offset stays fixed all year (no DST).
// e.g. Asian 20:00-00:00 at UTC+7 becomes 13:00-17:00 UTC.
function shiftRange(range, offsetMin) {
  const parts = String(range || "").split("-");
  if (parts.length !== 2) return range;
  function shift(t) {
    const p = String(t).split(":");
    if (p.length !== 2) return t;
    const h0 = Number(p[0]);
    const m0 = Number(p[1]);
    if (isNaN(h0) || isNaN(m0)) return t;
    const mins = ((h0 * 60 + m0 - offsetMin) % 1440 + 1440) % 1440;
    const hh = "0" + Math.floor(mins / 60);
    const mm = "0" + (mins % 60);
    return hh.slice(-2) + ":" + mm.slice(-2);
  }
  return shift(parts[0]) + "-" + shift(parts[1]);
}

const tz = useUtcOffset ? "UTC" : sessionTz;
const offsetMin = Number(utcOffsetHours || 0) * 60;

const defs = [
  { enabled: showAsian, spec: asianSess, color: asianColor, name: "Asian" },
  { enabled: showLondon, spec: londonSess, color: londonColor, name: "London" },
  { enabled: showNy, spec: nySess, color: nyColor, name: "New York" },
];

function withAlpha(hex, alpha) {
  if (typeof hex === "string" && hex.startsWith("#") && hex.length === 7) {
    const a = Math.round(Math.max(0, Math.min(1, alpha)) * 255)
      .toString(16)
      .padStart(2, "0");
    return hex + a;
  }
  return hex;
}

const all = [];
for (const def of defs) {
  if (!def.enabled) continue;
  const spec = useUtcOffset ? shiftRange(def.spec, offsetMin) : def.spec;
  const ranges = sessions.sessionRanges(candles, spec, tz);
  for (const r of ranges) {
    all.push({ def: def, range: r });
  }
}

// Sessions Count is the total across all three sessions (51 = 17 days),
// newest kept — same as the original.
all.sort(function (a, b) { return a.range.startTime - b.range.startTime; });
const picked = all.slice(-Math.max(1, Math.floor(maxBoxes)));

for (const item of picked) {
  box({
    startTime: item.range.startTime,
    endTime: item.range.endTime,
    high: item.range.high,
    low: item.range.low,
    fillColor: withAlpha(item.def.color, fillAlpha),
    borderColor: "transparent",
    borderWidth: 0,
    label: showTitles ? item.def.name : undefined,
    labelColor: item.def.color,
    labelPosition: "top",
  });
}
`;

export const BUILT_IN_TEMPLATES: readonly BuiltInScriptTemplate[] = [
  {
    id: "one-club-sessions",
    name: "Sessions by ONE club",
    description:
      "Asian 20:00-00:00, London 02:00-05:30, New York 07:30-11:00 (America/New_York) high/low session boxes.",
    category: "sessions",
    code: ONE_CLUB_SESSIONS_CODE,
    defaultInputs: {
      showAsian: true,
      asianSess: "20:00-00:00",
      asianColor: "#4b79a1",
      showLondon: true,
      londonSess: "02:00-05:30",
      londonColor: "#4b8781",
      showNy: true,
      nySess: "07:30-11:00",
      nyColor: "#8d6267",
      timezone: "America/New_York",
      useUtcOffset: false,
      utcOffsetHours: 0,
      maxBoxes: 51,
      fillAlpha: 0.15,
      showTitles: false,
    },
  },
  {
    id: "ict-sessions",
    name: "ICT Killzones & Trading Sessions",
    description:
      "Asia, London, NY AM, and NY PM killzone range boxes with 50% equilibrium midlines in NY time.",
    category: "sessions",
    code: ICT_SESSIONS_CODE,
    defaultInputs: {
      tz: "America/New_York",
      showMidline: true,
      showLabels: true,
      extendActive: false,
      showAsia: true,
      asiaWin: "20:00-00:00",
      asiaColor: "#8b5cf6",
      showLondon: true,
      londonWin: "02:00-05:00",
      londonColor: "#3b82f6",
      showNyAm: true,
      nyAmWin: "07:30-11:00",
      nyAmColor: "#10b981",
      showNyPm: true,
      nyPmWin: "13:30-16:00",
      nyPmColor: "#f59e0b",
    },
  },
  {
    id: "midnight-pdhl",
    name: "NY Midnight Open & Prev Day H/L",
    description:
      "Plots each day's 00:00 New York open and carries Previous Day High/Low levels forward.",
    category: "sessions",
    code: MIDNIGHT_PDHL_CODE,
    defaultInputs: {
      tz: "America/New_York",
      daysBack: 5,
      showMidnight: true,
      midnightColor: "#f59e0b",
      showPdhl: true,
      pdhColor: "#ef4444",
      pdlColor: "#22c55e",
      showAxisLabels: true,
    },
  },
  {
    id: "ema-ribbon",
    name: "EMA Ribbon (9 / 21 / 50 / 200)",
    description:
      "Four exponential moving averages with optional fast/medium crossover markers.",
    category: "overlay",
    code: EMA_RIBBON_CODE,
    defaultInputs: {
      len1: 9,
      len2: 21,
      len3: 50,
      len4: 200,
      col1: "#38bdf8",
      col2: "#818cf8",
      col3: "#f59e0b",
      col4: "#f43f5e",
      showCross: true,
    },
  },
  {
    id: "session-vwap",
    name: "Session VWAP + StdDev Bands",
    description:
      "Daily-resetting VWAP in your chosen session timezone with ±1σ and ±2σ volatility bands.",
    category: "overlay",
    code: SESSION_VWAP_CODE,
    defaultInputs: {
      tz: "America/New_York",
      stdevLen: 20,
      mult1: 1,
      mult2: 2,
      showOuter: true,
      vwapColor: "#fbbf24",
      band1Color: "#38bdf8",
      band2Color: "#a855f7",
    },
  },
  {
    id: "market-sessions-leviathan",
    name: "Market Sessions (Leviathan)",
    description:
      "TradingView-style Tokyo, London, New York, and Sydney candle-following session boxes with Open/Close line, 0.5 midline, and pip/% stats.",
    category: "sessions",
    code: `// Market Sessions (Leviathan Style)
// Candle-following session boxes for Tokyo, London, New York, and Sydney (UTC).

const tz = input.select("tz", "Input Timezone", "UTC", [
  "UTC",
  "America/New_York",
  "Europe/London",
  "Asia/Tokyo",
], { group: "Additional Tools and Settings" });

const sessionOC = input.bool("sessionOC", "Open/Close Line", true, { group: "Additional Tools and Settings" });
const halfline = input.bool("halfline", "Session 0.5 Level", false, { group: "Additional Tools and Settings" });
const showLabels = input.bool("showLabels", "Session Labels", true, { group: "Appearance" });
const colorBoxes = input.bool("colorBoxes", "Box Background", true, { group: "Appearance" });
const borderStyle = input.select("borderStyle", "Box Border Style", "dashed", [
  "solid",
  "dashed",
  "dotted",
], { group: "Appearance" });

const showTokyo = input.bool("showTokyo", "Tokyo", true, { group: "Sessions" });
const tokyoWin = input.session("tokyoWin", "Tokyo Hours", "00:00-09:00", { group: "Sessions" });
const tokyoCol = input.color("tokyoCol", "Tokyo Color", "#ff9900", { group: "Sessions" });

const showLondon = input.bool("showLondon", "London", true, { group: "Sessions" });
const londonWin = input.session("londonWin", "London Hours", "07:00-16:00", { group: "Sessions" });
const londonCol = input.color("londonCol", "London Color", "#4caf50", { group: "Sessions" });

const showNewYork = input.bool("showNewYork", "New York", true, { group: "Sessions" });
const nyWin = input.session("nyWin", "New York Hours", "13:00-22:00", { group: "Sessions" });
const nyCol = input.color("nyCol", "New York Color", "#2196f3", { group: "Sessions" });

const showSydney = input.bool("showSydney", "Sydney", false, { group: "Sessions" });
const sydneyWin = input.session("sydneyWin", "Sydney Hours", "21:00-06:00", { group: "Sessions" });
const sydneyCol = input.color("sydneyCol", "Sydney Color", "#a461bb", { group: "Sessions" });

function withAlpha(hex, alphaHex) {
  if (typeof hex === "string" && hex.startsWith("#") && hex.length === 7) {
    return hex + alphaHex;
  }
  return hex;
}

const defs = [
  { enabled: showTokyo, spec: tokyoWin, color: tokyoCol, name: "Tokyo" },
  { enabled: showLondon, spec: londonWin, color: londonCol, name: "London" },
  { enabled: showNewYork, spec: nyWin, color: nyCol, name: "New York" },
  { enabled: showSydney, spec: sydneyWin, color: sydneyCol, name: "Sydney" },
];

for (const def of defs) {
  if (!def.enabled) continue;
  const ranges = sessions.sessionRanges(candles, def.spec, tz);
  for (const r of ranges) {
    box({
      startTime: r.startTime,
      endTime: r.endTime,
      high: r.high,
      low: r.low,
      fillColor: colorBoxes ? withAlpha(def.color, "1a") : "transparent",
      borderColor: withAlpha(def.color, "99"),
      borderWidth: 1,
      borderStyle,
      midlineColor: halfline ? withAlpha(def.color, "99") : undefined,
      label: showLabels ? def.name : undefined,
      labelColor: def.color,
      labelPosition: "top",
      extendRight: false,
    });
    if (sessionOC) {
      const startC = candles[r.startIdx];
      const endC = candles[r.endIdx];
      if (startC && endC) {
        line({
          startTime: startC.time,
          endTime: endC.time,
          startPrice: startC.open,
          endPrice: endC.close,
          color: withAlpha(def.color, "99"),
          lineWidth: 1,
          lineStyle: "dashed",
        });
      }
    }
  }
}
`,
    defaultInputs: {
      tz: "UTC",
      sessionOC: true,
      halfline: false,
      showLabels: true,
      colorBoxes: true,
      borderStyle: "dashed",
      showTokyo: true,
      tokyoWin: "00:00-09:00",
      tokyoCol: "#ff9900",
      showLondon: true,
      londonWin: "07:00-16:00",
      londonCol: "#4caf50",
      showNewYork: true,
      nyWin: "13:00-22:00",
      nyCol: "#2196f3",
      showSydney: false,
      sydneyWin: "21:00-06:00",
      sydneyCol: "#a461bb",
    },
  },
  {
    id: "custom-rsi",
    name: "Custom RSI Oscillator (Sub-pane)",
    description:
      "Wilder's RSI rendered in a dedicated sub-pane with configurable OB/OS levels and reversal markers.",
    category: "oscillator",
    code: CUSTOM_RSI_CODE,
    defaultInputs: {
      len: 14,
      ob: 70,
      os: 30,
      lineColor: "#a855f7",
      showSignals: true,
    },
  },
];

export function getBuiltInTemplate(templateId: string): BuiltInScriptTemplate | undefined {
  return BUILT_IN_TEMPLATES.find((t) => t.id === templateId);
}

/**
 * Default starter scripts pre-populated on first visit. Sessions by ONE
 * club starts enabled (it is the house session indicator); the rest stay
 * disabled so the chart stays uncluttered until 1-click toggled.
 */
export function createDefaultSeedScripts(now = Date.now()): ScriptDefinition[] {
  const seedIds = ["one-club-sessions", "ict-sessions", "midnight-pdhl"] as const;
  const out: ScriptDefinition[] = [];

  for (const id of seedIds) {
    const tpl = getBuiltInTemplate(id);
    if (!tpl) continue;
    out.push({
      id: `seed-${tpl.id}`,
      name: tpl.name,
      description: tpl.description,
      code: tpl.code,
      enabled: tpl.id === "one-club-sessions",
      inputs: { ...tpl.defaultInputs },
      updatedAt: now,
      builtInTemplateId: tpl.id,
    });
  }
  return out;
}

/**
 * Sessions by ONE club is the house session indicator: seeded enabled and
 * exempt from the custom-indicator plan quota, so it never eats the free
 * plan's single custom slot.
 */
export function isOneClubScript(s: ScriptDefinition): boolean {
  return s.builtInTemplateId === "one-club-sessions" || s.id === "seed-one-club-sessions";
}
