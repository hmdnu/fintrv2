import type { CashflowPeriod } from "./api";

export const PERIODS: { readonly value: CashflowPeriod; readonly label: string }[] = [
  { value: "all", label: "All" },
  { value: "today", label: "Today" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
];

export const PERIOD_DESCRIPTIONS: Record<CashflowPeriod, string> = {
  all: "All through now",
  today: "Today",
  week: "This week",
  month: "This month",
};

export const PERIOD_EMPTY_COPY: Record<
  CashflowPeriod,
  { readonly title: string; readonly description: string }
> = {
  all: {
    title: "No spending in this period",
    description: "Spending you record shows up here by category.",
  },
  today: {
    title: "No spending today",
    description: "Spending you record today shows up here by category.",
  },
  week: {
    title: "No spending this week",
    description: "Spending you record this week shows up here by category.",
  },
  month: {
    title: "No spending in the current month",
    description: "Spending you record this month shows up here by category.",
  },
};

export function isCashflowPeriod(value: string): value is CashflowPeriod {
  return PERIODS.some((option) => option.value === value);
}
