import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { THEME_STORAGE_KEY } from "@/lib/theme";
import { mockMatchMedia } from "@/test/match-media";
import { AppToaster } from "./app-toaster";
import { ThemeProvider } from "./theme-provider";

vi.mock("sonner", () => ({
  Toaster: ({ theme }: { theme: string }) => (
    <div data-testid="toaster" data-theme={theme} />
  ),
}));

describe("AppToaster", () => {
  it.each([
    ["dark", "light", "dark"],
    ["light", "dark", "light"],
    ["system", "dark", "dark"],
    ["system", "light", "light"],
  ] as const)(
    "passes stored %s with OS %s to Sonner as %s",
    (stored, os, expected) => {
      window.localStorage.setItem(THEME_STORAGE_KEY, stored);
      mockMatchMedia(false, os);
      render(
        <ThemeProvider>
          <AppToaster />
        </ThemeProvider>,
      );

      expect(screen.getByTestId("toaster")).toHaveAttribute(
        "data-theme",
        expected,
      );
    },
  );
});
