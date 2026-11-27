import { afterEach, beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ url: null as string | null, setFeedURL: vi.fn(), on: vi.fn(), checkForUpdates: vi.fn(async () => null) }));
vi.mock("electron", () => ({ app: { isPackaged: true }, dialog: { showMessageBox: vi.fn() } }));
vi.mock("electron-updater", () => ({ autoUpdater: state }));
vi.mock("./packagedConfig", () => ({ configuredUpdateUrl: () => state.url }));
vi.mock("./mainWindow", () => ({ getMainWindow: () => null }));
import { initAutoUpdate, checkForUpdatesNow } from "./updater";
beforeEach(() => { vi.useFakeTimers(); state.url = null; state.setFeedURL.mockClear(); state.on.mockClear(); state.checkForUpdates.mockClear(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });
it("does not check the implicit updater feed without configured metadata", () => {
  initAutoUpdate(); checkForUpdatesNow(false);
  expect(state.setFeedURL).not.toHaveBeenCalled(); expect(state.checkForUpdates).not.toHaveBeenCalled();
});
it("uses the explicitly configured HTTPS feed", () => {
  state.url = "https://updates.example.invalid/releases/"; initAutoUpdate();
  expect(state.setFeedURL).toHaveBeenCalledWith({provider:"generic",url:state.url});
  expect(state.checkForUpdates).toHaveBeenCalledOnce();
});
