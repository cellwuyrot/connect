/**
 * Сверка диска и указателя вложений.
 *
 * Находит то, что очередь сама не узнала бы: файлы на диске без записи,
 * брошенные временные файлы возврата, локальные остатки перенесённых и
 * отозванных файлов, а также записи, чей канал, беседа или задача исчезли.
 * По умолчанию только отчёт; постановка в очередь — отдельным решением.
 */

import { readdir, stat } from "fs/promises";
import prisma from "@/lib/prisma";
import { PRIVATE_UPLOAD_DIRS, uploadDirRoot } from "@/lib/uploadPaths";
import { enqueueReconciledLocal, enqueueReconciledCopy, graceDeadline } from "@/lib/storageCleanupQueue";

/** Файл без записи младше суток может быть ещё в процессе загрузки. */
const UNINDEXED_MIN_AGE_MS = 24 * 3600_000;
const TEMP_MIN_AGE_MS = 3600_000;
const DEFAULT_SCAN_LIMIT = 5000;
const ROW_LIMIT = 1000;
const SAMPLE = 20;

export type LocalFinding = "unindexed" | "temp" | "offloaded" | "revoked";

export interface ReconcileReport {
  scanned: number;
  truncated: boolean;
  strict: boolean;
  local: Record<LocalFinding, number>;
  localBytes: number;
  orphanRows: number;
  queued: number;
  samples: { path: string; kind: LocalFinding | "orphanRow" }[];
  nextLocal: string | null;
  nextOrphan: string | null;
}

interface LocalEntry { path: string; kind: LocalFinding; size: number }

