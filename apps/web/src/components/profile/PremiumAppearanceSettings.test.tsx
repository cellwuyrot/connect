import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import PremiumAppearanceSettings from "./PremiumAppearanceSettings";

describe("PremiumAppearanceSettings", () => {
  it("renders the customization controls without a subscription gate", () => {
    render(<PremiumAppearanceSettings />);

    expect(screen.getByRole("switch", { name: "Своё оформление" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Фон чата" })).toBeInTheDocument();
    expect(screen.queryByText(/доступна при активной подписке Premium/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Premium")).not.toBeInTheDocument();
  });
});