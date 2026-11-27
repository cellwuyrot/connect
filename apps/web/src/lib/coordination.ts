import type { CoordinationAction, Prisma } from "@prisma/client";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { sameOrigin } from "@/lib/sameOrigin";
import { COMMUNITY_STATUSES, COORDINATION_PAGE_SIZE, coordinationText, coordinationTransition, isCoordinationLead } from "./coordinationPolicy";

const communitySelect = { id: true, title: true, brief: true, response: true, status: true, revision: true, sentAt: true } as const;
const projectSelect = {
  ...communitySelect, groupId: true, groupLabel: true, internalNote: true, createdAt: true,
  events: { select: { actorId: true, action: true, createdAt: true, revision: true }, orderBy: { revision: "desc" }, take: 10 },
} satisfies Prisma.CoordinationCaseSelect;

class CoordinationError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
function fail(status: number, text: string): never { throw new CoordinationError(status, text); }
const headers = { "Cache-Control": "private, no-store" };

type UserAccess = { role: string; banned: boolean; bannedUntil: Date | null; isDeleted: boolean; deletedAt: Date | null };
async function allowedAccount(tx: Prisma.TransactionClient, userId: string, project: boolean) {
  // SHARE locks allow readers to coexist while serializing role revocation or ban against requests.
  const [account] = await tx.$queryRaw<UserAccess[]>`SELECT role, banned, "bannedUntil", "isDeleted", "deletedAt" FROM "User" WHERE id = ${userId} FOR SHARE`;
  if (!account || account.isDeleted || account.deletedAt || (account.banned && (!account.bannedUntil || account.bannedUntil > new Date())) || (project && account.role !== "ADMIN")) {
    fail(403, "Доступ запрещён");
  }
}

async function allowedCommunity(tx: Prisma.TransactionClient, userId: string, groupId: string) {
  // Lock group first, matching ownership transfer; role changes/removals serialize via membership row.
  const [group] = await tx.$queryRaw<{ ownerId: string }[]>`SELECT "ownerId" FROM "Group" WHERE id = ${groupId} FOR SHARE`;
  const [member] = await tx.$queryRaw<{ role: string }[]>`SELECT role FROM "GroupMember" WHERE "groupId" = ${groupId} AND "userId" = ${userId} FOR SHARE`;
  if (!group || !isCoordinationLead(member?.role) || (member.role === "OWNER" && group.ownerId !== userId)) fail(403, "Только руководство этого сообщества");
}

export async function coordinationRequest(req: Request, groupId: string | null, handler: (tx: Prisma.TransactionClient, userId: string, body: Record<string, unknown>) => Promise<unknown>) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: "Требуется вход" }, { status: 401, headers });
  const write = req.method !== "GET";
  if (write && !sameOrigin(req)) return NextResponse.json({ error: "Недопустимый источник запроса" }, { status: 403, headers });
  try {
    let body = {};
    if (write) {
      const parsed: unknown = await req.json().catch(() => null);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) fail(400, "Неверный формат запроса");
      body = parsed;
    }
    const data = await prisma.$transaction(async tx => {
      const userId = session.user.id;
      await allowedAccount(tx, userId, groupId === null);
      if (groupId) await allowedCommunity(tx, userId, groupId);
      return handler(tx, userId, body);
    });
    return NextResponse.json(data, { status: req.method === "POST" ? 201 : 200, headers });
  } catch (err) {
    if (err instanceof CoordinationError) return NextResponse.json({ error: err.message }, { status: err.status, headers });
    throw err;
  }
}

