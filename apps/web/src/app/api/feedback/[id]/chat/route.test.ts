import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ session: vi.fn(), ban: vi.fn(), feedback: vi.fn(), blacklist: vi.fn(), findConv: vi.fn(), createConv: vi.fn() }));
vi.mock("next-auth", () => ({ getServerSession: m.session }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/banCheck", () => ({ checkBan: m.ban }));
vi.mock("@/lib/prisma", () => ({ default: { feedback: { findUnique: m.feedback }, dmUserSetting: { findFirst: m.blacklist }, directConversation: { findFirst: m.findConv, create: m.createConv } } }));
import { POST } from "./route";
const request = () => new NextRequest("http://localhost/api/feedback/item/chat", { method: "POST" });
const context = () => ({ params: Promise.resolve({ id: "item" }) });
beforeEach(() => { vi.resetAllMocks(); m.session.mockResolvedValue({ user: { id: "admin", role: "ADMIN" } }); m.ban.mockResolvedValue(null); m.feedback.mockResolvedValue({ authorId: "user", author: { isDeleted: false, banned: false, bannedUntil: null } }); m.blacklist.mockResolvedValue(null); m.findConv.mockResolvedValue(null); m.createConv.mockResolvedValue({ id: "conv" }); });
describe("feedback personal chat", () => {
  it("rejects anonymous and non-admin actors", async () => {
    m.session.mockResolvedValueOnce(null).mockResolvedValueOnce({ user: { id: "u", role: "USER" } });
    expect((await POST(request(), context())).status).toBe(401);
    expect((await POST(request(), context())).status).toBe(403);
    expect(m.feedback).not.toHaveBeenCalled();
  });
  it("opens a personal chat only with the author of the feedback", async () => {
    const res = await POST(request(), context());
    expect(await res.json()).toEqual({ conversationId: "conv", userId: "user" });
    expect(m.feedback).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "item" } }));
    expect(m.createConv).toHaveBeenCalledWith({ data: { user1Id: "admin", user2Id: "user", kind: "PERSONAL" } });
  });
  it("reuses existing personal chat without creating another", async () => {
    m.findConv.mockResolvedValue({ id: "existing" });
    expect(await (await POST(request(), context())).json()).toEqual({ conversationId: "existing", userId: "user" });
    expect(m.createConv).not.toHaveBeenCalled();
  });
  it("handles concurrent creation on the unique pair", async () => {
    m.findConv.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "existing" });
    m.createConv.mockRejectedValue({ code: "P2002" });
    expect((await POST(request(), context())).status).toBe(200);
  });
  it("preserves blacklist and doesn't create a conversation", async () => {
    m.blacklist.mockResolvedValue({ ownerId: "user" });
    expect((await POST(request(), context())).status).toBe(403);
    expect(m.createConv).not.toHaveBeenCalled();
  });
  it("rejects missing, deleted, banned and self recipients", async () => {
    m.feedback.mockResolvedValueOnce(null).mockResolvedValueOnce({ authorId: "u", author: { isDeleted: true } }).mockResolvedValueOnce({ authorId: "u", author: { isDeleted: false, banned: true, bannedUntil: null } }).mockResolvedValueOnce({ authorId: "admin", author: { isDeleted: false } });
    expect((await POST(request(), context())).status).toBe(404);
    expect((await POST(request(), context())).status).toBe(404);
    expect((await POST(request(), context())).status).toBe(403);
    expect((await POST(request(), context())).status).toBe(400);
    expect(m.createConv).not.toHaveBeenCalled();
  });
  it("does not mask non-uniqueness errors", async () => {
    m.createConv.mockRejectedValue(new Error("db down"));
    await expect(POST(request(), context())).rejects.toThrow("db down");
  });
});
