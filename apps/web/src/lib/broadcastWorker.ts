import { randomUUID } from "node:crypto";
import { SOCKET_EVENTS } from "@trioz/shared";
import prisma from "@/lib/prisma";
import { getIO } from "@/lib/socketEmit";
import { sendPushPage } from "@/lib/push";

const USERS_PER_BATCH = 100;
// One page is at most 50 devices * 8s timeout + token request. A dead worker
// may be reclaimed after this lease; external push is inherently at-least-once.
const LEASE_MS = 15 * 60_000;
const MAX_ATTEMPTS = 3;

/** One notification batch. Row lock, inserts, cursor and push outbox commit as
 * one transaction: a crash cannot create the same broadcast notification twice. */
export async function processBroadcastNotifications(): Promise<boolean> {
  const result = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "BroadcastJob" WHERE "state" = 'PENDING'
      ORDER BY "createdAt", "id" FOR UPDATE SKIP LOCKED LIMIT 1`;
    if (!rows.length) return null;
    const job = await tx.broadcastJob.findUniqueOrThrow({ where: { id: rows[0].id } });
    const users = await tx.user.findMany({
      where: { isDeleted: false, createdAt: { lte: job.cutoff }, ...(job.cursor ? { id: { gt: job.cursor } } : {}) },
      orderBy: { id: "asc" }, take: USERS_PER_BATCH, select: { id: true, notifyPush: true },
    });
    if (!users.length) {
      await tx.broadcastJob.update({ where: { id: job.id }, data: { state: "NOTIFICATIONS_DONE" } });
      return { notifications: [], enabled: new Map<string, boolean>() };
    }
    const notifications = await tx.notification.createManyAndReturn({ data: users.map((u) => ({
      userId: u.id, type: "system", title: job.title, body: job.body,
      link: "/settings/notifications", entityType: "broadcast", entityId: job.id,
    })) });
    // A durable outbox entry is written in the same transaction as the rows.
    await tx.broadcastPushBatch.create({ data: { jobId: job.id, userIds: users.map((u) => u.id) } });
    await tx.broadcastJob.update({ where: { id: job.id }, data: {
      cursor: users[users.length - 1].id, processed: { increment: users.length },
      ...(users.length < USERS_PER_BATCH ? { state: "NOTIFICATIONS_DONE" } : {}),
    } });
    return { notifications, enabled: new Map(users.map((u) => [u.id, u.notifyPush])) };
  });
  if (!result) return false;
  const io = getIO();
  if (io) for (const notification of result.notifications) {
    io.to(`dm-${notification.userId}`).emit(SOCKET_EVENTS.NEW_NOTIFICATION, {
      ...notification, pushEnabled: result.enabled.get(notification.userId) !== false, isNew: true,
    });
  }
  return true;
}

/** Claim one push batch. Expired leases are recovered after a crash. */
export async function processBroadcastPush(): Promise<boolean> {
  const token = randomUUID();
  const now = new Date();
  const batch = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "BroadcastPushBatch"
      WHERE "state" = 'PENDING' OR ("state" = 'RUNNING' AND "leaseUntil" < ${now})
      ORDER BY "createdAt", "id" FOR UPDATE SKIP LOCKED LIMIT 1`;
    if (!rows.length) return null;
    return tx.broadcastPushBatch.update({ where: { id: rows[0].id }, data: {
      state: "RUNNING", leaseToken: token, leaseUntil: new Date(now.getTime() + LEASE_MS),
    }, include: { job: true } });
  });
  if (!batch) return false;
  try {
    const page = await sendPushPage(batch.userIds, {
      title: batch.job.title, body: batch.job.body, link: "/settings/notifications", tag: `broadcast:${batch.jobId}`,
    }, batch.deviceCursor);
    await prisma.$transaction(async (tx) => {
      const changed = await tx.broadcastPushBatch.updateMany({ where: { id: batch.id, state: "RUNNING", leaseToken: token }, data: {
        state: page.skipped ? "SKIPPED" : page.done ? "DONE" : "PENDING",
        deviceCursor: page.nextCursor, leaseToken: null, leaseUntil: null, attempts: 0,
      } });
      if (changed.count) await tx.broadcastJob.update({ where: { id: batch.jobId }, data: {
        pushSent: { increment: page.sent }, pushFailed: { increment: page.failed + page.removed },
        ...(page.skipped ? { pushSkippedBatches: { increment: 1 } } : {}),
      } });
    });
  } catch (error) {
    console.error("[broadcast] push batch failed:", error instanceof Error ? error.message : "unknown error");
    await prisma.$transaction(async (tx) => {
      const failed = batch.attempts + 1 >= MAX_ATTEMPTS;
      const changed = await tx.broadcastPushBatch.updateMany({ where: { id: batch.id, state: "RUNNING", leaseToken: token }, data: {
        state: failed ? "FAILED" : "PENDING", attempts: { increment: 1 }, leaseToken: null, leaseUntil: null,
      } });
      if (changed.count && failed) await tx.broadcastJob.update({ where: { id: batch.jobId }, data: { pushFailedBatches: { increment: 1 } } });
    });
  }
  return true;
}

/** One in-process worker per loop; PostgreSQL locking also prevents concurrent
 * workers from processing a notification batch twice. No new Redis needed. */
export function startBroadcastWorkers(): void {
  function start(label: string, work: () => Promise<boolean>) {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try { await work(); } catch (error) { console.error(`[broadcast:${label}]`, error instanceof Error ? error.message : "unknown error"); }
      finally { busy = false; }
    };
    void tick();
    setInterval(() => void tick(), 1_000);
  }
  start("notifications", processBroadcastNotifications);
  start("push", processBroadcastPush);
}
