import type { CoordinationStatus } from "@prisma/client";

export const MAIN_NAME = "MAIN";
export const COMMUNITY_STATUSES: CoordinationStatus[] = ["SENT", "ACKNOWLEDGED", "CLOSED"];
export const COORDINATION_PAGE_SIZE = 25;

export function isCoordinationLead(role?: string) {
  return role === "OWNER" || role === "ADMIN";
}

export function coordinationText(value: unknown, max: number, optional = false) {
  if (value === undefined && optional) return "";
  if (typeof value !== "string") return null;
  // These fields are plain text, rendered by React. Reject NUL (not valid in PG text).
  const text = value.trim();
  return (text || optional) && text.length <= max && !text.includes("\0") ? text : null;
}

export function coordinationTransition(status: CoordinationStatus, action: unknown, audience: "project" | "community"): CoordinationStatus | null {
  if (audience === "community") return status === "SENT" && action === "ACKNOWLEDGED" ? "ACKNOWLEDGED" : null;
  if (status === "DRAFT" && action === "EDITED") return "DRAFT";
  if (status === "DRAFT" && action === "SENT") return "SENT";
  if (status === "ACKNOWLEDGED" && action === "CLOSED") return "CLOSED";
  if ((status === "DRAFT" || status === "SENT" || status === "ACKNOWLEDGED") && action === "WITHDRAWN") return "WITHDRAWN";
  return null;
}
