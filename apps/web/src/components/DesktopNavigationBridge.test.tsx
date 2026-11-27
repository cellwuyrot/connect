import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopNavigationBridge } from "./DesktopNavigationBridge";

const state = vi.hoisted(() => ({
  path: "/",
  push: vi.fn(),
  listener: null as null | ((path: string) => void),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => state.path,
  useRouter: () => ({ push: state.push }),
}));
vi.mock("@/lib/desktop", () => ({
  getDesktopApi: () => ({ onNavigate: (fn: (path: string) => void) => {
    state.listener = fn;
    return () => { state.listener = null; };
  } }),
}));

afterEach(() => { state.push.mockClear(); });
describe("desktop messenger navigation", () => {
  it.each([["/", "/connect?group=abc"], ["/connect", "/?section=dm&dm=xyz"]])(
    "switches from %s to %s without a page navigation",
    (from, to) => {
      state.path = from;
      const event = vi.fn();
      window.addEventListener("tz-desktop-navigate", event);
      const { unmount } = render(<DesktopNavigationBridge />);
      expect(state.listener).not.toBeNull();
      state.listener!(to);
      expect(state.push).not.toHaveBeenCalled();
      expect((event.mock.calls[0][0] as CustomEvent).detail).toBe(new URL(to, window.location.origin).search);
      unmount();
      window.removeEventListener("tz-desktop-navigate", event);
    },
  );
});
