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

export const cashflowSummaryQuerySchema = z.object({
  period: z.enum(["today", "week", "month"]),
  currency: currencyQuerySchema,
});

export type CashflowSummaryQuery = z.infer<
  typeof cashflowSummaryQuerySchema
>;
