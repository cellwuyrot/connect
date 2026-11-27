/**
 * Постановка физических копий вложений в очередь удаления.
 *
 * Модуль только пишет задачи и не обращается к диску или узлам: его можно
 * вызывать внутри транзакций маршрутов. Само удаление выполняет
 * `storageCleanup.ts`, и оно повторно проверяет, что копия не действующая.
 */

import { randomUUID } from "crypto";
import type { Prisma } from "@prisma/client";
import { storageObjectKey } from "@/lib/storagePlacement";

export type CleanupReason = "REVOKED" | "RESTORED" | "OFFLOAD_INTENT" | "OFFLOAD_LEFTOVER" | "ORPHAN";

export interface CleanupCopy {
  /** Путь внутри каталога загрузок: `messages/uuid.webp`. */
  path: string;
  /** null — диск главного сервера. */
  nodeId: string | null;
  storageKey?: string | null;
}

type QueueDb = Pick<Prisma.TransactionClient, "storageCleanupJob">;
type RevokeDb = Pick<Prisma.TransactionClient, "storageCleanupJob" | "uploadedFile">;

const DEFAULT_GRACE_SECONDS = 600;
const MAX_GRACE_SECONDS = 7 * 24 * 3600;

/**
 * Пауза перед удалением отозванной или заменённой копии. Доступ закрывается
 * сразу; пауза нужна только уже начатым чтениям, например перемотке голосового.
 */
export function cleanupGraceMs(): number {
  const raw = Number(process.env.STORAGE_CLEANUP_GRACE_SECONDS);
  const seconds = Number.isFinite(raw) && raw >= 0 ? Math.min(MAX_GRACE_SECONDS, Math.floor(raw)) : DEFAULT_GRACE_SECONDS;
  return seconds * 1000;
}

export function graceDeadline(now = Date.now()): Date {
  return new Date(now + cleanupGraceMs());
}

export function remoteKeyFor(copy: CleanupCopy): string {
  return copy.storageKey || storageObjectKey(copy.path);
}

/** Уникальная цель задачи: одна копия — одна задача. */
export function cleanupTarget(copy: CleanupCopy): string {
  return copy.nodeId ? `node:${copy.nodeId}:${remoteKeyFor(copy)}` : `local:${copy.path}`;
}

/**
 * Поставить или вернуть в работу задачу удаления копии. Повторная постановка
 * сбрасывает счётчик попыток: удаление идемпотентно, двойной запуск безопасен.
 */
export async function enqueueCleanup(db: QueueDb, copy: CleanupCopy, reason: CleanupReason, notBefore: Date = new Date()): Promise<void> {
  const target = cleanupTarget(copy);
  const storageKey = copy.nodeId ? remoteKeyFor(copy) : null;
  await db.storageCleanupJob.upsert({
    where: { target },
    create: { id: randomUUID(), target, path: copy.path, nodeId: copy.nodeId, storageKey, reason, notBefore },
    update: { reason, notBefore, state: "PENDING", attempts: 0, leaseToken: null, leaseUntil: null, lastError: "", finishedAt: null },
  });
}

/** Сверка не должна сокращать паузу, сбрасывать повторы или отзывать аренду уже открытой задачи. */
export async function enqueueReconciledCopy(db: QueueDb, copy: CleanupCopy, notBefore: Date): Promise<boolean> {
  const target = cleanupTarget(copy);
  const storageKey = copy.nodeId ? remoteKeyFor(copy) : null;
  const created = await db.storageCleanupJob.createMany({
    data: [{ id: randomUUID(), target, path: copy.path, nodeId: copy.nodeId, storageKey, reason: "ORPHAN", notBefore }],
    skipDuplicates: true,
  });
  if (created.count) return true;
  const reopened = await db.storageCleanupJob.updateMany({
    where: { target, state: { in: ["DONE", "SKIPPED"] } },
    data: { reason: "ORPHAN", notBefore, state: "PENDING", attempts: 0, leaseToken: null, leaseUntil: null, lastError: "", finishedAt: null },
  });
  return reopened.count > 0;
}

export function enqueueReconciledLocal(db: QueueDb, path: string, notBefore: Date): Promise<boolean> {
  return enqueueReconciledCopy(db, { path, nodeId: null }, notBefore);
}

/** Все известные копии файла: локальная проверяется всегда, удалённая — если есть указатель. */
export async function enqueueFileCopies(db: QueueDb, file: CleanupCopy, reason: CleanupReason, notBefore?: Date): Promise<number> {
  await enqueueCleanup(db, { path: file.path, nodeId: null }, reason, notBefore);
  if (!file.nodeId) return 1;
  await enqueueCleanup(db, file, reason, notBefore);
  return 2;
}

/**
 * Отозвать файлы и поставить их копии в очередь в одной транзакции.
 *
 * Сначала обновление: оно берёт блокировки строк и дожидается конкурентного
 * переноса или возврата. Затем чтение видит уже зафиксированный указатель.
 */
export async function revokeAndQueue(
  db: RevokeDb,
  where: Prisma.UploadedFileWhereInput,
  reason: CleanupReason = "REVOKED",
  notBefore: Date = graceDeadline(),
): Promise<{ revoked: number; queued: number }> {
  const revoked = await db.uploadedFile.updateMany({ where: { ...where, revokedAt: null }, data: { revokedAt: new Date() } });
  const rows = await db.uploadedFile.findMany({
    where: { ...where, purgedAt: null },
    select: { path: true, nodeId: true, storageKey: true },
  });
  let queued = 0;
  for (const row of rows) queued += await enqueueFileCopies(db, row, reason, notBefore);
  return { revoked: revoked.count, queued };
}

/** `/uploads/documents/x.pdf` → `documents/x.pdf`; чужой адрес → null. */
export function uploadPathFromUrl(url: string | null | undefined): string | null {
  if (!url || !url.startsWith("/uploads/")) return null;
  const rel = url.slice("/uploads/".length).split(/[?#]/)[0] ?? "";
  return /^[A-Za-z0-9_-]+\/[A-Za-z0-9._-]+$/.test(rel) && !rel.includes("..") ? rel : null;
}
