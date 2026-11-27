import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyVoiceReplayConsentDecision,
  createVoiceReplayConsentSession,
  hasUnchangedVoiceReplayMembership,
  isVoiceReplayConsentExpired,
  scheduleVoiceReplayConsentExpiry,
} from "./voiceReplayConsent";

function createSession(members = ["owner", "a", "b"]) {
  return createVoiceReplayConsentSession({
    requestId: "request-1",
    channelId: "channel-1",
    requesterSocketId: "owner",
    requesterName: "Owner",
    memberSocketIds: members,
    expiresAt: 60_000,
  })!;
}

describe("voice replay consent", () => {
  it("requires every current participant to accept before activation", () => {
    const session = createSession();
    expect(session.status).toBe("pending");
    expect(applyVoiceReplayConsentDecision(session, "a", "request-1", "accept", 0)).toEqual({ status: "pending" });
    expect(session.status).toBe("pending");
    expect(applyVoiceReplayConsentDecision(session, "b", "request-1", "accept", 0)).toEqual({ status: "active" });
  });

  it("allows solo replay only after the requester explicitly starts a request", () => {
    expect(createSession(["owner"]).status).toBe("active");
  });

  it("cancels a pending request when a participant declines", () => {
    const session = createSession();
    expect(applyVoiceReplayConsentDecision(session, "a", "request-1", "decline", 0)).toEqual({
      status: "cancelled",
      reason: "declined",
    });
    expect(applyVoiceReplayConsentDecision(session, "b", "request-1", "accept", 0)).toBeNull();
  });

  it("stops an active session when an approving participant withdraws", () => {
    const session = createSession(["owner", "a"]);
    applyVoiceReplayConsentDecision(session, "a", "request-1", "accept", 0);
    expect(applyVoiceReplayConsentDecision(session, "a", "request-1", "decline", 0)).toEqual({
      status: "cancelled",
      reason: "withdrawn",
    });
  });

  it("ignores stale requests, the requester, and non-members", () => {
    const session = createSession();
    expect(applyVoiceReplayConsentDecision(session, "a", "stale", "accept", 0)).toBeNull();
    expect(applyVoiceReplayConsentDecision(session, "owner", "request-1", "accept", 0)).toBeNull();
    expect(applyVoiceReplayConsentDecision(session, "outsider", "request-1", "accept", 0)).toBeNull();
  });

  it("expires only pending requests after their deadline", () => {
    const session = createSession();
    expect(isVoiceReplayConsentExpired(session, 59_999)).toBe(false);
    expect(isVoiceReplayConsentExpired(session, 60_000)).toBe(true);
    applyVoiceReplayConsentDecision(session, "a", "request-1", "accept", 0);
    applyVoiceReplayConsentDecision(session, "b", "request-1", "accept", 0);
    expect(isVoiceReplayConsentExpired(session, 60_000)).toBe(false);
  });

  it("rejects an acceptance at or after expiry even if the timer is delayed", () => {
    const session = createSession(["owner", "a"]);
    expect(applyVoiceReplayConsentDecision(session, "a", "request-1", "accept", 60_000)).toEqual({
      status: "cancelled", reason: "expired",
    });
    expect(session.status).toBe("cancelled");
  });

  it("still allows an active participant to withdraw after the pending deadline", () => {
    const session = createSession(["owner", "a"]);
    applyVoiceReplayConsentDecision(session, "a", "request-1", "accept", 59_999);
    expect(applyVoiceReplayConsentDecision(session, "a", "request-1", "decline", 80_000)).toEqual({
      status: "cancelled", reason: "withdrawn",
    });
  });

  it("rejects attempts to construct a session for a non-member requester", () => {
    expect(createVoiceReplayConsentSession({
      requestId: "request-1",
      channelId: "channel-1",
      requesterSocketId: "outsider",
      requesterName: "Outsider",
      memberSocketIds: ["owner", "a"],
      expiresAt: 60_000,
    })).toBeNull();
  });

  it("invalidates a request when the channel membership changes", () => {
    const session = createSession();
    expect(hasUnchangedVoiceReplayMembership(session, ["owner", "a", "b"])).toBe(true);
    expect(hasUnchangedVoiceReplayMembership(session, ["owner", "a"])).toBe(false);
    expect(hasUnchangedVoiceReplayMembership(session, ["owner", "a", "b", "late-joiner"])).toBe(false);
  });
});

describe("consent expiry scheduling", () => {
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it("reschedules an early timer instead of leaving a request pending forever", () => {
    vi.useFakeTimers();
    const session = createSession();
    let now = 0;
    const expired = vi.fn();
    scheduleVoiceReplayConsentExpiry(session, expired, () => now);
    now = 59_999;
    vi.advanceTimersByTime(60_000);
    expect(expired).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    now = 60_000;
    vi.advanceTimersByTime(1);
    expect(expired).toHaveBeenCalledOnce();
  });

  it("does not expire after cancellation or activation", () => {
    vi.useFakeTimers();
    const cancelled = createSession();
    const onCancel = vi.fn();
    const cancel = scheduleVoiceReplayConsentExpiry(cancelled, onCancel, () => 60_000);
    cancel();
    const active = createSession(["owner", "a"]);
    const onActive = vi.fn();
    scheduleVoiceReplayConsentExpiry(active, onActive, () => 60_000);
    applyVoiceReplayConsentDecision(active, "a", "request-1", "accept", 1);
    vi.runAllTimers();
    expect(onCancel).not.toHaveBeenCalled();
    expect(onActive).not.toHaveBeenCalled();
  });
});
