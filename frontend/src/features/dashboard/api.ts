import { queryOptions } from "@tanstack/react-query";
import type { paths } from "@/lib/api-types";
import { apiFetch } from "@/lib/api-client";
import {
  fetchTransactions,
  type Transaction,
} from "@/features/transactions/api";

export type CashflowPeriod = "all" | "today" | "week" | "month";

type CashflowData =
  paths["/cashflow"]["get"]["responses"][200]["content"]["application/json"]["data"];
export type CashflowSummary = CashflowData["summary"];

type SpendingReportData =
  paths["/reports/spending"]["get"]["responses"][200]["content"]["application/json"]["data"];
export type SpendingReport = SpendingReportData["report"];
export type SpendingReportPoint = SpendingReport["points"][number];

export const dashboardKeys = {
  cashflow: (period: CashflowPeriod, timezone: string) =>
    ["cashflow", period, timezone] as const,
  spendingByCategory: (period: CashflowPeriod, timezone: string) =>
    ["reports", "spending", "category", period, timezone] as const,
  recentTransactions: (timezone: string) =>
    ["transactions", "list", "recent", timezone] as const,
};

export async function fetchCashflow(
  period: CashflowPeriod,
): Promise<CashflowSummary> {
  const data = await apiFetch<{ summary: CashflowSummary }>(
    `/cashflow?period=${period}&currency=IDR`,
  );
  return data.summary;
}

export async function fetchSpendingByCategory(
  period: CashflowPeriod,
): Promise<SpendingReport> {
  const data = await apiFetch<{ report: SpendingReport }>(
    `/reports/spending?groupBy=category&currency=IDR&period=${period}`,
  );
  return data.report;
}

export async function fetchRecentTransactions(): Promise<
  readonly Transaction[]
> {
  const { transactions } = await fetchTransactions({ limit: 10, offset: 0 });
  return transactions;
}

export function cashflowQueryOptions(
  period: CashflowPeriod,
  timezone: string,
) {
  return queryOptions({
    queryKey: dashboardKeys.cashflow(period, timezone),
    queryFn: () => fetchCashflow(period),
  });
}

export function spendingByCategoryQueryOptions(
  period: CashflowPeriod,
  timezone: string,
) {
  return queryOptions({
    queryKey: dashboardKeys.spendingByCategory(period, timezone),
    queryFn: () => fetchSpendingByCategory(period),
  });
}

export function recentTransactionsQueryOptions(timezone: string) {
  return queryOptions({
    queryKey: dashboardKeys.recentTransactions(timezone),
    queryFn: fetchRecentTransactions,
  });
}
