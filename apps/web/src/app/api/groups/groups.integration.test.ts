import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";

const testUrl = process.env.FEEDBACK_INTEGRATION_DATABASE_URL;
const session = vi.hoisted(() => vi.fn());
vi.mock("next-auth", () => ({ getServerSession: session }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/rateLimit", () => ({ rateLimit: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/audit", () => ({ logAction: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/banCheck", () => ({ checkBan: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/socketEmit", () => ({ emitToUser: vi.fn(), emitToUsers: vi.fn() }));

describe.skipIf(!testUrl)("ordinary groups on clean PostgreSQL", () => {
  let prisma: PrismaClient;
  let list: typeof import("./route").GET;
  let create: typeof import("./route").POST;
  const suffix = randomUUID().replaceAll("-", "");
  const ids = ["owner", "other"].map(x => `group${x}${suffix}`);
  let groupId = "";
  beforeAll(async () => {
    const url = new URL(testUrl!);
    if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname) || !url.pathname.endsWith('_test')) throw new Error('Refusing to run outside a local *_test database');
    process.env.DATABASE_URL = testUrl!;
    prisma = (await import("@/lib/prisma")).default;
    ({ GET: list, POST: create } = await import("./route"));
    await prisma.user.createMany({ data: ids.map(id => ({ id, email: `${id}@example.test`, username: id, name: id, password: "unused" })) });
    session.mockResolvedValue({ user: { id: ids[0], role: "USER" } });
  });
  afterAll(async () => {
    if (prisma) {
      if (groupId) await prisma.group.deleteMany({ where: { id: groupId } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
      await prisma.$disconnect();
    }
  });
  it("lists no group and does not auto-create membership", async () => {
    expect(await (await list()).json()).toEqual([]);
    expect(await prisma.groupMember.count({ where: { userId: ids[0] } })).toBe(0);
  });
  it("creates an ordinary template group for a user without Premium", async () => {
    const req = new NextRequest("http://localhost/api/groups", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Test group", templateId: "gaming" }) });
    const response = await create(req);
    expect(response.status).toBe(200);
    const group = await response.json(); groupId = group.id;
    expect(group).not.toHaveProperty("isMain");
    expect(group.channels.length).toBeGreaterThan(0);
    expect((await (await list()).json()).map((g: { id: string }) => g.id)).toEqual([groupId]);
    session.mockResolvedValue({ user: { id: ids[1], role: "USER" } });
    expect(await (await list()).json()).toEqual([]);
  });
  it("preserves invitation and voluntary leaving for ordinary groups", async () => {
    const code = `invite${suffix}`;
    await prisma.invite.create({ data: { code, groupId, createdBy: ids[0] } });
    const { POST: join } = await import("@/app/api/invites/[code]/route");
    const { POST: leave } = await import("@/app/api/groups/[id]/leave/route");
    const response = await join(new Request("http://localhost/api/invites/" + code, { method: "POST" }), { params: Promise.resolve({ code }) });
    expect(response.status).toBe(200);
    expect((await (await list()).json()).map((g: { id: string }) => g.id)).toEqual([groupId]);
    expect((await leave(new Request("http://localhost", { method: "POST" }), { params: Promise.resolve({ id: groupId }) })).status).toBe(200);
    expect(await (await list()).json()).toEqual([]);
    session.mockResolvedValue({ user: { id: ids[0], role: "USER" } });
    expect((await leave(new Request("http://localhost", { method: "POST" }), { params: Promise.resolve({ id: groupId }) })).status).toBe(403);
  });
  it("allows an owner to create a workspace channel, but rejects an outsider", async () => {
    const { POST: createChannel } = await import("@/app/api/channels/route");
    const req = () => new NextRequest("http://localhost/api/channels", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Canvas", type: "CANVAS", groupId }) });
    expect((await createChannel(req())).status).toBe(200);
    session.mockResolvedValue({ user: { id: ids[1], role: "USER" } });
    expect((await createChannel(req())).status).toBe(403);
    session.mockResolvedValue({ user: { id: ids[0], role: "USER" } });
  });
  it("removes the retired main-community marker from the database", async () => {
    const columns = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) AS count FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'Group' AND column_name = 'isMain'`;
    expect(columns[0].count).toBe(BigInt(0));
    expect(await prisma.group.findUnique({ where: { id: groupId } })).not.toBeNull();
  });
  it("lets the owner delete the ordinary group", async () => {
    const { DELETE: remove } = await import("@/app/api/groups/[id]/route");
    const response = await remove(new Request("http://localhost", { method: "DELETE" }), { params: Promise.resolve({ id: groupId }) });
    expect(response.status).toBe(200);
    expect(await prisma.group.findUnique({ where: { id: groupId } })).toBeNull();
    groupId = "";
  });
});
