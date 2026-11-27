import { describe, expect, it, vi } from "vitest";
import { prismaMock } from "@/test/prismaMock";
vi.mock("next-auth", () => ({ getServerSession: vi.fn().mockResolvedValue({ user: { id: "admin", role: "ADMIN" } }) }));
vi.mock("@/lib/auth", () => ({ authOptions: {}, invalidateUserAuthCache: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: prismaMock, prisma: prismaMock }));
vi.mock("./prisma", () => ({ default: prismaMock, prisma: prismaMock }));
import { PUT } from "@/app/api/users/[id]/route";

describe("retired Premium", () => {
  it("rejects a legacy admin Premium grant without partially changing the user", async () => {
    const req = new Request("http://localhost/api/users/u", { method: "PUT", body: JSON.stringify({ isPremium: true, banned: true }) });
    expect((await PUT(req, { params: Promise.resolve({ id: "u" }) })).status).toBe(410);
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });
});
