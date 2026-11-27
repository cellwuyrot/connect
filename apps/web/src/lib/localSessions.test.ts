import { beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock } from "@/test/prismaMock";
import { liveSession, revokeSessions } from "./localSessions";
vi.mock("./prisma", async () => { const { prismaMock } = await import("@/test/prismaMock"); return { default: prismaMock, prisma: prismaMock }; });
vi.mock("./socketEmit", () => ({ getIO: () => null }));
describe("Local live server sessions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it("legacy JWT without sid fails closed", async () => {
    expect(await liveSession("u1", null)).toBe(false);
    expect(prismaMock.userSession.findFirst).not.toHaveBeenCalled();
  });
  it("checks ownership, active and expiry in the database", async () => {
    prismaMock.userSession.findFirst.mockResolvedValue({
      id: "s1",
      createdAt: new Date(),
      user: { isDeleted: false, banned: false, passwordChangedAt: null },
    } as never);
    expect(await liveSession("u1", "s1")).toBe(true);
    expect(prismaMock.userSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "s1",
          userId: "u1",
          active: true,
        }),
      }),
    );
  });
  it.each([
    { isDeleted: true, banned: false, passwordChangedAt: null },
    {
      isDeleted: false,
      banned: true,
      bannedUntil: null,
      passwordChangedAt: null,
    },
    {
      isDeleted: false,
      banned: false,
      passwordChangedAt: new Date("2030-01-01"),
    },
  ])("denies deleted / banned / password-changed account", async (user) => {
    prismaMock.userSession.findFirst.mockResolvedValue({
      createdAt: new Date("2026-01-01"),
      user,
    } as never);
    expect(await liveSession("u1", "s1")).toBe(false);
  });
  it("missing session denied", async () => {
    prismaMock.userSession.findFirst.mockResolvedValue(null);
    expect(await liveSession("u1", "s1")).toBe(false);
  });
  it("revoke all other sessions preserves only the current owned session", async () => {
    await revokeSessions("u1", undefined, "current");
    expect(prismaMock.userSession.updateMany).toHaveBeenCalledWith({
      where: { userId: "u1", id: { not: "current" } },
      data: { active: false },
    });

  });
});
