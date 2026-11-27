import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import GroupHeaderMenu from "./GroupHeaderMenu";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe("ordinary group menu", () => {
  it.each([true, false])("leave visibility follows ownership, isOwner=%s", async (isOwner) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ groupMuted: true }) }));
    const leave = vi.fn();
    render(<GroupHeaderMenu groupId="g" name="Группа" memberCount={2} canManage={isOwner} isOwner={isOwner} onLeaveGroup={leave} />);
    fireEvent.click(screen.getByTitle("Меню сообщества"));
    await screen.findByText("Уведомления: выключены");
    const item = screen.queryByText("Покинуть сообщество");
    if (isOwner) expect(item).toBeNull();
    else {
      fireEvent.click(item!);
      fireEvent.click(screen.getByText("Точно покинуть сообщество?"));
      expect(leave).toHaveBeenCalledOnce();
    }
  });
});
