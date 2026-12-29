import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { THEME_STORAGE_KEY } from "@/lib/theme";
import { mockMatchMedia } from "./match-media";

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

Object.defineProperty(Element.prototype, "scrollIntoView", {
  configurable: true,
  writable: true,
  value: vi.fn(),
});
Object.defineProperty(Element.prototype, "hasPointerCapture", {
  configurable: true,
  writable: true,
  value: () => false,
});
Object.defineProperty(Element.prototype, "setPointerCapture", {
  configurable: true,
  writable: true,
  value: vi.fn(),
});
Object.defineProperty(Element.prototype, "releasePointerCapture", {
  configurable: true,
  writable: true,
  value: vi.fn(),
});

function resetTheme(): void {
  try {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
  } catch {
    // Storage may be unavailable; still reset the document theme.
  }
  document.documentElement.classList.remove("dark");
  document.documentElement.style.colorScheme = "";
}

beforeEach(() => {
  resetTheme();
  mockMatchMedia(false);
  vi.stubGlobal("ResizeObserver", ResizeObserverMock);
  vi.stubGlobal("scrollTo", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetTheme();
});
