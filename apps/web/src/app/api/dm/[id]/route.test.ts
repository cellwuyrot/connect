/**
 * Тесты: GET /api/dm/[id] — кого пускать в переписку.
 *
 * Здесь проверяется одно, но самое опасное: право читать. Личная переписка —
 * только двое участников поддерживаемого вида. Старая бизнес-переписка недоступна.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, row } from "@/test/prismaMock";

vi.mock("@/lib/prisma", () => ({ default: prismaMock }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/banCheck", () => ({ checkBan: vi.fn().mockResolvedValue(null) }));
/* Очистка текста к правам доступа отношения не имеет, а тянет за собой
   sanitize-html. Подменяем, чтобы тест проверял ровно одно — кого пускают. */
vi.mock("@/lib/sanitize", () => ({ sanitizeText: (text: string) => text }));
vi.mock("@/lib/socketEmit", () => ({ emitToUser: vi.fn(), emitToUsers: vi.fn() }));
vi.mock("@/lib/createNotification", () => ({
  createNotification: vi.fn().mockResolvedValue(undefined),
  createNotificationsBulk: vi.fn().mockResolvedValue(0),
}));

import { getServerSession } from "next-auth";

const mockGetServerSession = vi.mocked(getServerSession);

const URL_BASE = "http://localhost/api/dm/conv-1";

function makeRequest() {
  return new Request(URL_BASE) as unknown as import("next/server").NextRequest;
}

function makeParams(id = "conv-1") {
  return { params: Promise.resolve({ id }) };
}

/** Разговор в базе. Для делового клиент — user1, сторона администрации — user2. */
function conversation(kind: "PERSONAL" | "BUSINESS", over: Record<string, unknown> = {}) {
  return row({
    id: "conv-1",
    kind,
    user1Id: "client-1",
    user2Id: "admin-1",
    ...over,
  });
}

/** Отправка сообщения. Возвращает статус и разобранное тело. */
async function post(body: unknown) {
  const { POST } = await import("@/app/api/dm/[id]/route");
  const req = new Request(URL_BASE, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }) as unknown as import("next/server").NextRequest;
  const res = await POST(req, makeParams());
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  prismaMock.directMessage.findMany.mockResolvedValue([]);
});

describe("GET /api/dm/[id] — доступ", () => {
  it("без сессии — 401", async () => {
    mockGetServerSession.mockResolvedValue(null);
    const { GET } = await import("@/app/api/dm/[id]/route");
    const res = await GET(makeRequest(), makeParams());
    expect(res.status).toBe(401);
  });

  it("несуществующий разговор — 404", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "client-1", role: "USER" } } as never);
    prismaMock.directConversation.findUnique.mockResolvedValue(null);
    const { GET } = await import("@/app/api/dm/[id]/route");
    const res = await GET(makeRequest(), makeParams());
    expect(res.status).toBe(404);
  });

  it("участник личной переписки её читает", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "client-1", role: "USER" } } as never);
    prismaMock.directConversation.findUnique.mockResolvedValue(conversation("PERSONAL"));
    const { GET } = await import("@/app/api/dm/[id]/route");
    const res = await GET(makeRequest(), makeParams());
    expect(res.status).toBe(200);
  });

  /**
   * ИНВАРИАНТ: роль администратора НЕ открывает личную переписку. Право читать
   * личные сообщения не входит в полномочия администрации, и деловой раздел
   * такого права ей не приносит.
   */
  it("ИНВАРИАНТ: администратор не читает чужую личную переписку", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "admin-9", role: "ADMIN" } } as never);
    prismaMock.directConversation.findUnique.mockResolvedValue(conversation("PERSONAL"));
    const { GET } = await import("@/app/api/dm/[id]/route");
    const res = await GET(makeRequest(), makeParams());
    expect(res.status).toBe(403);
    expect(prismaMock.directMessage.findMany).not.toHaveBeenCalled();
  });

  it.each(["client-1", "admin-1", "admin-9"])("retired business conversation is not readable by %s", async viewer => {
    mockGetServerSession.mockResolvedValue({ user: { id: viewer, role: "ADMIN" } } as never);
    prismaMock.directConversation.findUnique.mockResolvedValue(conversation("BUSINESS"));
    const { GET } = await import("@/app/api/dm/[id]/route");
    expect((await GET(makeRequest(), makeParams())).status).toBe(404);
    expect(prismaMock.directMessage.findMany).not.toHaveBeenCalled();
  });
});

