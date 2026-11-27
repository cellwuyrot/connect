import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import GroupListPanel from "./GroupListPanel";

vi.mock("socket.io-client", () => ({ io: () => ({ connected: false, on: vi.fn(), io: { on: vi.fn() }, disconnect: vi.fn(), emit: vi.fn() }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it("renders ordinary groups once in a saved folder and allows selecting them", async () => {
  const layout = [{ type: "folder", id: "f", name: "Мои группы", collapsed: false, groupIds: ["b", "a"] }];
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: JSON.stringify({ v: 1, items: layout }) }) }));
  const onSelectGroup = vi.fn();
  const groups = ["a", "b"].map(id => ({ id, name: `Group ${id}`, icon: null, description: "", _count: { members: 1, channels: 2 } }));
  render(<GroupListPanel groups={groups} selectedGroup={null} onSelectGroup={onSelectGroup} onCreateGroup={() => {}} onJoinGroup={() => {}} />);
  expect(await screen.findByText("Мои группы")).toBeTruthy();
  expect(screen.getAllByText("Group a")).toHaveLength(1);
  expect(screen.getAllByText("Group b")).toHaveLength(1);
  fireEvent.click(screen.getByText("Group b"));
  expect(onSelectGroup).toHaveBeenCalledWith("b");
});
