import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ session: vi.fn(), ban: vi.fn(), feedback: vi.fn(), update: vi.fn(), notify: vi.fn(), emit: vi.fn(), push: vi.fn(), transaction: vi.fn() }));
vi.mock("next-auth", () => ({ getServerSession: m.session }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/banCheck", () => ({ checkBan: m.ban }));
vi.mock("@/lib/socketEmit", () => ({ emitToUser: m.emit }));
vi.mock("@/lib/push", () => ({ queuePush: m.push }));
vi.mock("@/lib/prisma", () => ({ default: { feedback: { findUnique: m.feedback }, $transaction: m.transaction } }));
import { POST } from "./route";
const request = () => new NextRequest("http://localhost/api/feedback/item/in-progress", { method: "POST" });
const context = () => ({ params: Promise.resolve({ id: "item" }) });
beforeEach(() => { vi.resetAllMocks(); m.session.mockResolvedValue({ user: { id: "admin", role: "ADMIN" } }); m.ban.mockResolvedValue(null); m.feedback.mockResolvedValue({ authorId: "user", status: "OPEN", author: { isDeleted: false, notifyPush: true } }); m.update.mockResolvedValue({ count: 1 }); m.notify.mockResolvedValue({ id: "n1", title: "Обращение в работе", body: "Администрация начала работу над вашим обращением.", link: "/settings/notifications" }); m.transaction.mockImplementation(async fn => fn({ feedback: { updateMany: m.update }, notification: { create: m.notify } })); });
describe("feedback in-progress", () => {
  it("only allows administrators", async () => {
    m.session.mockResolvedValueOnce(null).mockResolvedValueOnce({ user: { id: "u", role: "USER" } });
    expect((await POST(request(), context())).status).toBe(401);
    expect((await POST(request(), context())).status).toBe(403);
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it("commits a single notification and delivers to the author", async () => {
    const res = await POST(request(), context());
    expect(await res.json()).toEqual({ status: "IN_PROGRESS", changed: true });
    expect(m.update).toHaveBeenCalledWith({ where: { id: "item", status: "OPEN" }, data: { status: "IN_PROGRESS" } });
    expect(m.notify).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: "user", entityType: "feedback", entityId: "item" }) });
    expect(m.emit).toHaveBeenCalledWith("user", "new-notification", expect.objectContaining({ id: "n1", isNew: true }));
    expect(m.push).toHaveBeenCalledTimes(1);
  });
  it("repeated requests do not send again", async () => {
    m.feedback.mockResolvedValue({ authorId: "user", status: "IN_PROGRESS", author: { isDeleted: false, notifyPush: true } });
    expect(await (await POST(request(), context())).json()).toEqual({ status: "IN_PROGRESS", changed: false });
    expect(m.transaction).not.toHaveBeenCalled(); expect(m.emit).not.toHaveBeenCalled();
  });
  it("competing transition does not send duplicates", async () => {
    m.update.mockResolvedValue({ count: 0 });
    m.feedback.mockResolvedValueOnce({ authorId: "user", status: "OPEN", author: { isDeleted: false, notifyPush: true } }).mockResolvedValueOnce({ status: "IN_PROGRESS" });
    expect(await (await POST(request(), context())).json()).toEqual({ status: "IN_PROGRESS", changed: false });
    expect(m.notify).not.toHaveBeenCalled(); expect(m.emit).not.toHaveBeenCalled();
  });
  it("honours push preferences but retains in-app notification", async () => {
    m.feedback.mockResolvedValue({ authorId: "user", status: "OPEN", author: { isDeleted: false, notifyPush: false } });
    expect((await POST(request(), context())).status).toBe(200);
    expect(m.notify).toHaveBeenCalled(); expect(m.emit).toHaveBeenCalled(); expect(m.push).not.toHaveBeenCalled();
  });
  it("fails closed for unknown and unsupported states", async () => {
    m.feedback.mockResolvedValueOnce(null).mockResolvedValueOnce({ authorId: "user", status: "CLOSED", author: { isDeleted: false } });
    expect((await POST(request(), context())).status).toBe(404);
    expect((await POST(request(), context())).status).toBe(409);
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it("does not commit the status if persisting notification fails", async () => {
    m.notify.mockRejectedValue(new Error("notification insert failed"));
    await expect(POST(request(), context())).rejects.toThrow("notification insert failed");
    expect(m.emit).not.toHaveBeenCalled();
    // Rollback is guaranteed by the real DB transaction and needs integration testing.
  });
});
