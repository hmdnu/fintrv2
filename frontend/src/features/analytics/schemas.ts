import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";

export const MAX_REPORT_RANGE_DAYS = 366;

export type ReportRangeErrors = {
  from?: string;
  to?: string;
};

function isPlainDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  try {
    Temporal.PlainDate.from(value);
    return true;
  } catch {
    return false;
  }
}

export const reportRangeSchema = z
  .object({
    from: z.string(),
    to: z.string(),
  })
  .superRefine((values, context) => {
    const from = values.from.trim();
    const to = values.to.trim();

    if (to !== "" && from === "") {
      context.addIssue({
        code: "custom",
        message: "from is required when to is provided",
        path: ["from"],
      });
      return;
    }

    if (from !== "" && to === "") {
      context.addIssue({
        code: "custom",
        message: "to is required when from is provided",
        path: ["to"],
      });
      return;
    }

    if (from === "" || to === "") return;

    if (!isPlainDate(from)) {
      context.addIssue({
        code: "custom",
        message: "Choose a valid date",
        path: ["from"],
      });
      return;
    }

    if (!isPlainDate(to)) {
      context.addIssue({
        code: "custom",
        message: "Choose a valid date",
        path: ["to"],
      });
      return;
    }

    const start = Temporal.PlainDate.from(from);
    const end = Temporal.PlainDate.from(to);

    if (Temporal.PlainDate.compare(end, start) < 0) {
      context.addIssue({
        code: "custom",
        message: "to must be on or after from",
        path: ["to"],
      });
      return;
    }

    if (start.until(end).days + 1 > MAX_REPORT_RANGE_DAYS) {
      context.addIssue({
        code: "custom",
        message: "Date range must not exceed 366 days",
        path: ["to"],
      });
    }
  });

export type ReportRangeValues = z.infer<typeof reportRangeSchema>;

export function getReportRangeErrors(
  from: string,
  to: string,
): ReportRangeErrors | null {
  const result = reportRangeSchema.safeParse({ from, to });
  if (result.success) return null;

  const errors: ReportRangeErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if (field === "from" || field === "to") {
      if (!errors[field]) errors[field] = issue.message;
    }
  }

  return errors.from || errors.to ? errors : null;
}
