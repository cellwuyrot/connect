/**
 * Voice equalizer policy and bounds.
 *
 * Equalizer access is based on whether the microphone track exists, not on
 * subscription status. Keep the fixed band range as a technical safeguard.
 */
export const EQ_MIN_DB = -12;
export const EQ_MAX_DB = 12;

export function canUseVoiceEq(hasAudioTrack: boolean): boolean {
  return hasAudioTrack;
}

export function canEnableVoiceMonitor(requested: boolean, isConnected: boolean): boolean {
  return requested && isConnected;
}

export function clampEqGain(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.max(EQ_MIN_DB, Math.min(EQ_MAX_DB, Math.round(db)));
}