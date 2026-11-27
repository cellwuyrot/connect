import { describe, expect, it, vi } from "vitest";
import { contactAddress, identityPatch } from "./accountIdentity";
vi.mock("./prisma", async () => { const { prismaMock } = await import("@/test/prismaMock"); return { default: prismaMock, prisma: prismaMock }; });
describe("local account validation", () => {
  it.each(["", null])("allows absent contact %s", (value) => expect(contactAddress(value)).toBeNull());
  it("trims optional contact", () => expect(contactAddress("  Город, улица  ")).toBe("Город, улица"));
  it.each([123, {}, "x".repeat(501), "x\u0000y"])("rejects invalid contact", (value) => expect(() => contactAddress(value)).toThrow());
  it("ignores role and entitlement injection", async () => expect(await identityPatch("u", { name: " Name ", contactAddress: "", role: "ADMIN", isPremium: true, userId: "other" })).toEqual({ name: "Name", contactAddress: null }));
});
