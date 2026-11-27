import { describe, it, expect } from "vitest";
import { messageLimits, messageLengthError, countWords, isLongMessage } from "@/lib/messageLimits";

describe("common message limits", () => {
  it("uses a single technical policy", () => {
    expect(messageLimits()).toEqual({ words: 4000, chars: 25000, encryptedChars: 40000 });
  });
  it("enforces character boundaries", () => {
    expect(messageLengthError("x".repeat(25000))).toBeNull();
    expect(messageLengthError("x".repeat(25001))).toContain("25");
    expect(messageLengthError("x".repeat(25001))).not.toContain("Premium");
  });
  it("enforces word boundaries independently", () => {
    expect(messageLengthError(Array(4000).fill("x").join(" "))).toBeNull();
    expect(messageLengthError(Array(4001).fill("x").join(" "))).not.toBeNull();
    expect(countWords("  a\tb\nc  ")).toBe(3);
  });
  it("uses a separate ciphertext character limit without word counting", () => {
    expect(messageLengthError("x".repeat(40000), { encrypted: true })).toBeNull();
    expect(messageLengthError("x".repeat(40001), { encrypted: true })).not.toBeNull();
    expect(messageLengthError(Array(4001).fill("x").join(" "), { encrypted: true })).toBeNull();
  });
  it("keeps common display collapse thresholds", () => {
    expect(isLongMessage("x".repeat(6000))).toBe(false);
    expect(isLongMessage("x".repeat(6001))).toBe(true);
    expect(isLongMessage(Array(1201).fill("x").join(" "))).toBe(true);
  });
});
