import { z } from "zod";
import { Temporal } from "./temporal.lib";

export function canonicalizeTimezone(value: string): string {
  const candidate = value.trim();
  if (!candidate) {
    throw new RangeError("Invalid IANA timezone");
  }

  const timeZone = new Temporal.ZonedDateTime(0n, candidate).timeZoneId;
  if (timeZone.startsWith("+") || timeZone.startsWith("-")) {
    throw new RangeError("Invalid IANA timezone");
  }
  return timeZone;
}

export const timezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .transform((value, ctx) => {
    try {
      return canonicalizeTimezone(value);
    } catch {
      ctx.addIssue({ code: "custom", message: "Invalid IANA timezone" });
      return z.NEVER;
    }
  });
