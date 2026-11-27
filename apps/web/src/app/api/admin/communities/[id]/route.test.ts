import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ session: vi.fn(), user: vi.fn(), findGroup: vi.fn(), update: vi.fn(), notify: vi.fn(), log: vi.fn() }));
vi.mock("next-auth", () => ({ getServerSession: mocks.session }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/prisma", () => ({ default: { user: { findUnique: mocks.user }, group: { findUnique: mocks.findGroup, update: mocks.update } } }));
vi.mock("@/lib/createNotification", () => ({ createNotification: mocks.notify }));
vi.mock("@/lib/audit", () => ({ logAction: mocks.log }));
import { PATCH } from "./route";

const params = Promise.resolve({ id: "g1" });
function request(origin = "http://localhost:3000") {
  return new NextRequest("http://localhost:3000/api/admin/communities/g1", { method: "PATCH", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ paused: true }) });
}
beforeEach(() => {
  vi.stubEnv("NEXTAUTH_URL", "http://localhost:3000");
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "admin", role: "ADMIN", name: "Admin" } });
  mocks.user.mockResolvedValue({ role: "ADMIN", banned: false, bannedUntil: null, isDeleted: false });
  mocks.findGroup.mockResolvedValue({ id: "g1", name: "Group", paused: false, ownerId: "owner" });
  mocks.update.mockResolvedValue({ id: "g1", paused: true });
});
afterEach(() => { vi.unstubAllEnvs(); for (const key of ["__beginGroupAccessChange", "__endGroupAccessChange", "__invalidateGroupRealtime"]) delete (globalThis as Record<string, unknown>)[key]; });

describe("административная пауза сообщества", () => {
  it("не разрешает потерявшему роль или заблокированному администратору менять паузу", async () => {
    mocks.user.mockResolvedValueOnce({ role: "USER", banned: false }).mockResolvedValueOnce({ role: "ADMIN", banned: true, bannedUntil: null });
    expect((await PATCH(request(), { params })).status).toBe(403);
    expect((await PATCH(request(), { params })).status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("не принимает изменение с чужого origin", async () => {
    expect((await PATCH(request("https://evil.example"), { params })).status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("ставит барьер до записи и отзывает подписки", async () => {
    const order: string[] = [];
    const g = globalThis as Record<string, unknown>;
    g.__beginGroupAccessChange = () => { order.push("begin"); };
    g.__endGroupAccessChange = () => { order.push("end"); };
    g.__invalidateGroupRealtime = () => { order.push("invalidate"); };
    mocks.update.mockImplementation(async () => { order.push("update"); return { id: "g1", paused: true }; });
    expect((await PATCH(request(), { params })).status).toBe(200);
    expect(order).toEqual(["begin", "update", "end", "invalidate"]);
  });
});
