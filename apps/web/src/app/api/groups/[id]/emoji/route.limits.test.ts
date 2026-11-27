import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { prismaMock, row } from "@/test/prismaMock";
import { GET, POST } from "./route";
vi.mock("@/lib/prisma", () => ({ default: prismaMock }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/banCheck", () => ({ checkBan: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/rateLimit", () => ({ rateLimit: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/socketEmit", () => ({ emitToGroup: vi.fn() }));
vi.mock("@/lib/fileValidation", () => ({ validateImageFile: vi.fn(() => ({ valid: true })) }));
vi.mock("@/lib/imageResize", () => ({ imageExtensionFromBuffer: vi.fn(() => "png"), imageSize: vi.fn(() => ({width:128,height:128})) }));
vi.mock("@/lib/uploadPaths", () => ({ uploadDirRoot: () => "/tmp/emoji-test" }));
vi.mock("fs/promises", () => ({ mkdir: vi.fn(), writeFile: vi.fn(), unlink: vi.fn().mockResolvedValue(undefined) }));
const params = { params: Promise.resolve({ id: "g1" }) };
function req() { const form = new FormData(); form.set("name", "hello"); form.set("file", new File([new Uint8Array([1])], "emoji.png", { type:"image/png" })); return new NextRequest("http://localhost/api/groups/g1/emoji", { method:"POST", body:form }); }
beforeEach(() => {
 vi.clearAllMocks();
  prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof prismaMock) => Promise<unknown>) => fn(prismaMock) as never);
  prismaMock.$queryRaw.mockResolvedValue(row([{id:"c1", user1Id:"u1", user2Id:"u2"}])); vi.mocked(getServerSession).mockResolvedValue(row({ user:{id:"u1",role:"USER",isPremium:false} }));
 prismaMock.group.findUnique.mockResolvedValue(row({id:"g1"}));
 prismaMock.groupMember.findUnique.mockResolvedValue(row({role:"OWNER"}));
 prismaMock.groupEmoji.findUnique.mockResolvedValue(null);
 prismaMock.groupEmoji.create.mockResolvedValue(row({id:"e1",name:"hello",url:"/uploads/emoji/e1.png"}));
});
it("reports common 20-emoji limit", async () => {
 prismaMock.groupEmoji.findMany.mockResolvedValue([]);
 const data = await (await GET(new NextRequest("http://localhost"),params)).json();
 expect(data.limit).toBe(20); expect(data.canManage).toBe(true);
});
it.each([19, 20])("enforces shared emoji boundary: count=%i", async count => {
 prismaMock.groupEmoji.count.mockResolvedValue(count);
 expect((await POST(req(), params)).status).toBe(count === 19 ? 200 : 409);
 if (count === 20) expect(prismaMock.groupEmoji.create).not.toHaveBeenCalled();
});
it("keeps group membership restrictions", async () => {
 prismaMock.groupMember.findUnique.mockResolvedValue(null);
 expect((await POST(req(), params)).status).toBe(403);
 expect(prismaMock.groupEmoji.create).not.toHaveBeenCalled();
});
