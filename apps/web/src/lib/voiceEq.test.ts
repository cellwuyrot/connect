import { describe, expect, it } from "vitest";
import { canEnableVoiceMonitor, canUseVoiceEq, clampEqGain, EQ_MAX_DB, EQ_MIN_DB } from "./voiceEq";

describe("voice equalizer policy", () => {
  it("allows equalizer processing whenever a microphone audio track exists", () => {
    expect(canUseVoiceEq(true)).toBe(true);
    expect(canUseVoiceEq(false)).toBe(false);
  });

  it("allows voice monitoring only after joining a voice channel", () => {
    expect(canEnableVoiceMonitor(true, true)).toBe(true);
    expect(canEnableVoiceMonitor(true, false)).toBe(false);
    expect(canEnableVoiceMonitor(false, true)).toBe(false);
  });

  it("preserves the technical gain bounds and rejects non-finite values", () => {
    expect(EQ_MIN_DB).toBe(-12);
    expect(EQ_MAX_DB).toBe(12);
    expect(clampEqGain(-99)).toBe(-12);
    expect(clampEqGain(99)).toBe(12);
    expect(clampEqGain(4.6)).toBe(5);
    expect(clampEqGain(Number.NaN)).toBe(0);
    expect(clampEqGain(Number.POSITIVE_INFINITY)).toBe(0);
  });
});