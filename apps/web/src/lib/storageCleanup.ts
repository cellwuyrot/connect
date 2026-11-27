/**
 * Фоновая уборка физических копий вложений.
 *
 * Задача берётся с арендой (FOR UPDATE SKIP LOCKED), затем под блокировкой
 * строки UploadedFile проверяется, что копия не действующая для живого файла.
 * Только после этого удаляется файл на диске или объект на узле. Ошибки
 * повторяются с растущей паузой; исчерпанные задачи видны администратору.
 */

import { randomUUID } from "crypto";
import { unlink } from "fs/promises";
import prisma from "@/lib/prisma";
import { deleteObject } from "@/lib/objectStore";
import { loadStorageTarget } from "@/lib/uploadOffload";
import { isPrivateUploadDir, resolveUploadPath } from "@/lib/uploadPaths";
import { remoteKeyFor } from "@/lib/storageCleanupQueue";

const BATCH = 20;
const LEASE_MS = 10 * 60_000;
export const MAX_CLEANUP_ATTEMPTS = 8;
const MAX_BACKOFF_MS = 6 * 3600_000;
const KEEP_FINISHED_MS = 30 * 24 * 3600_000;
const OPEN_STATES = ["PENDING", "RUNNING", "FAILED"];

export interface CleanupJobRow {
  id: string;
  path: string;
  nodeId: string | null;
  storageKey: string | null;
  attempts: number;
  leaseToken: string | null;
  reason?: string;
}

interface FileRecord {
  nodeId: string | null;
  storageKey: string | null;
  revokedAt: Date | null;
}

/** Ошибка, которую бессмысленно повторять. */
class PermanentCleanupError extends Error {}

/** Пауза перед повтором: 1, 2, 4… минут, не больше шести часов. */
export function cleanupBackoffMs(attempts: number): number {
  return Math.min(MAX_BACKOFF_MS, 60_000 * 2 ** Math.max(0, attempts - 1));
}

/** Действующая копия живого файла не удаляется ни при каких условиях. */
export function isLiveCopy(record: FileRecord | null, job: Pick<CleanupJobRow, "path" | "nodeId" | "storageKey">): boolean {
  if (!record || record.revokedAt) return false;
  if (!job.nodeId) return record.nodeId === null;
  return record.nodeId === job.nodeId &&
    remoteKeyFor({ path: job.path, nodeId: record.nodeId, storageKey: record.storageKey }) === remoteKeyFor(job);
}

/** Локальный путь только внутри приватных каталогов загрузок. */
export function localCleanupPath(relPath: string): string {
  const resolved = resolveUploadPath(`/uploads/${relPath}`);
  if (!resolved || !isPrivateUploadDir(resolved.dir)) throw new PermanentCleanupError("недопустимый путь копии");
  return resolved.filePath;
}

