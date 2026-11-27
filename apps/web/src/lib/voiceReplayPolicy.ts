/**
 * Replay capture is a user-controlled, local-only voice feature. It must never
 * start just because a user has a particular subscription or opened a call.
 */
export function isVoiceReplayOptedIn(preference: string | null): boolean {
  return preference === "1";
}

export function shouldStartVoiceReplay(input: {
  connected: boolean;
  enabled: boolean;
  supported: boolean;
  consentGranted: boolean;
}): boolean {
  return input.connected && input.enabled && input.supported && input.consentGranted;
}