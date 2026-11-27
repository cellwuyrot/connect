import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, row } from "@/test/prismaMock";

vi.mock("@/lib/prisma", () => ({ default: prismaMock }));
vi.mock("@/lib/serverMesh", () => ({ findNodeByToken: vi.fn() }));

import { findNodeByToken } from "@/lib/serverMesh";

const mockFindNode = vi.mocked(findNodeByToken);

function agentNode(kind = "APP") { return { id: "n1", name: "agent", role: "CHILD", kind, url: "https://agent.example", region: "test" }; }
async function call(body: unknown) {
 const { POST } = await import("@/app/api/servers/report/route");
 const res = await POST(new Request("http://localhost/api/servers/report", {method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer secret"},body:JSON.stringify(body)}));
 return {status:res.status,body:await res.json()};
}
beforeEach(() => { vi.clearAllMocks(); mockFindNode.mockResolvedValue(row(agentNode())); prismaMock.serverNode.update.mockResolvedValue(row({id:"n1"})); prismaMock.serverNode.findFirst.mockResolvedValue(row(null)); });
describe("server agent reports", () => {
 it("rejects unknown tokens", async () => { mockFindNode.mockResolvedValue(null); expect((await call({report:{}})).status).toBe(401); expect(prismaMock.serverNode.update).not.toHaveBeenCalled(); });
 it("retires VPN nodes without updating", async () => { mockFindNode.mockResolvedValue(row(agentNode("VPN"))); expect((await call({report:{}})).status).toBe(410); expect(prismaMock.serverNode.update).not.toHaveBeenCalled(); });
 it("preserves report contract and sanitizes data", async () => { prismaMock.serverNode.findFirst.mockResolvedValue(row({name:"main",url:"https://main.example",region:"local"})); const r=await call({report:{version:"1",peers:2,message:"a".repeat(500),evil:"secret"}}); expect(r.body).toMatchObject({ok:true,peers:null,nextReportInMs:60000,main:{name:"main"}}); const d=prismaMock.serverNode.update.mock.calls[0][0]!.data as {lastSeenAt:Date;lastReport:string}; expect(d.lastSeenAt).toBeInstanceOf(Date); expect(JSON.parse(d.lastReport)).toEqual({version:"1",peers:2,message:"a".repeat(200)}); });
 it("preserves optional voice diagnostics without secrets", async () => { mockFindNode.mockResolvedValue(row(agentNode("MEDIA"))); await call({report:{serviceType:"VOICE",turnProbe:"stun_ok",turnCheckedAtMs:123,cpuPercent:101,turnSecret:"secret"}}); const d=prismaMock.serverNode.update.mock.calls[0][0]!.data as {lastReport:string}; expect(JSON.parse(d.lastReport)).toEqual({serviceType:"VOICE",turnProbe:"stun_ok",turnCheckedAtMs:123}); });
});
