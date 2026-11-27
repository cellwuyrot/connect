/**
 * Conservative, tier-independent voice media profile.
 *
 * These values match the former regular-account caps. Raising them should
 * require client/device and network measurements first.
 */
export const VOICE_MEDIA_POLICY = {
  camera: { width: 1280, height: 720, fps: 30 },
  screenShare: {
    quality: { resolution: 720, fps: 30 },
    totalUplinkBps: 6_000_000,
    baseBitrateBps: 1_500_000,
    minPeerBitrateBps: 400_000,
  },
  outgoingAudioMaxBitrateBps: 64_000,
} as const;

export type ScreenShareQualityInput = {
  resolution?: number;
  fps?: number;
};

/** Clamp stale or forged local preferences to the common technical profile. */
export function normalizeScreenShareQuality(_quality: ScreenShareQualityInput) {
  return { ...VOICE_MEDIA_POLICY.screenShare.quality };
}