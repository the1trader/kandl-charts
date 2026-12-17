/**
 * TradingView-style Bar Replay — pure state logic.
 *
 * Client-side and account-free: replay slices the already-loaded candles
 * up to a cursor bar and steps forward through them. Works in demo mode
 * and with no hub/trading account (unlike session replay, which replays a
 * trading account's day from the server).
 */

export type BarReplayStatus = "idle" | "armed" | "active";

export interface BarReplayState {
  status: BarReplayStatus;
  /** Index of the last visible bar while active; -1 otherwise. */
  index: number;
  playing: boolean;
  /** Bars advanced per second while playing. */
  speed: number;
}

export const BAR_REPLAY_SPEEDS = [0.5, 1, 2, 5, 10] as const;

export const BAR_REPLAY_IDLE: BarReplayState = {
  status: "idle",
  index: -1,
  playing: false,
  speed: 1,
};

/** Normalize a candle timestamp (seconds or milliseconds) to unix seconds. */
export function candleTimeSec(time: number): number {
  if (!Number.isFinite(time) || time <= 0) return Number.NaN;
  return time >= 1_000_000_000_000 ? Math.floor(time / 1000) : Math.floor(time);
}

export function clampReplayIndex(index: number, totalBars: number): number {
  if (totalBars <= 0) return -1;
  return Math.min(totalBars - 1, Math.max(0, Math.floor(index)));
}

/**
 * Index of the bar nearest to `timeSec` (the bar the user clicked).
 * Returns -1 when there are no bars. Clicking past the last bar starts
 * replay at the last bar; clicking before the first starts at the first.
 */
export function findReplayStartIndex(
  candles: ReadonlyArray<{ time: number }>,
  timeSec: number,
): number {
  if (candles.length === 0 || !Number.isFinite(timeSec)) return -1;
  let best = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < candles.length; i++) {
    const t = candleTimeSec(candles[i]!.time);
    if (!Number.isFinite(t)) continue;
    const dist = Math.abs(t - timeSec);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

/** Candles visible at the replay cursor (inclusive). Idle/armed = all. */
export function sliceReplayCandles<T>(candles: readonly T[], state: BarReplayState): T[] {
  if (state.status !== "active" || state.index < 0) return [...candles];
  return candles.slice(0, clampReplayIndex(state.index, candles.length) + 1);
}

export function startBarReplay(
  state: BarReplayState,
  candles: ReadonlyArray<{ time: number }>,
  timeSec: number,
): BarReplayState {
  const index = findReplayStartIndex(candles, timeSec);
  if (index < 0) return { ...state, status: "idle", index: -1, playing: false };
  return { ...state, status: "active", index, playing: false };
}

export function stepBarReplay(
  state: BarReplayState,
  totalBars: number,
  delta = 1,
): BarReplayState {
  if (state.status !== "active") return state;
  const index = clampReplayIndex(state.index + delta, totalBars);
  // Reaching the last bar pauses playback (TradingView stops at realtime).
  const playing = state.playing && index < totalBars - 1;
  return { ...state, index, playing };
}

export function seekBarReplay(
  state: BarReplayState,
  totalBars: number,
  index: number,
): BarReplayState {
  if (state.status !== "active") return state;
  const clamped = clampReplayIndex(index, totalBars);
  return { ...state, index: clamped, playing: state.playing && clamped < totalBars - 1 };
}

/** Milliseconds between bar advances at the given speed (bars/second). */
export function replayIntervalMs(speed: number): number {
  const safe = Number.isFinite(speed) && speed > 0 ? speed : 1;
  return Math.max(50, Math.round(1000 / safe));
}
