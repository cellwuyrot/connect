import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { checkBan } from "@/lib/banCheck";
import { freshActivity } from "@/lib/activity"; // FIX-ACT

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const userId = session.user.id;

    const requestedKind = new URL(req.url).searchParams.get("kind")?.toUpperCase();
    if (requestedKind === "BUSINESS") {
      return NextResponse.json({ error: "Функция больше недоступна" }, { status: 410 });
    }
    const kindFilter = requestedKind === "SECURE"
      ? { kind: "SECURE" }
      : { kind: { in: ["PERSONAL", "SECURE"] } };

    const conversations = await prisma.directConversation.findMany({
      where: { ...kindFilter, OR: [{ user1Id: userId }, { user2Id: userId }] },
      include: {
        user1: { select: { id: true, name: true, username: true, avatar: true, role: true, lastSeen: true, customStatus: true, statusEmoji: true, activityStatus: true, activityUpdatedAt: true, avatarGlowEnabled: true, avatarGlowColors: true } }, // FIX-ACT: + activity*
        user2: { select: { id: true, name: true, username: true, avatar: true, role: true, lastSeen: true, customStatus: true, statusEmoji: true, activityStatus: true, activityUpdatedAt: true, avatarGlowEnabled: true, avatarGlowColors: true } }, // FIX-ACT: + activity*
        messages: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { id: true, content: true, createdAt: true, userId: true },
        },
      },
      orderBy: { lastMessageAt: "desc" },
    });

    const result = conversations.map((c) => {
      const lastMessage = c.messages[0] || null;

      const rawOther = c.user1Id === userId ? c.user2 : c.user1;
      // FIX-ACT: если ручного статуса нет — показываем свежую активность с ПК
      const other = { ...rawOther, customStatus: rawOther.customStatus ?? freshActivity(rawOther) };
      /* FIX-DM-SORT: список ранжируется по последнему взаимодействию
         (lastMessageAt, свежие сверху) — см. DMConversationList. Порядок запроса ниже
         уже такой же, поэтому клиент пересортировкой ничего не ломает. createdAt
         передаём как запасную отметку для переписок без сообщений. */
      /* FIX-E2EECHAT: строка списка должна знать, защищённый ли это разговор: от этого
         зависит и пометка, и то, что текст последнего сообщения там не показывают (в базе
         шифртекст, расшифровать его сервер не может и не должен). */
      return {
        id: c.id,
        other,
        lastMessage,
        lastMessageAt: c.lastMessageAt,
        createdAt: c.createdAt,
        secure: c.kind === "SECURE",
      };
    });

    return NextResponse.json(result);
  } catch (e) {
    console.error("GET /api/dm error:", e);
    return NextResponse.json([], { status: 200 });
  }
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const banned = await checkBan(session.user.id);
  if (banned) return banned;

  const { username, userId: targetUserId, isFavorite, secure } = await req.json();
  /* FIX-E2EECHAT: защищённый разговор заводится тем же маршрутом и по тем же
     правилам (дружба, чёрный список), отличается только видом записи. Себе защищённый
     чат не нужен: для заметок есть Сейф с паролем. */
  const wantSecure = secure === true && !isFavorite;
  if (!username && !targetUserId) return NextResponse.json({ error: "Username or userId required" }, { status: 400 });

  const target = targetUserId
    ? await prisma.user.findUnique({ where: { id: targetUserId } })
    : await prisma.user.findUnique({ where: { username } });
  if (!target) return NextResponse.json({ error: "Пользователь не найден" }, { status: 404 });

  // Self-conversation is only allowed for the "Saved / Favorites" feature
  if (target.id === session.user.id && !isFavorite) {
    return NextResponse.json({ error: "Нельзя написать себе" }, { status: 400 });
  }

  // Friendship check is skipped for self-conversation (favorites)
  if (target.id !== session.user.id) {
    const friendship = await prisma.friendship.findFirst({
      where: {
        status: "ACCEPTED",
        OR: [
          { senderId: session.user.id, receiverId: target.id },
          { senderId: target.id, receiverId: session.user.id },
        ],
      },
    });
    if (!friendship) return NextResponse.json({ error: "Можно писать только друзьям" }, { status: 403 });

    // FIX-DM: чёрный список блокирует любой способ начать личный чат (в обе стороны).
    try {
      const blocked = await prisma.dmUserSetting.findFirst({
        where: {
          blacklisted: true,
          OR: [
            { ownerId: target.id, targetId: session.user.id },
            { ownerId: session.user.id, targetId: target.id },
          ],
        },
        select: { ownerId: true },
      });
      if (blocked) {
        const msg = blocked.ownerId === target.id
          ? "Пользователь ограничил личные сообщения"
          : "Собеседник у вас в чёрном списке — сначала уберите его из ЧС";
        return NextResponse.json({ error: msg }, { status: 403 });
      }
    } catch { /* таблица настроек ещё не создана */ }
  }

  // Find or create conversation
  const [u1, u2] = [session.user.id, target.id].sort();
  /* Вид указываем явно: этот маршрут открывает именно личную переписку, а
     деловой разговор с тем же человеком — отдельная запись.

     Поиск через findFirst, а не findUnique: составного ключа [user1, user2, kind]
     в схеме больше нет — он не давал создать второй деловой чат тому же клиенту.
     Уникальность личной пары осталась в базе частичным индексом
     (WHERE kind = 'PERSONAL'), поэтому одновременная попытка двоих открыть одну
     переписку по-прежнему упрётся в базу: проигравший перечитывает готовую. */
  const wantedKind = wantSecure ? "SECURE" : "PERSONAL";
  let conversation = await prisma.directConversation.findFirst({
    where: { user1Id: u1, user2Id: u2, kind: wantedKind },
  });

  if (!conversation) {
    try {
      conversation = await prisma.directConversation.create({
        data: { user1Id: u1, user2Id: u2, kind: wantedKind },
      });
    } catch {
      conversation = await prisma.directConversation.findFirst({
        where: { user1Id: u1, user2Id: u2, kind: wantedKind },
      });
      if (!conversation) {
        return NextResponse.json({ error: "Не удалось открыть переписку" }, { status: 500 });
      }
    }
  }

  return NextResponse.json({
    id: conversation.id,
    targetUser: target.id,
    secure: conversation.kind === "SECURE",
  });
}
