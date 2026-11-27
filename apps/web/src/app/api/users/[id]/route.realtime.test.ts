import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ session: vi.fn(), find: vi.fn(), update: vi.fn(), revoke: vi.fn(), block: vi.fn(), unblock: vi.fn(), invalidate: vi.fn(), log: vi.fn() }));
vi.mock("next-auth", () => ({ getServerSession: m.session }));
vi.mock("@/lib/auth", () => ({ authOptions: {}, invalidateUserAuthCache: m.invalidate }));
vi.mock("@/lib/prisma", () => ({ default: { user: { findUnique: m.find, update: m.update } } }));
vi.mock("@/lib/identity", () => ({ blockUserIdentities: m.block, unblockUserIdentities: m.unblock }));
vi.mock("@/lib/socketEmit", () => ({ emitToUser: vi.fn(), revokeAccountSession: m.revoke }));
vi.mock("@/lib/audit", () => ({ logAction: m.log }));
import { PUT } from "./route";

describe("блокировка аккаунта", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.session.mockResolvedValue({ user: { id: "admin", role: "ADMIN" } });
    m.find.mockResolvedValue({ id: "user", username: "user", role: "USER" });
    m.update.mockResolvedValue({ id: "user", role: "USER", banned: true });
  });
  it("отзывает realtime до возможной ошибки записи идентификаторов", async () => {
    const order: string[] = [];
    m.update.mockImplementation(async () => { order.push("write"); return { id: "user", role: "USER", banned: true }; });
    m.revoke.mockImplementation(() => { order.push("revoke"); });
    m.block.mockImplementation(async () => { order.push("identity"); throw new Error("identity failure"); });
    const req = new Request("http://localhost/api/users/user", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ banned: true, banReason: "test" }) });
    await expect(PUT(req, { params: Promise.resolve({ id: "user" }) })).rejects.toThrow("identity failure");
    expect(order).toEqual(["write", "revoke", "identity"]);
    expect(m.log).not.toHaveBeenCalled();
  });
});
