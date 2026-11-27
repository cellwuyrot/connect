import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ session: vi.fn(), findUnique: vi.fn(), create: vi.fn(), findMany: vi.fn(), admins: vi.fn(), notifications: vi.fn(), transaction: vi.fn(), emit: vi.fn(), push: vi.fn() }));
vi.mock("next-auth", () => ({ getServerSession: mocks.session }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/socketEmit", () => ({ emitToUser: mocks.emit }));
vi.mock("@/lib/push", () => ({ queuePush: mocks.push }));
vi.mock("@/lib/prisma", () => ({ default: { feedback: { findUnique: mocks.findUnique, findMany: mocks.findMany }, $transaction: mocks.transaction } }));
import { GET, POST } from "./route";
const key1 = "10000000-0000-4000-8000-000000000001";
const key2 = "10000000-0000-4000-8000-000000000002";
const post = (payload: unknown) => new NextRequest("http://localhost/api/feedback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
const get = (query = "") => new NextRequest(`http://localhost/api/feedback${query}`);
const valid = (requestKey = key1) => ({ subject: "Тема", body: "Текст", requestKey });
beforeEach(() => {
  vi.resetAllMocks(); mocks.session.mockResolvedValue({ user: { id: "u1", role: "USER" } }); mocks.findUnique.mockResolvedValue(null);
  mocks.admins.mockResolvedValue([]); mocks.notifications.mockResolvedValue([]);
  mocks.transaction.mockImplementation(async fn => fn({ feedback: { create: mocks.create }, user: { findMany: mocks.admins }, notification: { createManyAndReturn: mocks.notifications } }));
});
describe("feedback", () => {
  it("requires a session for submissions and inbox", async () => {
    mocks.session.mockResolvedValue(null);
    expect((await POST(post({}))).status).toBe(401); expect((await GET(get())).status).toBe(401);
  });
  it("rejects invalid input without creating records", async () => {
    expect((await POST(post({ subject: " ", body: "hello", requestKey: key1 }))).status).toBe(400);
    expect((await POST(post({ subject: {}, body: "hello", requestKey: key1 }))).status).toBe(400);
    expect((await POST(post({ subject: "hello", body: "hello", requestKey: "bad" }))).status).toBe(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("allows repeated identical intentional submissions with different keys", async () => {
    mocks.create.mockResolvedValueOnce({ id: "first" }).mockResolvedValueOnce({ id: "second" });
    expect((await POST(post(valid()))).status).toBe(201); expect((await POST(post(valid(key2)))).status).toBe(201);
    expect(mocks.create).toHaveBeenCalledTimes(2); expect(mocks.create.mock.calls[0][0].data.authorId).toBe("u1");
  });
  it("retries the same key without duplicate notifications, and rejects changed content", async () => {
    mocks.findUnique.mockResolvedValue({ id: "first", subject: "Тема", body: "Текст" });
    const retry = await POST(post(valid())); expect(retry.status).toBe(200); expect(await retry.json()).toEqual({ id: "first" });
    expect((await POST(post({ ...valid(), subject: "Другое" }))).status).toBe(409);
    expect(mocks.transaction).not.toHaveBeenCalled(); expect(mocks.emit).not.toHaveBeenCalled();
  });
  it("handles racing retries using the unique index", async () => {
    mocks.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "first", subject: "Тема", body: "Текст" });
    mocks.create.mockRejectedValue({ code: "P2002" });
    expect((await POST(post(valid()))).status).toBe(200); expect(mocks.notifications).not.toHaveBeenCalled();
  });
  it("creates admin-only inbox notifications in the feedback transaction and honors push preferences", async () => {
    mocks.create.mockResolvedValue({ id: "f1" });
    mocks.admins.mockResolvedValue([{ id: "a1", notifyPush: true }, { id: "a2", notifyPush: false }]);
    mocks.notifications.mockResolvedValue([{ id: "n1", userId: "a1" }, { id: "n2", userId: "a2" }]);
    expect((await POST(post(valid()))).status).toBe(201);
    expect(mocks.admins).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ role: "ADMIN", isDeleted: false, id: { not: "u1" } }) }));
    const entries = mocks.notifications.mock.calls[0][0].data;
    expect(entries).toHaveLength(2); expect(entries[0]).toEqual(expect.objectContaining({ userId: "a1", entityId: "f1", link: "/admin/feedback" }));
    expect(entries[0].body).not.toContain("Текст");
    expect(mocks.emit).toHaveBeenCalledTimes(2); expect(mocks.emit).toHaveBeenCalledWith("a2", "new-notification", expect.objectContaining({ pushEnabled: false, isNew: true }));
    expect(mocks.push).toHaveBeenCalledWith(["a1"], expect.objectContaining({ link: "/admin/feedback", tag: "feedback:f1" }));
  });
  it("returns an error if durable notification writing fails", async () => {
    mocks.create.mockResolvedValue({ id: "f1" }); mocks.admins.mockResolvedValue([{ id: "a1", notifyPush: true }]);
    mocks.notifications.mockRejectedValue(new Error("db failure"));
    expect((await POST(post(valid()))).status).toBe(500); expect(mocks.emit).not.toHaveBeenCalled(); expect(mocks.push).not.toHaveBeenCalled();
    // Rollback relies on PostgreSQL transaction semantics and needs an integration test.
  });
  it("does not reject a saved request if realtime and push fail", async () => {
    mocks.create.mockResolvedValue({ id: "f1" }); mocks.admins.mockResolvedValue([{ id: "a1", notifyPush: true }]);
    mocks.notifications.mockResolvedValue([{ id: "n1", userId: "a1" }]); mocks.emit.mockImplementation(() => { throw new Error("socket"); }); mocks.push.mockImplementation(() => { throw new Error("push"); });
    expect((await POST(post(valid()))).status).toBe(201);
  });
  it("only admins can list feedback; uses bounded pages", async () => {
    expect((await GET(get())).status).toBe(403); mocks.session.mockResolvedValue({ user: { id: "admin", role: "ADMIN" } });
    mocks.findMany.mockResolvedValue(Array.from({ length: 26 }, (_, i) => ({ id: `c${i}` })));
    const res = await GET(get()); const data = await res.json(); expect(data.items).toHaveLength(25); expect(data.nextCursor).toBe("c24");
    expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 26 }));
  });
});
