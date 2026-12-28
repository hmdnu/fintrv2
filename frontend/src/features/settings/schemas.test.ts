import { describe, expect, it } from "vitest";
import {
  starterBalanceFormSchema,
  timezoneFormSchema,
  toStarterBalanceInput,
} from "./schemas";

describe("timezoneFormSchema", () => {
  it("accepts a trimmed IANA timezone", () => {
    expect(
      timezoneFormSchema.parse({ timezone: " Asia/Jakarta " }),
    ).toEqual({ timezone: "Asia/Jakarta" });
  });

  it("rejects blank, overlong, and unknown timezones", () => {
    for (const timezone of ["", "  ", "Mars/Olympus", "x".repeat(101)]) {
      const result = timezoneFormSchema.safeParse({ timezone });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.message).toBe(
          "Choose a valid IANA timezone",
        );
      }
    }
  });
});

describe("starterBalanceFormSchema", () => {
  it("accepts zero, negative, and positive whole amounts", () => {
    expect(
      starterBalanceFormSchema.parse({ starterBalance: "0" }),
    ).toEqual({ starterBalance: "0" });
    expect(
      starterBalanceFormSchema.parse({ starterBalance: "-2500" }),
    ).toEqual({ starterBalance: "-2500" });
    expect(
      starterBalanceFormSchema.parse({ starterBalance: "150000" }),
    ).toEqual({ starterBalance: "150000" });
  });

  it("rejects fractions, text, blanks, and unsafe integers", () => {
    for (const starterBalance of [
      "",
      "1.5",
      "1,000",
      "abc",
      "9007199254740992",
    ]) {
      const result = starterBalanceFormSchema.safeParse({ starterBalance });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.message).toBe(
          "Enter a valid whole IDR amount",
        );
      }
    }
  });

  it("maps the input to a signed integer", () => {
    expect(toStarterBalanceInput({ starterBalance: "-2500" })).toBe(-2500);
  });
});
