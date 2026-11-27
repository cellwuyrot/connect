import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ session: vi.fn(), membership: vi.fn(), count: vi.fn(), group: vi.fn(), permissions: vi.fn() }));
vi.mock("next-auth", () => ({ getServerSession: m.session }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/prisma", () => ({ default: { groupMember: { findUnique: m.membership, count: m.count }, group: { findUnique: m.group } } }));
vi.mock("@/lib/connectPermissions", () => ({ getChannelPermissionsBatch: m.permissions }));
vi.mock("@/lib/audit", () => ({ logAction: vi.fn() }));
vi.mock("@/lib/groupAudit", () => ({ logGroupAction: vi.fn() }));
vi.mock("@/lib/socketEmit", () => ({ emitToUsers: vi.fn() }));
import { GET } from "./route";
beforeEach(() => {
  vi.resetAllMocks(); m.session.mockResolvedValue({ user: { id: "owner" } }); m.membership.mockResolvedValue({ role: "OWNER", rulesAccepted: true }); m.count.mockResolvedValue(1);
  m.group.mockResolvedValue({ id: "g", owner: {}, members: [], channels: [{ id: "old", type: "APPEALS" }, { id: "normal", type: "TEXT" }] });
  m.permissions.mockResolvedValue(new Map([["normal", { canView: true }]]));
});
describe("group snapshot", () => {
  it("hides retired appeal channels and preserves regular channels", async () => {
    const res = await GET(new Request("http://localhost/api/groups/g"), { params: Promise.resolve({ id: "g" }) });
    expect(res.status).toBe(200);
    expect((await res.json()).channels.map((c: { id: string }) => c.id)).toEqual(["normal"]);
    expect(m.permissions).toHaveBeenCalledWith("owner", ["normal"]);
  });
});
