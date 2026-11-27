import { withGroupAccessChange } from "@/lib/realtimeAccess";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { effectiveRank } from "@/lib/groupModeration";
import { invalidateGroupRealtime } from "@/lib/realtimeAccess";
import { checkBan } from "@/lib/banCheck";

async function checkGroupAdmin(userId: string, groupId: string) {
  const membership = await prisma.groupMember.findUnique({
    where: { userId_groupId: { userId, groupId } },
  });
  return membership?.role === "OWNER" || membership?.role === "ADMIN" ? membership : null;
}

// GET /api/groups/[id]/roles/[roleId]/members — list members with this role
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; roleId: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id, roleId } = await params;

  const membership = await prisma.groupMember.findUnique({
    where: { userId_groupId: { userId: session.user.id, groupId: id } },
  });
  if (!membership) {
    return NextResponse.json({ error: "Not a member" }, { status: 403 });
  }

  const members = await prisma.groupMemberRole.findMany({
    where: { roleId, role: { groupId: id }, member: { groupId: id } },
    include: {
      member: {
        include: {
          user: { select: { id: true, name: true, username: true, avatar: true } },
        },
      },
    },
  });

  return NextResponse.json(members.map((m) => ({
    memberId: m.memberId,
    user: m.member.user,
  })));
}

// POST /api/groups/[id]/roles/[roleId]/members — assign role to a member
export async function POST(req: Request, { params }: { params: Promise<{ id: string; roleId: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id, roleId } = await params;
  const banned = await checkBan(session.user.id);
  if (banned) return banned;
  const isAdmin = await checkGroupAdmin(session.user.id, id);
  if (!isAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId } = await req.json();
  if (typeof userId !== "string" || !userId) {
    return NextResponse.json({ error: "userId required" }, { status: 400 });
  }

  const member = await prisma.groupMember.findUnique({
    where: { userId_groupId: { userId, groupId: id } },
  });
  if (!member) {
    return NextResponse.json({ error: "User is not a member" }, { status: 404 });
  }

  if (effectiveRank(member) >= effectiveRank(isAdmin)) return NextResponse.json({ error: "Равный или старший ранг" }, { status: 403 });

  const role = await prisma.groupRole.findFirst({
    where: { id: roleId, groupId: id },
  });
  if (!role) {
    return NextResponse.json({ error: "Role not found" }, { status: 404 });
  }

  const assignment = await withGroupAccessChange(id, userId, () => prisma.groupMemberRole.upsert({
    where: { memberId_roleId: { memberId: member.id, roleId } },
    update: {},
    create: { memberId: member.id, roleId },
  }));

  invalidateGroupRealtime(id, userId);
  return NextResponse.json(assignment);
}

// DELETE /api/groups/[id]/roles/[roleId]/members — remove role from a member
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string; roleId: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id, roleId } = await params;
  const banned = await checkBan(session.user.id);
  if (banned) return banned;
  const isAdmin = await checkGroupAdmin(session.user.id, id);
  if (!isAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId } = await req.json();
  if (typeof userId !== "string" || !userId) {
    return NextResponse.json({ error: "userId required" }, { status: 400 });
  }

  const member = await prisma.groupMember.findUnique({
    where: { userId_groupId: { userId, groupId: id } },
  });
  if (!member) {
    return NextResponse.json({ error: "User is not a member" }, { status: 404 });
  }

  if (effectiveRank(member) >= effectiveRank(isAdmin)) return NextResponse.json({ error: "Равный или старший ранг" }, { status: 403 });

  await withGroupAccessChange(id, userId, () => prisma.groupMemberRole.deleteMany({
    where: { memberId: member.id, roleId, role: { groupId: id } },
  }));

  invalidateGroupRealtime(id, userId);
  return NextResponse.json({ success: true });
}