async function deletePhysical(job: CleanupJobRow): Promise<void> {
  if (!job.nodeId) {
    try {
      await unlink(localCleanupPath(job.path));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    return;
  }
  if (!job.storageKey) throw new PermanentCleanupError("не указан ключ объекта");
  const target = await loadStorageTarget(job.nodeId);
  if (target === "missing") throw new PermanentCleanupError("узел хранения удалён");
  if (!target) throw new Error("узел хранения не настроен");
  await deleteObject(target, job.storageKey);
}

async function claim(limit: number): Promise<CleanupJobRow[]> {
  const token = randomUUID();
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "StorageCleanupJob"
      WHERE ("state" = 'PENDING' AND "notBefore" <= ${now}) OR ("state" = 'RUNNING' AND "leaseUntil" < ${now})
      ORDER BY "notBefore", "id" FOR UPDATE SKIP LOCKED LIMIT ${limit}`;
    if (!rows.length) return [];
    const ids = rows.map((row) => row.id);
    await tx.storageCleanupJob.updateMany({
      where: { id: { in: ids } },
      data: { state: "RUNNING", leaseToken: token, leaseUntil: new Date(now.getTime() + LEASE_MS) },
    });
    return tx.storageCleanupJob.findMany({
      where: { id: { in: ids } },
      select: { id: true, path: true, nodeId: true, storageKey: true, attempts: true, leaseToken: true, reason: true },
      orderBy: { notBefore: "asc" },
    });
  });
}

export type CleanupOutcome = "done" | "skipped" | "retry" | "failed" | "lost";

/** Одна задача. Удаление и отметка «сделано» идут под блокировкой файла. */
export async function processCleanupJob(job: CleanupJobRow): Promise<CleanupOutcome> {
  try {
    return await prisma.$transaction(async (tx) => {
      // Порядок блокировок совпадает с переносом и возвратом: файл, затем задача.
      await tx.$queryRaw`SELECT "id" FROM "UploadedFile" WHERE "path" = ${job.path} FOR UPDATE`;
      const owned = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "StorageCleanupJob"
        WHERE "id" = ${job.id} AND "state" = 'RUNNING' AND "leaseToken" = ${job.leaseToken} FOR UPDATE`;
      if (!owned.length) return "lost" as const;
      const record = await tx.uploadedFile.findUnique({
        where: { path: job.path },
        select: { nodeId: true, storageKey: true, revokedAt: true },
      });
      const finished = { leaseToken: null, leaseUntil: null, finishedAt: new Date(), lastError: "" };
      // Старые задачи сверки могли быть созданы для неучтённых файлов,
      // которые всё ещё упоминаются в JSON сообщений. Без записи — отказ.
      if (job.reason === "ORPHAN" && !record) {
        await tx.storageCleanupJob.update({ where: { id: job.id }, data: { ...finished, state: "SKIPPED", lastError: "нет записи файла: требуется проверка" } });
        return "skipped" as const;
      }
      if (isLiveCopy(record, job)) {
        await tx.storageCleanupJob.update({ where: { id: job.id }, data: { ...finished, state: "SKIPPED", lastError: "действующая копия" } });
        return "skipped" as const;
      }
      await deletePhysical(job);
      await tx.storageCleanupJob.update({ where: { id: job.id }, data: { ...finished, state: "DONE" } });
      if (record?.revokedAt) {
        const open = await tx.storageCleanupJob.count({ where: { path: job.path, id: { not: job.id }, state: { in: OPEN_STATES } } });
        if (!open) await tx.uploadedFile.update({ where: { path: job.path }, data: { purgedAt: new Date(), nodeId: null, storageKey: null } });
      }
      return "done" as const;
    }, { timeout: 120_000, maxWait: 10_000 });
  } catch (err) {
    const attempts = job.attempts + 1;
    const failed = err instanceof PermanentCleanupError || attempts >= MAX_CLEANUP_ATTEMPTS;
    const message = err instanceof Error ? err.message : "неизвестная ошибка";
    await prisma.storageCleanupJob.updateMany({
      where: { id: job.id, state: "RUNNING", leaseToken: job.leaseToken },
      data: {
        state: failed ? "FAILED" : "PENDING",
        attempts,
        notBefore: new Date(Date.now() + cleanupBackoffMs(attempts)),
        leaseToken: null,
        leaseUntil: null,
        lastError: message.slice(0, 300),
        ...(failed ? { finishedAt: new Date() } : {}),
      },
    }).catch(() => undefined);
    console.warn(`[storage-cleanup] ${job.path}: ${message}`);
    return failed ? "failed" : "retry";
  }
}

export interface CleanupBatchResult {
  done: number;
  skipped: number;
  retry: number;
  failed: number;
}

export async function processCleanupBatch(limit = BATCH): Promise<CleanupBatchResult> {
  const result: CleanupBatchResult = { done: 0, skipped: 0, retry: 0, failed: 0 };
  const jobs = await claim(Math.max(1, Math.min(200, Math.floor(limit))));
  for (const job of jobs) {
    const outcome = await processCleanupJob(job);
    if (outcome !== "lost") result[outcome] += 1;
  }
  return result;
}

