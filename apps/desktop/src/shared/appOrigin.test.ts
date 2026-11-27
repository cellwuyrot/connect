import { describe, it, expect } from "vitest";
import { normalizeAppOrigin, normalizeUpdateUrl } from "./appOrigin";

describe("desktop origin policy", () => {
  it("requires an explicit HTTPS origin, rejecting legacy fallbacks and unsafe values", () => {
    expect(normalizeAppOrigin("https://client.example.invalid/")).toBe("https://client.example.invalid");
    for (const value of [undefined, "", "http://client.example.invalid", "https://u:p@client.example.invalid", "https://client.example.invalid/path", "https://client.example.invalid?", "https://client.example.invalid/#x", "file:///tmp/host"]) expect(normalizeAppOrigin(value)).toBeNull();
  });
  it("allows HTTP loopback only in explicit development mode", () => {
    expect(normalizeAppOrigin("http://localhost:3000", true)).toBe("http://localhost:3000");
    expect(normalizeAppOrigin("http://localhost:3000")).toBeNull();
    expect(normalizeAppOrigin("http://remote.example.invalid", true)).toBeNull();
  });
  it("requires a safe HTTPS feed and preserves its directory", () => {
    expect(normalizeUpdateUrl("https://updates.example.invalid/desktop")).toBe("https://updates.example.invalid/desktop/");
    for (const value of [undefined, "", "http://updates.example.invalid", "https://@updates.example.invalid/", "https://updates.example.invalid/?x=1", "https://updates.example.invalid/a/../b", "https://updates.example.invalid/a%2fb"]) expect(normalizeUpdateUrl(value)).toBeNull();
  });
});
