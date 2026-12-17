import { safeStorage } from "./safe-storage.ts";

export type AlertSoundId = "chime" | "ping" | "bell" | "digital" | "radar" | "siren" | "none";

export interface AlertSoundOption {
  id: AlertSoundId;
  label: string;
}

export const ALERT_SOUND_OPTIONS: readonly AlertSoundOption[] = [
  { id: "chime", label: "TradingView Chime" },
  { id: "ping", label: "Crystal Ping" },
  { id: "bell", label: "Execution Bell" },
  { id: "digital", label: "Digital Beep" },
  { id: "radar", label: "Sonar Pulse" },
  { id: "siren", label: "Alert Siren" },
  { id: "none", label: "Silent" },
];

const SOUND_KEY = "kandl_alert_sound";
const MUTE_KEY = "kandl_alert_muted";
const VOLUME_KEY = "kandl_alert_volume";

/** Map legacy sound IDs ("cash", "double_beep") onto canonical IDs so saved alerts stay valid. */
export function normalizeAlertSoundId(raw?: string | null): AlertSoundId | null {
  if (!raw) return null;
  if (raw === "cash") return "bell";
  if (raw === "double_beep") return "digital";
  if (ALERT_SOUND_OPTIONS.some((o) => o.id === raw)) return raw as AlertSoundId;
  return null;
}

export function getAlertSoundPreference(): AlertSoundId {
  return normalizeAlertSoundId(safeStorage.getItem(SOUND_KEY)) ?? "chime";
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
  return 0.85;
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

function createMasterOutput(ctx: AudioContext): AudioNode {
  if (typeof ctx.createDynamicsCompressor === "function") {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.setValueAtTime(-6, ctx.currentTime);
    comp.knee.setValueAtTime(6, ctx.currentTime);
    comp.ratio.setValueAtTime(8, ctx.currentTime);
    comp.attack.setValueAtTime(0.003, ctx.currentTime);
    comp.release.setValueAtTime(0.12, ctx.currentTime);
    comp.connect(ctx.destination);
    return comp;
  }
  return ctx.destination;
}

function scheduleTone(
  ctx: AudioContext,
  dest: AudioNode,
  freq: number,
  startSec: number,
  durSec: number,
  gainPeak: number,
  type: OscillatorType = "sine",
  endFreq?: number,
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, startSec);
  if (endFreq && endFreq !== freq) {
    osc.frequency.exponentialRampToValueAtTime(endFreq, startSec + durSec);
  }
  gain.gain.setValueAtTime(0.0001, startSec);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.001, gainPeak), startSec + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, startSec + durSec);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(startSec);
  osc.stop(startSec + durSec + 0.02);
}

/**
 * Play one of the built-in alert sounds via Web Audio API.
 * Each sound has a distinct timbre, pitch, and rhythmic envelope, routed through
 * a soft dynamics limiter for strong, crisp, distortion-free alert volume.
 * Respects mute/volume unless `force = true` (used for preview button).
 */
export function playAlertSound(soundId?: string, opts?: { force?: boolean }): void {
  if (!opts?.force && isAlertSoundMuted()) return;
  const chosen = normalizeAlertSoundId(soundId) ?? getAlertSoundPreference();
  if (chosen === "none") return;

  const ctx = getAudioContext();
  if (!ctx) return;

  if (ctx.state === "suspended" && typeof ctx.resume === "function") {
    void ctx.resume().catch(() => {});
  }

  // Strong, clear trading-desk loudness (boosted ~3.3x over previous whisper gain)
  const vol = Math.max(0.18, getAlertSoundVolume()) * 0.92;
  const master = createMasterOutput(ctx);
  const now = ctx.currentTime;
  let totalDur = 0.72;

  try {
    if (chosen === "chime") {
      // Warm ascending major-fifth TradingView chime (E5 -> B5 + octave shimmer)
      scheduleTone(ctx, master, 659.25, now, 0.28, vol, "triangle");
      scheduleTone(ctx, master, 1318.5, now, 0.2, vol * 0.35, "sine");
      scheduleTone(ctx, master, 987.77, now + 0.14, 0.46, vol * 0.98, "triangle");
      scheduleTone(ctx, master, 1975.53, now + 0.14, 0.3, vol * 0.3, "sine");
      totalDur = 0.7;
    } else if (chosen === "ping") {
      // Bright glassy crystal ping (C7 + C6 body + C8 shimmer)
      scheduleTone(ctx, master, 2093.0, now, 0.58, vol * 0.9, "sine");
      scheduleTone(ctx, master, 1046.5, now, 0.42, vol * 0.55, "triangle");
      scheduleTone(ctx, master, 4186.0, now, 0.24, vol * 0.32, "sine");
      totalDur = 0.68;
    } else if (chosen === "bell") {
      // Classic 3-note metallic trading desk bell (C6 -> E6 -> G6)
      scheduleTone(ctx, master, 1046.5, now, 0.18, vol * 0.9, "triangle");
      scheduleTone(ctx, master, 1318.5, now + 0.09, 0.2, vol * 0.95, "triangle");
      scheduleTone(ctx, master, 1567.98, now + 0.18, 0.46, vol, "triangle");
      scheduleTone(ctx, master, 3135.96, now + 0.18, 0.2, vol * 0.32, "sine");
      totalDur = 0.74;
    } else if (chosen === "digital") {
      // Crisp 3-pulse retro-tech square beep (D6 staccato)
      scheduleTone(ctx, master, 1174.66, now, 0.09, vol * 0.72, "square");
      scheduleTone(ctx, master, 1174.66, now + 0.12, 0.09, vol * 0.72, "square");
      scheduleTone(ctx, master, 1567.98, now + 0.24, 0.16, vol * 0.78, "square");
      totalDur = 0.52;
    } else if (chosen === "radar") {
      // Punchy sonar sweep + echo
      scheduleTone(ctx, master, 329.63, now, 0.36, vol, "triangle", 440.0);
      scheduleTone(ctx, master, 659.25, now, 0.32, vol * 0.45, "sine", 880.0);
      scheduleTone(ctx, master, 329.63, now + 0.38, 0.34, vol * 0.6, "triangle", 440.0);
      totalDur = 0.82;
    } else if (chosen === "siren") {
      // Urgent alternating two-tone alert sweep (F#5 <-> C#6)
      scheduleTone(ctx, master, 739.99, now, 0.19, vol * 0.78, "sawtooth", 1108.73);
      scheduleTone(ctx, master, 1108.73, now + 0.2, 0.19, vol * 0.78, "sawtooth", 739.99);
      scheduleTone(ctx, master, 739.99, now + 0.4, 0.24, vol * 0.78, "sawtooth", 1108.73);
      totalDur = 0.74;
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, Math.ceil(totalDur * 1000) + 120);
  } catch {
    void ctx.close().catch(() => {});
  }
}
