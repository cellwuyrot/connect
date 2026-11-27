import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
const testUrl = process.env.STAGE13_INTEGRATION_DATABASE_URL;
const session = vi.hoisted(() => vi.fn());
const dir = vi.hoisted(() => ({ value: "" }));
vi.mock("next-auth", () => ({ getServerSession: session }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/socketEmit", () => ({ emitToChannel: vi.fn(), emitToUser: vi.fn(), emitToGroup: vi.fn(), emitToUsers: vi.fn(), getIO: () => null }));
vi.mock("@/lib/rateLimit", () => ({ rateLimit: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/uploadPaths", () => ({ uploadDirRoot: () => dir.value }));

describe.skipIf(!testUrl)("stage 13 on isolated PostgreSQL", () => {
 let db: PrismaClient;
 let channelPin: typeof import("../../messages/pin/route").POST;
 let dmPin: typeof import("../../dm/pin/route").POST;
 let addEmoji: typeof import("../../groups/[id]/emoji/route").POST;
 let postPatch: typeof import("../../posts/[id]/route").PATCH;
 let wallPatch: typeof import("../../wall/posts/[id]/route").PATCH;
 let tables: typeof import("./route");
 const suffix = randomUUID().replaceAll("-", "");
 const u = `testu${suffix}`, v = `testv${suffix}`, g = `testg${suffix}`, c = `testc${suffix}`, d = `testd${suffix}`;
 const reqPin = (id: string) => new NextRequest("http://localhost/api/pin", { method: "POST", body: JSON.stringify({ messageId: id }) });
 beforeAll(async () => {
  const url = new URL(testUrl!);
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname) || !url.pathname.endsWith("_test")) throw new Error("Refusing non-local or non-test database");
  process.env.DATABASE_URL = testUrl!;
  dir.value = await mkdtemp(path.join(tmpdir(), "stage13-emoji-"));
  db = (await import("@/lib/prisma")).default;
  ({ POST: channelPin } = await import("../../messages/pin/route"));
  ({ POST: dmPin } = await import("../../dm/pin/route"));
  ({ POST: addEmoji } = await import("../../groups/[id]/emoji/route"));
  ({ PATCH: postPatch } = await import("../../posts/[id]/route"));
  ({ PATCH: wallPatch } = await import("../../wall/posts/[id]/route"));
  tables = await import("./route");
  await db.user.createMany({ data: [u,v].map(id => ({ id, email: `${id}@example.test`, username: id, name: id, password: "unused" })) });
  await db.group.create({data:{id:g,name:"test",ownerId:u}});
  await db.groupMember.create({data:{userId:u,groupId:g,role:"OWNER"}});
  await db.channel.create({data:{id:c,name:"test",groupId:g}});
  await db.directConversation.create({data:{id:d,user1Id:u,user2Id:v}});
  session.mockResolvedValue({user:{id:u,role:"USER"}});
 });
 afterAll(async () => { if(db) { await db.workspaceTable.deleteMany({where:{ownerKey:{in:[u,v]}}}); await db.user.deleteMany({where:{id:{in:[u,v]}}}); await db.$disconnect(); } if(dir.value) await rm(dir.value,{recursive:true,force:true}); });
 it("non-premium user can change to a digit-free username and decorate profile", async () => {
  const { identityPatch } = await import("@/lib/accountIdentity");
  const name = "plain" + suffix.slice(0, 10).replace(/[0-9]/g,"a");
  const patch = await identityPatch(u, { username: name });
  expect(patch.username).toBe(name);
  const profile = await import("../../profile/me/route");
  const res = await profile.PATCH(new Request("http://localhost/api/profile/me", {method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({avatarGlowEnabled:true,avatarGlowColors:["#ffffff","#000000"]})}));
  expect(res.status).toBe(200);
  expect((await db.user.findUniqueOrThrow({where:{id:u},select:{avatarGlowEnabled:true,avatarGlowColors:true}}))).toEqual({avatarGlowEnabled:true,avatarGlowColors:JSON.stringify(["#ffffff","#000000"])});
  const bad = await profile.PATCH(new Request("http://localhost/api/profile/me", {method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({avatarGlowColors:["not-a-color","#000000"]})}));
  expect(bad.status).toBe(400);
 });
 it("non-premium group owner can enable sections; outsiders cannot", async () => {
  const { PUT } = await import("../../groups/[id]/route");
  const update = () => new Request("http://localhost/api/groups/g", {method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({sectionsEnabled:true})});
  const ctx = {params:Promise.resolve({id:g})};
  session.mockResolvedValue({user:{id:v,role:"USER"}});
  expect((await PUT(update(),ctx)).status).toBe(403);
  expect((await db.group.findUniqueOrThrow({where:{id:g}})).sectionsEnabled).toBe(false);
  session.mockResolvedValue({user:{id:u,role:"USER"}});
  expect((await PUT(update(),ctx)).status).toBe(200);
  expect((await db.group.findUniqueOrThrow({where:{id:g}})).sectionsEnabled).toBe(true);
 });
 it("censor checks apply to non-premium group owner", async () => {
  await db.groupCensorWord.create({data:{groupId:g,word:"prohibited",level:"BLOCK",createdById:u}});
  const { checkCensor } = await import("@/lib/censorService");
  expect((await checkCensor(g,"prohibited")).blocked).toBe(true);
 });
 it("workspace table is created and isolated by owner", async () => {
  const base="http://localhost/api/workspace/tables";
  let res=await tables.PUT(new Request(base,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({cardId:"card",cells:[["value"]],colWidths:[200],rowHeights:[50]})})); expect(res.status).toBe(200);
  expect(await (await tables.GET(new Request(`${base}?cardId=card`))).json()).toEqual({cells:[["value"]],colWidths:[200],rowHeights:[50]});
  session.mockResolvedValue({user:{id:v,role:"USER"}});
  expect((await (await tables.GET(new Request(`${base}?cardId=card`))).json()).cells).toBeNull();
  await tables.DELETE(new Request(`${base}?cardId=card`,{method:"DELETE"}));
  session.mockResolvedValue({user:{id:u,role:"USER"}});
  expect((await (await tables.GET(new Request(`${base}?cardId=card`))).json()).cells).toEqual([["value"]]);
  await tables.DELETE(new Request(`${base}?cardId=card`,{method:"DELETE"}));
  expect((await (await tables.GET(new Request(`${base}?cardId=card`))).json()).cells).toBeNull();
 });
 it("channel pin limit holds under concurrent requests", async () => {
  await db.message.createMany({data:Array.from({length:51},(_,i)=>({id:`mc${suffix}${i}`,content:"x",userId:u,channelId:c,pinned:i<49}))});
  const rs=await Promise.all([49,50].map(i=>channelPin(reqPin(`mc${suffix}${i}`))));
  expect(rs.map(x=>x.status).sort()).toEqual([200,403]);
  expect(await db.message.count({where:{channelId:c,pinned:true,deleted:false}})).toBe(50);
 });
 it("feed and chat pin paths share the same channel lock", async () => {
  const news = `${c}news`;
  await db.channel.create({ data: {id:news, name:"news",groupId:g,type:"NEWS"} });
  await db.message.createMany({data:Array.from({length:51},(_,i)=>({id:`mn${suffix}${i}`,content:"x",userId:u,channelId:news,pinned:i<49,announcedAt:new Date()}))});
  const feed=postPatch(new NextRequest("http://localhost/api/posts/x",{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({pinned:true})}),{params:Promise.resolve({id:`mn${suffix}50`})});
  const rs=await Promise.all([channelPin(reqPin(`mn${suffix}49`)),feed]);
  expect(rs.map(x=>x.status).sort()).toEqual([200,403]);
  expect(await db.message.count({where:{channelId:news,pinned:true,deleted:false}})).toBe(50);
 });
 it("direct pin limit holds under concurrent requests", async () => {
  await db.directMessage.createMany({data:Array.from({length:51},(_,i)=>({id:`md${suffix}${i}`,content:"x",userId:u,conversationId:d,pinned:i<49}))});
  const rs=await Promise.all([49,50].map(i=>dmPin(reqPin(`md${suffix}${i}`))));
  expect(rs.map(x=>x.status).sort()).toEqual([200,403]);
  expect(await db.directMessage.count({where:{conversationId:d,pinned:true,deleted:false}})).toBe(50);
 });
 it("emoji limit holds under concurrent uploads and rejected file is removed", async () => {
  await db.groupEmoji.createMany({data:Array.from({length:19},(_,i)=>({groupId:g,name:`prior${i}`,url:"/old",createdById:u}))});
  const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=","base64");
  const upload=(name:string)=>{const f=new FormData();f.set("name",name);f.set("file",new File([png],"x.png",{type:"image/png"}));return new NextRequest("http://localhost/api/emoji",{method:"POST",body:f});};
  const rs=await Promise.all(["first","second"].map(name=>addEmoji(upload(name),{params:Promise.resolve({id:g})})));
  expect(rs.map(x=>x.status).sort()).toEqual([200,409]);
  expect(await db.groupEmoji.count({where:{groupId:g}})).toBe(20);
  expect(await readdir(dir.value)).toHaveLength(1);
 });
 it("wall pin limit holds under concurrent requests", async () => {
  await db.wallPost.createMany({data:Array.from({length:4},(_,i)=>({id:`w${suffix}${i}`,content:"x",authorId:u,pinned:i<2}))});
  const patch=(i:number)=>wallPatch(new NextRequest("http://localhost/api/wall",{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({pinned:true})}),{params:Promise.resolve({id:`w${suffix}${i}`})});
  const rs=await Promise.all([patch(2),patch(3)]);
  expect(rs.map(x=>x.status).sort()).toEqual([200,400]);
  expect(await db.wallPost.count({where:{authorId:u,pinned:true,deleted:false}})).toBe(3);
 });
});
