import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";
const testUrl = process.env.FEEDBACK_INTEGRATION_DATABASE_URL;
const session = vi.hoisted(() => vi.fn());
vi.mock("next-auth", () => ({ getServerSession: session }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/banCheck", () => ({ checkBan: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/socketEmit", () => ({ emitToChannel: vi.fn(), emitToUser: vi.fn() }));
vi.mock("@/lib/createNotification", () => ({ createNotification: vi.fn(async () => null) }));

describe.skipIf(!testUrl)("shared limits on PostgreSQL", () => {
 let prisma: PrismaClient;
 const suffix = randomUUID().replaceAll("-", "");
 const userId = `limit${suffix}`, peerId = `peer${suffix}`;
 let groupId = "", channelId = "", conversationId = "";
 beforeAll(async () => {
   const url = new URL(testUrl!);
   if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname) || !url.pathname.endsWith("_test")) throw new Error("Refusing to run outside a local *_test database");
   process.env.DATABASE_URL = testUrl!;
   prisma = (await import("@/lib/prisma")).default;
   await prisma.user.createMany({ data:[userId,peerId].map(id => ({id,email:`${id}@example.test`,username:id,name:id,password:"unused"})) });
   groupId = (await prisma.group.create({data:{name:"Limits",ownerId:userId}})).id;
   await prisma.groupMember.create({data:{groupId,userId,role:"OWNER"}});
   channelId = (await prisma.channel.create({data:{groupId,name:"general"}})).id;
   conversationId = (await prisma.directConversation.create({data:{user1Id:userId,user2Id:peerId,kind:"PERSONAL"}})).id;
   session.mockResolvedValue({user:{id:userId,role:"USER",isPremium:false}});
 });
 afterAll(async () => {
   if (prisma) { await prisma.group.deleteMany({where:{id:groupId}}); await prisma.user.deleteMany({where:{id:{in:[userId,peerId]}}}); await prisma.$disconnect(); }
 });
 it("saves three long scheduled messages without a premium quota or truncation", async () => {
   const { POST } = await import("./route");
   const content = "x".repeat(15000);
   for (let i=0; i<3; i++) {
     const request = new NextRequest("http://localhost/api/messages/scheduled",{method:"POST",body:JSON.stringify({channelId,content,scheduledAt:"2099-01-01T00:00:00Z"})});
     expect((await POST(request)).status).toBe(201);
   }
   const rows = await prisma.scheduledMessage.findMany({where:{userId}});
   expect(rows).toHaveLength(3); expect(rows.every(r => r.content === content)).toBe(true);
 });
 it("sends a long personal message from a user without premium", async () => {
   const { POST } = await import("@/app/api/dm/[id]/route");
   const content = "x".repeat(15000);
   const request = new NextRequest(`http://localhost/api/dm/${conversationId}`,{method:"POST",body:JSON.stringify({content})});
   expect((await POST(request,{params:Promise.resolve({id:conversationId})})).status).toBe(200);
   expect((await prisma.directMessage.findFirst({where:{conversationId}}))?.content).toBe(content);
 });
});
