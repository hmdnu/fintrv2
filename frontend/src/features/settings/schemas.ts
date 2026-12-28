import { z } from "zod";

const TIMEZONE_ERROR = "Choose a valid IANA timezone";
const STARTER_BALANCE_ERROR = "Enter a valid whole IDR amount";

function isValidIanaTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(0);
    return true;
  } catch {
    return false;
  }
}

function isValidStarterBalance(value: string): boolean {
  if (!/^-?\d+$/.test(value)) return false;
  return Number.isSafeInteger(Number(value));
}

export const timezoneFormSchema = z.object({
  timezone: z
    .string()
    .trim()
    .min(1, TIMEZONE_ERROR)
    .max(100, TIMEZONE_ERROR)
    .refine(isValidIanaTimeZone, TIMEZONE_ERROR),
});

export type TimezoneFormValues = z.infer<typeof timezoneFormSchema>;

export const starterBalanceFormSchema = z.object({
  starterBalance: z.string().trim().refine(isValidStarterBalance, STARTER_BALANCE_ERROR),
});

export type StarterBalanceFormValues = z.infer<
  typeof starterBalanceFormSchema
>;

export function toStarterBalanceInput(values: StarterBalanceFormValues): number {
  return Number(starterBalanceFormSchema.parse(values).starterBalance);
}
