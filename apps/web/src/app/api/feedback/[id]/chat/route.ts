import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { checkBan } from "@/lib/banCheck";
import prisma from "@/lib/prisma";

type Context = { params: Promise<{ id: string }> };

/** Only an administrator, using a real feedback item, can open this DM. */
export async function POST(_req: NextRequest, { params }: Context) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: "Требуется вход" }, { status: 401 });
  if (session.user.role !== "ADMIN") return NextResponse.json({ error: "Нет доступа" }, { status: 403 });
  const banned = await checkBan(session.user.id);
  if (banned) return banned;
  const { id } = await params;
  const feedback = await prisma.feedback.findUnique({
    where: { id }, select: { authorId: true, author: { select: { isDeleted: true, banned: true, bannedUntil: true } } },
  });
  if (!feedback || feedback.author.isDeleted) return NextResponse.json({ error: "Автор обращения недоступен" }, { status: 404 });
  const targetId = feedback.authorId;
  if (targetId === session.user.id) return NextResponse.json({ error: "Нельзя открыть чат с самим собой" }, { status: 400 });
  if (feedback.author.banned && (!feedback.author.bannedUntil || feedback.author.bannedUntil > new Date())) {
    return NextResponse.json({ error: "Аккаунт автора ограничен" }, { status: 403 });
  }
  // Preserve the existing two-way blacklist policy; do not silently bypass it.
  const blocked = await prisma.dmUserSetting.findFirst({
    where: { blacklisted: true, OR: [
      { ownerId: targetId, targetId: session.user.id },
      { ownerId: session.user.id, targetId },
    ] }, select: { ownerId: true },
  });
  if (blocked) return NextResponse.json({ error: "Личная переписка ограничена настройками блокировки" }, { status: 403 });
  const [user1Id, user2Id] = [session.user.id, targetId].sort();
  const where = { user1Id, user2Id, kind: "PERSONAL" };
  let conversation = await prisma.directConversation.findFirst({ where });
  if (!conversation) {
    try {
      conversation = await prisma.directConversation.create({ data: where });
    } catch (error) {
      // The database's partial unique index prevents parallel creation of the pair.
      if ((error as { code?: string })?.code !== "P2002") throw error;
      conversation = await prisma.directConversation.findFirst({ where });
      if (!conversation) throw error;
    }
  }
  return NextResponse.json({ conversationId: conversation.id, userId: targetId });
}
