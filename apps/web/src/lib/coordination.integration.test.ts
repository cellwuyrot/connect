import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";

const db = process.env.COORDINATION_INTEGRATION_DATABASE_URL;
const session = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("next-auth", () => ({ getServerSession: async () => session.userId ? { user: { id: session.userId, role: "ADMIN" } } : null }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/rateLimit", () => ({ rateLimit: async () => null }));
vi.mock("@/lib/socketEmit", () => ({ emitToUsers: vi.fn(), emitToUser: vi.fn(), emitToChannel: vi.fn() }));
vi.mock("@/lib/uploadOffload", () => ({ scheduleOffload: vi.fn() }));

const origin = "http://localhost";
const request = (method: string, path: string, body?: unknown, requestOrigin = origin) => new NextRequest(origin + path, {
  method, headers: { Origin: requestOrigin, "Content-Type": "application/json" }, body: body == null ? undefined : JSON.stringify(body),
});
const params = <T>(value: T) => ({ params: Promise.resolve(value) });

describe.skipIf(!db)("Stage 39 routes on PostgreSQL", () => {
  let prisma: PrismaClient;
  const k = `s39-${randomUUID()}`;
  const project = `${k}-project`, staff = `${k}-staff`, ownerA = `${k}-owner-a`, ownerB = `${k}-owner-b`, moderator = `${k}-mod`, guide = `${k}-guide`, member = `${k}-member`;
  const users = [project, staff, ownerA, ownerB, moderator, guide, member];
  const groupA = `${k}-a`, groupB = `${k}-b`, title = `${k} поручение`, secret = `${k} только для MAIN`;
  const channelA = `${k}-ca`, channelB = `${k}-cb`, roleB = `${k}-rb`, msg = `${k}-message`;
  const conv = `${k}-dm`;
  let main: typeof import("@/app/api/admin/main/route"), portal: typeof import("@/app/api/groups/[id]/coordination/route");

  beforeAll(async () => {
    const parsed = new URL(db!);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) || !parsed.pathname.endsWith("_test")) throw new Error("Only local *_test database is allowed");
    process.env.DATABASE_URL = db!;
    vi.stubEnv("NEXTAUTH_URL", origin);
    prisma = (await import("@/lib/prisma")).default;
    main = await import("@/app/api/admin/main/route");
    portal = await import("@/app/api/groups/[id]/coordination/route");
    await prisma.user.createMany({ data: users.map(id => ({ id, username: id, email: `${id}@example.test`, name: id, password: "unused", role: id === project || id === staff ? "ADMIN" : "USER" })) });
    await prisma.group.create({ data: { id: groupA, name: `${k} A`, ownerId: ownerA, members: { create: [
      { id: `${k}-moa`, userId: ownerA, role: "OWNER" }, { userId: moderator, role: "MODERATOR" }, { userId: guide, role: "GUIDE" }, { id: `${k}-member-a`, userId: member },
    ] } } });
    await prisma.group.create({ data: { id: groupB, name: `${k} B`, ownerId: ownerB, members: { create: { userId: ownerB, role: "OWNER" } } } });
    await prisma.channel.createMany({ data: [{ id: channelA, groupId: groupA, name: "admin", readAccess: "ADMIN" }, { id: channelB, groupId: groupB, name: "other" }] });
    await prisma.groupRole.create({ data: { id: roleB, groupId: groupB, name: "other" } });
    await prisma.channelRolePower.create({ data: { id: `${k}-power`, roleId: roleB, channelId: channelB } });
    await prisma.message.create({ data: { id: msg, channelId: channelA, userId: ownerA, content: "private group content" } });
  });
  afterAll(async () => {
    if (prisma) {
      await prisma.coordinationCase.deleteMany({ where: { groupLabel: { startsWith: k } } });
      await prisma.uploadedFile.deleteMany({ where: { uploaderId: { in: users } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
      await prisma.$disconnect();
    }
    vi.unstubAllEnvs();
  });
  const path = "/api/admin/main";
  const portalPath = (id: string) => `/api/groups/${id}/coordination`;
  const context = (id: string) => params({ id });
  const listMain = () => main.GET(request("GET", path));
  const listPortal = (id: string) => portal.GET(request("GET", portalPath(id)), context(id));
  const patchMain = (body: unknown) => main.PATCH(request("PATCH", path, body));
  const patchPortal = (id: string, body: unknown) => portal.PATCH(request("PATCH", portalPath(id), body), context(id));

  it("isolates admin access and rejects cached roles and foreign origins", async () => {
    expect(await prisma.coordinationHub.findUnique({ where: { id: "MAIN" } })).toEqual({ id: "MAIN" });
    expect(await prisma.group.count({ where: { name: "MAIN" } })).toBe(0);
    session.userId = null;
    expect((await listMain()).status).toBe(401);
    session.userId = ownerA;
    expect((await listMain()).status).toBe(403);
    session.userId = project;
    expect((await listPortal(groupA)).status).toBe(403);
    expect((await main.POST(request("POST", path, { groupId: groupA, title, brief: "brief" }, "https://foreign.test"))).status).toBe(403);
    await prisma.user.update({ where: { id: project }, data: { role: "USER" } });
    expect((await listMain()).status).toBe(403);
    await prisma.user.update({ where: { id: project }, data: { role: "ADMIN", banned: true } });
    expect((await listMain()).status).toBe(403);
    await prisma.user.update({ where: { id: project }, data: { banned: false } });
    const results = await main.GET(request("GET", `${path}?groups=${k}`));
    expect(results.status).toBe(200);
    expect((await results.json()).groups.map((g: { id: string }) => g.id)).toEqual([groupA, groupB]);
  });

  it("publishes only explicitly shared data, scopes replies and resolves concurrent transitions once", async () => {
    session.userId = project;
    const created = await main.POST(request("POST", path, { groupId: groupA, title, brief: "Shared with A", internalNote: secret }));
    expect(created.status).toBe(201);
    const { item } = await created.json();
    session.userId = ownerA;
    expect((await (await listPortal(groupA)).json()).items).toEqual([]);
    expect((await patchPortal(groupA, { id: item.id, revision: 1, action: "ACKNOWLEDGED" })).status).toBe(404);
    session.userId = staff;
    const edits = await Promise.all([
      patchMain({ id: item.id, revision: 1, action: "SENT" }),
      patchMain({ id: item.id, revision: 1, action: "SENT" }),
    ]);
    expect(edits.map(r => r.status).sort()).toEqual([200, 409]);
    session.userId = ownerB;
    expect((await (await listPortal(groupB)).json()).items).toEqual([]);
    expect((await patchPortal(groupB, { id: item.id, revision: 2, action: "ACKNOWLEDGED" })).status).toBe(404);
    session.userId = moderator;
    expect((await listPortal(groupA)).status).toBe(403);
    session.userId = ownerA;
    const list = await listPortal(groupA);
    expect(list.headers.get("Cache-Control")).toBe("private, no-store");
    const view = await list.json();
    expect(view.items).toHaveLength(1);
    expect(view.items[0]).toMatchObject({ title, brief: "Shared with A", status: "SENT" });
    expect(view.items[0]).not.toHaveProperty("internalNote");
    expect(view.items[0]).not.toHaveProperty("events");
    expect((await patchPortal(groupA, { id: item.id, revision: 2, action: "EDITED" })).status).toBe(409);
    const replies = await Promise.all(["accepted", "other"].map(response => patchPortal(groupA, { id: item.id, revision: 2, action: "ACKNOWLEDGED", response })));
    expect(replies.map(r => r.status).sort()).toEqual([200, 409]);
    session.userId = project;
    expect((await patchMain({ id: item.id, revision: 3, action: "CLOSED" })).status).toBe(200);
    const journal = await prisma.coordinationEvent.findMany({ where: { caseId: item.id }, orderBy: { revision: "asc" } });
    expect(journal.map(e => [e.action, e.actorId])).toEqual([["CREATED", project], ["SENT", staff], ["ACKNOWLEDGED", ownerA], ["CLOSED", project]]);
    expect((await (await listMain()).json()).items.find((row: { id: string }) => row.id === item.id)).toMatchObject({ status: "CLOSED", internalNote: secret });
  });

  it("withdraws immediately; deleted groups retain private history but cannot receive new drafts", async () => {
    session.userId = project;
    const create = async () => (await (await main.POST(request("POST", path, { groupId: groupB, title, brief: "B" }))).json()).item;
    const sent = await create();
    expect((await patchMain({ id: sent.id, revision: 1, action: "SENT" })).status).toBe(200);
    expect((await patchMain({ id: sent.id, revision: 2, action: "WITHDRAWN" })).status).toBe(200);
    session.userId = ownerB;
    expect((await (await listPortal(groupB)).json()).items).toEqual([]);
    session.userId = project;
    const draft = await create();
    await prisma.group.delete({ where: { id: groupB } });
    expect((await patchMain({ id: draft.id, revision: 1, action: "SENT" })).status).toBe(409);
    expect(await prisma.coordinationCase.findUnique({ where: { id: draft.id } })).toMatchObject({ groupId: null, status: "DRAFT" });
    // Restore group B for the remaining role-scope tests.
    await prisma.group.create({ data: { id: groupB, name: `${k} B`, ownerId: ownerB, members: { create: { userId: ownerB, role: "OWNER" } } } });
    await prisma.channel.create({ data: { id: channelB, groupId: groupB, name: "other" } });
    await prisma.groupRole.create({ data: { id: roleB, groupId: groupB, name: "other" } });
    await prisma.channelRolePower.create({ data: { id: `${k}-power`, roleId: roleB, channelId: channelB } });
  });

  it("blocks cross-group tag operations, hidden pins and timeouts by expired GUIDE", async () => {
    const roleRoutes = await import("@/app/api/groups/[id]/roles/[roleId]/channels/route");
    const linkPath = `/api/groups/${groupA}/roles/${roleB}/channels`;
    const ctx = params({ id: groupA, roleId: roleB });
    session.userId = ownerA;
    expect(await (await roleRoutes.GET(request("GET", linkPath), ctx)).json()).toEqual([]);
    expect((await roleRoutes.POST(request("POST", linkPath, { channelId: channelA }), ctx)).status).toBe(404);
    expect((await roleRoutes.DELETE(request("DELETE", `${linkPath}?channelId=${channelB}`), ctx)).status).toBe(200);
    expect(await prisma.channelRolePower.count({ where: { roleId: roleB, channelId: channelB } })).toBe(1);
    const timeout = await import("@/app/api/groups/[id]/members/[memberId]/timeout/route");
    const m = `${k}-member-a`;
    const r = () => request("POST", `/api/groups/${groupA}/members/${m}/timeout`, { minutes: 1 });
    session.userId = guide;
    expect((await timeout.POST(r(), params({ id: groupA, memberId: m })))?.status).toBe(403);
    await prisma.groupMember.update({ where: { userId_groupId: { userId: guide, groupId: groupA } }, data: { guidedUntil: new Date(Date.now() + 60_000) } });
    expect((await timeout.POST(r(), params({ id: groupA, memberId: m })))?.status).toBe(200);
    session.userId = moderator;
    const pin = await import("@/app/api/messages/pin/route");
    expect((await pin.POST(request("POST", "/api/messages/pin", { messageId: msg }))).status).toBe(403);
    expect((await prisma.message.findUnique({ where: { id: msg } }))?.pinned).toBe(false);
  });

  it("DM purge is participant-only; revocation retains both pointers and prevents late upload indexing", async () => {
    const { DELETE } = await import("@/app/api/dm/[id]/purge/route");
    const { canAccessUpload, recordUpload } = await import("@/lib/uploadAccess");
    const purgePath = `/api/dm/${conv}/purge`;
    await prisma.directConversation.create({ data: { id: conv, user1Id: ownerA, user2Id: ownerB } });
    const localPath = `messages/${k}-local.bin`, remotePath = `messages/${k}-remote.bin`;
    await recordUpload({ path: localPath, uploaderId: ownerA, conversationId: conv });
    await prisma.uploadedFile.create({ data: { path: remotePath, dir: "messages", uploaderId: ownerB, conversationId: conv, nodeId: "fake-node", storageKey: "preserved-key" } });
    expect(await canAccessUpload(ownerB, localPath)).toBe("allow");
    session.userId = project;
    expect((await DELETE(request("DELETE", purgePath), context(conv))).status).toBe(403);
    session.userId = ownerA;
    expect((await DELETE(request("DELETE", purgePath, undefined, "https://foreign.test"), context(conv))).status).toBe(403);
    const removed = await DELETE(request("DELETE", purgePath), context(conv));
    expect(removed.status).toBe(200);
    expect(await removed.json()).toMatchObject({ revokedFiles: 2, physicalCleanup: "scheduled" });
    expect(await canAccessUpload(ownerA, localPath)).toBe("deny");
    expect(await canAccessUpload(ownerB, remotePath)).toBe("deny");
    expect(await prisma.uploadedFile.findUnique({ where: { path: remotePath } })).toMatchObject({ nodeId: "fake-node", storageKey: "preserved-key", revokedAt: expect.any(Date) });
    await expect(recordUpload({ path: `messages/${k}-late.bin`, uploaderId: ownerA, conversationId: conv })).rejects.toThrow("ownership");
    expect(await prisma.directConversation.findUnique({ where: { id: conv } })).toBeNull();
  });
});
