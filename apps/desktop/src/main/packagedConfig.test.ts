import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ packaged: true, metadata: "{}" }));
vi.mock("electron", () => ({ app: { get isPackaged() { return state.packaged; }, getAppPath: () => "/synthetic" } }));
vi.mock("node:fs", () => ({ readFileSync: () => state.metadata }));
import { configuredAppOrigin, configuredUpdateUrl } from "./packagedConfig";
beforeEach(() => { state.packaged = true; state.metadata = "{}"; vi.stubEnv("TRIOZ_APP_URL", "https://environment.example.invalid"); });
it("packaged client ignores the environment and requires valid packaged metadata", () => {
  expect(configuredAppOrigin()).toBe(""); expect(configuredUpdateUrl()).toBeNull();
  state.metadata = JSON.stringify({ desktopAppOrigin: "https://client.example.invalid", desktopUpdateUrl: "https://updates.example.invalid/releases" });
  expect(configuredAppOrigin()).toBe("https://client.example.invalid");
  expect(configuredUpdateUrl()).toBe("https://updates.example.invalid/releases/");
  state.metadata = JSON.stringify({ desktopAppOrigin: "http://client.example.invalid", desktopUpdateUrl: "http://updates.example.invalid" });
  expect(configuredAppOrigin()).toBe(""); expect(configuredUpdateUrl()).toBeNull();
});
it("development uses only the explicit environment and has no update feed", () => {
  state.packaged = false; vi.stubEnv("TRIOZ_APP_URL", "http://localhost:3000");
  expect(configuredAppOrigin()).toBe("http://localhost:3000"); expect(configuredUpdateUrl()).toBeNull();
  vi.stubEnv("TRIOZ_APP_URL", "http://outside.example.invalid"); expect(configuredAppOrigin()).toBe("");
});
