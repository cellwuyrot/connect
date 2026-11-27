import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { checkBan } from "@/lib/banCheck";
import { SOCKET_EVENTS } from "@trioz/shared";
import { emitToUser } from "@/lib/socketEmit";
import { queuePush } from "@/lib/push";
import prisma from "@/lib/prisma";

type Context = { params: Promise<{ id: string }> };

/** Status and in-app notification commit together; repeated requests are safe. */
export async function POST(_req: NextRequest, { params }: Context) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: "Требуется вход" }, { status: 401 });
  if (session.user.role !== "ADMIN") return NextResponse.json({ error: "Нет доступа" }, { status: 403 });
  const banned = await checkBan(session.user.id);
  if (banned) return banned;
  const { id } = await params;
  const feedback = await prisma.feedback.findUnique({
    where: { id }, select: { authorId: true, status: true, author: { select: { isDeleted: true, notifyPush: true } } },
  });
  if (!feedback || feedback.author.isDeleted) return NextResponse.json({ error: "Обращение не найдено" }, { status: 404 });
  if (feedback.status === "IN_PROGRESS") return NextResponse.json({ status: "IN_PROGRESS", changed: false });
  if (feedback.status !== "OPEN") return NextResponse.json({ error: "Невозможно изменить статус" }, { status: 409 });
  const notification = await prisma.$transaction(async tx => {
    const changed = await tx.feedback.updateMany({ where: { id, status: "OPEN" }, data: { status: "IN_PROGRESS" } });
    if (!changed.count) return null;
    return tx.notification.create({ data: {
      userId: feedback.authorId, type: "feedback", title: "Обращение в работе",
      body: "Администрация начала работу над вашим обращением.", link: "/settings/notifications",
      actorId: session.user.id === feedback.authorId ? null : session.user.id,
      entityType: "feedback", entityId: id,
    } });
  });
  if (!notification) {
    // A competing transition may be a different status, not necessarily a success.
    const current = await prisma.feedback.findUnique({ where: { id }, select: { status: true } });
    if (!current) return NextResponse.json({ error: "Обращение не найдено" }, { status: 404 });
    if (current.status !== "IN_PROGRESS") return NextResponse.json({ error: "Невозможно изменить статус" }, { status: 409 });
    return NextResponse.json({ status: "IN_PROGRESS", changed: false });
  }
  // The durable in-app notification is already committed. Realtime and FCM are
  // best-effort; delivery failures must not turn a saved operation into an error.
  try {
    emitToUser(feedback.authorId, SOCKET_EVENTS.NEW_NOTIFICATION, { ...notification, pushEnabled: feedback.author.notifyPush !== false, isNew: true });
    if (feedback.author.notifyPush !== false) queuePush([feedback.authorId], {
      title: notification.title, body: notification.body || undefined, link: notification.link || undefined, tag: `feedback:${id}`,
    });
  } catch (error) { console.warn("[feedback] realtime delivery failed", error); }
  return NextResponse.json({ status: "IN_PROGRESS", changed: true });
}
