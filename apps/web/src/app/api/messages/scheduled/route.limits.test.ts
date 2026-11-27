import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { prismaMock, row } from "@/test/prismaMock";
import { getServerSession } from "next-auth";
import { getChannelPermissions } from "@/lib/connectPermissions";
import { POST } from "./route";
vi.mock("@/lib/prisma", () => ({ default: prismaMock }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/banCheck", () => ({ checkBan: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/connectPermissions", () => ({ getChannelPermissions: vi.fn() }));
const request = (body: unknown) => new NextRequest("http://localhost/api/messages/scheduled", { method: "POST", body: JSON.stringify(body) });
const body = (content: string, scheduledAt = "2099-01-01T00:00:00Z") => ({ content, channelId: "c1", scheduledAt });
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getServerSession).mockResolvedValue(row({ user: { id: "u1", role: "USER", isPremium: false } }));
  vi.mocked(getChannelPermissions).mockResolvedValue({ canPost: true } as never);
  prismaMock.scheduledMessage.create.mockResolvedValue(row({ id: "s1" }));
});
it("creates a long scheduled message for a normal user without counting the queue or truncating", async () => {
  const content = "x".repeat(15000);
  const res = await POST(request(body(content)));
  expect(res.status).toBe(201);
  expect(prismaMock.scheduledMessage.count).not.toHaveBeenCalled();
  expect(prismaMock.scheduledMessage.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ content }) }));
});
it("rejects texts beyond the common limit rather than truncating", async () => {
  expect((await POST(request(body("x".repeat(25001))))).status).toBe(400);
  expect(prismaMock.scheduledMessage.create).not.toHaveBeenCalled();
});
it("rejects invalid dates", async () => {
  expect((await POST(request(body("hi", "bad-date")))).status).toBe(400);
  expect(prismaMock.scheduledMessage.create).not.toHaveBeenCalled();
});
it("does not bypass authorization", async () => {
  vi.mocked(getChannelPermissions).mockResolvedValue({ canPost: false } as never);
  expect((await POST(request(body("hi")))).status).toBe(403);
  expect(prismaMock.scheduledMessage.create).not.toHaveBeenCalled();
});
