import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALERT_SOUND_OPTIONS,
  normalizeAlertSoundId,
  playAlertSound,
} from "../alertSounds.ts";

interface RecordedOsc {
  type: OscillatorType;
  freqs: number[];
}

function installFakeAudioContext() {
  const recorded: RecordedOsc[] = [];

  class FakeAudioParam {
    private readonly log: number[];
    constructor(log: number[] = []) {
      this.log = log;
    }
    setValueAtTime(v: number) {
      this.log.push(Math.round(v));
      return this;
    }
    exponentialRampToValueAtTime(v: number) {
      this.log.push(Math.round(v));
      return this;
    }
  }

  class FakeAudioContext {
    currentTime = 0;
    destination = {};
    createOscillator() {
      const entry: RecordedOsc = { type: "sine", freqs: [] };
      recorded.push(entry);
      return {
        get type() {
          return entry.type;
        },
        set type(t: OscillatorType) {
          entry.type = t;
        },
        frequency: new FakeAudioParam(entry.freqs),
        connect: () => ({}),
        start: () => {},
        stop: () => {},
      };
    }
    createGain() {
      return {
        gain: new FakeAudioParam(),
        connect: () => ({}),
      };
    }
    close() {
      return Promise.resolve();
    }
  }

  vi.stubGlobal("AudioContext", FakeAudioContext);
  return recorded;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("alertSounds", () => {
  it("synthesizes a distinct waveform/frequency signature for every audible alert sound", () => {
    const signatures = new Map<string, string>();
    const audible = ALERT_SOUND_OPTIONS.filter((o) => o.id !== "none");
    expect(audible.length).toBe(6);

    for (const opt of audible) {
      const recorded = installFakeAudioContext();
      playAlertSound(opt.id, { force: true });
      expect(recorded.length).toBeGreaterThan(0);
      const sig = recorded.map((o) => `${o.type}:${o.freqs.join("->")}`).join("|");
      signatures.set(opt.id, sig);
    }

    // Every sound ID must produce a unique acoustic signature.
    expect(new Set(signatures.values()).size).toBe(audible.length);
  });

  it("maps legacy sound ids (cash, double_beep) cleanly and plays nothing for silent", () => {
    expect(normalizeAlertSoundId("cash")).toBe("bell");
    expect(normalizeAlertSoundId("double_beep")).toBe("digital");
    const recorded = installFakeAudioContext();
    playAlertSound("none", { force: true });
    expect(recorded.length).toBe(0);
  });
});
