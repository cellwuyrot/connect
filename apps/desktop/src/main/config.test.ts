import { expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ values: { appUrl: "https://legacy.example.invalid" } as Record<string, unknown>, origin: "https://new.example.invalid" }));
vi.mock("electron-store", () => ({ default: class {
  defaults: Record<string, unknown>;
  constructor(opts: { defaults: Record<string, unknown> }) { this.defaults = opts.defaults; }
  get(key: string) { return state.values[key] ?? this.defaults[key]; }
  set(key: string, value: unknown) { state.values[key] = value; }
}}));
vi.mock("./packagedConfig", () => ({ configuredAppOrigin: () => state.origin }));
import { getConfig, updateConfig } from "./config";
it("ignores old persisted origin and remote renderer origin changes", () => {
  expect(getConfig().appUrl).toBe("https://new.example.invalid");
  expect(updateConfig({ appUrl: "https://other.example.invalid", minimizeToTray: false }).appUrl).toBe("https://new.example.invalid");
  expect(getConfig().minimizeToTray).toBe(false);
  expect(state.values.appUrl).toBe("https://legacy.example.invalid");
});