describe("POST /api/dm/[id] — личные сообщения", () => {
  beforeEach(() => {
    prismaMock.dmUserSetting.findUnique.mockResolvedValue(null);
    prismaMock.directMessage.create.mockResolvedValue(row({ id: "m1", conversationId: "conv-1", userId: "client-1", content: "текст", user: { id: "client-1", name: "Клиент" } }));
    prismaMock.directConversation.update.mockResolvedValue(row({ id: "conv-1" }));
    prismaMock.user.findUnique.mockResolvedValue(row({ notifyPush: true, isPremium: false, role: "USER" }));
  });
  it("rejects sending into a retired conversation without writing", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "client-1", role: "USER" } } as never);
    prismaMock.directConversation.findUnique.mockResolvedValue(conversation("BUSINESS"));
    expect((await post({ content: "hello" })).status).toBe(404);
    expect(prismaMock.directMessage.create).not.toHaveBeenCalled();
  });
  it.each([true, false])("persists preview selection on ordinary message create: %s", async previewSuppressed => {
    mockGetServerSession.mockResolvedValue({user:{id:"client-1",role:"USER"}} as never);
    prismaMock.directConversation.findUnique.mockResolvedValue(conversation("PERSONAL"));
    expect((await post({content:"https://external.example/post",previewSuppressed})).status).toBe(200);
    expect(prismaMock.directMessage.create).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({previewSuppressed})}));
  });
  it("rejects a nonboolean preview flag without creating a message", async () => {
    mockGetServerSession.mockResolvedValue({user:{id:"client-1",role:"USER"}} as never);
    prismaMock.directConversation.findUnique.mockResolvedValue(conversation("PERSONAL"));
    expect((await post({content:"https://external.example",previewSuppressed:"false"})).status).toBe(400);
    expect(prismaMock.directMessage.create).not.toHaveBeenCalled();
  });
 });

describe("POST /api/dm/[id] — валидация пустых сообщений", () => {
  it("не принимает пустой текст с attachments=[]", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "client-1", role: "USER" } } as never);
    prismaMock.directConversation.findUnique.mockResolvedValue(conversation("PERSONAL"));
    prismaMock.dmUserSetting.findUnique.mockResolvedValue(null);

    const { status } = await post({ content: "", attachments: [] });

    expect(status).toBe(400);
    expect(prismaMock.directMessage.create).not.toHaveBeenCalled();
  });
});

describe("PATCH/DELETE /api/dm/[id] — актуальный доступ", () => {
  it("не позволяет постороннему автору изменить сообщение в недоступном разговоре", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "former-user", role: "USER" } } as never);
    prismaMock.directConversation.findUnique.mockResolvedValue(conversation("PERSONAL"));
    const { PATCH } = await import("@/app/api/dm/[id]/route");
    const req = new Request(URL_BASE, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId: "m1", content: "изменено" }),
    }) as unknown as import("next/server").NextRequest;

    const res = await PATCH(req, makeParams());

    expect(res.status).toBe(403);
    expect(prismaMock.directMessage.update).not.toHaveBeenCalled();
  });

  it("при удалении очищает текст, вложения и replyToId", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "client-1", role: "USER" } } as never);
    prismaMock.directConversation.findUnique.mockResolvedValue(conversation("PERSONAL"));
    prismaMock.directMessage.findUnique.mockResolvedValue(row({
      id: "m1", userId: "client-1", conversationId: "conv-1",
    }));
    prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => Promise<unknown>) => fn(prismaMock)) as never);
    prismaMock.$queryRaw.mockResolvedValue(row([{ id: "conv-1" }]));
    prismaMock.directMessage.updateMany.mockResolvedValue({ count: 1 });
    const { DELETE } = await import("@/app/api/dm/[id]/route");
    const req = new Request(`${URL_BASE}?messageId=m1`, { method: "DELETE" }) as unknown as import("next/server").NextRequest;

    const res = await DELETE(req, makeParams());

    expect(res.status).toBe(200);
    expect(prismaMock.directMessage.updateMany).toHaveBeenCalledWith({
      where: { id: "m1", userId: "client-1", conversationId: "conv-1", deleted: false },
      data: expect.objectContaining({ deleted: true, content: "", attachments: null, replyToId: null, replyQuote: null }),
    });
    expect(prismaMock.directMessage.updateMany).toHaveBeenCalledWith({ where: { conversationId: "conv-1", replyToId: "m1", replyQuote: { not: null } }, data: { replyQuote: null } });
  });
});
