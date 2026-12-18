import { getHubFeedStatus } from "../adapter/kandl-hub.ts";
import { getAdapter } from "../adapter/registry.ts";
import { intervalMs, parseInterval } from "../pages/trading/intervals.ts";
import {
  detectSeriesAlignment,
  getCandleBucketTime,
  type SessionAlignment,
} from "../pages/trading/utils.ts";
import type { Candle } from "./schemas.ts";

/**
 * 2-tier device-local candle cache (L1 in-memory LRU + L2 IndexedDB) with
 * TradingView-style client-side timeframe resampling.
 *
 * Architecture:
 * 1. Canonical base timeframes (`1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `1d`, `1w`)
 *    are cached in L1 + IndexedDB, patched in O(1) from live WS events, and
 *    refreshed via small tail-delta fetches instead of 1,000-bar reloads.
 * 2. Derived / custom timeframes (`2m`, `3m`, `10m`, `45m`, `2h`, `3h`, `6h`,
 *    `8h`, `12h`, `2d`, `3d`, `2w`, `1M`, `3M`, `6M`, `12M`, etc.) are folded
 *    locally in <1 ms from the best dividing base timeframe using NY-close /
 *    crypto_utc / calendar-month bucket math — zero custom-TF server load and
 *    100% CDN-cacheable base fetches.
 */

const DB_NAME = "kandl-candle-cache-v1";
const STORE_NAME = "series";
const MAX_ENTRIES = 60;
const MAX_BARS_PER_ENTRY = 2000;
const LIVE_PERSIST_DEBOUNCE_MS = 3_000;
/** Minimum interval between server checks when markets are closed (weekends). */
const MIN_REFETCH_COOLDOWN_MS = 30_000;

export const BASE_TIMEFRAMES = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"] as const;
export type BaseTimeframe = (typeof BASE_TIMEFRAMES)[number];
const BASE_TF_SET: ReadonlySet<string> = new Set(BASE_TIMEFRAMES);

export function isBaseTimeframe(tf: string): tf is BaseTimeframe {
  return BASE_TF_SET.has(tf);
}

export interface CachedCandleEntry {
  key: string;
  symbol: string;
  timeframe: string;
  bars: Candle[];
  requestedLimit: number;
  fetchedAt: number;
  updatedAt: number;
}

