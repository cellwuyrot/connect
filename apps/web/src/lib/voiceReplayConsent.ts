export type VoiceReplayConsentDecision = "accept" | "decline";
export type VoiceReplayConsentStatus = "pending" | "active" | "cancelled";

/** Ephemeral server-side state. It is deliberately never persisted. */
export interface VoiceReplayConsentSession {
  requestId: string;
  channelId: string;
  requesterSocketId: string;
  requesterName: string;
  participantSocketIds: Set<string>;
  acceptedSocketIds: Set<string>;
  expiresAt: number;
  status: VoiceReplayConsentStatus;
}

export function createVoiceReplayConsentSession(input: {
  requestId: string;
  channelId: string;
  requesterSocketId: string;
  requesterName: string;
  memberSocketIds: Iterable<string>;
  expiresAt: number;
}): VoiceReplayConsentSession | null {
  const members = new Set(input.memberSocketIds);
  if (!members.has(input.requesterSocketId)) return null;
  members.delete(input.requesterSocketId);
  return {
    requestId: input.requestId,
    channelId: input.channelId,
    requesterSocketId: input.requesterSocketId,
    requesterName: input.requesterName,
    participantSocketIds: members,
    acceptedSocketIds: new Set(),
    expiresAt: input.expiresAt,
    status: members.size === 0 ? "active" : "pending",
  };
}

export function applyVoiceReplayConsentDecision(
  session: VoiceReplayConsentSession,
  socketId: string,
  requestId: string,
  decision: VoiceReplayConsentDecision,
  now: number,
): { status: VoiceReplayConsentStatus; reason?: "declined" | "withdrawn" | "expired" } | null {
  if (session.requestId !== requestId || !session.participantSocketIds.has(socketId)) return null;
  if (isVoiceReplayConsentExpired(session, now)) {
    session.status = "cancelled";
    return { status: "cancelled", reason: "expired" };
  }

  if (decision === "decline") {
    if (session.status !== "pending" && session.status !== "active") return null;
    const reason = session.status === "active" ? "withdrawn" : "declined";
    session.status = "cancelled";
    return { status: "cancelled", reason };
  }

  if (session.status !== "pending") return null;
  session.acceptedSocketIds.add(socketId);
  if (Array.from(session.participantSocketIds).every((id) => session.acceptedSocketIds.has(id))) {
    session.status = "active";
  }
  return { status: session.status };
}

export function isVoiceReplayConsentExpired(session: VoiceReplayConsentSession, now: number): boolean {
  return session.status === "pending" && now >= session.expiresAt;
}

export function hasUnchangedVoiceReplayMembership(
  session: VoiceReplayConsentSession,
  memberSocketIds: Iterable<string>,
): boolean {
  const current = new Set(memberSocketIds);
  if (current.size !== session.participantSocketIds.size + 1 || !current.has(session.requesterSocketId)) {
    return false;
  }
  for (const socketId of session.participantSocketIds) {
    if (!current.has(socketId)) return false;
  }
  return true;
}

/** Schedule expiry against the deadline, including when a timer fires early. */
export function scheduleVoiceReplayConsentExpiry(
  session: VoiceReplayConsentSession,
  onExpired: () => void,
  now: () => number = Date.now,
): () => void {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout>;
  const check = () => {
    if (cancelled || session.status !== "pending") return;
    const remaining = session.expiresAt - now();
    if (remaining > 0) {
      timer = setTimeout(check, remaining);
      return;
    }
    onExpired();
  };
  timer = setTimeout(check, Math.max(0, session.expiresAt - now()));
  return () => { cancelled = true; clearTimeout(timer); };
}
