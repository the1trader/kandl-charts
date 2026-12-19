import type { DrawingLine } from "../../../pages/trading/constants";

/**
 * Live tracking for the long/short position tool — derived state only.
 *
 * A position drawing is a plan (entry / stop / target anchors); this module
 * evaluates that plan against the pane's candles from the entry anchor
 * forward plus the live tick, producing the state the renderer paints:
 * pending → open (in profit / in drawdown) → TP hit / SL hit / ambiguous.
 * Nothing here mutates the drawing or its sync payload — the same inputs
 * always re-derive the same state, so a reload re-evaluates from candles.
 *
 * Hit rules (first wick touch wins):
 * - A candle whose open is already beyond TP/SL gapped through the level:
 *   the hit is at the open (the gap price), and it beats any opposite wick
 *   later in that candle because the open is the candle's first price.
 * - A candle whose range touches BOTH TP and SL (open between them) is
 *   `ambiguous`: intrabar order is unknowable from OHLC, so we flag it
 *   instead of faking a winner.
 * - The candle containing the entry anchor is only scanned when the anchor
 *   sits exactly on its open time; a mid-candle anchor starts at the next
 *   candle (the containing candle's wicks may predate the entry).
 * - The live tick is applied after the candle scan: crossing TP/SL on the
 *   tick is a hit at the tick price/time. Replay passes no live tick and a
 *   cutoff at the replay cursor, so evaluation never sees past the cursor.
 */

