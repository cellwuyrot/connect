/** Барьер для асинхронных проверок прав в одном realtime-процессе. */
export class RealtimeAccessEpoch {
  private value = 0;
  private groups = new Map<string, { all: number; users: Map<string, number> }>();
  blocked(groupId: string, userId: string): boolean {
    const item = this.groups.get(groupId);
    return !!item && (item.all > 0 || (item.users.get(userId) ?? 0) > 0);
  }
  beginGroup(groupId: string, userId?: string): void {
    const item = this.groups.get(groupId) ?? { all: 0, users: new Map<string, number>() };
    if (userId) item.users.set(userId, (item.users.get(userId) ?? 0) + 1);
    else item.all += 1;
    this.groups.set(groupId, item);
    this.invalidate();
  }
  endGroup(groupId: string, userId?: string): void {
    const item = this.groups.get(groupId);
    if (!item) throw new Error("Realtime access barrier is not active");
    if (userId) {
      const n = item.users.get(userId) ?? 0;
      if (!n) throw new Error("Realtime access barrier is not active");
      if (n === 1) item.users.delete(userId); else item.users.set(userId, n - 1);
    } else {
      if (!item.all) throw new Error("Realtime access barrier is not active");
      item.all -= 1;
    }
    if (!item.all && !item.users.size) this.groups.delete(groupId);
    this.invalidate();
  }
  snapshot(): number { return this.value; }
  current(snapshot: number): boolean { return snapshot === this.value; }
  invalidate(): void { this.value += 1; }
}

/** API вызывают сразу после фиксации изменения прав, до журнала и уведомлений. */
export function invalidateGroupRealtime(groupId: string, userId?: string): void {
  const fn = (globalThis as Record<string, unknown>).__invalidateGroupRealtime;
  if (typeof fn === "function") (fn as (groupId: string, userId?: string) => void)(groupId, userId);
}

/** Сообщение всем устройствам бывшего участника и отзыв подписок. */
export function removeGroupRealtime(userId: string, groupId: string, channelIds: string[], payload: unknown): void {
  const fn = (globalThis as Record<string, unknown>).__revokeGroupSession;
  if (typeof fn === "function") (fn as (userId: string, groupId: string, channelIds: string[], payload: unknown) => void)(userId, groupId, channelIds, payload);
}

/** Удаление DM закрывает комнаты на всех вкладках в единственном realtime-процессе. */
export function invalidateDmRealtime(convId: string): void {
  const fn = (globalThis as Record<string, unknown>).__invalidateDmRealtime;
  if (typeof fn === "function") (fn as (convId: string) => void)(convId);
}

/** Block socket access before a covered mutation and release it after commit or rollback.
 * Applies only inside the single realtime process. Existing sockets are closed first. */
export async function withGroupAccessChange<T>(groupId: string, userId: string | undefined, change: () => PromiseLike<T>): Promise<T> {
  const global = globalThis as Record<string, unknown>;
  const begin = global.__beginGroupAccessChange;
  const end = global.__endGroupAccessChange;
  if (typeof begin !== "function" || typeof end !== "function") {
    // An HTTP-only test/build has no sockets. A running server must not silently
    // downgrade to an unguarded write when one of the hooks is missing.
    if (global.__socketioReady === true) throw new Error("Realtime access barrier unavailable");
    return await change();
  }
  (begin as (group: string, user?: string) => void)(groupId, userId);
  try { return await change(); }
  finally { (end as (group: string, user?: string) => void)(groupId, userId); }
}
