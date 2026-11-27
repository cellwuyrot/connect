import { describe, expect, it } from "vitest";
import { getPublicOrigin } from "./publicOrigin";

describe("public origin", () => {
  it("only uses an explicitly configured origin", () => {
    expect(getPublicOrigin({})).toBeNull();
    expect(getPublicOrigin({ NEXTAUTH_URL: "https://messenger.example.test" })).toBe("https://messenger.example.test");
    expect(getPublicOrigin({ NEXTAUTH_URL: "http://localhost:3000/" })).toBe("http://localhost:3000");
  });
  it("does not accept credentials, paths or unsupported schemes", () => {
    for (const value of ["https://user:pass@host.test", "https://host.test/path", "javascript:alert(1)", "https://host.test/?x=1"]) {
      expect(getPublicOrigin({ NEXTAUTH_URL: value })).toBeNull();
    }
  });
});
