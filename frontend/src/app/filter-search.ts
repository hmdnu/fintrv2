import { Temporal } from "@js-temporal/polyfill";

const CASHFLOW_PERIODS = ["all", "today", "week", "month"] as const;
const RANGE_PRESETS = [
  "this-month",
  "last-month",
  "last-3-months",
  "all",
  "custom",
] as const;
const TREND_GROUPINGS = ["day", "week", "month"] as const;
const TRANSACTION_DATE_ORDERS = ["asc", "desc"] as const;

export type DashboardPeriod = (typeof CASHFLOW_PERIODS)[number];
export type AnalyticsRange = (typeof RANGE_PRESETS)[number];
export type AnalyticsGroupBy = (typeof TREND_GROUPINGS)[number];
export type TransactionDateOrder = (typeof TRANSACTION_DATE_ORDERS)[number];

export interface DashboardSearch {
  period?: DashboardPeriod;
}

export interface TransactionsSearch {
  date?: string;
  order?: TransactionDateOrder;
  search?: string;
}

export interface CategoriesSearch {
  search?: string;
}

export interface AnalyticsSearch {
  range?: AnalyticsRange;
  groupBy?: AnalyticsGroupBy;
  from?: string;
  to?: string;
}

function isOneOf<T extends readonly string[]>(
  value: unknown,
  values: T,
): value is T[number] {
  return typeof value === "string" && values.includes(value);
}

function isDateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  try {
    Temporal.PlainDate.from(value);
    return true;
  } catch {
    return false;
  }
}

function optionalSearch(value: unknown): string | undefined {
  return typeof value === "string" ? value.slice(0, 100) : undefined;
}

export function validateDashboardSearch(
  search: Record<string, unknown>,
): DashboardSearch {
  return {
    period: isOneOf(search.period, CASHFLOW_PERIODS)
      ? (search.period as DashboardPeriod)
      : undefined,
  };
}

export function validateTransactionsSearch(
  search: Record<string, unknown>,
): TransactionsSearch {
  return {
    date:
      search.date === "" || isDateOnly(search.date)
        ? (search.date as string)
        : undefined,
    order: isOneOf(search.order, TRANSACTION_DATE_ORDERS)
      ? (search.order as TransactionDateOrder)
      : undefined,
    search: optionalSearch(search.search),
  };
}

export function validateCategoriesSearch(
  search: Record<string, unknown>,
): CategoriesSearch {
  return { search: optionalSearch(search.search) };
}

export function validateAnalyticsSearch(
  search: Record<string, unknown>,
): AnalyticsSearch {
  return {
    range: isOneOf(search.range, RANGE_PRESETS)
      ? (search.range as AnalyticsRange)
      : undefined,
    groupBy: isOneOf(search.groupBy, TREND_GROUPINGS)
      ? (search.groupBy as AnalyticsGroupBy)
      : undefined,
    from: isDateOnly(search.from) ? search.from : undefined,
    to: isDateOnly(search.to) ? search.to : undefined,
  };
}
