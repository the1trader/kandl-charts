import { cn } from "../../lib/utils.ts";
import {
  markSyncDirty,
  readSectionScoped,
  writeSectionScoped,
} from "../../sync/userSync.ts";
import {
  compareIntervals,
  parseInterval,
  type Timeframe,
} from "./intervals.ts";

/**
 * Split-screen multi-chart layout state (TradingView-style).
 *
 * Pure state logic lives here so it is unit-testable without rendering:
 * layout kinds, pane creation with a timeframe ladder, symbol/interval
 * sync propagation, pane cycling, and (de)serialization.
 *
 * Persistence follows docs/USER-SYNC.md Phase 1: scoped local cache
 * (`kandl_multi_layout_v1`) is the fast read path, hub KV entity
 * `layout:multi` is the account copy. Anonymous = local only; sign-in
 * bootstrap copies/uploads through the registered sync entity.
 */

export type LayoutKind =
  | "single"
  | "two-cols"
  | "two-rows"
  | "three-cols"
  | "three-main"
  | "four-grid";

export interface ChartPaneState {
  id: string;
  symbol: string;
  timeframe: Timeframe;
}

export interface LayoutSyncPrefs {
  /** Change symbol in one pane -> every pane follows (multi-timeframe). */
  symbol: boolean;
  /** Change timeframe in one pane -> every pane follows. */
  interval: boolean;
  /** Hover crosshair mirrors at the same moment in other panes. */
  crosshair: boolean;
  /** Scrolling one pane scrolls others to the same date range. */
  time: boolean;
}

export interface MultiChartLayout {
  kind: LayoutKind;
  panes: ChartPaneState[];
  activePaneId: string;
  sync: LayoutSyncPrefs;
}

export const LAYOUT_KINDS: LayoutKind[] = [
  "single",
  "two-cols",
  "two-rows",
  "three-cols",
  "three-main",
  "four-grid",
];

export const LAYOUT_PANE_COUNT: Record<LayoutKind, number> = {
  single: 1,
  "two-cols": 2,
  "two-rows": 2,
  "three-cols": 3,
  "three-main": 3,
  "four-grid": 4,
};

export const LAYOUT_LABELS: Record<LayoutKind, string> = {
  single: "1 chart",
  "two-cols": "2 charts side by side",
  "two-rows": "2 charts stacked",
  "three-cols": "3 charts in columns",
  "three-main": "3 charts, main + 2",
  "four-grid": "4 charts grid",
};

export const DEFAULT_LAYOUT_SYNC: LayoutSyncPrefs = {
  symbol: true,
  interval: false,
  crosshair: true,
  time: false,
};

let paneSeq = 0;
/**
 * Pane IDs must be unique across reloads and devices: they are persisted
 * in the layout blob, so a per-session counter reissues `pane-1` after a
 * reload and the new pane collides with the restored one — both panes
 * then share an identity and every symbol/timeframe change hits both,
 * sync toggles or not. UUIDs make collisions practically impossible;
 * `exclude` guarantees uniqueness against a known set regardless.
 */
