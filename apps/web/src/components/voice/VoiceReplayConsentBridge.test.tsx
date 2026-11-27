import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useVoice } from "@/contexts/VoiceContext";
import VoiceReplayConsentBridge from "./VoiceReplayConsentBridge";

const { mockUseVoice } = vi.hoisted(() => ({ mockUseVoice: vi.fn() }));
vi.mock("@/contexts/VoiceContext", () => ({ useVoice: mockUseVoice }));

function voiceState(overrides: Record<string, unknown> = {}) {
  return {
    isConnected: true,
    channelId: "channel-1",
    replayEnabled: true,
    replayConsent: null,
    isPremium: false,
    requestReplayConsent: vi.fn(),
    respondReplayConsent: vi.fn(),
    cancelReplayConsent: vi.fn(),
    ...overrides,
  } as unknown as ReturnType<typeof useVoice>;
}

describe("VoiceReplayConsentBridge", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lets a non-Premium user explicitly request consent after opting in", () => {
    const state = voiceState();
    mockUseVoice.mockReturnValue(state);
    render(<VoiceReplayConsentBridge />);

    fireEvent.click(screen.getByRole("button", { name: "Запросить согласие" }));
    expect(state.requestReplayConsent).toHaveBeenCalledOnce();
    expect(screen.getByText(/После согласия каждого буфер/i)).toBeInTheDocument();
  });

  it("shows the participant prompt and sends an explicit acceptance", () => {
    const state = voiceState({
      replayConsent: {
        channelId: "channel-1",
        requestId: "request-1",
        status: "pending",
        requesterSocketId: "requester",
        requesterName: "Alex",
        isRequester: false,
        responded: false,
      },
    });
    mockUseVoice.mockReturnValue(state);
    render(<VoiceReplayConsentBridge />);

    expect(screen.getByRole("dialog", { name: "Запрос согласия на запись голоса" })).toBeInTheDocument();
    expect(screen.getByText(/локально записываться ваш голос/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Согласен" }));
    expect(state.respondReplayConsent).toHaveBeenCalledWith(true);
  });

  it("lets an active participant withdraw consent", () => {
    const state = voiceState({
      replayConsent: {
        channelId: "channel-1",
        requestId: "request-1",
        status: "active",
        requesterSocketId: "requester",
        requesterName: "Alex",
        isRequester: false,
      },
    });
    mockUseVoice.mockReturnValue(state);
    render(<VoiceReplayConsentBridge />);

    fireEvent.click(screen.getByRole("button", { name: "Отозвать согласие" }));
    expect(state.cancelReplayConsent).toHaveBeenCalledOnce();
  });
});