import { queryOptions } from "@tanstack/react-query";
import type { paths } from "@/lib/api-types";
import { apiFetch } from "@/lib/api-client";

type ReportData =
  paths["/reports/spending"]["get"]["responses"][200]["content"]["application/json"]["data"];

export type Report = ReportData["report"];

export type ReportQuery = {
  groupBy: "day" | "week" | "month" | "category";
  period?: "all";
  from?: string;
  to?: string;
};

export const analyticsKeys = {
  income: (timezone: string, query: ReportQuery) =>
    [
      "reports",
      "analytics",
      "income",
      timezone,
      query.groupBy,
      query.period ?? null,
      query.from ?? null,
      query.to ?? null,
    ] as const,
  spending: (timezone: string, query: ReportQuery) =>
    [
      "reports",
      "analytics",
      "spending",
      timezone,
      query.groupBy,
      query.period ?? null,
      query.from ?? null,
      query.to ?? null,
    ] as const,
};

function reportSearch(query: ReportQuery): string {
  const search = new URLSearchParams({
    groupBy: query.groupBy,
    currency: "IDR",
  });
  if (query.period !== undefined) search.set("period", query.period);
  if (query.from !== undefined) search.set("from", query.from);
  if (query.to !== undefined) search.set("to", query.to);
  return search.toString();
}

export async function fetchIncomeReport(
  query: ReportQuery,
): Promise<Report> {
  const data = await apiFetch<{ report: Report }>(
    `/reports/income?${reportSearch(query)}`,
  );
  return data.report;
}

export async function fetchSpendingReport(
  query: ReportQuery,
): Promise<Report> {
  const data = await apiFetch<{ report: Report }>(
    `/reports/spending?${reportSearch(query)}`,
  );
  return data.report;
}

export function incomeReportQueryOptions(
  timezone: string,
  query: ReportQuery,
) {
  return queryOptions({
    queryKey: analyticsKeys.income(timezone, query),
    queryFn: () => fetchIncomeReport(query),
  });
}

export function spendingReportQueryOptions(
  timezone: string,
  query: ReportQuery,
) {
  return queryOptions({
    queryKey: analyticsKeys.spending(timezone, query),
    queryFn: () => fetchSpendingReport(query),
  });
}
