import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";

const testUrl = process.env.FEEDBACK_INTEGRATION_DATABASE_URL;
const session = vi.hoisted(() => vi.fn());
vi.mock("next-auth", () => ({ getServerSession: session }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/socketEmit", () => ({ emitToUser: vi.fn() }));
vi.mock("@/lib/createNotification", () => ({ createNotification: vi.fn(async () => null) }));

describe.skipIf(!testUrl)("DMs on a migrated PostgreSQL database", () => {
  let prisma: PrismaClient;
  let list: typeof import("./route").GET;
  let create: typeof import("./route").POST;
  let messages: typeof import("./[id]/route").GET;
  let send: typeof import("./[id]/route").POST;
  const suffix = randomUUID().replaceAll("-", "");
  const ids = ["a", "b", "outsider"].map(x => `dm${x}${suffix}`);
  let personal = "", secure = "";
  beforeAll(async () => {
    const url = new URL(testUrl!);
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname) || !url.pathname.endsWith("_test")) throw new Error("Refusing to run outside a local *_test database");
    process.env.DATABASE_URL = testUrl!;
    prisma = (await import("@/lib/prisma")).default;
    ({ GET: list, POST: create } = await import("./route"));
    ({ GET: messages, POST: send } = await import("./[id]/route"));
    await prisma.user.createMany({ data: ids.map(id => ({ id, email: `${id}@example.test`, username: id, name: id, password: "unused" })) });
    await prisma.friendship.create({ data: { senderId: ids[0], receiverId: ids[1], status: "ACCEPTED" } });
    session.mockResolvedValue({ user: { id: ids[0], role: "USER" } });
  });
  afterAll(async () => {
    if (prisma) { await prisma.user.deleteMany({ where: { id: { in: ids } } }); await prisma.$disconnect(); }
  });
  it("has no legacy appeal tables or relationship columns after migration", async () => {
    const tables = await prisma.$queryRaw<Array<{ appeal: string | null; messages: string | null }>>`SELECT to_regclass('public."Appeal"')::text AS appeal, to_regclass('public."AppealMessage"')::text AS messages`;
    expect(tables[0]).toEqual({ appeal: null, messages: null });
    const columns = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) AS count FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('DirectConversation', 'PartnerProject') AND column_name = 'appealId'`;
    expect(columns[0].count).toBe(BigInt(0));
  });
  it("database rejects BUSINESS and unknown conversation kinds", async () => {
    for (const kind of ["BUSINESS", "UNKNOWN"]) {
      await expect(prisma.directConversation.create({ data: { user1Id: ids[0], user2Id: ids[1], kind } })).rejects.toThrow();
    }
    const columns = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) AS count FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'DirectConversation' AND column_name IN ('handlerId', 'locked', 'lockedAt')`;
    expect(columns[0].count).toBe(BigInt(0));
  });
  it("creates distinct PERSONAL and SECURE chats without creating duplicates", async () => {
    const request = (secure: boolean) => new NextRequest("http://localhost/api/dm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: ids[1], secure }) });
    const personalResults = await Promise.all(Array.from({ length: 4 }, () => create(request(false))));
    expect(personalResults.every(r => r.status === 200)).toBe(true);
    const bodies = await Promise.all(personalResults.map(r => r.json()));
    expect(new Set(bodies.map(b => b.id)).size).toBe(1);
    personal = bodies[0].id;
    const response = await create(request(true)); expect(response.status).toBe(200);
    secure = (await response.json()).id; expect(secure).not.toBe(personal);
    expect((await prisma.directConversation.findMany({ where: { user1Id: { in: ids }, user2Id: { in: ids } }, select: { kind: true } })).map(c => c.kind).sort()).toEqual(["PERSONAL", "SECURE"]);
  });
  it("sends and reads ordinary and encrypted messages in separate chats", async () => {
    const encrypted = `e2ee:${"ab".repeat(12)}:${"cd".repeat(16)}`;
    const request = (id: string, content: string) => new NextRequest(`http://localhost/api/dm/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content }) });
    for (const [id, content] of [[personal, "hello"], [secure, encrypted]]) {
      const response = await send(request(id, content), { params: Promise.resolve({ id }) });
      expect(response.status).toBe(200);
    }
    session.mockResolvedValue({ user: { id: ids[1], role: "USER" } });
    const normal = await (await messages(new NextRequest(`http://localhost/api/dm/${personal}`), { params: Promise.resolve({ id: personal }) })).json();
    const privateChat = await (await messages(new NextRequest(`http://localhost/api/dm/${secure}`), { params: Promise.resolve({ id: secure }) })).json();
    expect(normal.messages.map((m: { content: string }) => m.content)).toEqual(["hello"]);
    expect(privateChat.messages.map((m: { content: string; encrypted: boolean }) => [m.content, m.encrypted])).toEqual([[encrypted, true]]);
    session.mockResolvedValue({ user: { id: ids[0], role: "USER" } });
  });
  it("lists both chats by default and only secure chats when requested", async () => {
    const all = await (await list(new Request("http://localhost/api/dm"))).json();
    expect(new Set(all.map((c: { id: string }) => c.id))).toEqual(new Set([personal, secure]));
    const restricted = await (await list(new Request("http://localhost/api/dm?kind=secure"))).json();
    expect(restricted.map((c: { id: string }) => c.id)).toEqual([secure]);
  });
  it("retires the business list and does not grant an outsider access", async () => {
    session.mockResolvedValue({ user: { id: ids[2], role: "ADMIN" } });
    expect((await list(new Request("http://localhost/api/dm?kind=business"))).status).toBe(410);
    expect((await messages(new NextRequest(`http://localhost/api/dm/${personal}`), { params: Promise.resolve({ id: personal }) })).status).toBe(403);
    expect((await messages(new NextRequest(`http://localhost/api/dm/${secure}`), { params: Promise.resolve({ id: secure }) })).status).toBe(403);
  });
});
