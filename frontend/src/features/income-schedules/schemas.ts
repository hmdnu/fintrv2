import { z } from "zod";
import type {
  CreateIncomeScheduleInput,
  IncomeSchedule,
  UpdateIncomeScheduleInput,
} from "./api";

const AMOUNT_ERROR = "Enter a positive whole IDR amount";
const DAY_ERROR = "Day must be between 1 and 31";
const TIME_ERROR = "Choose a valid time (HH:mm)";

function isValidAmount(value: string): boolean {
  if (!/^\d+$/.test(value)) return false;
  const amount = Number(value);
  return Number.isSafeInteger(amount) && amount > 0;
}

export const incomeScheduleFormSchema = z.object({
  description: z
    .string()
    .trim()
    .min(1, "Enter a description")
    .max(500, "Description must be 500 characters or fewer"),
  amount: z.string().refine(isValidAmount, AMOUNT_ERROR),
  categoryId: z.string().nullable(),
  dayOfMonth: z
    .number({ error: DAY_ERROR })
    .int(DAY_ERROR)
    .min(1, DAY_ERROR)
    .max(31, DAY_ERROR),
  timeOfDay: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, TIME_ERROR),
});

export type IncomeScheduleFormValues = z.infer<
  typeof incomeScheduleFormSchema
>;

export function getIncomeScheduleFormDefaults(
  schedule?: IncomeSchedule | null,
): IncomeScheduleFormValues {
  if (schedule) {
    return {
      description: schedule.description,
      amount: String(schedule.amount),
      categoryId: schedule.categoryId,
      dayOfMonth: schedule.dayOfMonth,
      timeOfDay: schedule.timeOfDay,
    };
  }

  return {
    description: "",
    amount: "",
    categoryId: null,
    dayOfMonth: 1,
    timeOfDay: "09:00",
  };
}

function toScheduleFields(values: IncomeScheduleFormValues) {
  const parsed = incomeScheduleFormSchema.parse(values);
  return {
    description: parsed.description,
    amount: Number(parsed.amount),
    currency: "IDR" as const,
    categoryId: parsed.categoryId === "" ? null : parsed.categoryId,
    dayOfMonth: parsed.dayOfMonth,
    timeOfDay: parsed.timeOfDay,
  };
}

export function toCreateIncomeScheduleInput(
  values: IncomeScheduleFormValues,
): CreateIncomeScheduleInput {
  return toScheduleFields(values);
}

export function toUpdateIncomeScheduleInput(
  values: IncomeScheduleFormValues,
): UpdateIncomeScheduleInput {
  return toScheduleFields(values);
}
