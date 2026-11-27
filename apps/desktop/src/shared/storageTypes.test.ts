import { describe, expect, it } from "vitest";
import { parseStorageTypes } from "./storageTypes";
describe("Electron storage list", () => {
  it("accepts known values and removes duplicates", () => expect(parseStorageTypes(["cookies", "indexdb", "cookies"])).toEqual(["cookies", "indexdb"]));
  it.each([[], ["websql"], ["appcache"], ["cookies", "bogus"], null, "cookies", [42], new Array(8).fill("cookies")])("rejects invalid input %#", value => {
    expect(() => parseStorageTypes(value)).toThrow("Invalid storage types");
  });
});
