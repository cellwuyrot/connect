import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";

const url = process.env.STORAGE_INTEGRATION_DATABASE_URL;
const fake = vi.hoisted(() => ({ objects: new Map<string, Buffer>(), corrupt: false }));
vi.mock("@/lib/encryption", () => ({ decrypt: () => "secret", encrypt: (value: string) => value }));
vi.mock("next-auth", () => ({ getServerSession: async () => ({ user: { id: "admin", role: "ADMIN" } }) }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/objectStore", () => ({
  deleteObject: async (_target: unknown, key: string) => { fake.objects.delete(key); },
  putObject: async (_target: unknown, key: string, body: Buffer) => { fake.objects.set(key, Buffer.from(body)); },
  headObject: async (_target: unknown, key: string) => fake.objects.get(key)?.length ?? null,
  getObject: async (_target: unknown, key: string) => {
    const body = fake.objects.get(key);
    if (!body) throw new Error("missing");
    return new Response(Uint8Array.from(fake.corrupt ? Buffer.alloc(body.length, 7) : body));
  },
}));

describe.skipIf(!url)("хранилище: реальная PostgreSQL и файловая система", () => {
  let prisma: PrismaClient;
  let offload: typeof import("./uploadOffload");
  const suffix = randomUUID();
  const nodeId = `storage-${suffix}`;
  const name = `${suffix}.bin`;
  const rel = `messages/${name}`;
  const filename = path.join(process.cwd(), "storage", "uploads", "messages", name);
  const content = Buffer.from("verified-content");

  beforeAll(async () => {
    const parsed = new URL(url!);
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname) || !parsed.pathname.endsWith("_test")) throw new Error("Only local *_test database is allowed");
    process.env.DATABASE_URL = url!;
    prisma = (await import("@/lib/prisma")).default;
    offload = await import("./uploadOffload");
    await prisma.serverNode.create({ data: { id: nodeId, name: nodeId, kind: "STORAGE", storageEndpoint: "https://fake.example", storageBucket: "files", storageKeyId: "key", storageSecretEnc: "enc" } });
    await mkdir(path.dirname(filename), { recursive: true });
  });
  beforeEach(async () => {
    fake.objects.clear(); fake.corrupt = false; offload.resetPlacementCache();
    await prisma.storageCleanupJob.deleteMany({ where: { path: rel } });
    await prisma.uploadedFile.deleteMany({ where: { path: rel } });
    await prisma.serverNode.update({ where: { id: nodeId }, data: { storageBucket: "files" } });
    await rm(filename, { force: true });
    await writeFile(filename, content);
    await prisma.uploadedFile.create({ data: { path: rel, dir: "messages", uploaderId: "test-user" } });
  });
  afterAll(async () => {
    if (prisma) {
      await prisma.storageCleanupJob.deleteMany({ where: { path: rel } });
    await prisma.uploadedFile.deleteMany({ where: { path: rel } });
      await prisma.serverNode.deleteMany({ where: { id: nodeId } });
      await prisma.$disconnect();
    }
    await rm(filename, { force: true });
  });
  it("согласует конкурентные переносы и конкурентный возврат", async () => {
    const results = await Promise.all([offload.offloadUpload(rel), offload.offloadUpload(rel)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const stored = await prisma.uploadedFile.findUniqueOrThrow({ where: { path: rel } });
    expect(stored.nodeId).toBe(nodeId);
    expect(fake.objects.get(stored.storageKey!)).toEqual(content);
    await expect(readFile(filename)).rejects.toMatchObject({ code: "ENOENT" });
    const restored = await Promise.all([offload.restoreToMain(rel), offload.restoreToMain(rel)]);
    expect(restored.filter(Boolean)).toHaveLength(1);
    expect((await prisma.uploadedFile.findUniqueOrThrow({ where: { path: rel } })).nodeId).toBeNull();
    expect(await readFile(filename)).toEqual(content);
  });
  it("не теряет исходник при повреждении объекта того же размера", async () => {
    fake.corrupt = true;
    expect(await offload.offloadUpload(rel)).toBe(false);
    expect((await prisma.uploadedFile.findUniqueOrThrow({ where: { path: rel } })).nodeId).toBeNull();
    expect(await readFile(filename)).toEqual(content);
  });
  it("не меняет и не удаляет узел с файлами до возврата", async () => {
    const routes = await import("@/app/api/admin/servers/route");
    expect(await offload.offloadUpload(rel)).toBe(true);
    const patch = () => new Request("http://localhost/api/admin/servers", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: nodeId, storageBucket: "new-bucket" }) });
    const del = () => new Request(`http://localhost/api/admin/servers?id=${nodeId}`, { method: "DELETE" });
    expect((await routes.PATCH(patch())).status).toBe(409);
    expect((await routes.DELETE(del())).status).toBe(409);
    expect(await offload.restoreToMain(rel)).toBe(true);
    expect((await routes.PATCH(patch())).status).toBe(409);
    const job = await prisma.storageCleanupJob.findFirstOrThrow({ where: { path: rel, nodeId } });
    const token = randomUUID();
    await prisma.storageCleanupJob.update({ where: { id: job.id }, data: { state: "RUNNING", leaseToken: token, leaseUntil: new Date(Date.now() + 60_000) } });
    const { processCleanupJob } = await import("./storageCleanup");
    expect(await processCleanupJob({ id: job.id, path: job.path, nodeId: job.nodeId, storageKey: job.storageKey, attempts: job.attempts, leaseToken: token })).toBe("done");
    expect((await routes.PATCH(patch())).status).toBe(200);
  });
  it("не перезаписывает другую локальную копию при возврате", async () => {
    expect(await offload.offloadUpload(rel)).toBe(true);
    await writeFile(filename, "different", { flag: "wx" });
    expect(await offload.restoreToMain(rel)).toBe(false);
    expect((await prisma.uploadedFile.findUniqueOrThrow({ where: { path: rel } })).nodeId).toBe(nodeId);
    expect(await readFile(filename, "utf8")).toBe("different");
  });
});
