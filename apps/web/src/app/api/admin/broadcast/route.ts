import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function admin() { const session = await getServerSession(authOptions); return session?.user?.role === "ADMIN"; }
async function viewJob(id?: string) {
  const job = id ? await prisma.broadcastJob.findUnique({ where: { id } }) : await prisma.broadcastJob.findFirst({ orderBy: { createdAt: "desc" } });
  if (!job) return null;
  const pushPending = await prisma.broadcastPushBatch.count({ where: { jobId: job.id, state: { in: ["PENDING", "RUNNING"] } } });
  return { id: job.id, state: job.state, total: job.total, processed: job.processed, pushPending,
    pushSent: job.pushSent, pushFailed: job.pushFailed, pushSkippedBatches: job.pushSkippedBatches,
    pushFailedBatches: job.pushFailedBatches, createdAt: job.createdAt };
}
export async function GET(req: Request) {
  if (!(await admin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const id = new URL(req.url).searchParams.get("id") || undefined;
  if (id && !UUID.test(id)) return NextResponse.json({ error: "Некорректный идентификатор" }, { status: 400 });
  const job = await viewJob(id);
  if (id && !job) return NextResponse.json({ error: "Рассылка не найдена" }, { status: 404 });
  return NextResponse.json({ job }, { headers: { "Cache-Control": "no-store" } });
}
export async function POST(req: Request) {
  if (!(await admin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  let input: { title?: unknown; body?: unknown; imageUrl?: unknown; requestId?: unknown };
  try { input = await req.json(); if (!input || typeof input !== "object") throw new Error(); }
  catch { return NextResponse.json({ error: "Некорректный запрос" }, { status: 400 }); }
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const body = typeof input.body === "string" ? input.body.trim() : "";
  if (!title || title.length > 160 || !body || body.length > 5000) return NextResponse.json({ error: "Тема — до 160, сообщение — до 5000 символов" }, { status: 400 });
  if (input.requestId !== undefined && (typeof input.requestId !== "string" || !UUID.test(input.requestId))) return NextResponse.json({ error: "Некорректный идентификатор" }, { status: 400 });
  const id = typeof input.requestId === "string" ? input.requestId.toLowerCase() : randomUUID();
  const image = typeof input.imageUrl === "string" ? input.imageUrl.trim() : "";
  if ((input.imageUrl != null && typeof input.imageUrl !== "string") || (image && (!/^\/uploads\/broadcast\/[A-Za-z0-9_.-]{1,255}$/.test(image) || image.includes("..")))) return NextResponse.json({ error: "Некорректное изображение" }, { status: 400 });
  const safeImg = image || null;
  const fullBody = safeImg ? `${body}\n[img]${safeImg}[/img]` : body;
  const existing = await prisma.broadcastJob.findUnique({ where: { id } });
  if (existing) {
    if (existing.title !== title || existing.body !== fullBody) return NextResponse.json({ error: "Идентификатор уже использован для другого сообщения" }, { status: 409 });
    return NextResponse.json({ job: await viewJob(id) }, { status: 202 });
  }
  const cutoff = new Date();
  try {
    await prisma.$transaction(async (tx) => {
      const total = await tx.user.count({ where: { isDeleted: false, createdAt: { lte: cutoff } } });
      await tx.broadcastJob.create({ data: { id, title, body: fullBody, total, cutoff } });
    });
  } catch (error) {
    // Concurrent retry with the same request id: return the existing job only
    // if the content is identical. Any other DB failure remains visible.
    const raced = await prisma.broadcastJob.findUnique({ where: { id } });
    if (!raced || raced.title !== title || raced.body !== fullBody) throw error;
  }
  return NextResponse.json({ job: await viewJob(id) }, { status: 202 });
}
