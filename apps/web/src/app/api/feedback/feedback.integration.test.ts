import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";

// Deliberately opt-in: isolated localhost test DB only. Never run on production.
const testUrl = process.env.FEEDBACK_INTEGRATION_DATABASE_URL;
const session = vi.hoisted(() => vi.fn());
vi.mock("next-auth", () => ({ getServerSession: session }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/socketEmit", () => ({ emitToUser: vi.fn() }));
vi.mock("@/lib/push", () => ({ queuePush: vi.fn() }));

describe.skipIf(!testUrl)("feedback integration with PostgreSQL", () => {
  let prisma: PrismaClient;
  let create: typeof import("./route").POST;
  let inbox: typeof import("./route").GET;
  let openChat: typeof import("./[id]/chat/route").POST;
  let inProgress: typeof import("./[id]/in-progress/route").POST;
  const suffix = randomUUID().replaceAll("-", "");
  const ids = { user: `testu${suffix}`, admin: `testa${suffix}`, otherAdmin: `testb${suffix}`, editor: `teste${suffix}`, bannedAdmin: `testx${suffix}`, deletedAdmin: `testd${suffix}` };
  const base = "http://localhost";
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
  const request = (key: string) => new NextRequest(`${base}/api/feedback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subject: "Тест", body: "Сообщение", requestKey: key }) });
  const actRequest = (id: string, action: string) => new NextRequest(`${base}/api/feedback/${id}/${action}`, { method: "POST" });
  let itemId: string;
  beforeAll(async () => {
    const url = new URL(testUrl!);
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname) || !url.pathname.endsWith("_test")) throw new Error("Refusing to run integration tests outside a local *_test database");
    process.env.DATABASE_URL = testUrl!;
    prisma = (await import("@/lib/prisma")).default;
    ({ POST: create, GET: inbox } = await import("./route"));
    ({ POST: openChat } = await import("./[id]/chat/route"));
    ({ POST: inProgress } = await import("./[id]/in-progress/route"));
    await prisma.user.createMany({ data: [
      { id: ids.user, email: `${ids.user}@example.test`, username: ids.user, name: "User", password: "unused" },
      { id: ids.admin, email: `${ids.admin}@example.test`, username: ids.admin, name: "Admin", password: "unused", role: "ADMIN" },
      { id: ids.otherAdmin, email: `${ids.otherAdmin}@example.test`, username: ids.otherAdmin, name: "Admin2", password: "unused", role: "ADMIN", notifyPush: false },
      { id: ids.editor, email: `${ids.editor}@example.test`, username: ids.editor, name: "Former editor", password: "unused", role: "USER" },
      { id: ids.bannedAdmin, email: `${ids.bannedAdmin}@example.test`, username: ids.bannedAdmin, name: "Banned admin", password: "unused", role: "ADMIN", banned: true },
      { id: ids.deletedAdmin, email: `${ids.deletedAdmin}@example.test`, username: ids.deletedAdmin, name: "Deleted admin", password: "unused", role: "ADMIN", isDeleted: true },
    ] });
  });
  beforeEach(() => { session.mockReset(); });
  afterAll(async () => {
    if (prisma) {
      await prisma.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
      await prisma.$disconnect();
    }
  });
  it("atomically stores one feedback and admin notifications under concurrent retries", async () => {
    session.mockResolvedValue({ user: { id: ids.user, role: "USER" } });
    const key = randomUUID();
    const responses = await Promise.all(Array.from({ length: 8 }, () => create(request(key))));
    expect(responses.filter(r => r.status === 201)).toHaveLength(1);
    expect(responses.filter(r => r.status === 200)).toHaveLength(7);
    const rows = await prisma.feedback.findMany({ where: { authorId: ids.user, requestKey: key } });
    expect(rows).toHaveLength(1); itemId = rows[0].id;
    const notices = await prisma.notification.findMany({ where: { entityType: "feedback", entityId: itemId } });
    expect(notices.map(n => n.userId).sort()).toEqual([ids.admin, ids.otherAdmin].sort());
    expect(notices.every(n => n.link === "/admin/feedback")).toBe(true);
  });
  it("accepts the same text again with a new request key", async () => {
    session.mockResolvedValue({ user: { id: ids.user, role: "USER" } });
    const res = await create(request(randomUUID()));
    expect(res.status).toBe(201);
    expect((await res.json()).id).not.toBe(itemId);
    expect(await prisma.feedback.count({ where: { authorId: ids.user, subject: "Тест", body: "Сообщение" } })).toBe(2);
  });
  it("does not notify an administrator about their own submission", async () => {
    session.mockResolvedValue({ user: { id: ids.admin, role: "ADMIN" } });
    const res = await create(request(randomUUID()));
    expect(res.status).toBe(201);
    const { id } = await res.json();
    const notices = await prisma.notification.findMany({ where: { entityType: "feedback", entityId: id } });
    expect(notices.map(n => n.userId)).toEqual([ids.otherAdmin]);
  });
  it("denies the inbox and admin actions to a normal user", async () => {
    session.mockResolvedValue({ user: { id: ids.user, role: "USER" } });
    expect((await inbox(new NextRequest(`${base}/api/feedback`))).status).toBe(403);
    expect((await openChat(actRequest(itemId, "chat"), ctx(itemId))).status).toBe(403);
    expect((await inProgress(actRequest(itemId, "in-progress"), ctx(itemId))).status).toBe(403);
  });
  it("creates just one personal chat during simultaneous admin requests", async () => {
    session.mockResolvedValue({ user: { id: ids.admin, role: "ADMIN" } });
    const responses = await Promise.all(Array.from({ length: 6 }, () => openChat(actRequest(itemId, "chat"), ctx(itemId))));
    expect(responses.every(r => r.status === 200)).toBe(true);
    const bodies = await Promise.all(responses.map(r => r.json()));
    expect(new Set(bodies.map(b => b.conversationId)).size).toBe(1);
    const [user1Id, user2Id] = [ids.user, ids.admin].sort();
    expect(await prisma.directConversation.count({ where: { user1Id, user2Id, kind: "PERSONAL" } })).toBe(1);
  });
  it("respects the author's blacklist even when a chat exists", async () => {
    session.mockResolvedValue({ user: { id: ids.admin, role: "ADMIN" } });
    await prisma.dmUserSetting.create({ data: { ownerId: ids.user, targetId: ids.admin, blacklisted: true } });
    try { expect((await openChat(actRequest(itemId, "chat"), ctx(itemId))).status).toBe(403); }
    finally { await prisma.dmUserSetting.deleteMany({ where: { ownerId: ids.user, targetId: ids.admin } }); }
  });
  it("rolls back the feedback when the admin notification insert fails", async () => {
    session.mockResolvedValue({ user: { id: ids.user, role: "USER" } });
    const constraint = `feedback_test_${suffix}`;
    const key = randomUUID();
    // Test-specific actor predicate, on the explicitly local *_test DB only.
    await prisma.$executeRawUnsafe(`ALTER TABLE "Notification" ADD CONSTRAINT "${constraint}" CHECK ("actorId" IS DISTINCT FROM '${ids.user}') NOT VALID`);
    try {
      expect((await create(request(key))).status).toBe(500);
      expect(await prisma.feedback.count({ where: { authorId: ids.user, requestKey: key } })).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe(`ALTER TABLE "Notification" DROP CONSTRAINT "${constraint}"`);
    }
  });
  it("commits one in-progress notification during concurrent requests", async () => {
    session.mockResolvedValue({ user: { id: ids.admin, role: "ADMIN" } });
    const responses = await Promise.all(Array.from({ length: 6 }, () => inProgress(actRequest(itemId, "in-progress"), ctx(itemId))));
    expect(responses.every(r => r.status === 200)).toBe(true);
    const bodies = await Promise.all(responses.map(r => r.json()));
    expect(bodies.filter(b => b.changed)).toHaveLength(1);
    expect((await prisma.feedback.findUniqueOrThrow({ where: { id: itemId } })).status).toBe("IN_PROGRESS");
    expect(await prisma.notification.count({ where: { userId: ids.user, entityType: "feedback", entityId: itemId } })).toBe(1);
  });
});
