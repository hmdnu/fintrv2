import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearReturnTo,
  normalizeReturnTo,
  readReturnTo,
  saveReturnTo,
} from "./utils";

beforeEach(() => window.sessionStorage.clear());
afterEach(() => window.sessionStorage.clear());

describe("normalizeReturnTo", () => {
  it.each([
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "/login",
    "/auth/callback",
    null,
    42,
  ])("rejects unsafe or non-internal value %s", (value) => {
    expect(normalizeReturnTo(value)).toBe("/");
  });

  it("preserves internal paths with query and hash", () => {
    expect(normalizeReturnTo("/")).toBe("/");
    expect(normalizeReturnTo("/transactions?month=2026-12#row-2")).toBe(
      "/transactions?month=2026-12#row-2",
    );
  });
});

describe("return path storage", () => {
  it("writes only the normalized fintr.returnTo key and clears it", () => {
    saveReturnTo("/transactions?month=2026-12");

    expect(window.sessionStorage.length).toBe(1);
    expect(window.sessionStorage.key(0)).toBe("fintr.returnTo");
    expect(readReturnTo()).toBe("/transactions?month=2026-12");

    clearReturnTo();
    expect(window.sessionStorage.length).toBe(0);
    expect(readReturnTo()).toBe("/");
  });

  it("normalizes an unsafe stored value when read", () => {
    window.sessionStorage.setItem("fintr.returnTo", "https://evil.example");
    expect(readReturnTo()).toBe("/");
  });
});
