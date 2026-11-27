import { expect, it } from "vitest";
import { UPLOAD_LIMIT_MB, UPLOAD_LIMIT_BYTES, PIN_LIMIT, GROUP_EMOJI_LIMIT, EMOJI_SIZE_PX } from "@/lib/resourceLimits";

it("sets a single technical policy independent of subscription", () => {
  expect(UPLOAD_LIMIT_MB).toBe(100);
  expect(UPLOAD_LIMIT_BYTES).toBe(100 * 1024 * 1024);
  expect(PIN_LIMIT).toBe(50);
  expect(GROUP_EMOJI_LIMIT).toBe(20);
  expect(EMOJI_SIZE_PX).toBe(128);
});