function nextPaneId(exclude?: ReadonlySet<string>): string {
  let id: string;
  do {
    paneSeq += 1;
    const uuid =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${paneSeq}-${Math.random().toString(36).slice(2, 10)}`;
    id = `pane-${uuid}`;
  } while (exclude?.has(id));
  return id;
}

/**
 * Timeframe ladder for newly created panes: start at the seed timeframe
 * and step up (15m -> 1h -> 4h -> 1d), wrapping to smaller frames only
 * when the seed is already near the top (1d -> 1w -> 4h -> 1h).
 * Legacy seeds keep their exact historical ladders; any other valid
 * interval (2h, 45m, 1M, custom) steps up through the rungs above it,
 * then back down the rungs below.
 */
const LADDER: Record<string, Timeframe[]> = {
  "1m": ["1m", "5m", "15m", "1h"],
  "5m": ["5m", "15m", "1h", "4h"],
  "15m": ["15m", "1h", "4h", "1d"],
  "30m": ["30m", "1h", "4h", "1d"],
  "1h": ["1h", "4h", "1d", "1w"],
  "4h": ["4h", "1d", "1w", "1h"],
  "1d": ["1d", "1w", "4h", "1h"],
  "1w": ["1w", "1d", "4h", "1h"],
};

const LADDER_RUNGS: Timeframe[] = [
  "1m", "5m", "15m", "30m", "1h", "2h", "4h", "12h", "1d", "1w", "1M",
];

export function timeframeLadder(seed: Timeframe, count: number): Timeframe[] {
  const legacy = LADDER[seed];
  if (legacy) return legacy.slice(0, count);
  const validSeed = parseInterval(seed)?.id ?? "15m";
  const above = LADDER_RUNGS.filter((r) => compareIntervals(r, validSeed) > 0);
  const below = LADDER_RUNGS.filter((r) => compareIntervals(r, validSeed) < 0).reverse();
  return [validSeed, ...above, ...below].slice(0, count);
}

export function singleLayout(seed: { symbol: string; timeframe: Timeframe }): MultiChartLayout {
  const pane: ChartPaneState = { id: nextPaneId(), symbol: seed.symbol, timeframe: seed.timeframe };
  return { kind: "single", panes: [pane], activePaneId: pane.id, sync: { ...DEFAULT_LAYOUT_SYNC } };
}

/**
 * Switch layout kind. Existing panes are preserved by index (symbol +
 * timeframe survive growing/shrinking); brand-new panes copy the active
 * pane's symbol and take the next timeframe up the ladder, so splitting
 * a 15m chart gives the classic 15m/1h/4h/1d multi-timeframe stack.
 * The active pane stays active when it survives, else pane 1 activates.
 */
export function withLayoutKind(
  prev: MultiChartLayout,
  kind: LayoutKind,
): MultiChartLayout {
  const count = LAYOUT_PANE_COUNT[kind];
  const active = prev.panes.find((p) => p.id === prev.activePaneId) ?? prev.panes[0]!;
  const ladder = timeframeLadder(active.timeframe, count);
  const panes: ChartPaneState[] = [];
  const usedIds = new Set<string>();
  for (let i = 0; i < count; i++) {
    const existing = prev.panes[i];
    if (existing && !usedIds.has(existing.id)) {
      usedIds.add(existing.id);
      panes.push(existing);
    } else if (existing) {
      // Corrupted state (duplicate ids from a pre-fix persisted blob):
      // keep the pane's symbol/timeframe, give it a fresh identity.
      const id = nextPaneId(usedIds);
      usedIds.add(id);
      panes.push({ ...existing, id });
    } else {
      const id = nextPaneId(usedIds);
      usedIds.add(id);
      panes.push({
        id,
        symbol: active.symbol,
        timeframe: ladder[i] ?? active.timeframe,
      });
    }
  }
  const activePaneId = panes.some((p) => p.id === prev.activePaneId)
    ? prev.activePaneId
    : panes[0]!.id;
  return { ...prev, kind, panes, activePaneId };
}

/** Symbol change from a pane; propagates to all panes when symbol-sync is on. */
export function withPaneSymbol(
  prev: MultiChartLayout,
  paneId: string,
  symbol: string,
): MultiChartLayout {
  return {
    ...prev,
    panes: prev.panes.map((p) =>
      p.id === paneId || prev.sync.symbol ? { ...p, symbol } : p,
    ),
  };
}

/** Timeframe change from a pane; propagates when interval-sync is on. */
export function withPaneTimeframe(
  prev: MultiChartLayout,
  paneId: string,
  timeframe: Timeframe,
): MultiChartLayout {
  return {
    ...prev,
    panes: prev.panes.map((p) =>
      p.id === paneId || prev.sync.interval ? { ...p, timeframe } : p,
    ),
  };
}

/**
 * Toggle a sync pref. Turning symbol/interval sync ON aligns every pane
 * to the active pane immediately (TradingView behaviour) so the layout
 * never sits in a half-synced state.
 */
export function withSyncPref(
  prev: MultiChartLayout,
  key: keyof LayoutSyncPrefs,
  value: boolean,
): MultiChartLayout {
  const sync = { ...prev.sync, [key]: value };
  const active = prev.panes.find((p) => p.id === prev.activePaneId) ?? prev.panes[0]!;
  let panes = prev.panes;
  if (value && key === "symbol") panes = panes.map((p) => ({ ...p, symbol: active.symbol }));
  if (value && key === "interval") {
    panes = panes.map((p) => ({ ...p, timeframe: active.timeframe }));
  }
  return { ...prev, sync, panes };
}

export function withActivePane(prev: MultiChartLayout, paneId: string): MultiChartLayout {
  if (!prev.panes.some((p) => p.id === paneId) || prev.activePaneId === paneId) return prev;
  return { ...prev, activePaneId: paneId };
}

/** Tab / Shift+Tab pane cycling, wrapping at both ends. */
export function cycleActivePane(prev: MultiChartLayout, dir: 1 | -1): MultiChartLayout {
  if (prev.panes.length < 2) return prev;
  const idx = prev.panes.findIndex((p) => p.id === prev.activePaneId);
  const next = prev.panes[(idx + dir + prev.panes.length) % prev.panes.length]!;
  return { ...prev, activePaneId: next.id };
}

/**
 * Pan/zoom (visible-range) propagation decision. Time sync OFF means a
 * pane's canvas is fully independent — scrolling or zooming it must
 * never move another pane. Crosshair sync is separate and never
 * propagates range.
 */
export function shouldPropagateRange(
  sync: LayoutSyncPrefs,
  sourcePaneId: string,
  targetPaneId: string,
): boolean {
  return sync.time && sourcePaneId !== targetPaneId;
}

/** Crosshair propagation decision (position only, never the view). */
export function shouldPropagateCrosshair(
  sync: LayoutSyncPrefs,
  sourcePaneId: string,
  targetPaneId: string,
): boolean {
  return sync.crosshair && sourcePaneId !== targetPaneId;
}

export function activePane(layout: MultiChartLayout): ChartPaneState {
  return layout.panes.find((p) => p.id === layout.activePaneId) ?? layout.panes[0]!;
}

// ── Serialization ────────────────────────────────────────────────────────

export function serializeLayout(layout: MultiChartLayout): string {
  return JSON.stringify(layout);
}

/**
 * Parse a persisted layout, validating every field. Any corruption
 * falls back to a single chart seeded with the current symbol/timeframe
 * rather than breaking the terminal.
 */
export function parseLayout(
  raw: string | null,
  seed: { symbol: string; timeframe: Timeframe },
): MultiChartLayout {
  if (!raw) return singleLayout(seed);
  try {
    const parsed = JSON.parse(raw) as Partial<MultiChartLayout>;
    if (!parsed || typeof parsed !== "object") return singleLayout(seed);
    const kind = LAYOUT_KINDS.includes(parsed.kind as LayoutKind)
      ? (parsed.kind as LayoutKind)
      : "single";
    const count = LAYOUT_PANE_COUNT[kind];
    const rawPanes = Array.isArray(parsed.panes) ? parsed.panes : [];
    const panes: ChartPaneState[] = [];
    for (let i = 0; i < count; i++) {
      const rp = rawPanes[i] as Partial<ChartPaneState> | undefined;
      const symbol =
        rp && typeof rp.symbol === "string" && rp.symbol.trim() !== "" ? rp.symbol : seed.symbol;
      const timeframe =
        (rp ? parseInterval(rp.timeframe)?.id : undefined) ??
        timeframeLadder(seed.timeframe, count)[i]!;
      panes.push({
        id: rp && typeof rp.id === "string" && rp.id !== "" ? rp.id : nextPaneId(),
        symbol,
        timeframe,
      });
    }
    // De-dupe ids (hand-edited / merged / pre-fix blobs) so every pane
    // has its own identity. The replacement must be checked against the
    // seen set — an unchecked generator can reissue an existing id and
    // the corruption survives every reload.
    const seen = new Set<string>();
    for (const pane of panes) {
      if (seen.has(pane.id)) pane.id = nextPaneId(seen);
      seen.add(pane.id);
    }
    const activePaneId = panes.some((p) => p.id === parsed.activePaneId)
      ? (parsed.activePaneId as string)
      : panes[0]!.id;
    const rawSync = (parsed.sync ?? {}) as Partial<LayoutSyncPrefs>;
    const sync: LayoutSyncPrefs = {
      symbol: typeof rawSync.symbol === "boolean" ? rawSync.symbol : DEFAULT_LAYOUT_SYNC.symbol,
      interval:
        typeof rawSync.interval === "boolean" ? rawSync.interval : DEFAULT_LAYOUT_SYNC.interval,
      crosshair:
        typeof rawSync.crosshair === "boolean"
          ? rawSync.crosshair
          : DEFAULT_LAYOUT_SYNC.crosshair,
      time: typeof rawSync.time === "boolean" ? rawSync.time : DEFAULT_LAYOUT_SYNC.time,
    };
    return { kind, panes, activePaneId, sync };
  } catch {
    return singleLayout(seed);
  }
}

// ── Persistence (scoped cache + hub KV entity `layout:multi`) ───────────

export const LAYOUT_STORAGE_BASE = "kandl_multi_layout_v1";
export const LAYOUT_SYNC_KEY = "layout:multi";
export const LAYOUT_UPDATED_EVENT = "kandl-multi-layout-updated";

export function readStoredLayout(seed: {
  symbol: string;
  timeframe: Timeframe;
}): MultiChartLayout {
  return parseLayout(readSectionScoped(LAYOUT_STORAGE_BASE), seed);
}

/** Write-through: scoped cache immediately, account copy debounced. */
export function persistLayout(layout: MultiChartLayout): void {
  writeSectionScoped(LAYOUT_STORAGE_BASE, serializeLayout(layout));
  markSyncDirty(LAYOUT_SYNC_KEY);
}

/** Sync entity `layout:multi` — local value for upload. */
export function readLayoutSyncValue(): string | null {
  return readSectionScoped(LAYOUT_STORAGE_BASE);
}

/**
 * Sync entity `layout:multi` — apply the account copy: scoped cache +
 * window event so TradingPage re-reads and re-renders live.
 */
export function applyLayoutSyncValue(value: string): void {
  // Validate before caching so a corrupt server blob can't wedge the UI.
  const layout = parseLayout(value, { symbol: "XAUUSD", timeframe: "15m" });
  writeSectionScoped(LAYOUT_STORAGE_BASE, serializeLayout(layout));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(LAYOUT_UPDATED_EVENT));
  }
}

/** CSS grid classes per layout kind (desktop; mobile shows one pane). */
export const LAYOUT_GRID_CLASS: Record<string, string> = {
  single: "grid-cols-1 grid-rows-1",
  "two-cols": "grid-cols-2 grid-rows-1",
  "two-rows": "grid-cols-1 grid-rows-2",
  "three-cols": "grid-cols-3 grid-rows-1",
  "three-main": "grid-cols-2 grid-rows-2",
  "four-grid": "grid-cols-2 grid-rows-2",
};

export function paneCellClass(kind: string, index: number, isActive: boolean): string {
  return cn(
    "relative min-h-0 min-w-0 overflow-hidden",
    kind === "three-main" && index === 0 && "row-span-2",
    // Subtle active highlight: hairline inset, no saturated badge.
    isActive
      ? "shadow-[inset_0_0_0_1px_rgba(140,140,140,0.55)]"
      : "shadow-[inset_0_0_0_1px_transparent]",
  );
}

