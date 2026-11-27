import { describe, expect, it, vi } from "vitest";
import { prismaMock, row } from "@/test/prismaMock";
vi.mock("@/lib/prisma", () => ({ default: prismaMock, prisma: prismaMock }));
vi.mock("@/lib/auth", () => ({ authOptions: {}, invalidateUserAuthCache: vi.fn() }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
import { getServerSession } from "next-auth";
import { GET as listUsers } from "@/app/api/users/route";
import { PATCH, PUT } from "@/app/api/users/[id]/route";
import { APP_ROLES, isAppRole, canAssignRole } from "./roles";
import { rankOf as communityRank, RANK_MODERATOR } from "./groupModeration";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (method: string, body: object) => new Request("http://localhost/api/users/u", { method, body: JSON.stringify(body) });

describe("system roles", () => {
  it("accepts only USER and ADMIN while retaining community moderation", () => {
    expect(APP_ROLES).toEqual(["USER", "ADMIN"]);
    for (const old of ["EDITOR", "CONSULTANT", "UNKNOWN"]) {
      expect(isAppRole(old)).toBe(false);
      expect(canAssignRole("ADMIN", old)).toBe(false);
      expect(canAssignRole(old, "ADMIN")).toBe(false);
    }
    expect(communityRank("MODERATOR")).toBe(RANK_MODERATOR);
  });
  it.each(["USER", "EDITOR", "CONSULTANT"])("%s cannot list or change accounts, including self-promotion", async role => {
    vi.mocked(getServerSession).mockResolvedValue(row({ user: { id: "u", role } }));
    expect((await listUsers(new Request("http://localhost/api/users"))).status).toBe(403);
    expect((await PUT(req("PUT", { role: "ADMIN" }), ctx("u"))).status).toBe(403);
    expect((await PATCH(req("PATCH", { username: "changed" }), ctx("u"))).status).toBe(403);
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });
  it("rejects old roles and self-demotion without modifying accounts", async () => {
    vi.mocked(getServerSession).mockResolvedValue(row({ user: { id: "admin", role: "ADMIN" } }));
    expect((await PUT(req("PUT", { role: "EDITOR" }), ctx("u"))).status).toBe(400);
    prismaMock.user.findUnique.mockResolvedValue(row({ id: "admin", role: "ADMIN" }));
    expect((await PUT(req("PUT", { role: "USER" }), ctx("admin"))).status).toBe(403);
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });
});
