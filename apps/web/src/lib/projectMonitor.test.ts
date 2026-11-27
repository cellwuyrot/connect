import {it,expect,vi} from "vitest";
import {prismaMock,row} from "@/test/prismaMock";
vi.mock("./prisma",()=>({default:prismaMock}));
import {monitorProjects} from "./projectMonitor";
it("returns only metrics bound to the deployment for the administrator",async()=>{
 const own={deploymentId:"mine",state:"online",health:"ok",cpu:5};
 const report={sampledAt:new Date().toISOString(),fingerprint:"private-host",memoryTotal:9999,apps:[own,{deploymentId:"other",cpu:80}]};
 prismaMock.monitorProject.findMany.mockResolvedValue(row([{id:"p",name:"Shop",ownerId:"partner",domain:"",deployments:[{id:"mine",nodeId:"private-node",appName:"shop",namespace:"default",enabled:true,required:true,healthRequired:true,node:{id:"private-node",name:"Private host",enabled:true,monitorSeenAt:new Date(),monitorReport:JSON.stringify(report)}}]}]));
 const result=await monitorProjects();expect(prismaMock.monitorProject.findMany).toHaveBeenCalledWith(expect.objectContaining({orderBy:{createdAt:"desc"}}));
 const text=JSON.stringify(result);expect(text).toContain("private-node");expect(text).not.toContain("private-host");expect(text).toContain("Private host");expect(text).not.toContain('"other"');expect(result[0].deployments[0].metrics).toEqual(own);
});
