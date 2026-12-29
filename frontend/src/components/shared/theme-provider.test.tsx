import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { THEME_STORAGE_KEY } from "@/lib/theme";
import { mockMatchMedia } from "@/test/match-media";
import { useTheme } from "./theme-context";
import { ThemeProvider } from "./theme-provider";

function ThemeProbe() {
  const { preference, resolvedTheme, setPreference } = useTheme();
  return (
    <div>
      <output data-testid="preference">{preference}</output>
      <output data-testid="resolved-theme">{resolvedTheme}</output>
      <button type="button" onClick={() => setPreference("light")}>
        Use light
      </button>
      <button type="button" onClick={() => setPreference("dark")}>
        Use dark
      </button>
      <button type="button" onClick={() => setPreference("system")}>
        Use system
      </button>
    </div>
  );
}

function renderProvider() {
  return render(
    <ThemeProvider>
      <ThemeProbe />
    </ThemeProvider>,
  );
}

describe("ThemeProvider", () => {
  it.each([
    [false, "light"],
    [true, "dark"],
  ] as const)(
    "defaults to system and resolves OS dark=%s to %s",
    (systemDark, expected) => {
      mockMatchMedia(false, systemDark ? "dark" : "light");
      renderProvider();

      expect(screen.getByTestId("preference")).toHaveTextContent("system");
      expect(screen.getByTestId("resolved-theme")).toHaveTextContent(expected);
    },
  );

  it.each([
    ["light", "light", "light"],
    ["dark", "light", "dark"],
    ["system", "light", "light"],
    ["system", "dark", "dark"],
  ] as const)(
    "restores stored %s with OS %s as %s",
    (stored, os, expected) => {
      window.localStorage.setItem(THEME_STORAGE_KEY, stored);
      mockMatchMedia(false, os);
      renderProvider();

      expect(screen.getByTestId("preference")).toHaveTextContent(stored);
      expect(screen.getByTestId("resolved-theme")).toHaveTextContent(expected);
    },
  );

  it("treats an invalid stored value as system", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "sepia");
    mockMatchMedia(false, "dark");
    renderProvider();

    expect(screen.getByTestId("preference")).toHaveTextContent("system");
    expect(screen.getByTestId("resolved-theme")).toHaveTextContent("dark");
  });

  it.each(["light", "dark"] as const)(
    "keeps explicit %s unchanged when the OS changes",
    (preference) => {
      const media = mockMatchMedia(false, "dark");
      window.localStorage.setItem(THEME_STORAGE_KEY, preference);
      renderProvider();

      expect(screen.getByTestId("resolved-theme")).toHaveTextContent(
        preference,
      );
      act(() => media.setDark(false));
      expect(screen.getByTestId("resolved-theme")).toHaveTextContent(
        preference,
      );
      act(() => media.setDark(true));
      expect(screen.getByTestId("resolved-theme")).toHaveTextContent(
        preference,
      );
    },
  );

  it("follows live OS changes only while system is selected", () => {
    const media = mockMatchMedia(false, "light");
    window.localStorage.setItem(THEME_STORAGE_KEY, "system");
    renderProvider();

    expect(screen.getByTestId("resolved-theme")).toHaveTextContent("light");
    act(() => media.setDark(true));
    expect(screen.getByTestId("resolved-theme")).toHaveTextContent("dark");
    expect(document.documentElement).toHaveClass("dark");

    act(() => media.setDark(false));
    expect(screen.getByTestId("resolved-theme")).toHaveTextContent("light");
    expect(document.documentElement).not.toHaveClass("dark");
  });

  it("persists a selection across remounts", () => {
    mockMatchMedia(false);
    const first = renderProvider();
    fireEvent.click(screen.getByRole("button", { name: "Use dark" }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    first.unmount();
    renderProvider();
    expect(screen.getByTestId("preference")).toHaveTextContent("dark");
    expect(screen.getByTestId("resolved-theme")).toHaveTextContent("dark");
  });

  it("uses the system fallback when storage cannot be read", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage unavailable", "SecurityError");
    });
    mockMatchMedia(false, "dark");
    renderProvider();

    expect(screen.getByTestId("preference")).toHaveTextContent("system");
    expect(screen.getByTestId("resolved-theme")).toHaveTextContent("dark");
  });

  it("keeps the in-memory selection when storage cannot be written", () => {
    mockMatchMedia(false);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage unavailable", "QuotaExceededError");
    });
    renderProvider();

    fireEvent.click(screen.getByRole("button", { name: "Use dark" }));
    expect(screen.getByTestId("preference")).toHaveTextContent("dark");
    expect(screen.getByTestId("resolved-theme")).toHaveTextContent("dark");
  });
});
