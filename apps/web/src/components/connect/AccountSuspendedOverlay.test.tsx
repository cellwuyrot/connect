import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import AccountSuspendedOverlay from "./AccountSuspendedOverlay";
afterEach(cleanup);
describe("suspended account screen", () => {
  it("shows the restriction but does not offer the retired appeal form", () => {
    render(<AccountSuspendedOverlay reason="Нарушение" />);
    expect(screen.getByText("Действие учётной записи приостановлено")).toBeTruthy();
    expect(screen.queryByText(/обжалован/i)).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
