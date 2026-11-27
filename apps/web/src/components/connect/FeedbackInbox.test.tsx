import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import FeedbackInbox from "@/app/admin/feedback/page";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const item = { id: "f1", subject: "Вопрос", body: "Сообщение", status: "OPEN", createdAt: "2026-11-26T10:00:00Z", author: { id: "u1", name: "Имя", username: "user" } };
const response = (data: unknown) => ({ ok: true, json: async () => data }) as Response;
beforeEach(() => { push.mockReset(); vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(response({ items: [item], nextCursor: null }))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe("feedback inbox", () => {
  it("opens the exact personal conversation returned by the server", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(response({ conversationId: "personal/1", userId: "u1" }));
    render(<FeedbackInbox />);
    fireEvent.click(await screen.findByRole("button", { name: "Ответить в чате" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/connect?section=dm&conv=personal%2F1"));
    expect(fetch).toHaveBeenLastCalledWith("/api/feedback/f1/chat", { method: "POST" });
  });
  it("shows the new status after the notification request succeeds", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(response({ changed: true }));
    render(<FeedbackInbox />);
    fireEvent.click(await screen.findByRole("button", { name: "Взять в работу" }));
    expect(await screen.findByRole("status")).toHaveTextContent("уведомление");
    expect(screen.getByText(/В работе/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Взять в работу" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
