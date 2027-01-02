import { z } from "zod";

const currencyQuerySchema = z.preprocess(
  (value) => {
    if (value === undefined || value === null) {
      return "IDR";
    }
    return typeof value === "string" ? value.trim().toUpperCase() : value;
  },
  z.string().regex(/^[A-Z]{3}$/),
);

export const cashflowPeriodSchema = z.enum(["all", "today", "week", "month"]);

export const cashflowSummaryQuerySchema = z.object({
  period: cashflowPeriodSchema,
  currency: currencyQuerySchema,
});
