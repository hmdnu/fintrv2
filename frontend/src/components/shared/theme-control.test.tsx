import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { THEME_STORAGE_KEY } from "@/lib/theme";
import { mockMatchMedia } from "@/test/match-media";
import { ThemeControl } from "./theme-control";
import { ThemeProvider } from "./theme-provider";

function renderControl() {
  return render(
    <ThemeProvider>
      <ThemeControl />
    </ThemeProvider>,
  );
}

describe("ThemeControl", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("opens theme options from an icon trigger and selects system by default", async () => {
    mockMatchMedia(false);
    const user = userEvent.setup();
    renderControl();

    const trigger = screen.getByRole("button", { name: "Theme: System" });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await user.click(trigger);

    expect(await screen.findByRole("menu")).toBeInTheDocument();
    expect(
      screen.getByRole("menuitemradio", { name: "Light" }),
    ).toHaveAttribute("aria-checked", "false");
    expect(
      screen.getByRole("menuitemradio", { name: "Dark" }),
    ).toHaveAttribute("aria-checked", "false");
    expect(
      screen.getByRole("menuitemradio", { name: "System" }),
    ).toHaveAttribute("aria-checked", "true");
  });

  it("selects and persists light, dark, and system from the menu", async () => {
    mockMatchMedia(false);
    const user = userEvent.setup();
    renderControl();

    await user.click(screen.getByRole("button", { name: "Theme: System" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Dark" }));
    expect(screen.getByRole("button", { name: "Theme: Dark" })).toBeInTheDocument();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(document.documentElement).toHaveClass("dark");

    await user.click(screen.getByRole("button", { name: "Theme: Dark" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Light" }));
    expect(screen.getByRole("button", { name: "Theme: Light" })).toBeInTheDocument();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(document.documentElement).not.toHaveClass("dark");

    await user.click(screen.getByRole("button", { name: "Theme: Light" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "System" }));
    expect(screen.getByRole("button", { name: "Theme: System" })).toBeInTheDocument();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("system");
  });
});
