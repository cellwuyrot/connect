import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ session: vi.fn(), ban: vi.fn(), rate: vi.fn(), membership: vi.fn(), create: vi.fn(), findMany: vi.fn() }));
vi.mock("next-auth", () => ({ getServerSession: m.session }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/banCheck", () => ({ checkBan: m.ban }));
vi.mock("@/lib/rateLimit", () => ({ rateLimit: m.rate }));
vi.mock("@/lib/connectPermissions", () => ({ getChannelPermissionsBatch: vi.fn() }));
vi.mock("@/lib/channelParentValidation", () => ({ validateChannelParent: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/prisma", () => ({ default: { groupMember: { findUnique: m.membership }, channel: { create: m.create, findMany: m.findMany } } }));
import { GET, POST } from "./route";
beforeEach(() => { vi.resetAllMocks(); m.session.mockResolvedValue({ user: { id: "owner", role: "USER" } }); m.ban.mockResolvedValue(null); m.rate.mockResolvedValue(null); m.membership.mockResolvedValue({ role: "OWNER" }); });
describe("retired group support channel", () => {
  it("rejects APPEALS rather than silently creating another channel type", async () => {
    const req = new NextRequest("http://localhost/api/channels", { method: "POST", body: JSON.stringify({ name: "Support", type: "APPEALS", groupId: "g" }) });
    expect((await POST(req)).status).toBe(400);
    expect(m.create).not.toHaveBeenCalled();
  });
  it("still creates a regular text channel for the owner", async () => {
    m.create.mockResolvedValue({ id: "c", type: "TEXT" });
    const req = new NextRequest("http://localhost/api/channels", { method: "POST", body: JSON.stringify({ name: "General", type: "TEXT", groupId: "g" }) });
    expect((await POST(req)).status).toBe(200);
    expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ type: "TEXT", groupId: "g" }) }));
  });
  it("excludes APPEALS from channel queries even for the owner", async () => {
    m.findMany.mockResolvedValue([]);
    expect((await GET(new Request("http://localhost/api/channels?groupId=g"))).status).toBe(200);
    expect(m.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ groupId: "g", type: { not: "APPEALS" } }) }));
  });
});
