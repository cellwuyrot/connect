import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { prismaMock, row } from "@/test/prismaMock";
vi.mock("@/lib/prisma", () => ({ default: prismaMock }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/banCheck", () => ({ checkBan: vi.fn(async () => null) }));
vi.mock("@/lib/rateLimit", () => ({ rateLimit: vi.fn(async () => null) }));
vi.mock("@/lib/socketEmit", () => ({ emitToUser: vi.fn() }));
vi.mock("@/lib/createNotification", () => ({ createNotification: vi.fn(), markSubjectNotificationsRead: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAction: vi.fn() }));
import { getServerSession } from "next-auth";
import { isSupportedDmKind } from "@/lib/dmPolicy";
const context = { params: Promise.resolve({ id: "old" }) };
const request = (method = "GET") => new NextRequest("http://localhost/api/dm/old", { method, ...(method === "GET" ? {} : { headers: { "content-type": "application/json", Origin: "http://localhost" }, body: JSON.stringify({ conversationId: "old", messageId: "m1", content: "hello" }) }) });
beforeEach(() => {
  vi.stubEnv("NEXTAUTH_URL", "http://localhost");
  vi.mocked(getServerSession).mockResolvedValue(row({ user: { id: "customer", role: "ADMIN" } }));
  prismaMock.directConversation.findUnique.mockResolvedValue(row({ id: "old", kind: "BUSINESS", user1Id: "customer", user2Id: "staff", user1: { id: "customer" }, user2: { id: "staff" } }));
});
afterEach(() => vi.unstubAllEnvs());
describe("retired business conversations fail closed", () => {
  it.each(["GET", "POST", "PATCH", "DELETE"] as const)("%s messages endpoint denies even a participant", async method => {
    const handlers = await import("./[id]/route");
    expect((await handlers[method](request(method), context)).status).toBe(404);
    expect(prismaMock.directMessage.findMany).not.toHaveBeenCalled();
    expect(prismaMock.directMessage.create).not.toHaveBeenCalled();
    expect(prismaMock.directMessage.update).not.toHaveBeenCalled();
  });
  it("denies read receipts without modifying them", async () => {
    const { POST } = await import("./read/route");
    expect((await POST(request("POST"))).status).toBe(404);
    expect(prismaMock.directConversation.update).not.toHaveBeenCalled();
  });
  it.each(["attachments", "search", "export"] as const)("denies %s", async endpoint => {
    const handler = endpoint === "attachments" ? (await import("./[id]/attachments/route")).GET : endpoint === "search" ? (await import("./[id]/search/route")).GET : (await import("./[id]/export/route")).GET;
    expect((await handler(request(), context)).status).toBe(404);
    expect(prismaMock.directMessage.findMany).not.toHaveBeenCalled();
  });
  it("denies purge without deleting", async () => {
    prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => Promise<unknown>) => fn(prismaMock)) as never);
    prismaMock.$queryRaw.mockResolvedValue(row([{ user1Id: "customer", user2Id: "staff", kind: "BUSINESS" }]));
    const { DELETE } = await import("./[id]/purge/route");
    expect((await DELETE(request("DELETE"), context)).status).toBe(404);
    expect(prismaMock.directConversation.delete).not.toHaveBeenCalled();
  });
  it.each(["BUSINESS", "UNKNOWN", "", null, undefined])("rejects unsupported kind %s in the shared HTTP/socket policy", kind => {
    expect(isSupportedDmKind(kind)).toBe(false);
  });
  it.each(["PERSONAL", "SECURE"])("keeps supported kind %s", kind => expect(isSupportedDmKind(kind)).toBe(true));
});
