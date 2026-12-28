import { useQuery } from "@tanstack/react-query";
import { ChartColumn } from "lucide-react";
import { Bar, BarChart, LabelList, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateOnly, formatIDR } from "@/lib/format";
import { spendingByCategoryQueryOptions } from "../api";

const chartConfig = {
  amount: {
    label: "Spending",
    color: "var(--chart-1)",
  },
} satisfies ChartConfig;

function truncateLabel(value: string): string {
  return value.length > 18 ? `${value.slice(0, 17)}…` : value;
}

type SpendingCategoryChartProps = {
  timezone: string;
  onAddTransaction: () => void;
};

export default function SpendingCategoryChart({
  timezone,
  onAddTransaction,
}: SpendingCategoryChartProps) {
  const reportQuery = useQuery(spendingByCategoryQueryOptions(timezone));
  const report = reportQuery.data;
  const points = (report?.points ?? []).filter((point) => point.amount > 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          Spending by category
        </CardTitle>
        <CardDescription>
          {report
            ? `${formatDateOnly(report.from)} – ${formatDateOnly(report.to)}`
            : "Current month"}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {reportQuery.isPending ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-44 w-full" />
          </div>
        ) : reportQuery.isError ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm text-negative">
              Unable to load spending report
            </p>
            <Button
              variant="outline"
              size="sm"
              className="h-11 lg:h-7"
              onClick={() => {
                void reportQuery.refetch();
              }}
            >
              Retry
            </Button>
          </div>
        ) : points.length === 0 || !report ? (
          <div className="flex flex-col items-start gap-2">
            <ChartColumn aria-hidden="true" className="size-5 text-muted-foreground" />
            <p className="text-sm font-medium">No spending this month</p>
            <p className="text-sm text-muted-foreground">
              Spending you record this month shows up here by category.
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
            <ChartContainer
              config={chartConfig}
              className="aspect-auto w-full"
              style={{ height: Math.max(220, points.length * 40 + 32) }}
            >
              <BarChart
                data={points}
                layout="vertical"
                margin={{ top: 4, right: 88, bottom: 4, left: 4 }}
              >
                <XAxis type="number" hide domain={[0, "dataMax"]} />
                <YAxis
                  dataKey="label"
                  type="category"
                  width={132}
                  interval={0}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 12 }}
                  tickFormatter={truncateLabel}
                />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      formatter={(value) => formatIDR(Number(value))}
                    />
                  }
                />
                <Bar
                  dataKey="amount"
                  fill="var(--color-amount)"
                  radius={4}
                  isAnimationActive={false}
                >
                  <LabelList
                    dataKey="amount"
                    position="right"
                    fontSize={12}
                    className="fill-foreground"
                    formatter={(value) => formatIDR(Number(value))}
                  />
                </Bar>
              </BarChart>
            </ChartContainer>
            <table className="sr-only">
              <caption>Spending by category for the current month</caption>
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
        )}
      </CardContent>
    </Card>
  );
}
