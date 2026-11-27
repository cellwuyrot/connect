import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { prismaMock, row } from "@/test/prismaMock";
import { POST as pinChannel } from "./route";
import { POST as pinDirect } from "../../dm/pin/route";
import { canAccessConversation, getChannelPermissions } from "@/lib/connectPermissions";
vi.mock("@/lib/prisma", () => ({ default: prismaMock }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/banCheck", () => ({ checkBan: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/connectPermissions", () => ({ canAccessConversation: vi.fn(), getChannelPermissions: vi.fn() }));
vi.mock("@/lib/socketEmit", () => ({ emitToChannel: vi.fn(), emitToUser: vi.fn() }));
const req = () => new NextRequest("http://localhost/api/pin", { method: "POST", body: JSON.stringify({ messageId: "m1" }) });
beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof prismaMock) => Promise<unknown>) => fn(prismaMock) as never);
  prismaMock.$queryRaw.mockResolvedValue(row([{id:"c1", user1Id:"u1", user2Id:"u2"}])); vi.mocked(getServerSession).mockResolvedValue(row({user:{id:"u1",role:"USER",isPremium:false}}));
  prismaMock.message.findUnique.mockResolvedValue(row({id:"m1",channelId:"c1",pinned:false,channel:{groupId:"g1"}}));
  prismaMock.groupMember.findUnique.mockResolvedValue(row({role:"MODERATOR"}));
  prismaMock.message.update.mockResolvedValue(row({pinned:true}));
  prismaMock.directMessage.findUnique.mockResolvedValue(row({id:"m1",conversationId:"d1",pinned:false,deleted:false}));
  prismaMock.directMessage.update.mockResolvedValue(row({id:"m1",conversationId:"d1",pinned:true}));
  prismaMock.directConversation.findUnique.mockResolvedValue(row({user1Id:"u1",user2Id:"u2"}));
  vi.mocked(canAccessConversation).mockResolvedValue(true);
  vi.mocked(getChannelPermissions).mockResolvedValue(row({canView:true,canModerate:true}));
});
it.each([49, 50])("channel pins enforce the same boundary: count=%i", async count => {
  prismaMock.message.count.mockResolvedValue(count);
  const res = await pinChannel(req()); expect(res.status).toBe(count === 49 ? 200 : 403);
});
it.each([49, 50])("direct pins enforce the same boundary: count=%i", async count => {
  prismaMock.directMessage.count.mockResolvedValue(count);
  const res = await pinDirect(req()); expect(res.status).toBe(count === 49 ? 200 : 403);
});
it("preserves membership authorization", async () => {
  prismaMock.groupMember.findUnique.mockResolvedValue(null);
  expect((await pinChannel(req())).status).toBe(403);
  expect(prismaMock.message.update).not.toHaveBeenCalled();
  vi.mocked(canAccessConversation).mockResolvedValue(false);
  expect((await pinDirect(req())).status).toBe(403);
  expect(prismaMock.directMessage.update).not.toHaveBeenCalled();
});


it("requires visibility even for a moderator", async () => {
  vi.mocked(getChannelPermissions).mockResolvedValue(row({canView:false,canModerate:true}));
  expect((await pinChannel(req())).status).toBe(403);
  expect(prismaMock.message.update).not.toHaveBeenCalled();
});