export async function listCoordination(tx: Prisma.TransactionClient, url: URL, groupId: string | null) {
  const before = url.searchParams.get("before");
  if (before !== null && (!before || before.length > 100)) fail(400, "Неверный курсор");
  const where: Prisma.CoordinationCaseWhereInput = { ...(before ? { id: { lt: before } } : {}), ...(groupId ? { groupId, status: { in: COMMUNITY_STATUSES } } : {}) };
  const page = { where, take: COORDINATION_PAGE_SIZE + 1, orderBy: { id: "desc" } } as const;
  const rows = groupId ? await tx.coordinationCase.findMany({ ...page, select: communitySelect }) : await tx.coordinationCase.findMany({ ...page, select: projectSelect });
  const items = rows.slice(0, COORDINATION_PAGE_SIZE);
  return { items, next: rows.length > items.length ? items.at(-1)?.id : null };
}

export async function searchCoordinationGroups(tx: Prisma.TransactionClient, raw: string) {
  const q = coordinationText(raw, 100, true);
  if (q === null) fail(400, "Неверный поисковый запрос");
  const groups = await tx.group.findMany({ where: { OR: [{ id: q }, { name: { contains: q.replace(/[\\%_]/g, c => `\\${c}`), mode: "insensitive" } }] }, select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 25 });
  return { groups };
}

function draftFields(body: Record<string, unknown>) {
  const title = coordinationText(body.title, 120);
  const brief = coordinationText(body.brief, 4000);
  const internalNote = coordinationText(body.internalNote, 4000, true);
  if (title === null || brief === null || internalNote === null) fail(400, "Заполните тему (до 120 знаков) и поручение (до 4000); внутренняя заметка — до 4000 знаков");
  return { title, brief, internalNote };
}

export async function createCoordination(tx: Prisma.TransactionClient, actorId: string, body: Record<string, unknown>) {
  const groupId = coordinationText(body.groupId, 100);
  if (groupId === null) fail(400, "Выберите сообщество");
  const [group] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM "Group" WHERE id = ${groupId} FOR SHARE`;
  if (!group) fail(404, "Сообщество не найдено");
  const item = await tx.coordinationCase.create({
    data: { ...draftFields(body), groupId, groupLabel: group.name, events: { create: { actorId, action: "CREATED", revision: 1 } } },
    select: projectSelect,
  });
  return { item };
}

export async function updateCoordination(tx: Prisma.TransactionClient, actorId: string, groupId: string | null, body: Record<string, unknown>) {
  const id = coordinationText(body.id, 100);
  const revision = body.revision;
  if (!id || typeof revision !== "number" || !Number.isInteger(revision) || revision < 1 || revision >= 2147483647) fail(400, "Неверная версия поручения");
  const action = body.action as CoordinationAction;
  const scope = { id, ...(groupId ? { groupId, status: { in: COMMUNITY_STATUSES } } : {}) };
  const item = await tx.coordinationCase.findFirst({ where: scope, select: { status: true, groupId: true, revision: true } });
  if (!item) fail(404, "Поручение не найдено");
  const status = coordinationTransition(item.status, action, groupId ? "community" : "project");
  if (!status || item.revision !== revision) fail(409, "Поручение уже изменилось; обновите список");
  const data: Prisma.CoordinationCaseUpdateManyMutationInput = { status, revision: { increment: 1 } };
  if (action === "EDITED") Object.assign(data, draftFields(body));
  if (action === "SENT") {
    if (!item.groupId) fail(409, "Сообщество удалено");
    const found = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Group" WHERE id = ${item.groupId} FOR SHARE`;
    if (!found.length) fail(409, "Сообщество удалено");
    data.sentAt = new Date();
  }
  if (action === "ACKNOWLEDGED") {
    const response = coordinationText(body.response, 2000, true);
    if (response === null) fail(400, "Ответ — до 2000 знаков");
    data.response = response || null;
  }
  const changed = await tx.coordinationCase.updateMany({ where: { ...scope, groupId: item.groupId, revision, status: item.status }, data });
  if (!changed.count) fail(409, "Поручение уже изменилось; обновите список");
  await tx.coordinationEvent.create({ data: { caseId: id, actorId, action, revision: revision + 1 } });
  return { ok: true };
}
