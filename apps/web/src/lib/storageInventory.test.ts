import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  messages: vi.fn(), dms: vi.fn(), files: vi.fn(), jobs: vi.fn(), list: vi.fn(), target: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ default: { message: { findMany: mocks.messages }, directMessage: { findMany: mocks.dms }, uploadedFile: { findMany: mocks.files }, storageCleanupJob: { findMany: mocks.jobs } } }));
vi.mock("@/lib/objectStore", () => ({ listObjects: mocks.list }));
vi.mock("@/lib/uploadOffload", () => ({ loadStorageTarget: mocks.target }));
import { inventoryMessageReferences, inventoryObjects } from "./storageInventory";

describe("инвентарь без удаления", () => {
  beforeEach(() => { vi.resetAllMocks(); });
  it("различает текущую копию, открытую задачу и неизвестный объект", async () => {
    mocks.target.mockResolvedValue({ endpoint: "https://local.invalid" });
    mocks.list.mockResolvedValue({ keys: ["messages/live", "messages/legacy", "messages/queued", "other/key"], next: "cursor" });
    mocks.files.mockResolvedValue([{ path: "messages/live", storageKey: "messages/live" }, { path: "messages/legacy", storageKey: null }]);
    mocks.jobs.mockResolvedValue([{ storageKey: "messages/queued" }]);
    expect(await inventoryObjects("node")).toEqual({ scanned: 4, indexed: 2, pending: 1, unrecognized: 1, next: "cursor" });
    expect(mocks.jobs).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ state: { in: ["PENDING", "RUNNING", "FAILED"] } }) }));
  });
  it("проверяет ссылки групповых сообщений без выдачи их содержимого", async () => {
    mocks.messages.mockResolvedValue([
      { id: "1", channelId: "c1", attachments: JSON.stringify([{ url: "/uploads/messages/good" }, { url: "/uploads/messages/missing" }, { url: "geo:1,2" }]), cover: null },
      { id: "2", channelId: "c1", attachments: JSON.stringify([{ url: "/uploads/messages/wrong" }, { url: "/uploads/messages/revoked" }]), cover: "/uploads/news/public.jpg" },
      { id: "3", channelId: "c1", attachments: "not json", cover: null },
    ]);
    mocks.files.mockResolvedValue([{ path: "messages/good", channelId: "c1", revokedAt: null }, { path: "messages/wrong", channelId: "c2", revokedAt: null }, { path: "messages/revoked", channelId: "c1", revokedAt: new Date() }]);
    expect(await inventoryMessageReferences("group")).toEqual({ scanned: 3, references: 4, missing: 1, revoked: 1, differentOwner: 1, malformed: 1, next: null });
  });
  it("передаёт курсор и корректно заканчивает страницу", async () => {
    mocks.dms.mockResolvedValue(Array.from({ length: 201 }, (_, i) => ({ id: `x${String(i).padStart(3, "0")}`, conversationId: "c", attachments: "[]" })));
    mocks.files.mockResolvedValue([]);
    const page = await inventoryMessageReferences("dm", "previous");
    expect(page).toMatchObject({ scanned: 200, next: "x199" });
    expect(mocks.dms.mock.calls[0]![0].where.id).toEqual({ gt: "previous" });
  });
});
