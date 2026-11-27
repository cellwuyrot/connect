/** Надёжный перенос вложений: проверенная копия, CAS и блокировка строки. */

import { readFile, unlink, mkdir, writeFile, link } from "fs/promises";
import { createHash, randomUUID } from "crypto";
import { existsSync } from "fs";
import path from "path";
import prisma from "@/lib/prisma";
import { decrypt } from "@/lib/encryption";
import { uploadContentType, resolveUploadPath } from "@/lib/uploadPaths";
import {
  pickStorageNode,
  storageObjectKey,
  type PlacementNode,
} from "@/lib/storagePlacement";
import { getObject, headObject, putObject, type StorageTarget } from "@/lib/objectStore";
import { cleanupTarget, enqueueCleanup, graceDeadline, type CleanupCopy } from "@/lib/storageCleanupQueue";

/** Узел, на который только что не получилось положить файл, не трогаем минуту. */
const COOLDOWN_MS = 60_000;
/** Список узлов меняется редко, а загрузок много: держим его недолго в памяти. */
const NODES_TTL_MS = 30_000;
/** Если перенос оборвался между записью объекта и указателем, объект уберёт очередь. */
const INTENT_MS = 60 * 60_000;

const cooldown = new Map<string, number>();
let nodesCache: { at: number; nodes: PlacementNode[] } | null = null;

/** Сбросить кэш выбора. Нужен админке сразу после правки настроек узла. */
export function resetPlacementCache(): void {
  nodesCache = null;
  cooldown.clear();
}

interface NodeRow {
  id: string;
  name: string;
  role: string;
  kind: string;
  enabled: boolean;
  storageEndpoint: string;
  storageBucket: string;
  storageRegion: string;
  storageKeyId: string;
  storageSecretEnc: string;
}

async function loadNodes(): Promise<NodeRow[]> {
  const rows = await prisma.serverNode.findMany({
    where: { kind: "STORAGE" },
    select: {
      id: true,
      name: true,
      role: true,
      kind: true,
      enabled: true,
      storageEndpoint: true,
      storageBucket: true,
      storageRegion: true,
      storageKeyId: true,
      storageSecretEnc: true,
    },
  });
  return Array.isArray(rows) ? (rows as NodeRow[]) : [];
}

function toPlacement(row: NodeRow): PlacementNode {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    kind: row.kind,
    enabled: row.enabled,
    storageEndpoint: row.storageEndpoint,
    storageBucket: row.storageBucket,
    storageKeyId: row.storageKeyId,
    hasSecret: !!row.storageSecretEnc,
  };
}

/**
 * Настройки обращения к узлу. Секрет расшифровывается только здесь и наружу
 * этого модуля не выходит.
 */
export function targetFor(row: NodeRow): StorageTarget | null {
  try {
    const secret = decrypt(row.storageSecretEnc);
    if (!secret) return null;
    return {
      endpoint: row.storageEndpoint,
      bucket: row.storageBucket,
      region: row.storageRegion || "us-east-1",
      keyId: row.storageKeyId,
      secret,
    };
  } catch {
    /* Ключ шифрования сменился или значение испорчено. Это не повод ронять
       загрузку: узел просто считается ненастроенным. */
    return null;
  }
}

const NODE_SELECT = {
  id: true, name: true, role: true, kind: true, enabled: true, storageEndpoint: true,
  storageBucket: true, storageRegion: true, storageKeyId: true, storageSecretEnc: true,
} as const;

/** Доступ к узлу для очереди уборки: `missing` — узла больше нет. */
export async function loadStorageTarget(nodeId: string): Promise<StorageTarget | "missing" | null> {
  const row = (await prisma.serverNode.findUnique({ where: { id: nodeId }, select: NODE_SELECT })) as NodeRow | null;
  if (!row) return "missing";
  if (row.kind !== "STORAGE") return null;
  return targetFor(row);
}

/** Узел для новых файлов или null — «главный сервер». */
export async function currentTargetNode(): Promise<NodeRow | null> {
  const now = Date.now();
  let rows: NodeRow[];
  try {
    if (nodesCache && now - nodesCache.at < NODES_TTL_MS) {
      rows = nodesCache.nodes as unknown as NodeRow[];
    } else {
      rows = await loadNodes();
      nodesCache = { at: now, nodes: rows as unknown as PlacementNode[] };
    }
  } catch {
    return null;
  }

  const picked = pickStorageNode(rows.map(toPlacement), { cooldown, now });
  if (!picked) return null;
  return rows.find((row) => row.id === picked.id) ?? null;
}

