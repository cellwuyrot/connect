import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { checkBan } from "@/lib/banCheck";
import { sanitizeText } from "@/lib/sanitize";
import { SOCKET_EVENTS } from "@trioz/shared";
import { emitToUser } from "@/lib/socketEmit";
import { createNotification } from "@/lib/createNotification";
import { messageLengthError } from "@/lib/messageLimits";
import { validReplyQuote } from "@/lib/replyQuote";
import { dmPageLimit, secureDmError, isSupportedDmKind } from "@/lib/dmPolicy";
import { resolveUploadPath } from "@/lib/uploadPaths";
import { rateLimit } from "@/lib/rateLimit";

function redactDmMessage<T extends { deleted: boolean; replyQuote: string | null; replyTo?: { deleted: boolean; content: string } | null }>(message: T) {
  return {
    ...message,
    ...(message.deleted ? { content: "", attachments: null, reactions: [], pinned: false } : {}),
    replyQuote: message.deleted || message.replyTo?.deleted ? null : message.replyQuote,
    replyTo: message.replyTo?.deleted ? { ...message.replyTo, content: "Сообщение удалено" } : message.replyTo,
  };
}

/** The caller must be a participant in a supported conversation. */
async function openConversation(id: string, viewer: { id: string }) {
  const conversation = await prisma.directConversation.findUnique({ where: { id } });
  if (!conversation || !isSupportedDmKind(conversation.kind)) return { conversation: null, allowed: false };
  return { conversation, allowed: conversation.user1Id === viewer.id || conversation.user2Id === viewer.id };
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const userId = session.user.id;

  const { conversation, allowed } = await openConversation(id, session.user);
  if (!conversation) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!allowed) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { searchParams } = new URL(req.url);
  // Thread UI is intentionally disabled until a separate thread model is implemented.
  if (searchParams.has("threadId")) return NextResponse.json({ error: "Ветки пока не поддерживаются" }, { status: 400 });
  const limit = dmPageLimit(searchParams.get("limit"));
  const cursor = searchParams.get("cursor");
  const after = searchParams.get("after");
  const around = searchParams.get("around");
  if ([cursor, after, around].filter(Boolean).length > 1) return NextResponse.json({ error: "Неоднозначная навигация" }, { status: 400 });
  const targetId = cursor || after || around;
  const target = targetId ? await prisma.directMessage.findFirst({ where: { id: targetId, conversationId: id } }) : null;
  if (targetId && !target) return NextResponse.json({ error: "Сообщение не найдено" }, { status: 404 });
  const include = {
    user: { select: { id: true, name: true, username: true, avatar: true, role: true, avatarGlowEnabled: true, avatarGlowColors: true } },
    replyTo: { select: { id: true, content: true, deleted: true, user: { select: { id: true, name: true } } } },
    reactions: { include: { user: { select: { id: true, name: true, username: true } } } },
  };
  const where: Prisma.DirectMessageWhereInput = { conversationId: id };
  const encryptedParam = searchParams.get("encrypted");
  if (encryptedParam === "true" || encryptedParam === "false") where.encrypted = encryptedParam === "true";
  const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];
  let messages;
  let hasMore = false, hasNewer = false;
  if (around && target) {
    const [older, newer] = await Promise.all([
      prisma.directMessage.findMany({ where, include, orderBy, cursor: { id: target.id }, skip: 1, take: limit + 1 }),
      prisma.directMessage.findMany({ where, include, orderBy: [{ createdAt: "asc" }, { id: "asc" }], cursor: { id: target.id }, take: limit + 1 }),
    ]);
    hasMore = older.length > limit; hasNewer = newer.length > limit;
    messages = [...older.slice(0, limit).reverse(), ...newer.slice(0, limit)];
  } else {
    const rows = await prisma.directMessage.findMany({ where, include,
      orderBy: after ? [{ createdAt: "asc" }, { id: "asc" }] : orderBy,
      take: limit + 1, ...(target ? { cursor: { id: target.id }, skip: 1 } : {}),
    });
    const more = rows.length > limit;
    messages = after ? rows.slice(0, limit) : rows.slice(0, limit).reverse();
    hasMore = after ? false : more; hasNewer = after ? more : false;
  }
  // Redacted deletion must not leave stale quoted plaintext in a reply.
  messages = messages.map(redactDmMessage);
  const readAt = conversation.user1Id === userId ? conversation.user1ReadAt : conversation.user2ReadAt;
  const firstUnread = await prisma.directMessage.findFirst({ where: { conversationId: id, deleted: false, userId: { not: userId }, ...(readAt ? { createdAt: { gt: readAt } } : {}) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true } });
  return NextResponse.json({ firstUnreadId: firstUnread?.id || null, messages, nextCursor: hasMore ? messages[0]?.id : null,
    afterCursor: hasNewer ? messages[messages.length - 1]?.id : null,
    readAt: conversation.user1Id === userId ? conversation.user1ReadAt : conversation.user2ReadAt,
    peerReadAt: conversation.user1Id === userId ? conversation.user2ReceiptAt : conversation.user1ReceiptAt,
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const limited = await rateLimit(req, "dm-messages", { limit: 30, windowMs: 60 * 1000 });
  if (limited) return limited;

  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const banned = await checkBan(session.user.id);
  if (banned) return banned;

  const { id } = await params;
  const userId = session.user.id;

  const { conversation, allowed } = await openConversation(id, session.user);
  if (!conversation) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!allowed) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  // FIX-DM: персональные настройки ЛС. peerSetting — настройки собеседника
  // по отношению к отправителю, mySetting — наоборот. Чёрный список
  // блокирует переписку в обе стороны.
  const peerId = conversation.user1Id === userId ? conversation.user2Id : conversation.user1Id;
  let peerSetting: { blacklisted: boolean; voiceBan: boolean; autoReplyEnabled: boolean; autoReplyText: string | null; lastAutoReplyAt: Date | null } | null = null;
  let mySetting: { blacklisted: boolean } | null = null;
  if (peerId !== userId) {
    try {
      [peerSetting, mySetting] = await Promise.all([
        prisma.dmUserSetting.findUnique({ where: { ownerId_targetId: { ownerId: peerId, targetId: userId } } }),
        prisma.dmUserSetting.findUnique({ where: { ownerId_targetId: { ownerId: userId, targetId: peerId } } }),
      ]);
    } catch { /* таблица настроек ещё не создана — работаем без ограничений */ }
  }
  if (peerSetting?.blacklisted) {
    return NextResponse.json({ error: "Пользователь ограничил личные сообщения" }, { status: 403 });
  }
  if (mySetting?.blacklisted) {
    return NextResponse.json({ error: "Собеседник у вас в чёрном списке — сначала уберите его из ЧС" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Некорректный запрос" }, { status: 400 });
  const { content = "", attachments, replyToId, replyQuote, clientMessageId, threadId, previewSuppressed } = body;
  if (previewSuppressed !== undefined && typeof previewSuppressed !== "boolean") return NextResponse.json({ error: "Invalid preview preference" }, { status: 400 });
  if (typeof content !== "string" || (replyToId != null && typeof replyToId !== "string") ||
      (replyQuote != null && (typeof replyQuote !== "string" || replyQuote.length > 2000 || !replyToId)) ||
      (clientMessageId != null && (typeof clientMessageId !== "string" || !/^[a-zA-Z0-9_-]{8,80}$/.test(clientMessageId))) || threadId != null) {
    return NextResponse.json({ error: "Некорректные поля сообщения" }, { status: 400 });
  }
  const secureError = secureDmError(conversation.kind, content, attachments, replyQuote);
  if (secureError) return NextResponse.json({ error: secureError }, { status: 400 });
  const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
  if (attachments != null && (!Array.isArray(attachments) || attachments.length > 10 || attachments.some((item: unknown) => {
    if (!item || typeof item !== "object") return true;
    const url = (item as { url?: unknown }).url;
    return typeof url !== "string" || (!url.startsWith("/uploads/") && !url.startsWith("geo:"));
  }))) return NextResponse.json({ error: "Некорректные вложения" }, { status: 400 });
  if (Array.isArray(attachments)) {
    const urls = [...new Set(attachments.map((a: { url: string }) => a.url).filter(url => url.startsWith("/uploads/")))];
    if (urls.some(url => !resolveUploadPath(url)?.isPrivate)) return NextResponse.json({ error: "Недопустимый файл" }, { status: 400 });
    const paths = urls.map(url => url.slice("/uploads/".length));
    if (paths.length && await prisma.uploadedFile.count({ where: { path: { in: paths }, conversationId: id, uploaderId: userId, revokedAt: null } }) !== paths.length) {
      return NextResponse.json({ error: "Вложение не принадлежит этой переписке или отправителю" }, { status: 403 });
    }
  }
  /* FIX-DM: запрет голосовых сообщений от этого отправителя.
     Видеосообщение («квадрат» с камеры) считается тем же самым: человек
     запрещал не формат файла, а необходимость слушать чужой голос вместо
     чтения. Иначе запрет обходится сменой кнопки в том же вводе. */
  if (peerSetting?.voiceBan && Array.isArray(attachments) &&
      attachments.some((a: unknown) => {
        if (!a || typeof a !== "object") return false;
        const item = a as { isVoice?: unknown; isVideoNote?: unknown };
        return item.isVoice === true || item.isVideoNote === true;
      })) {
    return NextResponse.json({ error: "Пользователь запретил голосовые и видеосообщения" }, { status: 403 });
  }
  if (replyToId) {
    const reply = await prisma.directMessage.findUnique({ where: { id: replyToId }, select: { conversationId: true, deleted: true, content: true } });
    if (!reply || reply.deleted || reply.conversationId !== id) return NextResponse.json({ error: "Некорректное сообщение для ответа" }, { status: 400 });
    if (replyQuote != null && !validReplyQuote(replyQuote, reply.content)) return NextResponse.json({ error: "Цитата не соответствует исходному сообщению" }, { status: 400 });
  }
  if ((!content || !content.trim()) && !hasAttachments) {
    return NextResponse.json({ error: "Message content required" }, { status: 400 });
  }
  const encrypted = !!content && content.startsWith("e2ee:");
  const lengthError = content ? messageLengthError(content, { encrypted }) : null;
  if (lengthError) return NextResponse.json({ error: lengthError }, { status: 400 });

  const isE2EE = content && content.startsWith("e2ee:");
  const sanitized = isE2EE ? content : (content ? sanitizeText(content) : "");
  if (!sanitized && !hasAttachments) {
    return NextResponse.json({ error: "Message cannot be empty" }, { status: 400 });
  }

  const baseData = {
    content: sanitized,
    conversationId: id,
    userId,
    attachments: hasAttachments ? JSON.stringify(attachments) : null,
    replyToId: replyToId || null,
    replyQuote: replyQuote ? sanitizeText(replyQuote) : null,
    clientMessageId: clientMessageId || null,
  };
  const include = {
    user: { select: { id: true, name: true, username: true, avatar: true, role: true, avatarGlowEnabled: true, avatarGlowColors: true } },
    replyTo: { select: { id: true, content: true, deleted: true, user: { select: { id: true, name: true } } } },
  };

  const existing = clientMessageId ? await prisma.directMessage.findUnique({
    where: { conversationId_userId_clientMessageId: { conversationId: id, userId, clientMessageId } }, include,
  }) : null;
  if (existing) return NextResponse.json(redactDmMessage(existing));

  type DmWithIncludes = Prisma.DirectMessageGetPayload<{ include: typeof include }>;

  let message: DmWithIncludes;
  try {
    // FIX-SEC: флаг encrypted определяется ТОЛЬКО сервером по префиксу e2ee:,
    // а не по клиентскому полю (раньше любой truthy `encrypted` из тела запроса
    // подменял классификацию сообщения).
    message = await prisma.directMessage.create({
      data: { ...baseData, encrypted: !!isE2EE, previewSuppressed: !!isE2EE || previewSuppressed === true },
      include,
    });
  } catch (err: unknown) {
    // Concurrent retries return the already-created message; no duplicate notifications.
    if (clientMessageId && err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const existing = await prisma.directMessage.findUnique({ where: { conversationId_userId_clientMessageId: { conversationId: id, userId, clientMessageId } }, include });
      if (existing) return NextResponse.json(redactDmMessage(existing));
    }
    throw err;
  }

  message = redactDmMessage(message);
  await prisma.directConversation.update({
    where: { id },
    data: { lastMessageAt: new Date() },
  });

  const otherId = conversation.user1Id === userId ? conversation.user2Id : conversation.user1Id;
  // Настройка push-уведомлений получателя: десктопная оболочка по флагу
  // pushEnabled решает, показывать ли нативный тост (сам чат обновляется всегда).
  const recipient = await prisma.user.findUnique({
    where: { id: otherId },
    select: { notifyPush: true },
  });
  const dmPayload = { ...message, conversationId: id, pushEnabled: recipient?.notifyPush !== false };
  emitToUser(otherId, SOCKET_EVENTS.DM_MESSAGE, dmPayload);
  emitToUser(userId, SOCKET_EVENTS.DM_MESSAGE, dmPayload);

  // FIX-DM: автоответ собеседника — не чаще раза в час, никогда не ломает отправку сообщения.
  try {
    const autoText = conversation.kind !== "SECURE" && peerSetting?.autoReplyEnabled ? peerSetting.autoReplyText?.trim() : null;
    if (autoText && peerId !== userId) {
      const last = peerSetting?.lastAutoReplyAt?.getTime() ?? 0;
      if (Date.now() - last > 60 * 60 * 1000) {
        const claimed = await prisma.dmUserSetting.updateMany({
          where: {
            ownerId: peerId,
            targetId: userId,
            OR: [
              { lastAutoReplyAt: null },
              { lastAutoReplyAt: { lt: new Date(Date.now() - 60 * 60 * 1000) } },
            ],
          },
          data: { lastAutoReplyAt: new Date() },
        });
        if (claimed.count === 1) {
          const auto = await prisma.directMessage.create({
            data: { content: `🤖 Автоответ: ${autoText}`, conversationId: id, userId: peerId },
            include,
          });
          await prisma.directConversation.update({ where: { id }, data: { lastMessageAt: new Date() } });
          const autoPayload = { ...auto, conversationId: id, pushEnabled: false };
          emitToUser(userId, SOCKET_EVENTS.DM_MESSAGE, autoPayload);
          emitToUser(peerId, SOCKET_EVENTS.DM_MESSAGE, autoPayload);
        }
      }
    }
  } catch { /* автоответ необязателен */ }

  createNotification({
    userId: otherId,
    type: "dm",
    title: `Новое сообщение от ${message.user.name}`,
    body: content?.startsWith("e2ee:") ? "Зашифрованное сообщение" : (content || "").slice(0, 100),
    link: `/connect?section=dm&dm=${userId}&message=${message.id}`,
    actorId: userId,
    entityType: "dm",
    entityId: id,
  }).catch(() => {});

  return NextResponse.json(message);
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const banned = await checkBan(session.user.id);
  if (banned) return banned;

  const { id } = await params;
  const access = await openConversation(id, session.user);
  if (!access.conversation) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!access.allowed) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { messageId, content } = await req.json().catch(() => ({}));
  if (typeof messageId !== "string" || typeof content !== "string" || !content.trim()) return NextResponse.json({ error: "Missing fields" }, { status: 400 });

  const secureError = secureDmError(access.conversation.kind, content);
  if (secureError) return NextResponse.json({ error: secureError }, { status: 400 });

  // FIX-SEC-VALIDATION: раньше при редактировании не было лимита длины (в отличие
  // от POST) — можно было раздуть запись в БД. Зеркалим ограничение POST.
  const editEncrypted = content.startsWith("e2ee:");
  const editLengthError = messageLengthError(content, { encrypted: editEncrypted });
  if (editLengthError) return NextResponse.json({ error: editLengthError }, { status: 400 });

  const message = await prisma.directMessage.findUnique({ where: { id: messageId } });
  if (!message) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (message.deleted) return NextResponse.json({ error: "Сообщение удалено" }, { status: 409 });
  if (message.userId !== session.user.id) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (message.conversationId !== id) return NextResponse.json({ error: "Mismatch" }, { status: 400 });

  const updated = await prisma.directMessage.update({
    where: { id: messageId, userId: session.user.id, conversationId: id, deleted: false },
    data: { content: content.startsWith("e2ee:") ? content : sanitizeText(content), encrypted: content.startsWith("e2ee:"), edited: true, editedAt: new Date() },
    include: {
      user: { select: { id: true, name: true, username: true, avatar: true, role: true, avatarGlowEnabled: true, avatarGlowColors: true } },
    },
  }).catch(err => {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") return null;
    throw err;
  });
  if (!updated) return NextResponse.json({ error: "Сообщение больше недоступно" }, { status: 409 });

  const conversation = await prisma.directConversation.findUnique({ where: { id } });
  if (conversation) {
    const payload = { ...updated, conversationId: id };
    const audience = [conversation.user1Id, conversation.user2Id];
    for (const recipientId of new Set([...audience, session.user.id])) {
      emitToUser(recipientId, "dm-edited", payload);
    }
  }

  return NextResponse.json(updated);
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const banned = await checkBan(session.user.id);
  if (banned) return banned;

  const { id } = await params;
  const access = await openConversation(id, session.user);
  if (!access.conversation) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!access.allowed) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { searchParams } = new URL(req.url);
  const messageId = searchParams.get("messageId");
  if (!messageId) return NextResponse.json({ error: "messageId required" }, { status: 400 });

  const message = await prisma.directMessage.findUnique({ where: { id: messageId } });
  if (!message) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (message.userId !== session.user.id) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (message.conversationId !== id) return NextResponse.json({ error: "Mismatch" }, { status: 400 });

  const removed = await prisma.$transaction(async tx => {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "DirectConversation" WHERE id = ${id} FOR UPDATE`;
    if (!rows.length) return false;
    const changed = await tx.directMessage.updateMany({
      where: { id: messageId, userId: session.user.id, conversationId: id, deleted: false },
      data: { deleted: true, content: "", attachments: null, replyToId: null, replyQuote: null, pinned: false, pinnedAt: null, pinnedById: null, previewSuppressed: true },
    });
    if (changed.count) await tx.directMessage.updateMany({ where: { conversationId: id, replyToId: messageId, replyQuote: { not: null } }, data: { replyQuote: null } });
    return changed.count > 0;
  });
  if (!removed) return NextResponse.json({ ok: true });

  const conversation = await prisma.directConversation.findUnique({ where: { id } });
  if (conversation) {
    const payload = { messageId, conversationId: id };
    const audience = [conversation.user1Id, conversation.user2Id];
    for (const recipientId of new Set([...audience, session.user.id])) {
      emitToUser(recipientId, "dm-deleted", payload);
    }
  }

  return NextResponse.json({ ok: true });
}
