import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "crypto";
import { prismaMock, row } from "@/test/prismaMock";

vi.mock("@/lib/prisma", () => ({ default: prismaMock }));
vi.mock("@/lib/encryption", () => ({ decrypt: () => "secret" }));
const fsMock = { readFile: vi.fn(), unlink: vi.fn(), mkdir: vi.fn(), writeFile: vi.fn(), link: vi.fn() };
vi.mock("fs/promises", () => fsMock);
vi.mock("fs", () => ({ existsSync: () => true }));
const store = { putObject: vi.fn(), headObject: vi.fn(), getObject: vi.fn() };
vi.mock("@/lib/objectStore", () => store);

const { offloadUpload, remoteLocationFor, restoreToMain, resetPlacementCache } = await import("@/lib/uploadOffload");
const body = Buffer.from("file contents");
const hash = createHash("sha256").update(body).digest("hex");
const node = { id: "n1", name: "storage", role: "CHILD", kind: "STORAGE", enabled: true,
  storageEndpoint: "https://s3.example.test", storageBucket: "files", storageRegion: "auto", storageKeyId: "key", storageSecretEnc: "enc" };
let record: { nodeId: string | null; storageKey: string | null; size: number; sha256: string | null };

beforeEach(() => {
  resetPlacementCache();
  vi.clearAllMocks();
  record = { nodeId: null, storageKey: null, size: 0, sha256: null };
  fsMock.readFile.mockResolvedValue(body);
  fsMock.unlink.mockResolvedValue(undefined);
  fsMock.writeFile.mockResolvedValue(undefined);
  fsMock.mkdir.mockResolvedValue(undefined);
  fsMock.link.mockResolvedValue(undefined);
  store.putObject.mockResolvedValue(undefined);
  store.headObject.mockResolvedValue(body.length);
  store.getObject.mockImplementation(async () => new Response(body));
  prismaMock.serverNode.findMany.mockResolvedValue(row([node]));
  prismaMock.serverNode.findUnique.mockResolvedValue(row(node));
  prismaMock.uploadedFile.findUnique.mockImplementation((async () => record) as never);
  prismaMock.uploadedFile.updateMany.mockImplementation((async ({ data }: { data: object }) => { Object.assign(record, data); return { count: 1 }; }) as never);
  prismaMock.storageCleanupJob.upsert.mockResolvedValue(row({}));
  prismaMock.storageCleanupJob.deleteMany.mockResolvedValue(row({ count: 1 }));
  prismaMock.storageCleanupJob.updateMany.mockResolvedValue(row({ count: 1 }));
  prismaMock.$queryRaw.mockResolvedValue(row([]));
  prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => Promise<unknown>) => fn(prismaMock)) as never);
});

describe("подтверждённый перенос файла", () => {
  it("проверяет копию, записывает уникальный ключ и удаляет локальный файл только после фиксации", async () => {
    expect(await offloadUpload("messages/a.webp")).toBe(true);
    expect(record).toMatchObject({ nodeId: "n1", size: body.length, sha256: hash });
    expect(record.storageKey).toMatch(/^messages\/a\.webp\.copy-/);
    expect((await remoteLocationFor("messages/a.webp"))?.key).toBe(record.storageKey);
    expect(fsMock.unlink).toHaveBeenCalledOnce();
    expect(prismaMock.uploadedFile.updateMany.mock.invocationCallOrder[0]).toBeLessThan(fsMock.unlink.mock.invocationCallOrder[0]!);
  });
  it("отсутствие объекта искажения размера или содержимого не удаляют исходник", async () => {
    store.headObject.mockResolvedValueOnce(null);
    expect(await offloadUpload("messages/a.webp")).toBe(false);
    resetPlacementCache();
    store.getObject.mockImplementationOnce(async () => new Response(Buffer.from("bad contents!")));
    expect(await offloadUpload("messages/a.webp")).toBe(false);
    expect(fsMock.unlink).not.toHaveBeenCalled();
    expect(prismaMock.uploadedFile.updateMany).not.toHaveBeenCalled();
  });
  it("при конкурентном изменении указателя копия не удаляется", async () => {
    prismaMock.uploadedFile.updateMany.mockResolvedValueOnce(row({ count: 0 }));
    expect(await offloadUpload("messages/a.webp")).toBe(false);
    expect(fsMock.unlink).not.toHaveBeenCalled();
  });
  it("изменившаяся конфигурация узла блокирует фиксацию", async () => {
    prismaMock.serverNode.findUnique.mockResolvedValue(row({ ...node, storageBucket: "other" }));
    expect(await offloadUpload("messages/a.webp")).toBe(false);
    expect(prismaMock.uploadedFile.updateMany).not.toHaveBeenCalled();
  });
  it("не принимает путь за пределами каталога загрузок", async () => {
    expect(await offloadUpload("../other")).toBe(false);
    expect(store.putObject).not.toHaveBeenCalled();
  });
});

describe("возврат файла", () => {
  beforeEach(() => { record = { nodeId: "n1", storageKey: "unique", size: body.length, sha256: hash }; });
  it("проверяет объект и атомарно возвращает локальную копию", async () => {
    expect(await restoreToMain("messages/a.webp")).toBe(true);
    expect(fsMock.link).toHaveBeenCalledOnce();
    expect(record.nodeId).toBeNull();
    expect(record.storageKey).toBeNull();
  });
  it("не перезаписывает несовпадающий локальный файл", async () => {
    fsMock.link.mockRejectedValueOnce(Object.assign(new Error("exists"), { code: "EEXIST" }));
    fsMock.readFile.mockResolvedValueOnce(Buffer.from("different"));
    expect(await restoreToMain("messages/a.webp")).toBe(false);
    expect(record.nodeId).toBe("n1");
  });
  it("без контрольной суммы или при испорченном объекте не переключает указатель", async () => {
    record.sha256 = null;
    expect(await restoreToMain("messages/a.webp")).toBe(false);
    record.sha256 = hash;
    store.getObject.mockImplementationOnce(async () => new Response(Buffer.from("bad")));
    expect(await restoreToMain("messages/a.webp")).toBe(false);
    expect(prismaMock.uploadedFile.updateMany).not.toHaveBeenCalled();
  });
});
