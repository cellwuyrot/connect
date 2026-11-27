import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { emitToChannel } from "@/lib/socketEmit";
import { getChannelPermissions } from "@/lib/connectPermissions";
import { PIN_LIMIT } from "@/lib/resourceLimits";
import { checkBan } from "@/lib/banCheck";

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Сессия на JWT не аннулируется при бане — без проверки забаненный с живым
  // токеном мог продолжать закреплять сообщения в каналах группы.
  const banned = await checkBan(session.user.id);
  if (banned) return banned;

  const { messageId } = await req.json();
  if (!messageId) return NextResponse.json({ error: "messageId required" }, { status: 400 });

  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: {
      id: true, channelId: true, pinned: true, deleted: true,
      channel: { select: { groupId: true } },
    },
  });
  if (!message || message.deleted) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // Check admin/moderator of the community
  const membership = await prisma.groupMember.findUnique({
    where: { userId_groupId: { userId: session.user.id, groupId: message.channel.groupId } },
  });
  if (!membership || (membership.role !== "OWNER" && membership.role !== "ADMIN" && membership.role !== "MODERATOR")) {
    return NextResponse.json({ error: "Только администраторы и модераторы сообщества могут закреплять сообщения" }, { status: 403 });
  }

  // Сериализуем все изменения закреплений в одном канале на строке канала.
  // Перечитываем состояние после блокировки: предварительное чтение могло устареть.
  const result = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Channel" WHERE id = ${message.channelId} FOR UPDATE`;
    if (!locked.length) return { kind: "missing" as const };
    const current = await tx.message.findUnique({ where: { id: messageId }, select: { pinned: true, deleted: true, channelId: true } });
    if (!current || current.deleted || current.channelId !== message.channelId) return { kind: "missing" as const };
    const permission = await getChannelPermissions(session.user.id, message.channelId, tx);
    if (!permission?.canView || !permission.canModerate) return { kind: "forbidden" as const };
    if (!current.pinned && await tx.message.count({ where: { channelId: message.channelId, pinned: true, deleted: false } }) >= PIN_LIMIT) {
      return { kind: "full" as const };
    }
    const updated = await tx.message.update({ where: { id: messageId }, data: {
      pinned: !current.pinned,
      pinnedBy: !current.pinned ? session.user.id : null,
      pinnedAt: !current.pinned ? new Date() : null,
    } });
    return { kind: "ok" as const, updated };
  });
  if (result.kind === "missing") return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (result.kind === "forbidden") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (result.kind === "full") return NextResponse.json({ error: `В канале уже ${PIN_LIMIT} закреплённых сообщений — открепите лишние.` }, { status: 403 });
  const { updated } = result;

  emitToChannel(message.channelId, "message-pinned", {
    messageId,
    pinned: updated.pinned,
    pinnedBy: session.user.id,
  });

  return NextResponse.json({ pinned: updated.pinned });
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const channelId = searchParams.get("channelId");
  if (!channelId) return NextResponse.json({ error: "channelId required" }, { status: 400 });

  // FIX-SEC-IDOR: закреплённые сообщения канала может читать только участник,
  // которому канал виден (раньше проверялась лишь сессия).
  const perm = await getChannelPermissions(session.user.id, channelId);
  if (!perm?.canView) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const pinnedMessages = await prisma.message.findMany({
    where: { channelId, pinned: true, deleted: false },
    include: {
      user: { select: { id: true, name: true, username: true, avatar: true, role: true } },
    },
    orderBy: { pinnedAt: "desc" },
    take: 50,
  });

  return NextResponse.json(pinnedMessages);
}
