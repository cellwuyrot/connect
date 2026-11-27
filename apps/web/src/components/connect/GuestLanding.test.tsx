import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import GuestLanding from "./GuestLanding";

afterEach(() => vi.unstubAllGlobals());

describe("гостевая страница", () => {
  it("показывает CONNECT и сохраняет ссылку входа с исходным callback", () => {
    render(<GuestLanding signInHref="/auth/signin?callbackUrl=%2Fconnect%3Fsection%3Ddm" />);
    expect(screen.getByRole("heading", { level: 1, name: "CONNECT" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Войти или зарегистрироваться/ }).getAttribute("href")).toBe("/auth/signin?callbackUrl=%2Fconnect%3Fsection%3Ddm");
    expect(screen.getByText(/Защита соединения зависит от настройки HTTPS/)).toBeTruthy();
  });

  it("использует компоненты OriginKit и отключает их при снижении движения", () => {
    let change: (() => void) | undefined;
    const media = { matches: false, addEventListener: (_: string, cb: () => void) => { change = cb; }, removeEventListener: vi.fn() };
    vi.stubGlobal("matchMedia", vi.fn(() => media));
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
    const { container } = render(<GuestLanding signInHref="/auth/signin" />);
    expect(container.querySelector('[data-origin-kit="glow-border"]')).toBeTruthy();
    expect(container.querySelector('[data-origin-kit="flicker-text"]')).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "CONNECT" })).toBeTruthy();
    act(() => { media.matches = true; change?.(); });
    expect(container.querySelector('[data-origin-kit="glow-border"]')).toBeNull();
    expect(container.querySelector('[data-origin-kit="flicker-text"]')).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "CONNECT" })).toHaveTextContent("CONNECT");
    act(() => { media.matches = false; change?.(); });
    expect(container.querySelector('[data-origin-kit="glow-border"]')).toBeTruthy();
  });
});