function localPathFor(relPath: string): string {
  const resolved = resolveUploadPath(`/uploads/${relPath}`);
  if (!resolved) throw new Error("недопустимый путь загрузки");
  return resolved.filePath;
}

function digest(body: Buffer): string {
  return createHash("sha256").update(body).digest("hex");
}

/** Читаем ровно ожидаемый объём: недоверенное хранилище не должно исчерпать память. */
async function readVerified(res: Response, expectedSize: number, expectedHash: string, collect = true): Promise<Buffer> {
  if (!res.body) throw new Error("пустой ответ хранилища");
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  const hash = createHash("sha256");
  const timer = setTimeout(() => { void reader.cancel().catch(() => undefined); }, 120_000);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > expectedSize) throw new Error("объект больше ожидаемого");
      hash.update(value);
      if (collect) chunks.push(Buffer.from(value));
    }
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    throw err;
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
  if (size !== expectedSize || hash.digest("hex") !== expectedHash) throw new Error("контрольная сумма объекта не совпадает");
  return collect ? Buffer.concat(chunks, size) : Buffer.alloc(0);
}

/** Снимок настроек, по которому была подтверждена копия. */
function sameStorageNode(a: NodeRow | null, b: NodeRow): boolean {
  return !!a && a.enabled && a.kind === "STORAGE" &&
    a.storageEndpoint === b.storageEndpoint && a.storageBucket === b.storageBucket &&
    a.storageRegion === b.storageRegion && a.storageKeyId === b.storageKeyId &&
    a.storageSecretEnc === b.storageSecretEnc;
}

