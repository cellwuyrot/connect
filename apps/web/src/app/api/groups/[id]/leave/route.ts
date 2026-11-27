import { withGroupAccessChange } from "@/lib/realtimeAccess";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { removeGroupRealtime } from "@/lib/realtimeAccess";
import { logAction } from "@/lib/audit";

/**
 * Leave a community the current user joined.
 *
 * Any member can leave except:
 * - the owner (must delete the group or transfer ownership first).
 *
 * The client refreshes its group list after a successful leave, mirroring how
 * the rest of the group routes work.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  const membership = await prisma.groupMember.findUnique({
    where: { userId_groupId: { userId: session.user.id, groupId: id } },
  });
  if (!membership) {
    return NextResponse.json({ error: "Not a member" }, { status: 403 });
  }

  const group = await prisma.group.findUnique({ where: { id } });
  if (!group) {
    return NextResponse.json({ error: "Group not found" }, { status: 404 });
  }
  if (membership.role === "OWNER") {
    return NextResponse.json(
      { error: "Владелец не может покинуть группу — передайте владение или удалите её" },
      { status: 403 },
    );
  }

  const channels = await prisma.channel.findMany({ where: { groupId: id }, select: { id: true } });
  const removed = await withGroupAccessChange(id, session.user.id, () => prisma.groupMember.deleteMany({
    where: { id: membership.id, groupId: id, userId: session.user.id, role: membership.role, guidedUntil: membership.guidedUntil },
  }));
  if (!removed.count) return NextResponse.json({ error: "Членство или роль уже изменились" }, { status: 409 });

  const channelIds = channels.map((channel) => channel.id);
  removeGroupRealtime(session.user.id, id, channelIds, { groupId: id, channelIds });

  await logAction({
    userId: session.user.id,
    username: session.user.username || session.user.name || "user",
    action: "leave",
    target: "Group",
    targetId: id,
    details: `Выход из группы "${group.name}"`,
  });

  return NextResponse.json({ ok: true });
}
