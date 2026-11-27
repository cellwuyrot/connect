import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "ADMIN" } }, status: "authenticated" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn() }) }));
vi.mock("@/components/ui/BackButton", () => ({ default: () => <button>Назад</button> }));
vi.mock("@/components/admin/SystemStatsPanel", () => ({ default: () => <div>Состояние системы</div> }));
import AdminPage from "@/app/admin/page";
afterEach(cleanup);
it("starts with the three user tools and preserves system monitoring", () => {
  render(<AdminPage />);
  const main = screen.getByRole("main");
  expect(within(main).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/admin/users", "/admin/feedback", "/admin/broadcast"]);
  expect(screen.queryByRole("button", { name: "Обзор" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Контент сайта" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Сервисы и система" }));
  expect(within(main).getByText("Состояние системы")).toBeTruthy();
  expect(within(main).getByRole("link", { name: /Серверы/ }).getAttribute("href")).toBe("/admin/servers");
  for (const name of ["TZ ID", "ИИ-ассистент", "Услуги", "Игры"]) expect(within(main).queryByText(name)).toBeNull();
});
