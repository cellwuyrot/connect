import { coordinationRequest, createCoordination, listCoordination, searchCoordinationGroups, updateCoordination } from "@/lib/coordination";

export function GET(req: Request) {
  const url = new URL(req.url);
  const query = url.searchParams.get("groups");
  return coordinationRequest(req, null, tx => query === null ? listCoordination(tx, url, null) : searchCoordinationGroups(tx, query));
}
export function POST(req: Request) {
  return coordinationRequest(req, null, createCoordination);
}
export function PATCH(req: Request) {
  return coordinationRequest(req, null, (tx, actorId, body) => updateCoordination(tx, actorId, null, body));
}