export interface PositionCandle {
  /** Candle open time, unix seconds. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

/** How the current price should be labelled — never fake "live". */
export type PositionMarketMode = "live" | "closed" | "replay";

export type PositionLiveStatus = "pending" | "open" | "tp-hit" | "sl-hit" | "ambiguous";

export interface PositionHit {
  kind: "tp" | "sl";
  /** Candle open time (or tick time) of the hit, unix seconds. */
  time: number;
  /** Price the level was hit at — the gap open when `gap` is true. */
  price: number;
  gap: boolean;
}

export interface PositionLiveState {
  status: PositionLiveStatus;
  side: "long" | "short";
  entry: number;
  stop: number;
  target: number;
  /** Live/last price while open; the hit price once completed. */
  currentPrice: number | null;
  /**
   * Signed R multiple: unrealized while open, realized at the hit price
   * once completed. Null while pending or ambiguous (outcome unknown).
   */
  rMultiple: number | null;
  /** Directional % move from entry (positive = in profit). */
  pct: number | null;
  /** Open positions only: current price is on the profit side of entry. */
  inProfit: boolean;
  /**
   * Signed progress through the zones: +1 at TP, −1 at SL, 0 at entry.
   * Clamped to [−1, 1] for the progress fill; null while pending.
   */
  zoneFraction: number | null;
  /** Best / worst excursion in R over evaluated candles (+ live tick). */
  mfeR: number;
  maeR: number;
  hit: PositionHit | null;
  /** Candle time both levels were touched, when status is ambiguous. */
  ambiguousTime: number | null;
  /** Candles scanned from the entry anchor (excludes pre-entry bars). */
  barsEvaluated: number;
  /** Time of the newest data the state is based on, unix seconds. */
  asOfTime: number | null;
}

export interface EvaluatePositionOptions {
  /** Ignore candles/ticks after this time (replay cursor), unix seconds. */
  cutoffTime?: number | null;
  /** Live/last tick price applied after the candle scan. */
  livePrice?: number | null;
  /** Tick time, unix seconds. */
  liveTime?: number | null;
}

type PositionDrawing = Pick<
  DrawingLine,
  "side" | "price" | "stopPrice" | "targetPrice" | "time"
>;

/**
 * Effective TP/SL levels for a position, normalized by DIRECTION.
 *
 * Placement historically stored the drag-release price as `targetPrice`
 * and mirrored `stopPrice` opposite — so a long dragged DOWN (or a short
 * dragged UP) saved target on the loss side and stop on the profit side,
 * and every identity-based surface painted the profit zone in the loss
 * colour. Direction is the ground truth for which side of entry is
 * profit: when BOTH stored levels sit on the wrong sides, their
 * identities swap (target = the profit-side level, stop = the loss-side
 * level). Geometry and prices never change — the same two levels, named
 * by the side of entry they are on — so existing saved drawings render
 * and track correctly without a data migration. Degenerate geometry
 * (a level exactly on entry, or both levels on one side, e.g. mid-drag
 * across entry) keeps the stored identities; zone colours still follow
 * side-of-entry in the renderer, so nothing paints inverted.
 */
export interface PositionLevels {
  side: "long" | "short";
  entry: number;
  /** Effective stop: the level on the loss side of entry. */
  stop: number;
  /** Effective target: the level on the profit side of entry. */
  target: number;
  /** True when stored target/stop identities were inverted for the side. */
  swapped: boolean;
}

export function effectivePositionLevels(
  d: Pick<DrawingLine, "side" | "price" | "stopPrice" | "targetPrice">,
): PositionLevels | null {
  const entry = d.price;
  const stop = d.stopPrice;
  const target = d.targetPrice;
  if (
    !Number.isFinite(entry) ||
    stop == null ||
    target == null ||
    !Number.isFinite(stop) ||
    !Number.isFinite(target)
  ) {
    return null;
  }
  const side = d.side === "short" ? "short" : "long";
  const dir = side === "short" ? -1 : 1;
  const targetOnLossSide = dir * (target - entry) < 0;
  const stopOnProfitSide = dir * (stop - entry) > 0;
  if (targetOnLossSide && stopOnProfitSide) {
    return { side, entry, stop: target, target: stop, swapped: true };
  }
  // Normal (target profit-side / stop loss-side) and degenerate cases
  // keep stored identities.
  return { side, entry, stop, target, swapped: false };
}

/**
 * Copy of the drawing with stop/target identities normalized by
 * direction (same prices, swapped fields only when inverted). Feed this
 * to the calculator / settings readouts so RR, TP/SL money and labels
 * agree with the zones; never persist it back over the user's drawing
 * implicitly — the stored geometry is untouched.
 */
export function normalizedPositionDrawing<T extends PositionDrawing>(d: T): T {
  const levels = effectivePositionLevels(d);
  if (levels == null || !levels.swapped) return d;
  return { ...d, stopPrice: levels.stop, targetPrice: levels.target };
}

/**
 * Is `level` on the profit side of entry for this direction?
 * Long: above entry. Short: below entry. Exactly on entry: neither.
 */
export function isProfitSide(
  side: "long" | "short",
  entry: number,
  level: number,
): boolean {
  return (side === "short" ? -1 : 1) * (level - entry) > 0;
}

interface ScanResult {
  status: PositionLiveStatus;
  hit: PositionHit | null;
  ambiguousTime: number | null;
  mfeR: number;
  maeR: number;
  barsEvaluated: number;
  lastClose: number | null;
  lastTime: number | null;
  /** True when the entry anchor is after every evaluated candle. */
  pending: boolean;
}

function scanCandles(
  side: "long" | "short",
  entry: number,
  stop: number,
  target: number,
  entryTime: number | null,
  candles: readonly PositionCandle[],
  cutoffTime: number | null,
): ScanResult {
  const dir = side === "short" ? -1 : 1;
  const riskDist = Math.abs(entry - stop);
  const rOf = (price: number) => (riskDist > 0 ? (dir * (price - entry)) / riskDist : 0);
  // Favourable / adverse extremes of a candle in trade direction.
  const fav = (c: PositionCandle) => (dir === 1 ? c.high : c.low);
  const adv = (c: PositionCandle) => (dir === 1 ? c.low : c.high);
  const touchesTp = (c: PositionCandle) =>
    dir === 1 ? c.high >= target : c.low <= target;
  const touchesSl = (c: PositionCandle) => (dir === 1 ? c.low <= stop : c.high >= stop);
  const gappedTp = (c: PositionCandle) => (dir === 1 ? c.open >= target : c.open <= target);
  const gappedSl = (c: PositionCandle) => (dir === 1 ? c.open <= stop : c.open >= stop);

  let mfeR = 0;
  let maeR = 0;
  let bars = 0;
  let lastClose: number | null = null;
  let lastTime: number | null = null;
  let started = entryTime == null;

  for (const c of candles) {
    if (!Number.isFinite(c.time) || !Number.isFinite(c.close)) continue;
    if (cutoffTime != null && c.time > cutoffTime) break;
    if (!started) {
      // Start at the first candle opening at/after the entry anchor. A
      // mid-candle anchor skips its containing candle (see module doc).
      if (c.time < entryTime!) continue;
      started = true;
    }
    bars += 1;
    lastClose = c.close;
    lastTime = c.time;

    // Gap-through: the open is the candle's first price, so a level the
    // open already crossed was hit before anything else in the candle.
    if (gappedTp(c) || gappedSl(c)) {
      const kind = gappedTp(c) ? "tp" : "sl";
      // Excursions stop at the exit: only the favourable extreme counts
      // for a TP gap (adverse wick printed after), and vice versa.
      if (kind === "tp") mfeR = Math.max(mfeR, rOf(fav(c)));
      else maeR = Math.min(maeR, rOf(adv(c)));
      return {
        status: kind === "tp" ? "tp-hit" : "sl-hit",
        hit: { kind, time: c.time, price: c.open, gap: true },
        ambiguousTime: null,
        mfeR,
        maeR,
        barsEvaluated: bars,
        lastClose,
        lastTime,
        pending: false,
      };
    }

    const tp = touchesTp(c);
    const sl = touchesSl(c);
    if (tp && sl) {
      // Both wicks in one candle: both excursions happened, order unknown.
      mfeR = Math.max(mfeR, rOf(fav(c)));
      maeR = Math.min(maeR, rOf(adv(c)));
      return {
        status: "ambiguous",
        hit: null,
        ambiguousTime: c.time,
        mfeR,
        maeR,
        barsEvaluated: bars,
        lastClose,
        lastTime,
        pending: false,
      };
    }
    if (tp || sl) {
      // Count the hit level as the excursion; the opposite wick of the hit
      // candle may have printed after the exit, so it is not counted.
      if (tp) mfeR = Math.max(mfeR, rOf(target));
      else maeR = Math.min(maeR, rOf(stop));
      return {
        status: tp ? "tp-hit" : "sl-hit",
        hit: { kind: tp ? "tp" : "sl", time: c.time, price: tp ? target : stop, gap: false },
        ambiguousTime: null,
        mfeR,
        maeR,
        barsEvaluated: bars,
        lastClose,
        lastTime,
        pending: false,
      };
    }

    mfeR = Math.max(mfeR, rOf(fav(c)));
    maeR = Math.min(maeR, rOf(adv(c)));
  }

  return {
    status: started ? "open" : "pending",
    hit: null,
    ambiguousTime: null,
    mfeR,
    maeR,
    barsEvaluated: bars,
    lastClose,
    lastTime,
    pending: !started,
  };
}

/**
 * Evaluate one position drawing against candles (+ optional live tick).
 * Returns null when the drawing lacks the geometry to track (no stop or
 * target, or a zero risk distance).
 */
export function evaluatePosition(
  d: PositionDrawing,
  candles: readonly PositionCandle[],
  opts: EvaluatePositionOptions = {},
): PositionLiveState | null {
  // Direction-normalized levels: an inverted-anchor legacy drawing
  // tracks TP on the profit side and SL on the loss side (see
  // effectivePositionLevels) instead of reporting a profit-side touch
  // as "SL hit".
  const levels = effectivePositionLevels(d);
  if (levels == null || Math.abs(levels.entry - levels.stop) === 0) {
    return null;
  }
  const { entry, stop, target, side } = levels;
  const entryTime = d.time != null && Number.isFinite(d.time) ? d.time : null;
  const cutoffTime = opts.cutoffTime ?? null;

  const scan = scanCandles(side, entry, stop, target, entryTime, candles, cutoffTime);
  const base = finalizeState(side, entry, stop, target, scan);
  return applyLiveTick(base, entryTime, opts);
}

/** Build the public state from a candle scan (no live tick applied yet). */
function finalizeState(
  side: "long" | "short",
  entry: number,
  stop: number,
  target: number,
  scan: ScanResult,
): PositionLiveState {
  const dir = side === "short" ? -1 : 1;
  const riskDist = Math.abs(entry - stop);
  const rewardDist = Math.abs(target - entry);
  const currentPrice = scan.hit ? scan.hit.price : scan.lastClose;
  const pending = scan.status === "pending";
  const ambiguous = scan.status === "ambiguous";
  return {
    status: scan.status,
    side,
    entry,
    stop,
    target,
    currentPrice: pending ? null : currentPrice,
    rMultiple:
      pending || ambiguous || currentPrice == null
        ? null
        : (dir * (currentPrice - entry)) / riskDist,
    pct:
      pending || ambiguous || currentPrice == null || entry === 0
        ? null
        : ((dir * (currentPrice - entry)) / entry) * 100,
    inProfit: currentPrice != null && dir * (currentPrice - entry) > 0,
    zoneFraction:
      pending || currentPrice == null
        ? null
        : clampZone(dir * (currentPrice - entry), rewardDist, riskDist),
    mfeR: scan.mfeR,
    maeR: scan.maeR,
    hit: scan.hit,
    ambiguousTime: scan.ambiguousTime,
    barsEvaluated: scan.barsEvaluated,
    asOfTime: scan.lastTime,
  };
}

/**
 * Apply the live/last tick to a candle-scan state. Only while open (or
 * pending with the entry anchor already in the past — placed seconds ago,
 * no candle has opened at/after it yet), only at/after the entry anchor,
 * and never past the replay cutoff. Pure: returns a new state.
 */
function applyLiveTick(
  base: PositionLiveState,
  entryTime: number | null,
  opts: EvaluatePositionOptions,
): PositionLiveState {
  const livePrice =
    opts.livePrice != null && Number.isFinite(opts.livePrice) && opts.livePrice > 0
      ? opts.livePrice
      : null;
  if (livePrice == null) return base;
  if (base.status !== "open" && base.status !== "pending") return base;
  const liveTime = opts.liveTime ?? null;
  const cutoffTime = opts.cutoffTime ?? null;
  if (cutoffTime != null && liveTime != null && liveTime > cutoffTime) return base;
  if (entryTime != null && liveTime != null && liveTime < entryTime) return base;
  if (base.status === "pending" && (entryTime == null || liveTime == null)) return base;

  const dir = base.side === "short" ? -1 : 1;
  const riskDist = Math.abs(base.entry - base.stop);
  const rewardDist = Math.abs(base.target - base.entry);
  const r = (dir * (livePrice - base.entry)) / riskDist;
  const tp = dir === 1 ? livePrice >= base.target : livePrice <= base.target;
  const sl = dir === 1 ? livePrice <= base.stop : livePrice >= base.stop;
  const hit: PositionHit | null =
    tp || sl
      ? {
          kind: tp ? "tp" : "sl",
          time: liveTime ?? base.asOfTime ?? entryTime ?? 0,
          price: livePrice,
          gap: false,
        }
      : null;
  return {
    ...base,
    status: hit ? (hit.kind === "tp" ? "tp-hit" : "sl-hit") : "open",
    currentPrice: livePrice,
    rMultiple: r,
    pct: base.entry === 0 ? null : ((dir * (livePrice - base.entry)) / base.entry) * 100,
    inProfit: dir * (livePrice - base.entry) > 0,
    zoneFraction: clampZone(dir * (livePrice - base.entry), rewardDist, riskDist),
    mfeR: Math.max(base.mfeR, r),
    maeR: Math.min(base.maeR, r),
    hit,
    asOfTime:
      liveTime != null ? Math.max(base.asOfTime ?? liveTime, liveTime) : base.asOfTime,
  };
}

function clampZone(signedDist: number, rewardDist: number, riskDist: number): number {
  if (signedDist >= 0) return rewardDist > 0 ? Math.min(1, signedDist / rewardDist) : 1;
  return riskDist > 0 ? Math.max(-1, signedDist / riskDist) : -1;
}

/**
 * Memoizing evaluator for the render loop. The candle scan is cached per
 * drawing geometry + candle-array identity + cutoff, so per-tick updates
 * only re-apply the cheap live overlay instead of rescanning history.
 * Geometry edits (dragging entry/TP/SL) change the key and rescan.
 */
export interface PositionLiveEvaluator {
  evaluate(
    d: PositionDrawing & { id: string },
    candles: readonly PositionCandle[],
    opts?: EvaluatePositionOptions,
  ): PositionLiveState | null;
}

export function createPositionLiveEvaluator(): PositionLiveEvaluator {
  const cache = new Map<string, { key: string; state: PositionLiveState | null }>();
  return {
    evaluate(d, candles, opts = {}) {
      // The live tick is deliberately NOT part of the cache key: when only
      // the tick moved we still recompute, but evaluatePosition's scan is
      // the expensive part — so cache the no-live state and overlay.
      const key = [
        d.side ?? "long",
        d.price,
        d.stopPrice ?? "",
        d.targetPrice ?? "",
        d.time ?? "",
        opts.cutoffTime ?? "",
        candles.length,
        candles[0]?.time ?? "",
        candles[candles.length - 1]?.time ?? "",
        candles[candles.length - 1]?.close ?? "",
        candles[candles.length - 1]?.high ?? "",
        candles[candles.length - 1]?.low ?? "",
      ].join("|");
      const hitEntry = cache.get(d.id);
      let base: PositionLiveState | null;
      // Key covers geometry + cutoff + candle span/last-bar extremes, so
      // a fresh merged-live array with identical content still hits.
      if (hitEntry && hitEntry.key === key) {
        base = hitEntry.state;
      } else {
        base = evaluatePosition(d, candles, { cutoffTime: opts.cutoffTime ?? null });
        cache.set(d.id, { key, state: base });
      }
      if (base == null) return null;
      // Per-tick path: overlay the tick on the cached scan — no rescan.
      const entryTime = d.time != null && Number.isFinite(d.time) ? d.time : null;
      return applyLiveTick(base, entryTime, opts);
    },
  };
}

/**
 * Merge the forming live candle into the history array for evaluation:
 * replaces the same-bucket bar (widening high/low, taking the live close)
 * or appends a newer bucket. Returns the original array when the live bar
 * adds nothing, preserving identity for the evaluator cache.
 */
export function mergeLiveCandle(
  candles: readonly PositionCandle[],
  live: PositionCandle | null,
): readonly PositionCandle[] {
  if (!live || !Number.isFinite(live.time) || !Number.isFinite(live.close)) return candles;
  const last = candles[candles.length - 1];
  if (!last) return [live];
  if (live.time < last.time) return candles;
  if (live.time === last.time) {
    const merged: PositionCandle = {
      time: last.time,
      open: last.open,
      high: Math.max(last.high, live.high, live.close),
      low: Math.min(last.low, live.low, live.close),
      close: live.close,
    };
    if (
      merged.high === last.high &&
      merged.low === last.low &&
      merged.close === last.close
    ) {
      return candles;
    }
    return [...candles.slice(0, -1), merged];
  }
  return [...candles, live];
}

/** "+0.85R" / "−1.00R" / "0.00R". */
export function formatR(r: number): string {
  const sign = r > 0 ? "+" : r < 0 ? "−" : "";
  return `${sign}${Math.abs(r).toFixed(2)}R`;
}

/** Short clock/date label for a hit time (unix seconds). */
export function formatHitTime(timeSec: number): string {
  const d = new Date(timeSec * 1000);
  const today = new Date();
  const sameDay =
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate();
  const clock = d.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  if (sameDay) return clock;
  const date = d.toLocaleDateString(undefined, { day: "2-digit", month: "short" });
  return `${date} ${clock}`;
}
