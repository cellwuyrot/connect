import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";

/** Отдельная база: сверка и очередь глобальны и не должны трогать чужие тесты. */
const url = process.env.CLEANUP_INTEGRATION_DATABASE_URL;
const fake = vi.hoisted(() => ({ objects: new Map<string, Buffer>(), corrupt: false, deleteFails: false, onHead: null as null | (() => Promise<void>) }));
vi.mock("@/lib/encryption", () => ({ decrypt: () => "secret", encrypt: (value: string) => value }));
vi.mock("@/lib/objectStore", () => ({
  putObject: async (_target: unknown, key: string, body: Buffer) => { fake.objects.set(key, Buffer.from(body)); },
  headObject: async (_target: unknown, key: string) => {
    if (fake.onHead) await fake.onHead();
    return fake.objects.get(key)?.length ?? null;
  },
  getObject: async (_target: unknown, key: string) => {
    const body = fake.objects.get(key);
    if (!body) throw new Error("missing");
    return new Response(Uint8Array.from(fake.corrupt ? Buffer.alloc(body.length, 7) : body));
  },
  deleteObject: async (_target: unknown, key: string) => {
    if (fake.deleteFails) throw new Error("узел недоступен");
    fake.objects.delete(key);
  },
}));

describe.skipIf(!url)("очередь физического удаления: реальная PostgreSQL и диск", () => {
  let prisma: PrismaClient;
  let queue: typeof import("./storageCleanupQueue");
  let cleanup: typeof import("./storageCleanup");
  let offload: typeof import("./uploadOffload");
  let reconcile: typeof import("./storageReconcile");
  let root: string;
  const nodeId = `storage-${randomUUID()}`;
  const local = (rel: string) => path.join(root, "storage", "uploads", rel);
  const put = async (rel: string, body = "content") => {
    await mkdir(path.dirname(local(rel)), { recursive: true });
    await writeFile(local(rel), body);
  };
  const runAll = async () => {
    for (let i = 0; i < 10; i += 1) {
      const r = await cleanup.processCleanupBatch(50);
      if (r.done + r.skipped + r.retry + r.failed === 0) return;
    }
  };

  beforeAll(async () => {
    const parsed = new URL(url!);
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname) || !parsed.pathname.endsWith("_test")) throw new Error("Only local *_test database is allowed");
    process.env.DATABASE_URL = url!;
    process.env.STORAGE_CLEANUP_GRACE_SECONDS = "0";
    root = await mkdtemp(path.join(os.tmpdir(), "cleanup-"));
    vi.spyOn(process, "cwd").mockReturnValue(root);
    prisma = (await import("@/lib/prisma")).default;
    queue = await import("./storageCleanupQueue");
    cleanup = await import("./storageCleanup");
    offload = await import("./uploadOffload");
    reconcile = await import("./storageReconcile");
    await prisma.storageCleanupJob.deleteMany();
    await prisma.uploadedFile.deleteMany();
    await prisma.serverNode.create({ data: { id: nodeId, name: nodeId, kind: "STORAGE", storageEndpoint: "https://fake.example", storageBucket: "files", storageKeyId: "key", storageSecretEnc: "enc" } });
  });
  beforeEach(async () => {
    fake.objects.clear(); fake.corrupt = false; fake.deleteFails = false; fake.onHead = null;
    offload.resetPlacementCache();
    await prisma.storageCleanupJob.deleteMany();
    await prisma.uploadedFile.deleteMany();
  });
  afterAll(async () => {
    if (prisma) {
      await prisma.storageCleanupJob.deleteMany();
      await prisma.uploadedFile.deleteMany();
      await prisma.serverNode.deleteMany({ where: { id: nodeId } });
      await prisma.$disconnect();
    }
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("отзыв удаляет локальную и удалённую копии и отмечает файл очищенным", async () => {
    await put("messages/a.bin");
    await put("messages/b.bin");
    fake.objects.set("messages/b.bin.copy-1", Buffer.from("remote"));
    await prisma.uploadedFile.create({ data: { path: "messages/a.bin", dir: "messages", uploaderId: "u", conversationId: "c1" } });
    await prisma.uploadedFile.create({ data: { path: "messages/b.bin", dir: "messages", uploaderId: "u", conversationId: "c1", nodeId, storageKey: "messages/b.bin.copy-1" } });
    const result = await prisma.$transaction((tx) => queue.revokeAndQueue(tx, { conversationId: "c1" }));
    expect(result).toEqual({ revoked: 2, queued: 3 });
    await runAll();
    expect(existsSync(local("messages/a.bin"))).toBe(false);
    expect(existsSync(local("messages/b.bin"))).toBe(false);
    expect(fake.objects.size).toBe(0);
    const rows = await prisma.uploadedFile.findMany({ orderBy: { path: "asc" } });
    expect(rows.every((row) => row.revokedAt && row.purgedAt && !row.nodeId && !row.storageKey)).toBe(true);
    expect(await prisma.storageCleanupJob.count({ where: { state: "DONE" } })).toBe(3);
  });

  it("действующая копия живого файла не удаляется даже по прямой задаче", async () => {
    await put("messages/live.bin");
    await prisma.uploadedFile.create({ data: { path: "messages/live.bin", dir: "messages", uploaderId: "u" } });
    await queue.enqueueCleanup(prisma, { path: "messages/live.bin", nodeId: null }, "ORPHAN");
    await runAll();
    expect(existsSync(local("messages/live.bin"))).toBe(true);
    expect(await prisma.storageCleanupJob.findFirstOrThrow()).toMatchObject({ state: "SKIPPED" });
  });

  it("перенос снимает намерение, возврат ставит прежний объект в очередь", async () => {
    await put("messages/move.bin", "move-me");
    await prisma.uploadedFile.create({ data: { path: "messages/move.bin", dir: "messages", uploaderId: "u" } });
    expect(await offload.offloadUpload("messages/move.bin")).toBe(true);
    expect(await prisma.storageCleanupJob.count()).toBe(0);
    expect(existsSync(local("messages/move.bin"))).toBe(false);
    const moved = await prisma.uploadedFile.findUniqueOrThrow({ where: { path: "messages/move.bin" } });
    expect(fake.objects.has(moved.storageKey!)).toBe(true);

    expect(await offload.restoreToMain("messages/move.bin")).toBe(true);
    expect(await prisma.storageCleanupJob.findFirstOrThrow()).toMatchObject({ reason: "RESTORED", nodeId, storageKey: moved.storageKey });
    await runAll();
    expect(fake.objects.size).toBe(0);
    expect(existsSync(local("messages/move.bin"))).toBe(true);
    expect(await prisma.uploadedFile.findUniqueOrThrow({ where: { path: "messages/move.bin" } })).toMatchObject({ nodeId: null, purgedAt: null });
  });

  it("неподтверждённая копия после сбоя переноса удаляется очередью", async () => {
    await put("messages/bad.bin", "bad");
    await prisma.uploadedFile.create({ data: { path: "messages/bad.bin", dir: "messages", uploaderId: "u" } });
    fake.corrupt = true;
    expect(await offload.offloadUpload("messages/bad.bin")).toBe(false);
    expect(fake.objects.size).toBe(1);
    expect(await prisma.storageCleanupJob.findFirstOrThrow()).toMatchObject({ reason: "OFFLOAD_INTENT", state: "PENDING" });
    await runAll();
    expect(fake.objects.size).toBe(0);
    expect(existsSync(local("messages/bad.bin"))).toBe(true);
  });

  it("перенос не фиксирует указатель, если очередь уже взяла намерение", async () => {
    await put("messages/race.bin", "race");
    await prisma.uploadedFile.create({ data: { path: "messages/race.bin", dir: "messages", uploaderId: "u" } });
    // Между записью объекта и фиксацией указателя намерение забирает конкурентная очередь.
    fake.onHead = async () => {
      await prisma.storageCleanupJob.updateMany({ where: { state: "PENDING" }, data: { state: "RUNNING", leaseToken: "other", leaseUntil: new Date(Date.now() + 60_000) } });
    };
    expect(await offload.offloadUpload("messages/race.bin")).toBe(false);
    expect(await prisma.uploadedFile.findUniqueOrThrow({ where: { path: "messages/race.bin" } })).toMatchObject({ nodeId: null });
    expect(await prisma.storageCleanupJob.findFirstOrThrow()).toMatchObject({ state: "PENDING", reason: "OFFLOAD_INTENT" });
    await runAll();
    expect(fake.objects.size).toBe(0);
    expect(existsSync(local("messages/race.bin"))).toBe(true);
  });

  it("ошибки повторяются с паузой, удалённый узел даёт окончательный отказ", async () => {
    await prisma.uploadedFile.create({ data: { path: "messages/r.bin", dir: "messages", uploaderId: "u", nodeId, storageKey: "k1", revokedAt: new Date() } });
    await queue.enqueueCleanup(prisma, { path: "messages/r.bin", nodeId, storageKey: "k1" }, "REVOKED");
    fake.deleteFails = true;
    expect(await cleanup.processCleanupBatch()).toMatchObject({ retry: 1 });
    const retried = await prisma.storageCleanupJob.findFirstOrThrow();
    expect(retried).toMatchObject({ state: "PENDING", attempts: 1, lastError: "узел недоступен" });
    expect(retried.notBefore.getTime()).toBeGreaterThan(Date.now() + 30_000);
    expect(await cleanup.processCleanupBatch()).toMatchObject({ retry: 0 });

    await queue.enqueueCleanup(prisma, { path: "messages/r.bin", nodeId: "missing-node", storageKey: "k2" }, "REVOKED");
    expect(await cleanup.processCleanupBatch()).toMatchObject({ failed: 1 });
    expect(await prisma.storageCleanupJob.findFirstOrThrow({ where: { nodeId: "missing-node" } })).toMatchObject({ state: "FAILED", lastError: "узел хранения удалён" });
    expect((await cleanup.cleanupStats()).failed).toBe(1);
    expect(await cleanup.retryFailedCleanup()).toBe(1);
    expect(await prisma.uploadedFile.findUniqueOrThrow({ where: { path: "messages/r.bin" } })).toMatchObject({ purgedAt: null });
  });

  it("сверка только сообщает о неподтверждённых файлах и записях", async () => {
    const old = new Date(Date.now() - 2 * 24 * 3600_000);
    await put("messages/unindexed.bin");
    await utimes(local("messages/unindexed.bin"), old, old);
    await put("messages/fresh.bin");
    await put("messages/.restore-x");
    await utimes(local("messages/.restore-x"), old, old);
    await put("documents/doc.pdf");
    await prisma.uploadedFile.create({ data: { path: "documents/doc.pdf", dir: "documents", uploaderId: "u", channelId: "deleted-channel" } });

    const report = await reconcile.reconcileStorage();
    expect(report).toMatchObject({ queued: 0, orphanRows: 1, local: { unindexed: 1, temp: 1, offloaded: 0, revoked: 0 } });
    expect(await prisma.storageCleanupJob.count()).toBe(0);

    const applied = await reconcile.reconcileStorage({ apply: true });
    expect(applied.queued).toBe(0);
    await runAll();
    expect(existsSync(local("messages/unindexed.bin"))).toBe(true);
    expect(existsSync(local("messages/.restore-x"))).toBe(true);
    expect(existsSync(local("messages/fresh.bin"))).toBe(true);
    expect(existsSync(local("documents/doc.pdf"))).toBe(true);
    expect(await prisma.uploadedFile.findUniqueOrThrow({ where: { path: "documents/doc.pdf" } })).toMatchObject({ revokedAt: null, purgedAt: null });
  });

  it("ранее созданная ORPHAN-задача без записи не удаляет файл", async () => {
    await put("messages/unknown.bin");
    await queue.enqueueCleanup(prisma, { path: "messages/unknown.bin", nodeId: null }, "ORPHAN");
    await runAll();
    expect(existsSync(local("messages/unknown.bin"))).toBe(true);
    expect(await prisma.storageCleanupJob.findFirstOrThrow()).toMatchObject({ state: "SKIPPED" });
  });

  it("локальная сверка продолжает с курсора и не теряет оставшиеся файлы", async () => {
    await rm(path.join(root, "storage"), { recursive: true, force: true });
    const old = new Date(Date.now() - 2 * 24 * 3600_000);
    for (const name of ["messages/a.bin", "messages/файл с пробелом.bin", "voice/c.bin"]) { await put(name); await utimes(local(name), old, old); }
    const first = await reconcile.reconcileStorage({ limit: 1 });
    const second = await reconcile.reconcileStorage({ limit: 1, after: first.nextLocal! });
    const third = await reconcile.reconcileStorage({ limit: 1, after: second.nextLocal! });
    expect([first.scanned, second.scanned, third.scanned]).toEqual([1, 1, 1]);
    expect([first.samples[0]?.path, second.samples[0]?.path, third.samples[0]?.path]).toEqual(["messages/a.bin", "messages/файл с пробелом.bin", "voice/c.bin"]);
    expect(third.nextLocal).toBeNull();
  });

  it("учитывает реальные JSON-ссылки в сообщениях PostgreSQL и не удаляет файлы", async () => {
    const id = `inventory-${randomUUID()}`;
    const uid = `${id}-u`, gid = `${id}-g`, cid = `${id}-c`;
    try {
      await prisma.user.create({ data: { id: uid, username: uid, email: `${uid}@example.invalid`, name: uid, password: "unused" } });
      await prisma.group.create({ data: { id: gid, name: gid, ownerId: uid } });
      await prisma.channel.create({ data: { id: cid, name: cid, groupId: gid } });
      await prisma.uploadedFile.create({ data: { path: "messages/inventory-live", dir: "messages", uploaderId: uid, channelId: cid } });
      await prisma.message.create({ data: { id: `${id}-m`, userId: uid, channelId: cid, content: "", attachments: JSON.stringify([{ url: "/uploads/messages/inventory-live" }, { url: "/uploads/messages/inventory-missing" }]) } });
      const inventory = await import("./storageInventory");
      expect(await inventory.inventoryMessageReferences("group")).toMatchObject({ scanned: 1, references: 2, missing: 1, revoked: 0, differentOwner: 0 });
      expect(await prisma.uploadedFile.count()).toBe(1);
    } finally {
      await prisma.group.deleteMany({ where: { id: gid } });
      await prisma.user.deleteMany({ where: { id: uid } });
    }
  });

  it("сверка не сокращает паузу и не сбрасывает открытую задачу", async () => {
    await put("messages/grace.bin");
    await prisma.uploadedFile.create({ data: { path: "messages/grace.bin", dir: "messages", uploaderId: "u", revokedAt: new Date() } });
    const deadline = new Date(Date.now() + 3600_000);
    await queue.enqueueCleanup(prisma, { path: "messages/grace.bin", nodeId: null }, "REVOKED", deadline);
    await reconcile.reconcileStorage({ apply: true });
    const job = await prisma.storageCleanupJob.findUniqueOrThrow({ where: { target: "local:messages/grace.bin" } });
    expect(job).toMatchObject({ state: "PENDING", reason: "REVOKED", notBefore: deadline });
    await runAll();
    expect(existsSync(local("messages/grace.bin"))).toBe(true);
  });

  it("путь задачи не выходит за приватные каталоги", () => {
    expect(() => cleanup.localCleanupPath("avatars/a.png")).toThrow("недопустимый");
    expect(() => cleanup.localCleanupPath("messages/../x")).toThrow("недопустимый");
    expect(cleanup.cleanupBackoffMs(1)).toBe(60_000);
    expect(cleanup.cleanupBackoffMs(30)).toBe(6 * 3600_000);
  });
});
