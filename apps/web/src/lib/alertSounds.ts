import { safeStorage } from "./safe-storage.ts";

export type AlertSoundId = "chime" | "ping" | "double_beep" | "radar" | "cash" | "none";

export interface AlertSoundOption {
  id: AlertSoundId;
  label: string;
}

export const ALERT_SOUND_OPTIONS: readonly AlertSoundOption[] = [
  { id: "chime", label: "TradingView Chime" },
  { id: "ping", label: "Crystal Ping" },
  { id: "double_beep", label: "Double Beep" },
  { id: "radar", label: "Sonar Pulse" },
  { id: "cash", label: "Execution Bell" },
  { id: "none", label: "Silent" },
];

const SOUND_KEY = "kandl_alert_sound";
const MUTE_KEY = "kandl_alert_muted";
const VOLUME_KEY = "kandl_alert_volume";

export function getAlertSoundPreference(): AlertSoundId {
  const saved = safeStorage.getItem(SOUND_KEY);
  if (saved && ALERT_SOUND_OPTIONS.some((o) => o.id === saved)) {
    return saved as AlertSoundId;
  }
  return "chime";
}

export function setAlertSoundPreference(id: AlertSoundId): void {
  safeStorage.setItem(SOUND_KEY, id);
}

export function isAlertSoundMuted(): boolean {
  return safeStorage.getItem(MUTE_KEY) === "true";
}

export function setAlertSoundMuted(muted: boolean): void {
  safeStorage.setItem(MUTE_KEY, String(muted));
}

export function getAlertSoundVolume(): number {
  const raw = Number(safeStorage.getItem(VOLUME_KEY));
  if (Number.isFinite(raw) && raw >= 0 && raw <= 1) return raw;
  return 0.55;
}

export function setAlertSoundVolume(vol: number): void {
  safeStorage.setItem(VOLUME_KEY, String(Math.max(0, Math.min(1, vol))));
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startSec: number,
  durSec: number,
  gainPeak: number,
  type: OscillatorType = "sine",
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, startSec);
  gain.gain.setValueAtTime(0.0001, startSec);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.001, gainPeak), startSec + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, startSec + durSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startSec);
  osc.stop(startSec + durSec + 0.02);
}

/**
 * Play one of the built-in alert sounds via Web Audio API.
 * Respects mute/volume unless `force = true` (used for preview button).
 */
export function playAlertSound(soundId?: string, opts?: { force?: boolean }): void {
  if (!opts?.force && isAlertSoundMuted()) return;
  const chosen = (
    soundId && ALERT_SOUND_OPTIONS.some((o) => o.id === soundId)
      ? soundId
      : getAlertSoundPreference()
  ) as AlertSoundId;
  if (chosen === "none") return;

  const ctx = getAudioContext();
  if (!ctx) return;

  const vol = Math.max(0.05, getAlertSoundVolume()) * 0.25;
  const now = ctx.currentTime;
  let totalDur = 0.55;

  try {
    if (chosen === "chime") {
      scheduleTone(ctx, 880, now, 0.22, vol, "triangle");
      scheduleTone(ctx, 1318.5, now + 0.12, 0.35, vol * 0.95, "sine");
      totalDur = 0.6;
    } else if (chosen === "ping") {
      scheduleTone(ctx, 1567.98, now, 0.42, vol, "sine");
      scheduleTone(ctx, 3135.96, now, 0.18, vol * 0.3, "sine");
      totalDur = 0.55;
    } else if (chosen === "double_beep") {
      scheduleTone(ctx, 987.77, now, 0.12, vol, "square");
      scheduleTone(ctx, 987.77, now + 0.17, 0.14, vol, "square");
      totalDur = 0.45;
    } else if (chosen === "radar") {
      scheduleTone(ctx, 523.25, now, 0.28, vol * 0.9, "sine");
      scheduleTone(ctx, 659.25, now + 0.2, 0.38, vol * 0.75, "sine");
      totalDur = 0.7;
    } else if (chosen === "cash") {
      scheduleTone(ctx, 1046.5, now, 0.14, vol * 0.85, "triangle");
      scheduleTone(ctx, 1318.5, now + 0.09, 0.14, vol * 0.9, "triangle");
      scheduleTone(ctx, 1567.98, now + 0.18, 0.32, vol, "sine");
      totalDur = 0.65;
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, Math.ceil(totalDur * 1000) + 120);
  } catch {
    void ctx.close().catch(() => {});
  }
}
