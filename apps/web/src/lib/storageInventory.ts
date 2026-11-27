/** Сверки без удаления: сведения — моментальный срез, не доказательство сиротства. */
import prisma from "@/lib/prisma";
import { listObjects } from "@/lib/objectStore";
import { loadStorageTarget } from "@/lib/uploadOffload";
import { uploadPathFromUrl } from "@/lib/storageCleanupQueue";
import { isPrivateUploadDir } from "@/lib/uploadPaths";

const LIMIT = 200;

export async function inventoryObjects(nodeId: string, cursor?: string) {
  const target = await loadStorageTarget(nodeId);
  if (!target || target === "missing") throw new Error("Узел хранения не найден или не настроен");
  const page = await listObjects(target, cursor, LIMIT);
  const [files, jobs] = await Promise.all([
    prisma.uploadedFile.findMany({ where: { nodeId, OR: [{ storageKey: { in: page.keys } }, { storageKey: null, path: { in: page.keys } }] }, select: { path: true, storageKey: true } }),
    prisma.storageCleanupJob.findMany({ where: { nodeId, storageKey: { in: page.keys }, state: { in: ["PENDING", "RUNNING", "FAILED"] } }, select: { storageKey: true } }),
  ]);
  const known = new Set(files.map((f) => f.storageKey || f.path));
  const queued = new Set(jobs.map((j) => j.storageKey));
  const unrecognized = page.keys.filter((key) => !known.has(key) && !queued.has(key));
  return { scanned: page.keys.length, indexed: page.keys.filter((key) => known.has(key)).length,
    pending: page.keys.filter((key) => !known.has(key) && queued.has(key)).length,
    unrecognized: unrecognized.length, next: page.next };
}

type Item = { url?: unknown };
function paths(raw: string | null): { paths: string[]; malformed: boolean } {
  if (!raw) return { paths: [], malformed: false };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { paths: [], malformed: true };
    const result: string[] = [];
    for (const item of parsed as Item[]) {
      if (!item || typeof item !== "object" || typeof item.url !== "string") return { paths: [], malformed: true };
      if (item.url.startsWith("geo:")) continue;
      const rel = uploadPathFromUrl(item.url);
      if (!rel || !isPrivateUploadDir(rel.split("/")[0]!)) return { paths: [], malformed: true };
      result.push(rel);
    }
    return { paths: result, malformed: false };
  } catch { return { paths: [], malformed: true }; }
}

/** Анализирует лишь вложения сообщений и обложки; ничего не удаляет. */
export async function inventoryMessageReferences(kind: "group" | "dm", cursor?: string) {
  if (cursor && (cursor.length > 256 || /[\x00-\x1f]/.test(cursor))) throw new Error("Некорректный курсор сообщений");
  const common = { deleted: false, ...(cursor ? { id: { gt: cursor } } : {}) };
  const messages = kind === "group"
    ? (await prisma.message.findMany({ where: { ...common, OR: [{ attachments: { not: null } }, { cover: { not: null } }] }, select: { id: true, channelId: true, attachments: true, cover: true }, orderBy: { id: "asc" }, take: LIMIT + 1 })).map((m) => ({ id: m.id, owner: m.channelId, attachments: m.attachments, cover: m.cover }))
    : (await prisma.directMessage.findMany({ where: { ...common, attachments: { not: null } }, select: { id: true, conversationId: true, attachments: true }, orderBy: { id: "asc" }, take: LIMIT + 1 })).map((m) => ({ id: m.id, owner: m.conversationId, attachments: m.attachments, cover: null }));
  const hasMore = messages.length > LIMIT;
  const page = messages.slice(0, LIMIT);
  const refs: { path: string; owner: string }[] = []; let malformed = 0;
  for (const message of page) {
    const parsed = paths(message.attachments);
    if (parsed.malformed) malformed++;
    for (const path of parsed.paths) refs.push({ path, owner: message.owner });
    if (message.cover) {
      const path = uploadPathFromUrl(message.cover);
      if (path && isPrivateUploadDir(path.split("/")[0]!)) refs.push({ path, owner: message.owner });
      else if (!path) malformed++;
    }
  }
  const fileRows = await prisma.uploadedFile.findMany({ where: { path: { in: [...new Set(refs.map((r) => r.path))] } }, select: { path: true, channelId: true, conversationId: true, revokedAt: true } });
  const index = new Map(fileRows.map((f) => [f.path, f]));
  let missing = 0, revoked = 0, differentOwner = 0;
  for (const ref of refs) {
    const row = index.get(ref.path);
    if (!row) missing++;
    else if (row.revokedAt) revoked++;
    else if ((kind === "group" ? row.channelId : row.conversationId) !== ref.owner) differentOwner++;
  }
  return { scanned: page.length, references: refs.length, missing, revoked, differentOwner, malformed,
    next: hasMore ? page[page.length - 1]!.id : null };
}
