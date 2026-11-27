import { describe, expect, it } from "vitest";
import { normalizeScreenShareQuality, VOICE_MEDIA_POLICY } from "./voiceMediaPolicy";

describe("common voice media policy", () => {
  it("normalizes old high-tier screen-share preferences to 720p/30", () => {
    expect(normalizeScreenShareQuality({ resolution: 1080, fps: 60 })).toEqual({
      resolution: 720,
      fps: 30,
    });
    expect(normalizeScreenShareQuality({ resolution: 2160, fps: 120 })).toEqual({
      resolution: 720,
      fps: 30,
    });
    expect(normalizeScreenShareQuality({ resolution: 720, fps: 30 })).toEqual({
      resolution: 720,
      fps: 30,
    });
  });

  it("keeps the shared camera, screen-share and audio ceilings at the old baseline", () => {
    expect(VOICE_MEDIA_POLICY.camera).toEqual({ width: 1280, height: 720, fps: 30 });
    expect(VOICE_MEDIA_POLICY.screenShare).toEqual({
      quality: { resolution: 720, fps: 30 },
      totalUplinkBps: 6_000_000,
      baseBitrateBps: 1_500_000,
      minPeerBitrateBps: 400_000,
    });
    expect(VOICE_MEDIA_POLICY.outgoingAudioMaxBitrateBps).toBe(64_000);
  });
});