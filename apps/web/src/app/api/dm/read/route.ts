import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { NextResponse } from "next/server";
import { emitToUser } from "@/lib/socketEmit";
import { isSupportedDmKind } from "@/lib/dmPolicy";
import { markSubjectNotificationsRead } from "@/lib/createNotification";

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const userId = (session.user as { id: string }).id;
  const { conversationId, sendReceipt = true } = await req.json().catch(() => ({}));
  if (typeof sendReceipt !== "boolean") return NextResponse.json({ error: "Некорректная настройка" }, { status: 400 });
  if (typeof conversationId !== "string" || !conversationId) return NextResponse.json({ error: "Missing conversationId" }, { status: 400 });

  const conv = await prisma.directConversation.findUnique({ where: { id: conversationId } });
  if (!conv) return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (!isSupportedDmKind(conv.kind)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (conv.user1Id !== userId && conv.user2Id !== userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const now = new Date();
  await prisma.directConversation.update({
    where: { id: conversationId },
    data: conv.user1Id === userId
      ? { user1ReadAt: now, ...(sendReceipt ? { user1ReceiptAt: now } : {}) }
      : { user2ReadAt: now, ...(sendReceipt ? { user2ReceiptAt: now } : {}) },
  });

  const peerId = conv.user1Id === userId ? conv.user2Id : conv.user1Id;

  // Mark only notifications for this direct conversation.
  const read = await markSubjectNotificationsRead({
    userId,
    entityType: "dm",
    entityId: conversationId,
    legacyWhere: {
      userId, read: false, type: "dm", entityId: null,
      OR: [{ link: { contains: `dm=${peerId}&` } }, { link: { endsWith: `dm=${peerId}` } }],
    },
  });

  if (sendReceipt) {
    emitToUser(peerId, "dm-read", { conversationId, userId, readAt: now.toISOString() });
  }

  /* Остаток непрочитанного возвращаем клиенту: открыв чат, панель гасит цифру в
     колокольчике этим числом сразу (событие tz-notifications-read), а не ждёт
     пересинхронизации по фокусу вкладки. Без этого прочитанный чат оставлял
     «непрочитанное» в бейдже до следующего возврата во вкладку. */
  return NextResponse.json({ ok: true, unreadLeft: read.unreadLeft });
}
