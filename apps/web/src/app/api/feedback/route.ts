import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { SOCKET_EVENTS } from "@trioz/shared";
import { emitToUser } from "@/lib/socketEmit";
import { queuePush } from "@/lib/push";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// A key identifies an attempt, not its contents: intentionally sending the same
// text again with a new key creates a distinct feedback item without cooldown.
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: "Требуется вход" }, { status: 401 });
  let payload: unknown;
  try { payload = await req.json(); } catch { return NextResponse.json({ error: "Некорректный запрос" }, { status: 400 }); }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json({ error: "Некорректный запрос" }, { status: 400 });
  }
  const data = payload as Record<string, unknown>;
  if (typeof data.subject !== "string" || typeof data.body !== "string" || typeof data.requestKey !== "string" || !UUID.test(data.requestKey)) {
    return NextResponse.json({ error: "Некорректные данные обращения" }, { status: 400 });
  }
  const subject = data.subject.trim();
  const body = data.body.trim();
  if (!subject || !body || subject.length > 120 || body.length > 4000) {
    return NextResponse.json({ error: "Заполните тему и сообщение (до 120 и 4000 символов)" }, { status: 400 });
  }
  const where = { authorId_requestKey: { authorId: session.user.id, requestKey: data.requestKey } };
  const respondExisting = (item: { id: string; subject: string; body: string }) =>
    item.subject === subject && item.body === body
      ? NextResponse.json({ id: item.id }, { status: 200 })
      : NextResponse.json({ error: "Ключ отправки уже использован" }, { status: 409 });
  const existing = await prisma.feedback.findUnique({ where });
  if (existing) return respondExisting(existing);
  try {
    // The inbox item and in-app admin notifications commit together. A retry
    // with the same key cannot create another item or another notification.
    const { item, notifications, pushIds } = await prisma.$transaction(async tx => {
      const item = await tx.feedback.create({ data: { authorId: session.user.id, subject, body, requestKey: data.requestKey as string } });
      const admins = await tx.user.findMany({
        where: { role: "ADMIN", isDeleted: false, id: { not: session.user.id }, OR: [{ banned: false }, { bannedUntil: { lt: new Date() } }] },
        select: { id: true, notifyPush: true },
      });
      const notifications = admins.length ? await tx.notification.createManyAndReturn({ data: admins.map(admin => ({
        userId: admin.id, type: "feedback", title: "Новое обращение",
        body: "Поступило новое обращение пользователя.", link: "/admin/feedback",
        actorId: session.user.id, entityType: "feedback", entityId: item.id,
      })) }) : [];
      return { item, notifications, pushIds: admins.filter(admin => admin.notifyPush !== false).map(admin => admin.id) };
    });
    // Realtime and push are advisory. A delivery failure must not turn a
    // committed submission into an error; the inbox and bell are durable.
    for (const notification of notifications) {
      try { emitToUser(notification.userId, SOCKET_EVENTS.NEW_NOTIFICATION, { ...notification, pushEnabled: pushIds.includes(notification.userId), isNew: true }); }
      catch (error) { console.warn("[feedback] realtime delivery failed", error); }
    }
    if (pushIds.length) {
      try { queuePush(pushIds, { title: "Новое обращение", body: "Поступило новое обращение пользователя.", link: "/admin/feedback", tag: `feedback:${item.id}` }); }
      catch (error) { console.warn("[feedback] push delivery failed", error); }
    }
    return NextResponse.json({ id: item.id }, { status: 201 });
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") {
      const item = await prisma.feedback.findUnique({ where });
      if (item) return respondExisting(item);
    }
    console.error("[feedback] failed to save", error);
    return NextResponse.json({ error: "Не удалось сохранить обращение" }, { status: 500 });
  }
}

// Admin-only inbox; never expose all feedback to an ordinary user.
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: "Требуется вход" }, { status: 401 });
  if (session.user.role !== "ADMIN") return NextResponse.json({ error: "Нет доступа" }, { status: 403 });
  const cursor = req.nextUrl.searchParams.get("cursor");
  if (cursor && !/^[a-z0-9]{1,40}$/i.test(cursor)) return NextResponse.json({ error: "Некорректный курсор" }, { status: 400 });
  const items = await prisma.feedback.findMany({
    take: 26,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: { id: true, subject: true, body: true, status: true, createdAt: true, author: { select: { id: true, name: true, username: true } } },
  });
  const page = items.slice(0, 25);
  return NextResponse.json({ items: page, nextCursor: items.length > 25 ? page[page.length - 1].id : null });
}