async function listDir(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(uploadDirRoot(dir), { withFileTypes: true });
    return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

async function scanLocal(limit: number, now: number, strict: boolean, after?: string): Promise<{ found: LocalEntry[]; scanned: number; truncated: boolean; nextLocal: string | null }> {
  const found: LocalEntry[] = [];
  let scanned = 0;
  let truncated = false;
  let last = "";
  let pastCursor = !after;
  const cursorDir = after?.split("/")[0];
  if (after && (after.length > 1024 || !cursorDir || !(PRIVATE_UPLOAD_DIRS as readonly string[]).includes(cursorDir) || after.split("/").length !== 2 || !after.split("/")[1] || /[\x00-\x1f]/.test(after))) throw new Error("Некорректный курсор сверки");
  for (const dir of PRIVATE_UPLOAD_DIRS) {
    const names = (await listDir(dir)).sort();
    if (!pastCursor && dir !== cursorDir) continue;
    if (!pastCursor) pastCursor = true;
    const filtered = after && dir === cursorDir ? names.filter((name) => `${dir}/${name}` > after) : names;
    for (let i = 0; i < filtered.length; i += 500) {
      if (scanned >= limit) { truncated = true; break; }
      const chunk = filtered.slice(i, Math.min(filtered.length, i + 500, i + limit - scanned));
      if (chunk.length) last = `${dir}/${chunk[chunk.length - 1]}`;
      scanned += chunk.length;
      const paths = chunk.map((name) => `${dir}/${name}`);
      const rows = await prisma.uploadedFile.findMany({
        where: { path: { in: paths } },
        select: { path: true, nodeId: true, revokedAt: true },
      });
      const byPath = new Map(rows.map((row) => [row.path, row]));
      for (const name of chunk) {
        const rel = `${dir}/${name}`;
        const info = await stat(`${uploadDirRoot(dir)}/${name}`).catch(() => null);
        if (!info?.isFile()) continue;
        const age = now - info.mtimeMs;
        const row = byPath.get(rel);
        let kind: LocalFinding | null = null;
        if (name.startsWith(".restore-")) kind = age > TEMP_MIN_AGE_MS ? "temp" : null;
        else if (!row) kind = strict && age > UNINDEXED_MIN_AGE_MS ? "unindexed" : null;
        else if (row.revokedAt) kind = "revoked";
        else if (row.nodeId) kind = "offloaded";
        if (kind) found.push({ path: rel, kind, size: info.size });
      }
    }
    if (truncated) break;
  }
  return { found, scanned, truncated, nextLocal: truncated ? last : null };
}

/** Живые записи, владелец которых удалён: доступ к ним уже закрыт, копии остаются. */
async function orphanRows(after = ""): Promise<{ path: string }[]> {
  if (after.length > 512 || /[\x00-\x1f]/.test(after)) throw new Error("Некорректный курсор записей");
  return prisma.$queryRaw<{ path: string }[]>`
    SELECT f."path" FROM "UploadedFile" f
    WHERE f."revokedAt" IS NULL AND f."path" > ${after} AND (
      (f."conversationId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "DirectConversation" c WHERE c."id" = f."conversationId"))
      OR (f."channelId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Channel" c WHERE c."id" = f."channelId"))
      OR (f."taskId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "ChannelTask" t WHERE t."id" = f."taskId"))
    )
    ORDER BY f."path" LIMIT ${ROW_LIMIT + 1}`;
}

export async function reconcileStorage(options: { apply?: boolean; limit?: number; now?: number; after?: string; orphanAfter?: string } = {}): Promise<ReconcileReport> {
  const now = options.now ?? Date.now();
  // Без строгого режима файлы без записи ещё раздаются — их не трогаем.
  const strict = process.env.UPLOADS_STRICT !== "0";
  const limit = Math.max(1, Math.min(50_000, Math.floor(options.limit ?? DEFAULT_SCAN_LIMIT)));
  const { found, scanned, truncated, nextLocal } = await scanLocal(limit, now, strict, options.after);
  const allRows = await orphanRows(options.orphanAfter);
  const rows = allRows.slice(0, ROW_LIMIT);
  const nextOrphan = allRows.length > ROW_LIMIT ? rows[rows.length - 1]!.path : null;
  const report: ReconcileReport = {
    scanned,
    truncated: truncated || !!nextOrphan,
    strict,
    local: { unindexed: 0, temp: 0, offloaded: 0, revoked: 0 },
    localBytes: 0,
    orphanRows: rows.length,
    queued: 0,
    samples: [],
    nextLocal,
    nextOrphan,
  };
  for (const entry of found) {
    report.local[entry.kind] += 1;
    report.localBytes += entry.size;
    if (report.samples.length < SAMPLE) report.samples.push({ path: entry.path, kind: entry.kind });
  }
  for (const row of rows) if (report.samples.length < SAMPLE) report.samples.push({ path: row.path, kind: "orphanRow" });
  if (!options.apply) return report;

  for (const entry of found) {
    // Неучтённые и временные файлы только сообщаются: они могут быть нужны.
    if (entry.kind === "unindexed" || entry.kind === "temp") continue;
    // Каждая задача снова проверит под блокировкой, что копия не действующая.
    if (await enqueueReconciledLocal(prisma, entry.path, entry.kind === "revoked" ? graceDeadline(now) : new Date(now))) report.queued += 1;
  }
  // Записи без владельца остаются в отчёте: ссылки могут существовать в JSON.
  // Отозванные, но не очищенные записи без задач: например, отозванные до появления очереди.
  const stale = await prisma.$queryRaw<{ path: string }[]>`
    SELECT f."path" FROM "UploadedFile" f
    WHERE f."revokedAt" IS NOT NULL AND f."purgedAt" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "StorageCleanupJob" j WHERE j."path" = f."path" AND j."state" IN ('PENDING','RUNNING','FAILED'))
    ORDER BY f."path" LIMIT ${ROW_LIMIT}`;
  for (const { path } of stale) {
    report.queued += await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ path: string; nodeId: string | null; storageKey: string | null }[]>`
        SELECT "path", "nodeId", "storageKey" FROM "UploadedFile" WHERE "path" = ${path} AND "revokedAt" IS NOT NULL AND "purgedAt" IS NULL FOR UPDATE`;
      const file = locked[0];
      if (!file || await tx.storageCleanupJob.count({ where: { path, state: { in: ["PENDING", "RUNNING", "FAILED"] } } })) return 0;
      let count = Number(await enqueueReconciledCopy(tx, { path, nodeId: null }, graceDeadline(now)));
      if (file.nodeId) count += Number(await enqueueReconciledCopy(tx, file, graceDeadline(now)));
      return count;
    });
  }
  return report;
}
