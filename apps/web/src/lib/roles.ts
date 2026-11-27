/** System roles only. Community moderation roles are defined separately. */
export const APP_ROLES = ["USER", "ADMIN"] as const;
export type AppRole = (typeof APP_ROLES)[number];
export function isAppRole(value: unknown): value is AppRole {
  return typeof value === "string" && (APP_ROLES as readonly string[]).includes(value);
}
export const ROLE_RANK: Record<AppRole, number> = { USER: 1, ADMIN: 2 };
export function rankOf(role: string | null | undefined): number {
  return isAppRole(role) ? ROLE_RANK[role] : 0;
}
export function isAdminRole(role: string | null | undefined): boolean { return role === "ADMIN"; }
export function assignableRolesFor(actorRole: string | null | undefined): AppRole[] {
  return isAdminRole(actorRole) ? [...APP_ROLES] : [];
}
export function canAssignRole(actorRole: string | null | undefined, targetRole: unknown): boolean {
  return isAppRole(targetRole) && assignableRolesFor(actorRole).includes(targetRole);
}
