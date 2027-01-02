import { z } from "zod";
import { Temporal } from "../../libs/temporal.lib";
import { cashflowPeriodSchema } from "../cashflow/cashflow.dto";

const reportDateSchema = z.iso.date();

const currencyQuerySchema = z.preprocess(
  (value) => {
    if (value === undefined || value === null) {
      return "IDR";
    }
    return typeof value === "string" ? value.trim().toUpperCase() : value;
  },
  z.string().regex(/^[A-Z]{3}$/),
);

const reportGroupBySchema = z.enum([
  "day",
  "week",
  "month",
  "category",
]);

function validateReportRange(
  value: {
    readonly from?: string;
    readonly to?: string;
    readonly period?: string;
  },
  ctx: z.RefinementCtx,
): void {
  if (
    value.period !== undefined &&
    (value.from !== undefined || value.to !== undefined)
  ) {
    ctx.addIssue({
      code: "custom",
      message: "period cannot be combined with from or to",
      path: ["period"],
    });
    return;
  }
  if (value.from === undefined && value.to !== undefined) {
    ctx.addIssue({
      code: "custom",
      message: "from is required when to is provided",
      path: ["from"],
    });
    return;
  }
  if (value.to === undefined && value.from !== undefined) {
    ctx.addIssue({
      code: "custom",
      message: "to is required when from is provided",
      path: ["to"],
    });
    return;
  }
  if (value.from === undefined || value.to === undefined) {
    return;
  }

  const fromResult = reportDateSchema.safeParse(value.from);
  const toResult = reportDateSchema.safeParse(value.to);
  if (!fromResult.success || !toResult.success) {
    return;
  }
  const fromDate = Temporal.PlainDate.from(fromResult.data);
  const toDate = Temporal.PlainDate.from(toResult.data);
  if (Temporal.PlainDate.compare(fromDate, toDate) > 0) {
    ctx.addIssue({
      code: "custom",
      message: "to must be on or after from",
      path: ["to"],
    });
    return;
  }

  const inclusiveDays = fromDate.until(toDate, { largestUnit: "days" }).days + 1;
  if (inclusiveDays > 366) {
    ctx.addIssue({
      code: "custom",
      message: "Date range must not exceed 366 days",
      path: ["to"],
    });
  }
}

export const reportsQuerySchema = z
  .object({
    groupBy: reportGroupBySchema,
    currency: currencyQuerySchema,
    period: cashflowPeriodSchema.optional(),
    from: reportDateSchema.optional(),
    to: reportDateSchema.optional(),
  })
  .superRefine(validateReportRange);

export type ReportGroupBy = z.infer<typeof reportGroupBySchema>;
export type ReportsQuery = z.infer<typeof reportsQuerySchema>;