export interface LiveCandlePatch {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

// L1 in-memory LRU (Map preserves insertion order; delete+set refreshes recency).
const l1 = new Map<string, CachedCandleEntry>();
const persistTimers = new Map<string, ReturnType<typeof setTimeout>>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

function adapterScope(): string {
  try {
    return getAdapter().name || "default";
  } catch {
    return "default";
  }
}

export function makeCacheKey(symbol: string, timeframe: string, scope = adapterScope()): string {
  return `${scope}:${symbol.toUpperCase()}:${timeframe}`;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbGet(key: string): Promise<CachedCandleEntry | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise<CachedCandleEntry | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        const val = req.result as CachedCandleEntry | undefined;
        resolve(val && Array.isArray(val.bars) ? val : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(entry: CachedCandleEntry): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDelete(key: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function setL1(entry: CachedCandleEntry): void {
  l1.delete(entry.key);
  l1.set(entry.key, entry);
  while (l1.size > MAX_ENTRIES) {
    const oldestKey = l1.keys().next().value;
    if (!oldestKey) break;
    l1.delete(oldestKey);
    const t = persistTimers.get(oldestKey);
    if (t) {
      clearTimeout(t);
      persistTimers.delete(oldestKey);
    }
    void idbDelete(oldestKey);
  }
}

function schedulePersist(entry: CachedCandleEntry): void {
  const existing = persistTimers.get(entry.key);
  if (existing) return;
  const timer = setTimeout(() => {
    persistTimers.delete(entry.key);
    const latest = l1.get(entry.key);
    if (latest) void idbPut(latest);
  }, LIVE_PERSIST_DEBOUNCE_MS);
  persistTimers.set(entry.key, timer);
}

/**
 * Ordered base timeframes strictly finer than `targetTf` that cleanly divide
 * its bucket boundaries without straddling (respecting NY-close vs epoch grids).
 */
export function dividingBaseSourcesFor(targetTf: string): BaseTimeframe[] {
  const parsed = parseInterval(targetTf);
  if (!parsed) return [];
  const { count, unit } = parsed;

  if (unit === "m") {
    if (count % 60 === 0) {
      const hours = count / 60;
      const out: BaseTimeframe[] = [];
      if (hours > 1) out.push("1h");
      out.push("30m", "15m", "5m", "1m");
      return out;
    }
    return ([30, 15, 5, 1] as const)
      .filter((d) => d < count && count % d === 0)
      .map((d) => `${d}m` as BaseTimeframe);
  }

  if (unit === "h") {
    const out: BaseTimeframe[] = [];
    if (count > 24 && count % 24 === 0) out.push("1d");
    if (count > 4 && count % 4 === 0) out.push("4h");
    if (count > 1) out.push("1h");
    out.push("30m", "15m", "5m", "1m");
    return out;
  }

  if (unit === "d") {
    const out: BaseTimeframe[] = [];
    if (count > 1) out.push("1d");
    out.push("4h", "1h", "30m", "15m");
    return out;
  }

  if (unit === "w") {
    const out: BaseTimeframe[] = [];
    if (count > 1) out.push("1w");
    out.push("1d", "4h", "1h");
    return out;
  }

  // Months: weekly bars straddle calendar month boundaries, so exclude 1w.
  return ["1d", "4h", "1h"];
}

/**
 * Preferred canonical base timeframe to fetch from the server/CDN when
 * building a derived timeframe cold (mirrors Hub's `upstreamTimeframeFor`).
 */
export function preferredBaseSourceFor(tf: string): BaseTimeframe | null {
  const parsed = parseInterval(tf);
  if (!parsed) return null;
  if (isBaseTimeframe(parsed.id)) return parsed.id;
  const { count, unit } = parsed;
  if (unit === "m") {
    if (count % 60 === 0) return "1h";
    if (count % 15 === 0) return "15m";
    if (count % 5 === 0) return "5m";
    return "1m";
  }
  if (unit === "h") return "1h";
  if (unit === "d" || unit === "w" || unit === "M") return "1d";
  return "15m";
}

function resolveAlignment(
  symbol: string,
  sourceBars: readonly Candle[],
  sourceTf: string,
  explicit?: SessionAlignment,
): SessionAlignment {
  if (explicit) return explicit;
  if (/USDT$/i.test(symbol)) return "crypto_utc";
  const fallback: SessionAlignment = getHubFeedStatus().sessionAlignment ?? "utc";
  return detectSeriesAlignment(sourceBars, sourceTf, fallback);
}

/**
 * Fold sorted finer-timeframe candles into `targetTf` buckets using the exact
 * session alignment (`ny_close` / `crypto_utc` / `utc`).
 */
export function resampleClientBars(
  bars: readonly Candle[],
  targetTf: string,
  alignment: SessionAlignment,
): Candle[] {
  if (bars.length === 0) return [];
  const out: Candle[] = [];
  let cur: Candle | null = null;

  for (const bar of bars) {
    const t = getCandleBucketTime(bar.time * 1000, targetTf, alignment);
    if (!cur || cur.time !== t) {
      if (cur) out.push(cur);
      cur = {
        time: t,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume ?? 0,
      };
    } else if (t === cur.time) {
      if (bar.high > cur.high) cur.high = bar.high;
      if (bar.low < cur.low) cur.low = bar.low;
      cur.close = bar.close;
      cur.volume = (cur.volume ?? 0) + (bar.volume ?? 0);
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Merge two candle arrays into an ascending, deduplicated array.
 * Incoming bars overwrite existing bars at the same timestamp so authoritative
 * server data always wins over stale or tick-synthesized bars.
 */
export function mergeCandles(existing: readonly Candle[], incoming: readonly Candle[]): Candle[] {
  if (existing.length === 0) {
    return incoming.length > MAX_BARS_PER_ENTRY
      ? incoming.slice(incoming.length - MAX_BARS_PER_ENTRY)
      : [...incoming];
  }
  if (incoming.length === 0) {
    return [...existing];
  }
  const byTime = new Map<number, Candle>();
  for (const c of existing) {
    if (Number.isFinite(c.time) && c.time > 0) byTime.set(c.time, c);
  }
  for (const c of incoming) {
    if (Number.isFinite(c.time) && c.time > 0) byTime.set(c.time, c);
  }
  const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  return merged.length > MAX_BARS_PER_ENTRY
    ? merged.slice(merged.length - MAX_BARS_PER_ENTRY)
    : merged;
}

/** Synchronous L1 read for instant 0ms timeframe switching. */
export function getCachedCandlesSync(
  symbol: string,
  timeframe: string,
  scope?: string,
): Candle[] | undefined {
  const key = makeCacheKey(symbol, timeframe, scope);
  const entry = l1.get(key);
  if (!entry || entry.bars.length === 0) return undefined;
  entry.updatedAt = Date.now();
  setL1(entry);
  return entry.bars;
}

/**
 * Synchronous <1ms client-side derivation from any dividing L1 base series.
 * Gives instant 0ms chart rendering on the very first click of a higher or
 * custom timeframe (e.g. `1h` -> `2h`/`4h`, `15m` -> `30m`/`45m`, `1d` -> `1M`).
 */
export function deriveCandlesSync(
  symbol: string,
  targetTf: string,
  options?: { scope?: string; alignment?: SessionAlignment },
): Candle[] | undefined {
  const sources = dividingBaseSourcesFor(targetTf);
  if (sources.length === 0) return undefined;

  let best: Candle[] | undefined;
  for (const srcTf of sources) {
    const srcEntry = l1.get(makeCacheKey(symbol, srcTf, options?.scope));
    if (!srcEntry || srcEntry.bars.length === 0) continue;
    const align = resolveAlignment(symbol, srcEntry.bars, srcTf, options?.alignment);
    const derived = resampleClientBars(srcEntry.bars, targetTf, align);
    if (derived.length > (best?.length ?? 0)) {
      best = derived;
    }
  }
  return best && best.length > 0 ? best : undefined;
}

/** Hydrate from L1 or L2 (IndexedDB). */
export async function getCachedEntry(
  symbol: string,
  timeframe: string,
  scope?: string,
): Promise<CachedCandleEntry | null> {
  const key = makeCacheKey(symbol, timeframe, scope);
  const mem = l1.get(key);
  if (mem) {
    mem.updatedAt = Date.now();
    setL1(mem);
    return mem;
  }
  const disk = await idbGet(key);
  if (disk && disk.bars.length > 0) {
    disk.updatedAt = Date.now();
    setL1(disk);
    return disk;
  }
  return null;
}

/** Store/merge historical bars (e.g. from initial fetch or scrollback) into L1 + L2. */
export function saveCachedCandles(
  symbol: string,
  timeframe: string,
  bars: readonly Candle[],
  requestedLimit: number,
  scope?: string,
  nowMs = Date.now(),
): Candle[] {
  if (bars.length === 0) return [];
  const key = makeCacheKey(symbol, timeframe, scope);
  const prev = l1.get(key);
  const merged = prev ? mergeCandles(prev.bars, bars) : mergeCandles([], bars);
  const entry: CachedCandleEntry = {
    key,
    symbol: symbol.toUpperCase(),
    timeframe,
    bars: merged,
    requestedLimit: Math.max(prev?.requestedLimit ?? 0, requestedLimit),
    fetchedAt: nowMs,
    updatedAt: nowMs,
  };
  setL1(entry);
  void idbPut(entry);
  return merged;
}

function isEntryFresh(entry: CachedCandleEntry, timeframe: string, nowMs: number): boolean {
  if (entry.bars.length === 0) return false;
  const intervalSec = Math.max(60, Math.round(intervalMs(timeframe) / 1000));
  const lastBarSec = entry.bars[entry.bars.length - 1]!.time;
  const ageSec = Math.max(0, Math.floor(nowMs / 1000) - lastBarSec);
  return ageSec <= intervalSec * 1.5 || nowMs - entry.fetchedAt < MIN_REFETCH_COOLDOWN_MS;
}

/**
 * Patch the L1 cache in O(1) when a live WebSocket CandleUpdate arrives.
 * Also rolls any cached derived timeframes for the same symbol so custom
 * intervals stay current in L1 without dedicated WS streams.
 */
export function patchLiveCandleInCache(
  symbol: string,
  timeframe: string,
  bar: LiveCandlePatch,
  scope?: string,
): void {
  const actualScope = scope ?? adapterScope();
  const key = makeCacheKey(symbol, timeframe, actualScope);
  const entry = l1.get(key);

  const ts = bar.timestamp > 1e12 ? Math.floor(bar.timestamp / 1000) : Math.floor(bar.timestamp);
  if (!Number.isFinite(ts) || ts <= 0) return;

  if (entry && entry.bars.length > 0) {
    const last = entry.bars[entry.bars.length - 1]!;
    if (ts >= last.time) {
      const candle: Candle = {
        time: ts,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume ?? (ts === last.time ? (last.volume ?? 0) : 0),
      };
      let nextBars: Candle[];
      if (ts === last.time) {
        nextBars = entry.bars.slice(0, -1);
        nextBars.push(candle);
      } else {
        nextBars = [...entry.bars, candle];
        if (nextBars.length > MAX_BARS_PER_ENTRY) {
          nextBars = nextBars.slice(nextBars.length - MAX_BARS_PER_ENTRY);
        }
      }
      const nextEntry: CachedCandleEntry = {
        ...entry,
        bars: nextBars,
        updatedAt: Date.now(),
      };
      setL1(nextEntry);
      schedulePersist(nextEntry);
    }
  }

  // Roll any derived L1 entries for this symbol whose source list includes `timeframe`.
  if (!isBaseTimeframe(timeframe)) return;
  const prefix = `${actualScope}:${symbol.toUpperCase()}:`;
  for (const [otherKey, otherEntry] of [...l1.entries()]) {
    if (!otherKey.startsWith(prefix) || otherEntry.bars.length === 0) continue;
    const otherTf = otherEntry.timeframe;
    if (isBaseTimeframe(otherTf)) continue;
    if (!dividingBaseSourcesFor(otherTf).includes(timeframe)) continue;

    const align = resolveAlignment(symbol, otherEntry.bars, otherTf);
    const bucketSec = getCandleBucketTime(ts * 1000, otherTf, align);
    const last = otherEntry.bars[otherEntry.bars.length - 1]!;
    if (bucketSec < last.time) continue;

    let nextBars: Candle[];
    if (bucketSec === last.time) {
      const updated: Candle = {
        ...last,
        high: Math.max(last.high, bar.high),
        low: Math.min(last.low, bar.low),
        close: bar.close,
      };
      nextBars = otherEntry.bars.slice(0, -1);
      nextBars.push(updated);
    } else {
      nextBars = [
        ...otherEntry.bars,
        {
          time: bucketSec,
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          volume: bar.volume ?? 0,
        },
      ];
      if (nextBars.length > MAX_BARS_PER_ENTRY) {
        nextBars = nextBars.slice(nextBars.length - MAX_BARS_PER_ENTRY);
      }
    }
    const updatedDerived: CachedCandleEntry = {
      ...otherEntry,
      bars: nextBars,
      updatedAt: Date.now(),
    };
    setL1(updatedDerived);
    schedulePersist(updatedDerived);
  }
}

export interface LoadCandlesOptions {
  scope?: string;
  nowMs?: number;
  alignment?: SessionAlignment;
  /**
   * Optional multi-TF fetcher used to resolve derived intervals (`2h`, `45m`,
   * `1M`, etc.) by fetching/caching their canonical base timeframe (`1h`, `15m`,
   * `1d`) and resampling locally — keeping server traffic 100% on CDN-cacheable
   * base resolutions.
   */
  fetchByTimeframe?: (tf: string, limit: number) => Promise<Candle[]>;
}

/**
 * Cache-first + delta-fetch + client-side resampling candle loader.
 *
 * 1. Fresh cache hit → returns cached bars with 0 network requests.
 * 2. Derived interval (`!isBaseTimeframe`):
 *    - Synthesizes from cached dividing base bars if already warm (0 network requests),
 *    - Or loads/caches the canonical base timeframe (`1h`, `15m`, `1m`, `1d`)
 *      and resamples locally in <1 ms.
 * 3. Slightly stale base cache → delta-fetches ONLY the missing tail bars.
 * 4. Cold base miss → fetches full `limit` once and caches.
 */
export async function loadCandlesCached(
  symbol: string,
  timeframe: string,
  requestedLimit: number,
  fetcher: (limit: number) => Promise<Candle[]>,
  options?: LoadCandlesOptions,
): Promise<Candle[]> {
  const nowMs = options?.nowMs ?? Date.now();
  const scope = options?.scope;
  const canonicalTf = parseInterval(timeframe)?.id ?? timeframe;

  // Derived / custom intervals: prefer client-side resampling over canonical bases.
  if (!isBaseTimeframe(canonicalTf) && options?.fetchByTimeframe) {
    const exactCached = await getCachedEntry(symbol, canonicalTf, scope);
    if (
      exactCached &&
      exactCached.requestedLimit >= requestedLimit &&
      isEntryFresh(exactCached, canonicalTf, nowMs)
    ) {
      return exactCached.bars;
    }

    // Check if any dividing base timeframe is already warm in L1/L2.
    const preferredBase = preferredBaseSourceFor(canonicalTf);
    for (const srcTf of dividingBaseSourcesFor(canonicalTf)) {
      const srcEntry = await getCachedEntry(symbol, srcTf, scope);
      if (!srcEntry || !isEntryFresh(srcEntry, srcTf, nowMs)) continue;
      if (srcEntry.requestedLimit < requestedLimit) continue;
      const align = resolveAlignment(symbol, srcEntry.bars, srcTf, options.alignment);
      const derived = resampleClientBars(srcEntry.bars, canonicalTf, align);
      if (derived.length >= Math.min(requestedLimit, 200) || srcTf === preferredBase) {
        return saveCachedCandles(symbol, canonicalTf, derived, requestedLimit, scope, nowMs);
      }
    }

    // Cold derived TF: fetch & cache the canonical base TF (CDN-friendly & warms
    // sibling intervals like 1h -> 2h/3h/6h/12h for free), then fold locally.
    if (preferredBase) {
      const fetchByTf = options.fetchByTimeframe;
      const baseBars = await loadCandlesCached(
        symbol,
        preferredBase,
        requestedLimit,
        (lim) => fetchByTf(preferredBase, lim),
        { scope, nowMs, alignment: options.alignment },
      );
      if (baseBars.length > 0) {
        const align = resolveAlignment(symbol, baseBars, preferredBase, options.alignment);
        const derived = resampleClientBars(baseBars, canonicalTf, align);
        return saveCachedCandles(symbol, canonicalTf, derived, requestedLimit, scope, nowMs);
      }
    }
  }

  const cached = await getCachedEntry(symbol, canonicalTf, scope);

  if (cached && cached.bars.length > 0 && cached.requestedLimit >= requestedLimit) {
    if (isEntryFresh(cached, canonicalTf, nowMs)) {
      return cached.bars;
    }

    // Small gap: delta-fetch only the missing tail bars (+15 overlap for safety).
    const intervalSec = Math.max(60, Math.round(intervalMs(canonicalTf) / 1000));
    const lastBarSec = cached.bars[cached.bars.length - 1]!.time;
    const ageSec = Math.max(0, Math.floor(nowMs / 1000) - lastBarSec);
    const missingBars = Math.ceil(ageSec / intervalSec);
    if (missingBars < Math.floor(requestedLimit / 2)) {
      const deltaLimit = Math.min(requestedLimit, Math.max(15, missingBars + 15));
      try {
        const delta = await fetcher(deltaLimit);
        return delta.length > 0
          ? saveCachedCandles(symbol, canonicalTf, delta, requestedLimit, scope, nowMs)
          : cached.bars;
      } catch {
        // Offline / transient hub hiccup — serve cached bars instead of blanking.
        return cached.bars;
      }
    }
  }

  // Cold miss or large gap: fetch full window and cache.
  const fresh = await fetcher(requestedLimit);
  if (fresh.length === 0 && cached && cached.bars.length > 0) {
    return cached.bars;
  }
  return saveCachedCandles(symbol, canonicalTf, fresh, requestedLimit, scope, nowMs);
}

/** Test-only reset helper. */
export function __resetCandleCacheForTests(): void {
  l1.clear();
  for (const t of persistTimers.values()) clearTimeout(t);
  persistTimers.clear();
  dbPromise = null;
}
