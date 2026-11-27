import React from "react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
const auth = vi.hoisted(() => ({ data: { user: { id: "a", role: "ADMIN" } }, status: "authenticated" }));
vi.mock("next-auth/react", () => ({ useSession: () => auth }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
import Logs from "@/app/admin/logs/page";
const fetcher = vi.fn();
beforeEach(() => {
  fetcher.mockReset(); vi.stubGlobal("fetch", fetcher);
  fetcher.mockImplementation(async (input: string) => {
    const url = new URL(input, "http://localhost");
    const page = Number(url.searchParams.get("page") || 1);
    if (url.pathname === "/api/admin/logs") return { ok: true, json: async () => ({ logs: [{ id: `l${page}`, username: "admin", action: "update", target: "SiteContent", details: `Record ${page}`, createdAt: new Date().toISOString() }], page, pages: 3, total: 31 }) };
    return { ok: false };
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe("admin lists", () => {
  it("shows failed log loads as an error, not an empty successful journal, and retries", async () => {
    fetcher.mockResolvedValueOnce({ ok: false, status: 403 });
    render(<Logs />);
    await screen.findByRole("alert");
    expect(screen.queryByText("Логи отсутствуют")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    await screen.findByText("Record 1");
    fireEvent.click(screen.getByRole("button", { name: "Далее" }));
    await screen.findByText("Record 2");
    fireEvent.click(screen.getByRole("button", { name: "Создание" }));
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).includes("page=1&action=create"))).toBe(true));
  });
});