/** Копия проверяется целиком, затем указатель меняется только из локального состояния. */
export async function offloadUpload(relPath: string): Promise<boolean> {
  const node = await currentTargetNode();
  if (!node) return false;
  const target = targetFor(node);
  if (!target) return false;
  let intent: CleanupCopy | null = null;
  try {
    const filePath = localPathFor(relPath);
    const record = await prisma.uploadedFile.findUnique({ where: { path: relPath }, select: { nodeId: true, revokedAt: true } });
    if (!record || record.nodeId || record.revokedAt || !existsSync(filePath)) return false;
    const body = await readFile(filePath);
    const hash = digest(body);
    // Разные конкурентные переносы не могут перезаписать объект друг друга.
    const key = `${storageObjectKey(relPath)}.copy-${randomUUID()}`;
    // Намерение записывается до объекта: сбой процесса не оставит неучтённую копию.
    const planned: CleanupCopy = { path: relPath, nodeId: node.id, storageKey: key };
    // Узел может измениться после выбора цели: блокируем его до записи намерения.
    // После фиксации задачи удаление и перенастройка узла будут запрещены.
    const reserved = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "ServerNode" WHERE "id" = ${node.id} FOR UPDATE`;
      const fresh = await tx.serverNode.findUnique({ where: { id: node.id } });
      if (!sameStorageNode(fresh, node)) return false;
      await enqueueCleanup(tx, planned, "OFFLOAD_INTENT", new Date(Date.now() + INTENT_MS));
      return true;
    });
    if (!reserved) return false;
    intent = planned;
    await putObject(target, key, body, uploadContentType(relPath.split("/")[0]!, path.extname(relPath)));
    const remoteSize = await headObject(target, key);
    if (remoteSize !== body.length) throw new Error("объект отсутствует или его размер не совпадает");
    await readVerified(await getObject(target, key), body.length, hash, false);
    if (digest(await readFile(filePath)) !== hash) throw new Error("локальный файл изменился во время переноса");

    const changed = await prisma.$transaction(async (tx) => {
      // Изменение конфигурации и удаление узла берут ту же блокировку.
      await tx.$queryRaw`SELECT "id" FROM "ServerNode" WHERE "id" = ${node.id} FOR UPDATE`;
      const fresh = await tx.serverNode.findUnique({ where: { id: node.id } });
      if (!sameStorageNode(fresh, node)) {
        await enqueueCleanup(tx, planned, "OFFLOAD_INTENT");
        return false;
      }
      // Порядок блокировок как у очереди: файл, затем задача.
      await tx.$queryRaw`SELECT "id" FROM "UploadedFile" WHERE "path" = ${relPath} FOR UPDATE`;
      // Задачу намерения уже взяла очередь — значит, объект мог быть удалён.
      const claimed = await tx.storageCleanupJob.deleteMany({ where: { target: cleanupTarget(planned), state: "PENDING" } });
      if (claimed.count !== 1) {
        // Работник мог удалить объект до завершения PUT. Повторная задача после
        // PUT учитывает копию, появившуюся вслед за прежним удалением.
        await enqueueCleanup(tx, planned, "OFFLOAD_INTENT");
        return false;
      }
      const result = await tx.uploadedFile.updateMany({
        where: { path: relPath, nodeId: null, revokedAt: null },
        data: { nodeId: node.id, size: body.length, storageKey: key, sha256: hash },
      });
      if (result.count !== 1) {
        await enqueueCleanup(tx, planned, "OFFLOAD_INTENT");
        return false;
      }
      return true;
    });
    intent = null;
    if (!changed) return false;

    // Указатель уже зафиксирован. Блокировка строки не даёт возврату на диск
    // переключить указатель между проверкой и удалением локальной копии.
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "UploadedFile" WHERE "path" = ${relPath} FOR UPDATE`;
        const current = await tx.uploadedFile.findUnique({ where: { path: relPath }, select: { nodeId: true, storageKey: true } });
        if (current?.nodeId === node.id && current.storageKey === key) {
          try {
            await unlink(filePath);
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
              await enqueueCleanup(tx, { path: relPath, nodeId: null }, "OFFLOAD_LEFTOVER");
            }
          }
        }
      });
    } catch (err) {
      console.warn(`[storage] не удалена резервная локальная копия ${relPath}: ${(err as Error).message}`);
    }
    return true;
  } catch (err) {
    cooldown.set(node.id, Date.now() + COOLDOWN_MS);
    if (intent) {
      // Неподтверждённая копия больше не нужна. Если запись не удалась, сработает срок намерения.
      await prisma.storageCleanupJob.updateMany({ where: { target: cleanupTarget(intent), state: "PENDING" }, data: { notBefore: new Date() } }).catch(() => undefined);
    }
    console.warn(`[storage] файл ${relPath} остался на главном сервере: ${(err as Error).message}`);
    return false;
  }
}

/** Запустить перенос, не заставляя человека его ждать. */
export function scheduleOffload(relPath: string): void {
  void offloadUpload(relPath).catch(() => false);
}

export interface RemoteFile {
  nodeId: string;
  nodeName: string;
  target: StorageTarget;
  key: string;
  storageKey: string | null;
  size: number;
  sha256: string | null;
}

/**
 * Где лежит файл: на узле или на главном сервере.
 *
 * Вызывается раздатчиком только тогда, когда локального файла нет — то есть по
 * одному разу на каждый файл, который действительно уехал. Порядок «сначала
 * диск, потом база» выбран ради обычного случая: пока хранилище на главном
 * сервере, ни один запрос за вложением не превращается в запрос к базе.
 */
export async function remoteLocationFor(relPath: string): Promise<RemoteFile | null> {
  let record: { nodeId: string | null; storageKey: string | null; size: number; sha256: string | null } | null = null;
  try {
    record = await prisma.uploadedFile.findUnique({
      where: { path: relPath },
      select: { nodeId: true, storageKey: true, size: true, sha256: true },
    });
  } catch {
    return null;
  }
  if (!record?.nodeId) return null;

  let row: NodeRow | null = null;
  try {
    row = (await prisma.serverNode.findUnique({
      where: { id: record.nodeId },
      select: {
        id: true,
        name: true,
        role: true,
        kind: true,
        enabled: true,
        storageEndpoint: true,
        storageBucket: true,
        storageRegion: true,
        storageKeyId: true,
        storageSecretEnc: true,
      },
    })) as NodeRow | null;
  } catch {
    return null;
  }
  if (!row) return null;

  const target = targetFor(row);
  if (!target) return null;
  return { nodeId: row.id, nodeName: row.name, target, key: record.storageKey ?? storageObjectKey(relPath), storageKey: record.storageKey, size: record.size, sha256: record.sha256 };
}

