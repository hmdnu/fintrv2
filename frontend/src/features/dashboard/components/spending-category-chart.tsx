import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChartColumn } from "lucide-react";
import { WidgetError } from "@/components/shared/widget-error";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CategoryChart } from "@/components/shared/category-chart";
import { ChartTypeSelect } from "@/components/shared/chart-type-select";
import {
  CATEGORY_CHART_TYPE_OPTIONS,
  type CategoryChartType,
} from "@/components/shared/chart-type-options";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateOnly } from "@/lib/format";
import { spendingByCategoryQueryOptions, type CashflowPeriod } from "../api";
import { PERIOD_DESCRIPTIONS, PERIOD_EMPTY_COPY } from "../period";

type SpendingCategoryChartProps = {
  timezone: string;
  period: CashflowPeriod;
  onAddTransaction: () => void;
};

export default function SpendingCategoryChart({
  timezone,
  period,
  onAddTransaction,
}: SpendingCategoryChartProps) {
  const [chartType, setChartType] = useState<CategoryChartType>("bar");
  const reportQuery = useQuery(spendingByCategoryQueryOptions(period, timezone));
  const report = reportQuery.data;
  const points = (report?.points ?? []).filter((point) => point.amount > 0);
  const periodDescription = PERIOD_DESCRIPTIONS[period];
  const emptyCopy = PERIOD_EMPTY_COPY[period];
  const rangeDescription = report
    ? `${formatDateOnly(report.from)} – ${formatDateOnly(report.to)}`
    : null;
  const captionScope =
    period === "all" ? "all time through now" : periodDescription.toLowerCase();

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <CardTitle role="heading" aria-level={2}>
              Spending by category
            </CardTitle>
            <CardDescription>
              {periodDescription}
              {rangeDescription ? ` · ${rangeDescription}` : ""}
            </CardDescription>
          </div>
          {report && points.length > 0 ? (
            <ChartTypeSelect
              title="Spending by category"
              value={chartType}
              options={CATEGORY_CHART_TYPE_OPTIONS}
              onValueChange={(value) => {
                if (value === "bar" || value === "pie" || value === "donut") {
                  setChartType(value);
                }
              }}
            />
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        {reportQuery.isPending ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-44 w-full" />
          </div>
        ) : reportQuery.isError ? (
          <WidgetError
            message="Unable to load spending report"
            onRetry={() => {
              void reportQuery.refetch();
            }}
          />
        ) : points.length === 0 || !report ? (
          <div className="flex flex-col items-start gap-2">
            <ChartColumn aria-hidden="true" className="size-5 text-muted-foreground" />
            <p className="text-sm font-medium">{emptyCopy.title}</p>
            <p className="text-sm text-muted-foreground">
              {emptyCopy.description}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="h-11 lg:h-7"
              onClick={onAddTransaction}
            >
              Add transaction
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Total{" "}
              <span className="font-medium text-foreground tabular-nums">
                {report.totalFormatted}
              </span>
            </p>
            <CategoryChart
              title="Spending by category"
              label="Spending"
              color="var(--negative)"
              points={points}
              chartType={chartType}
            />
            <div className="sr-only">
              <table>
                <caption>
                  {`Spending by category for ${captionScope}${rangeDescription ? `, ${rangeDescription}` : ""}`}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    <th scope="col">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {points.map((point) => (
                    <tr key={point.key}>
                      <th scope="row">{point.label}</th>
                      <td>{point.amountFormatted}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
