import { describe, expect, it, vi } from "vitest";
import {
  currentLocalDate,
  formatCompactIDR,
  formatCurrency,
  formatDate,
  formatDateOnly,
  formatIDR,
  formatTime,
  getCalendarMonthRange,
  toLocalDateTime,
  toPostedAtIso,
} from "./format";

const normalizeWhitespace = (value: string) =>
  value.replace(/\s+/g, " ").trim();

describe("format helpers", () => {
  it("formats IDR with Indonesian grouping", () => {
    expect(normalizeWhitespace(formatIDR(12500000))).toBe("Rp 12.500.000");
  });

  it("formats compact IDR axis values with normalized spaces", () => {
    expect(formatCompactIDR(2_000_000)).toBe("Rp 2 jt");
    expect(formatCompactIDR(2_150_000)).toBe("Rp 2,2 jt");
    expect(formatCompactIDR(150_000)).toBe("Rp 150 rb");
    expect(formatCompactIDR(12_500_000)).toBe("Rp 12,5 jt");
  });

  it("formats non-IDR currencies with narrow symbols and normalized spaces", () => {
    expect(formatCurrency(300000, "SGD")).toBe("$300.000");
    expect(formatCurrency(12, "EUR")).toBe("€12");
  });

  it("formats instants in the user's IANA timezone", () => {
    expect(formatDate("2026-12-27T02:30:00Z", "Asia/Jakarta")).toBe(
      "27 Dec 2026",
    );
    expect(formatTime("2026-12-27T02:30:00Z", "Asia/Jakarta")).toBe("09:30");
  });

  it("keeps a calendar date on its intended UTC day", () => {
    expect(formatDateOnly("2026-12-01")).toBe("01 Dec 2026");
  });

  it("converts ISO instants to local form values", () => {
    expect(toLocalDateTime("2026-12-27T02:30:00Z", "Asia/Jakarta")).toBe(
      "2026-12-27T09:30",
    );
    expect(toLocalDateTime("2026-12-27T02:30:00Z", "America/New_York")).toBe(
      "2026-12-26T21:30",
    );
  });

  it("gets the current calendar date in the user's timezone", () => {
    const now = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse("2026-11-30T17:30:00Z"));
    try {
      expect(currentLocalDate("Asia/Jakarta")).toBe("2026-12-01");
      expect(currentLocalDate("America/New_York")).toBe("2026-11-30");
    } finally {
      now.mockRestore();
    }
  });

  it("gets inclusive calendar month ranges in the user's timezone", () => {
    const now = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse("2026-03-01T00:30:00Z"));
    try {
      expect(getCalendarMonthRange("Asia/Jakarta", 0)).toEqual({
        from: "2026-03-01",
        to: "2026-03-31",
      });
      expect(getCalendarMonthRange("Asia/Jakarta", -1)).toEqual({
        from: "2026-02-01",
        to: "2026-02-28",
      });
      expect(getCalendarMonthRange("Asia/Jakarta", -2, 0)).toEqual({
        from: "2026-01-01",
        to: "2026-03-31",
      });
      expect(getCalendarMonthRange("America/New_York", 0)).toEqual({
        from: "2026-02-01",
        to: "2026-02-28",
      });
    } finally {
      now.mockRestore();
    }
  });

  it("rolls calendar month offsets across years", () => {
    const now = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse("2026-01-15T12:00:00Z"));
    try {
      expect(getCalendarMonthRange("Asia/Jakarta", -1)).toEqual({
        from: "2025-12-01",
        to: "2025-12-31",
      });
    } finally {
      now.mockRestore();
    }
  });

  it("converts local form values using the saved timezone", () => {
    expect(toPostedAtIso("2026-12-27T09:30", "Asia/Jakarta")).toBe(
      "2026-12-27T02:30:00Z",
    );
    expect(toPostedAtIso("2026-12-27T09:30", "America/New_York")).toBe(
      "2026-12-27T14:30:00Z",
    );
  });
});
