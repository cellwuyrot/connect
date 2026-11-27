import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { emitToUser } from "@/lib/socketEmit";
import { isSupportedDmKind } from "@/lib/dmPolicy";
import { checkBan } from "@/lib/banCheck";
import { logAction } from "@/lib/audit";
import { sameOrigin } from "@/lib/sameOrigin";
import { revokeAndQueue } from "@/lib/storageCleanupQueue";
import { invalidateDmRealtime } from "@/lib/realtimeAccess";

/** Отзывает все учтённые файлы беседы и ставит их физические копии в очередь удаления. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!sameOrigin(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const banned = await checkBan(session.user.id);
  if (banned) return banned;
  const { id } = await params;
  const userId = session.user.id;
  const outcome = await prisma.$transaction(async tx => {
    type Conversation = { user1Id: string; user2Id: string; kind: string };
    const [row] = await tx.$queryRaw<Conversation[]>`SELECT "user1Id", "user2Id", kind FROM "DirectConversation" WHERE id = ${id} FOR UPDATE`;
    if (!row || !isSupportedDmKind(row.kind)) return { status: 404 } as const;
    if (row.user1Id !== userId && row.user2Id !== userId) return { status: 403 } as const;
    // Includes uploads not yet sent as messages. No client-authored paths are trusted.
    const revoked = await revokeAndQueue(tx, { conversationId: id });
    await tx.notification.deleteMany({ where: { entityType: "dm", entityId: id } });
    await tx.directConversation.delete({ where: { id } });
    return { status: 200, row, revokedFiles: revoked.revoked, queuedCopies: revoked.queued } as const;
  });
  if (outcome.status === 404) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (outcome.status === 403) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  invalidateDmRealtime(id);
  for (const target of [outcome.row.user1Id, outcome.row.user2Id]) {
    emitToUser(target, "dm-purged", { conversationId: id, by: userId });
  }
  await logAction({ userId, username: session.user.username || session.user.name || "", action: "dm.purge", target: "DirectConversation", targetId: id, details: `kind=${outcome.row.kind}; ссылок отозвано: ${outcome.revokedFiles}` });
  return NextResponse.json({ ok: true, conversationId: id, revokedFiles: outcome.revokedFiles, physicalCleanup: "scheduled", queuedCopies: outcome.queuedCopies });
}
