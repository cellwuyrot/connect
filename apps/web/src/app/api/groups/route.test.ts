/**
 * Тесты: POST /api/groups — создание группы по шаблону.
 *
 * Проверяется одно, но то самое: маршрут больше не включает блочный режим.
 * Раньше `sectionsEnabled` вычислялся из пометки `section` у каналов шаблона, и
 * любая группа по премиум-шаблону открывалась как главное сообщество TZ
 * Connect — без панели «Разделы — рабочие модули группы». Пометки не стало, но
 * без теста ничто не мешает вернуть в маршрут любое другое «умное» условие.
 *
 * Все шаблоны доступны обычным пользователям.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, row } from "@/test/prismaMock";
import { COMMUNITY_TEMPLATES } from "@/lib/communityTemplates";

vi.mock("@/lib/prisma", () => ({ default: prismaMock }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/rateLimit", () => ({ rateLimit: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/banCheck", () => ({ checkBan: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/socketEmit", () => ({ emitToUser: vi.fn() }));

import { getServerSession } from "next-auth";

const mockGetServerSession = vi.mocked(getServerSession);

function makeRequest(body: unknown) {
  return new Request("http://localhost/api/groups", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as unknown as import("next/server").NextRequest;
}

/** Данные, с которыми маршрут позвал prisma.group.create. */
function createdData() {
  const call = prismaMock.group.create.mock.calls[0]?.[0] as
    | { data: { sectionsEnabled?: boolean; channels?: { create: { type: string }[] } } }
    | undefined;
  return call?.data;
}

beforeEach(() => {
  mockGetServerSession.mockResolvedValue({ user: { id: "u1" } } as never);
  // Владелец с premium: лимит бесплатных сообществ и премиум-шаблоны не мешают.
  prismaMock.user.findUnique.mockResolvedValue(row({ isPremium: true, role: "USER" }));
  prismaMock.group.count.mockResolvedValue(0);
  prismaMock.group.create.mockResolvedValue(row({ id: "g1", channels: [] }));
});

describe("POST /api/groups", () => {
  it.each(COMMUNITY_TEMPLATES.map((t) => t.id))(
    "ИНВАРИАНТ: шаблон «%s» не включает блочный режим",
    async (templateId) => {
      /* sectionsEnabled = true рисует группу как главное сообщество и прячет
         панель модулей. Осознанное включение живёт в настройках группы. */
      const { POST } = await import("@/app/api/groups/route");
      const res = await POST(makeRequest({ name: "Моя группа", templateId }));
      expect(res.status).toBe(200);
      expect(createdData()?.sectionsEnabled).toBe(false);
    },
  );

  it("ИНВАРИАНТ: каналы шаблона уходят в базу как есть", async () => {
    /* Раньше из каждого канала вырезали служебное поле `section`. Поля нет —
       вырезать нечего, и в create должны попасть ровно каналы шаблона. */
    const { POST } = await import("@/app/api/groups/route");
    await POST(makeRequest({ name: "Проект", templateId: "project" }));
    const template = COMMUNITY_TEMPLATES.find((t) => t.id === "project")!;
    expect(createdData()?.channels?.create).toEqual(template.channels);
  });

  it("все шаблоны доступны обычному пользователю и не зависят от числа групп", async () => {
    prismaMock.user.findUnique.mockResolvedValue(row({ isPremium: false, role: "USER" }));
    prismaMock.group.count.mockResolvedValue(999);
    const { POST } = await import("@/app/api/groups/route");
    for (const template of COMMUNITY_TEMPLATES) {
      expect((await POST(makeRequest({ name: "Группа", templateId: template.id }))).status).toBe(200);
    }
    expect(prismaMock.group.count).not.toHaveBeenCalled();
  });

  it("неизвестный шаблон отклоняется", async () => {
    const { POST } = await import("@/app/api/groups/route");
    const res = await POST(makeRequest({ name: "Группа", templateId: "нет такого" }));
    expect(res.status).toBe(400);
    expect(prismaMock.group.create).not.toHaveBeenCalled();
  });
});

describe("GET /api/groups", () => {
  it("returns only memberships and performs no provisioning or sync", async () => {
    prismaMock.groupMember.findMany.mockResolvedValue([
      row({ sortOrder: 2, group: { id: "later", sortOrder: 0, createdAt: new Date("2025-01-01") } }),
      row({ sortOrder: 1, group: { id: "first", sortOrder: 0, createdAt: new Date("2025-01-02") } }),
    ]);
    const { GET } = await import("@/app/api/groups/route");
    const res = await GET();
    expect((await res.json()).map((g: { id: string }) => g.id)).toEqual(["first", "later"]);
    expect(prismaMock.group.create).not.toHaveBeenCalled();
    expect(prismaMock.groupMember.create).not.toHaveBeenCalled();
    // Retired model is absent from PrismaClient; the proxy still exposes a probe.
    const retiredService = Reflect.get(prismaMock, "service") as { findMany: ReturnType<typeof vi.fn> };
    expect(retiredService.findMany).not.toHaveBeenCalled();
  });
  it("returns an error rather than hiding a database failure", async () => {
    prismaMock.groupMember.findMany.mockRejectedValue(new Error("database unavailable"));
    const { GET } = await import("@/app/api/groups/route");
    expect((await GET()).status).toBe(500);
  });
});
