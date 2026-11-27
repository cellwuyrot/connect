import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import FeedbackComposer from "./FeedbackComposer";
beforeEach(() => { vi.stubGlobal("fetch", vi.fn()); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe("feedback composer", () => {
  it("retains a draft across closing and reopening and returns focus", () => {
    const close = vi.fn();
    const trigger = document.createElement("button"); document.body.appendChild(trigger); trigger.focus();
    const { rerender } = render(<FeedbackComposer open onClose={close} />);
    expect(screen.getByRole("dialog", { name: "Обратная связь" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Закрыть" }));
    fireEvent.change(screen.getByLabelText("Тема"), { target: { value: "Черновик" } });
    fireEvent.keyDown(document, { key: "Escape" }); expect(close).toHaveBeenCalledOnce();
    rerender(<FeedbackComposer open={false} onClose={close} />); expect(document.activeElement).toBe(trigger);
    rerender(<FeedbackComposer open onClose={close} />); expect((screen.getByLabelText("Тема") as HTMLInputElement).value).toBe("Черновик");
    trigger.remove();
  });
  it("clears the form after success and immediately accepts another submission", async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ id: "1" }) } as Response);
    render(<FeedbackComposer open onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Тема"), { target: { value: "Вопрос" } });
    fireEvent.change(screen.getByLabelText("Сообщение"), { target: { value: "Текст" } });
    fireEvent.click(screen.getByRole("button", { name: "Отправить" }));
    await screen.findByRole("status");
    expect((screen.getByLabelText("Тема") as HTMLInputElement).value).toBe("");
    fireEvent.change(screen.getByLabelText("Тема"), { target: { value: "Вопрос" } });
    fireEvent.change(screen.getByLabelText("Сообщение"), { target: { value: "Текст" } });
    fireEvent.click(screen.getByRole("button", { name: "Отправить" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    const bodies = vi.mocked(fetch).mock.calls.map(call => JSON.parse(String(call[1]?.body)));
    expect(bodies[0].requestKey).not.toBe(bodies[1].requestKey);
  });
  it("keeps text after an error and reuses the attempt key on retry", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce({ ok: true, json: async () => ({ id: "1" }) } as Response);
    render(<FeedbackComposer open onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Тема"), { target: { value: "Вопрос" } });
    fireEvent.change(screen.getByLabelText("Сообщение"), { target: { value: "Текст" } });
    fireEvent.click(screen.getByRole("button", { name: "Отправить" })); await screen.findByRole("alert");
    expect((screen.getByLabelText("Тема") as HTMLInputElement).value).toBe("Вопрос");
    fireEvent.click(screen.getByRole("button", { name: "Отправить" })); await screen.findByRole("status");
    const bodies = vi.mocked(fetch).mock.calls.map(call => JSON.parse(String(call[1]?.body)));
    expect(bodies[0].requestKey).toBe(bodies[1].requestKey);
  });
});
