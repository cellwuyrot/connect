import { coordinationRequest, listCoordination, updateCoordination } from "@/lib/coordination";

type Context = { params: Promise<{ id: string }> };
export async function GET(req: Request, { params }: Context) {
  const { id } = await params;
  return coordinationRequest(req, id, tx => listCoordination(tx, new URL(req.url), id));
}
export async function PATCH(req: Request, { params }: Context) {
  const { id } = await params;
  return coordinationRequest(req, id, (tx, actorId, body) => updateCoordination(tx, actorId, id, body));
}
