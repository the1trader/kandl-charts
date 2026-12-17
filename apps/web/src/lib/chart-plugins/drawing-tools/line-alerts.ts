import type { DrawingLine } from "../../../pages/trading/constants";
import { playAlertSound } from "../../alertSounds.ts";

// Client-side line-cross alerts: when the live mid price crosses a drawing that
// has `alertEnabled`, the chart fires an in-session toast + sound. (Server-side
// persistence / offline delivery is a follow-up — there is no trader alert
// backend yet.)

const REFIRE_COOLDOWN_SEC = 30;

/** Price of an alert-enabled line at `timeSec`, or null if it can't cross now. */
export function linePriceAt(d: DrawingLine, timeSec: number): number | null {
  if (!d.alertEnabled) return null;
  if (d.type === "horizontal") return d.price;
  if (d.type === "horizontal-ray") {
    // One-sided: only crosses at/after its start time.
    return d.time == null || timeSec >= d.time ? d.price : null;
  }
  if (d.type === "trendline") {
    if (d.time == null || d.time2 == null || d.price2 == null) return null;
    const dt = d.time2 - d.time;
    if (dt === 0) return null;
    const slope = (d.price2 - d.price) / dt;
    return d.price + slope * (timeSec - d.time);
  }
  return null;
}

/**
 * Drawings whose line the mid price just crossed (between `prevMid` and `mid`),
 * debounced per drawing via `firedAt` (mutated in place).
 */
export function detectCrossings(
  drawings: readonly DrawingLine[],
  prevMid: number,
  mid: number,
  nowSec: number,
  firedAt: Map<string, number>,
): DrawingLine[] {
  const out: DrawingLine[] = [];
  for (const d of drawings) {
    const lp = linePriceAt(d, nowSec);
    if (lp == null) continue;
    if (prevMid < lp === mid < lp) continue; // no straddle → no cross
    if (nowSec - (firedAt.get(d.id) ?? 0) < REFIRE_COOLDOWN_SEC) continue;
    firedAt.set(d.id, nowSec);
    out.push(d);
  }
  return out;
}

/** Play the user's configured in-app alert sound (respects mute/volume).
 *  Pass the Chart Settings sound type so that setting is the source of
 *  truth; without it, falls back to the stored alert-sound preference. */
export function playAlertBeep(soundType?: string): void {
  playAlertSound(soundType);
}