/** Чтение файла с узла — для раздатчика. Заголовок Range пересылается как есть. */
export async function fetchRemote(remote: RemoteFile, range?: string) {
  return getObject(remote.target, remote.key, range);
}

export interface MigrationResult {
  moved: number;
  failed: number;
  remaining: number;
  nodeName: string | null;
}

/**
 * Перенести накопленное — порциями, по требованию администратора.
 *
 * Порциями, а не всё сразу, потому что «всё сразу» на живом сервере означает
 * непредсказуемое время работы запроса и полку по сети посреди рабочего дня.
 * Повторный вызов продолжает с того места, где остановился предыдущий: признак
 * «перенесён» стоит у самого файла, отдельного состояния нет и сбиться нечему.
 */
export async function migrateBatch(limit = 25): Promise<MigrationResult> {
  const node = await currentTargetNode();
  if (!node) return { moved: 0, failed: 0, remaining: 0, nodeName: null };

  const pending = await prisma.uploadedFile.findMany({
    where: { nodeId: null, revokedAt: null },
    select: { path: true },
    orderBy: { createdAt: "asc" },
    take: Math.max(1, Math.min(200, limit)),
  });

  let moved = 0;
  let failed = 0;
  for (const file of Array.isArray(pending) ? pending : []) {
    const ok = await offloadUpload(file.path);
    if (ok) moved += 1;
    else failed += 1;
    /* Узел ушёл в отдых — дальше в этой порции смысла нет, только время. */
    if (!ok && cooldown.has(node.id)) break;
  }

  const remaining = await prisma.uploadedFile.count({ where: { nodeId: null, revokedAt: null } });
  return { moved, failed, remaining, nodeName: node.name };
}

/**
 * Вернуть файл с узла на главный сервер. Нужен ровно в одном случае: узел
 * выводят из работы, и его файлы должны пережить это событие.
 */
export async function restoreToMain(relPath: string): Promise<boolean> {
  const remote = await remoteLocationFor(relPath);
  if (!remote || !remote.sha256 || !Number.isSafeInteger(remote.size) || remote.size < 0) return false;
  let temp: string | null = null;
  try {
    const filePath = localPathFor(relPath);
    const body = await readVerified(await getObject(remote.target, remote.key), remote.size, remote.sha256);
    await mkdir(path.dirname(filePath), { recursive: true });
    temp = path.join(path.dirname(filePath), `.restore-${randomUUID()}`);
    await writeFile(temp, body, { flag: "wx", mode: 0o600 });
    const tempPath = temp;
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "UploadedFile" WHERE "path" = ${relPath} FOR UPDATE`;
      const current = await tx.uploadedFile.findUnique({ where: { path: relPath }, select: { nodeId: true, storageKey: true, sha256: true, size: true, revokedAt: true } });
      // Отозванный файл не возвращается: его копии уже ждут удаления.
      if (!current || current.revokedAt || current.nodeId !== remote.nodeId || current.storageKey !== remote.storageKey ||
          current.sha256 !== remote.sha256 || current.size !== remote.size) return false;
      try {
        // link не перезаписывает существующий файл и делает копию видимой атомарно.
        await link(tempPath, filePath);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
        if (digest(await readFile(filePath)) !== remote.sha256) throw new Error("локальная копия не совпадает с объектом");
      }
      const result = await tx.uploadedFile.updateMany({
        where: { path: relPath, nodeId: remote.nodeId, storageKey: remote.storageKey },
        data: { nodeId: null, storageKey: null },
      });
      if (result.count !== 1) return false;
      // Объект на узле удаляется после паузы: параллельный читатель мог уже получить его адрес.
      await enqueueCleanup(tx, { path: relPath, nodeId: remote.nodeId, storageKey: remote.key }, "RESTORED", graceDeadline());
      return true;
    }, { timeout: 60_000 });
  } catch (err) {
    console.warn(`[storage] не удалось вернуть ${relPath} на главный сервер: ${(err as Error).message}`);
    return false;
  } finally {
    if (temp) await unlink(temp).catch(() => undefined);
  }
}