/** Вернуть исчерпанные задачи в работу — после того как администратор устранил причину. */
export async function retryFailedCleanup(): Promise<number> {
  const result = await prisma.storageCleanupJob.updateMany({
    where: { state: "FAILED" },
    data: { state: "PENDING", attempts: 0, notBefore: new Date(), lastError: "", finishedAt: null },
  });
  return result.count;
}

/** Завершённые задачи нужны только для разбора; храним месяц. */
export async function pruneFinishedCleanup(now = Date.now()): Promise<number> {
  const result = await prisma.storageCleanupJob.deleteMany({
    where: { state: { in: ["DONE", "SKIPPED"] }, finishedAt: { lt: new Date(now - KEEP_FINISHED_MS) } },
  });
  return result.count;
}

export interface CleanupStats {
  pending: number;
  running: number;
  failed: number;
  done: number;
  skipped: number;
  nextAt: string | null;
  failures: { path: string; node: string | null; reason: string; attempts: number; error: string }[];
}

export async function cleanupStats(): Promise<CleanupStats> {
  const [grouped, next, failures] = await Promise.all([
    prisma.storageCleanupJob.groupBy({ by: ["state"], _count: { _all: true } }),
    prisma.storageCleanupJob.findFirst({ where: { state: "PENDING" }, orderBy: { notBefore: "asc" }, select: { notBefore: true } }),
    prisma.storageCleanupJob.findMany({
      where: { state: "FAILED" },
      orderBy: { finishedAt: "desc" },
      take: 10,
      select: { path: true, nodeId: true, reason: true, attempts: true, lastError: true },
    }),
  ]);
  const count = (state: string) => grouped.find((row) => row.state === state)?._count._all ?? 0;
  const nodeIds = [...new Set(failures.map((row) => row.nodeId).filter((id): id is string => !!id))];
  const nodes = nodeIds.length ? await prisma.serverNode.findMany({ where: { id: { in: nodeIds } }, select: { id: true, name: true } }) : [];
  const names = new Map(nodes.map((node) => [node.id, node.name]));
  return {
    pending: count("PENDING"),
    running: count("RUNNING"),
    failed: count("FAILED"),
    done: count("DONE"),
    skipped: count("SKIPPED"),
    nextAt: next?.notBefore.toISOString() ?? null,
    failures: failures.map((row) => ({
      path: row.path,
      node: row.nodeId ? names.get(row.nodeId) ?? "узел удалён" : null,
      reason: row.reason,
      attempts: row.attempts,
      error: row.lastError,
    })),
  };
}

/**
 * Фоновый цикл. Несколько процессов безопасны: задачи разбираются через
 * SKIP LOCKED и аренду. Отключается STORAGE_CLEANUP_WORKER=0.
 */
export function startStorageCleanupWorker(): void {
  if (process.env.STORAGE_CLEANUP_WORKER === "0") {
    console.warn("[storage-cleanup] фоновая уборка отключена STORAGE_CLEANUP_WORKER=0");
    return;
  }
  let busy = false;
  let prunedAt = 0;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      // Пока есть работа, берём следующие порции, но не дольше минуты за такт.
      const started = Date.now();
      for (;;) {
        const r = await processCleanupBatch();
        if (r.done + r.skipped + r.retry + r.failed < BATCH || Date.now() - started > 60_000) break;
      }
      if (Date.now() - prunedAt > 3600_000) {
        prunedAt = Date.now();
        await pruneFinishedCleanup();
      }
    } catch (error) {
      console.error("[storage-cleanup]", error instanceof Error ? error.message : "unknown error");
    } finally {
      busy = false;
    }
  };
  setTimeout(() => void tick(), 15_000);
  setInterval(() => void tick(), 30_000);
}
