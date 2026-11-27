import { describe, expect, it } from "vitest";
import {
  isVoiceReplayOptedIn,
  shouldStartVoiceReplay,
} from "./voiceReplayPolicy";

describe("voice replay policy", () => {
  it("requires an explicit saved opt-in; unset preferences default off", () => {
    expect(isVoiceReplayOptedIn(null)).toBe(false);
    expect(isVoiceReplayOptedIn("0")).toBe(false);
    expect(isVoiceReplayOptedIn("1")).toBe(true);
    expect(isVoiceReplayOptedIn("true")).toBe(false);
  });

  it("allows capture only after opt-in, consent, while connected, when supported", () => {
    expect(
      shouldStartVoiceReplay({
        connected: true,
        enabled: true,
        supported: true,
        consentGranted: true,
      }),
    ).toBe(true);
  });

  it.each([
    { connected: false, enabled: true, supported: true, consentGranted: true },
    { connected: true, enabled: false, supported: true, consentGranted: true },
    { connected: true, enabled: true, supported: false, consentGranted: true },
    { connected: true, enabled: true, supported: true, consentGranted: false },
  ])("does not start unless connected, opted-in, supported, and consented: %o", (state) => {
    expect(shouldStartVoiceReplay(state)).toBe(false);
  });
});