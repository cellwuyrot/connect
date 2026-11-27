import { afterEach, describe, expect, it, vi } from "vitest";
import { RealtimeAccessEpoch, withGroupAccessChange } from "./realtimeAccess";

afterEach(() => { delete (globalThis as Record<string, unknown>).__beginGroupAccessChange; delete (globalThis as Record<string, unknown>).__endGroupAccessChange; delete (globalThis as Record<string, unknown>).__socketioReady; });

describe("барьер изменения групповых прав", () => {
  it("учитывает вложенные операции и изолирует пользователя и группу", () => {
    const gate = new RealtimeAccessEpoch();
    const ticket = gate.snapshot();
    gate.beginGroup("a", "u1"); gate.beginGroup("a", "u1"); gate.beginGroup("a");
    expect(gate.current(ticket)).toBe(false);
    expect(gate.blocked("a", "u1")).toBe(true);
    expect(gate.blocked("a", "u2")).toBe(true);
    expect(gate.blocked("b", "u1")).toBe(false);
    gate.endGroup("a"); gate.endGroup("a", "u1");
    expect(gate.blocked("a", "u1")).toBe(true);
    expect(gate.blocked("a", "u2")).toBe(false);
    gate.endGroup("a", "u1");
    expect(gate.blocked("a", "u1")).toBe(false);
    expect(() => gate.endGroup("a", "u1")).toThrow();
  });
  it("блокирует до фиксации и снимает барьер при ошибке", async () => {
    const gate = new RealtimeAccessEpoch();
    const g = globalThis as Record<string, unknown>;
    g.__beginGroupAccessChange = (id: string, user?: string) => gate.beginGroup(id, user);
    g.__endGroupAccessChange = (id: string, user?: string) => gate.endGroup(id, user);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const op = withGroupAccessChange("g", "u", async () => { await pending; throw new Error("rollback"); });
    expect(gate.blocked("g", "u")).toBe(true);
    release(); await expect(op).rejects.toThrow("rollback");
    expect(gate.blocked("g", "u")).toBe(false);
  });
  it("не проводит запись при отсутствующем барьере работающего сервера", async () => {
    (globalThis as Record<string, unknown>).__socketioReady = true;
    const write = vi.fn(async () => 1);
    await expect(withGroupAccessChange("g", undefined, write)).rejects.toThrow("barrier unavailable");
    expect(write).not.toHaveBeenCalled();
  });
});
