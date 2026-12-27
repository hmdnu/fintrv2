import { z } from "zod";

const amountSchema = z.int().positive();
const currencySchema = z.string().trim().regex(/^[A-Z]{3}$/);
const descriptionSchema = z.string().trim().min(1).max(500);
const dayOfMonthSchema = z.int().min(1).max(31);
const timeOfDaySchema = z
  .string()
  .trim()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Time must use HH:mm format");
const categoryIdSchema = z.string().min(1).max(128).nullable();

export const incomeScheduleParamsSchema = z.object({
  id: z.string().min(1),
});

export const createIncomeScheduleSchema = z.object({
  categoryId: categoryIdSchema.optional(),
  amount: amountSchema,
  currency: currencySchema.default("IDR"),
  description: descriptionSchema,
  dayOfMonth: dayOfMonthSchema,
  timeOfDay: timeOfDaySchema,
});

export const updateIncomeScheduleSchema = z
  .object({
    categoryId: categoryIdSchema.optional(),
    amount: amountSchema.optional(),
    currency: currencySchema.optional(),
    description: descriptionSchema.optional(),
    dayOfMonth: dayOfMonthSchema.optional(),
    timeOfDay: timeOfDaySchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required",
  });

export type CreateIncomeScheduleInput = z.infer<
  typeof createIncomeScheduleSchema
>;
export type UpdateIncomeScheduleInput = z.infer<
  typeof updateIncomeScheduleSchema
>;
