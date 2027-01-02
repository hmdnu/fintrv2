import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  XAxis,
  YAxis,
} from "recharts";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { CategoryChart } from "@/components/shared/category-chart";
import { ChartTypeSelect } from "@/components/shared/chart-type-select";
import {
  CATEGORY_CHART_TYPE_OPTIONS,
  TREND_CHART_TYPE_OPTIONS,
  type CategoryChartType,
  type ChartType,
  type TrendChartType,
} from "@/components/shared/chart-type-options";
import { formatCompactIDR, formatDateOnly, formatIDR } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Report } from "../api";

type ChartView = "chart" | "table";

type ReportChartProps = {
  title: string;
  kind: "income" | "spending";
  variant: "trend" | "category";
  report: Report;
};

function ReportTable({ title, report }: { title: string; report: Report }) {
  const isCategory = report.groupBy === "category";
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">
          {`${title}, ${formatDateOnly(report.from)} to ${formatDateOnly(report.to)}`}
        </caption>
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th scope="col" className="py-2 pr-3 font-medium">
              {isCategory ? "Category" : "Period"}
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {report.points.map((point) => (
            <tr key={point.key} className="border-b last:border-0">
              <th scope="row" className="py-2 pr-3 text-left font-normal">
                {point.label}
              </th>
              <td className="py-2 text-right tabular-nums">
                {formatIDR(point.amount)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="py-2 pr-3 text-left font-medium">
              Total
            </th>
            <td className="py-2 text-right font-medium tabular-nums">
              {formatIDR(report.total)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export default function ReportChart({
  title,
  kind,
  variant,
  report,
}: ReportChartProps) {
  const [view, setView] = useState<ChartView>("chart");
  const [trendChartType, setTrendChartType] = useState<TrendChartType>("line");
  const [categoryChartType, setCategoryChartType] =
    useState<CategoryChartType>("bar");
  const label = kind === "income" ? "Income" : "Spending";
  const chartType = variant === "trend" ? trendChartType : categoryChartType;
  const chartTypeOptions =
    variant === "trend"
      ? TREND_CHART_TYPE_OPTIONS
      : CATEGORY_CHART_TYPE_OPTIONS;
  const singlePoint = report.points.length === 1 ? report.points[0] : undefined;

  const chartConfig = {
    amount: {
      label,
      color: kind === "income" ? "var(--income)" : "var(--negative)",
    },
  } satisfies ChartConfig;

  const period = `${formatDateOnly(report.from)} – ${formatDateOnly(report.to)}`;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <CardTitle role="heading" aria-level={2}>
              {title}
            </CardTitle>
            <CardDescription>{period}</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ChartTypeSelect
              title={title}
              value={chartType}
              options={chartTypeOptions}
              onValueChange={(value: ChartType) => {
                if (variant === "trend") {
                  if (value === "line" || value === "bar") {
                    setTrendChartType(value);
                  }
                  return;
                }
                if (value === "bar" || value === "pie" || value === "donut") {
                  setCategoryChartType(value);
                }
              }}
            />
            <ToggleGroup
              type="single"
              size="sm"
              value={view}
              aria-label={`${title} view`}
              onValueChange={(value) => {
                if (value === "chart" || value === "table") setView(value);
              }}
            >
              <ToggleGroupItem value="chart">Chart</ToggleGroupItem>
              <ToggleGroupItem value="table">Table</ToggleGroupItem>
            </ToggleGroup>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {report.total === 0 || report.points.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No activity in this range.
          </p>
        ) : view === "table" ? (
          <ReportTable title={title} report={report} />
        ) : variant === "trend" && singlePoint && trendChartType === "line" ? (
          <dl className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <dt className="text-sm text-muted-foreground">{singlePoint.label}</dt>
            <dd
              className={cn(
                "text-lg font-semibold tabular-nums",
                kind === "income" ? "text-income" : "text-negative",
              )}
            >
              {formatIDR(singlePoint.amount)}
            </dd>
          </dl>
        ) : variant === "category" ? (
          <CategoryChart
            title={title}
            label={label}
            color={kind === "income" ? "var(--income)" : "var(--negative)"}
            points={report.points}
            chartType={categoryChartType}
          />
        ) : trendChartType === "bar" ? (
          <ChartContainer
            config={chartConfig}
            role="img"
            aria-label={`${title} chart`}
            data-chart-type="bar"
            className="aspect-auto h-64 w-full"
          >
            <BarChart
              data={report.points}
              margin={{ top: 8, right: 16, bottom: 4, left: 4 }}
            >
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 12 }}
                tickFormatter={(value: string) =>
                  value.length > 18 ? `${value.slice(0, 17)}…` : value
                }
              />
              <YAxis
                width={96}
                domain={[0, "dataMax"]}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 12 }}
                tickFormatter={(value: number) => formatCompactIDR(value)}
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
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ChartContainer>
        ) : (
          <ChartContainer
            config={chartConfig}
            role="img"
            aria-label={`${title} chart`}
            data-chart-type="line"
            className="aspect-auto h-64 w-full"
          >
            <LineChart
              data={report.points}
              margin={{ top: 8, right: 16, bottom: 4, left: 4 }}
            >
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 12 }}
                tickFormatter={(value: string) =>
                  value.length > 18 ? `${value.slice(0, 17)}…` : value
                }
              />
              <YAxis
                width={96}
                domain={[0, "dataMax"]}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 12 }}
                tickFormatter={(value: number) => formatCompactIDR(value)}
              />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    formatter={(value) => formatIDR(Number(value))}
                  />
                }
              />
              <Line
                dataKey="amount"
                type="monotone"
                stroke="var(--color-amount)"
                strokeWidth={2}
                dot={{ r: 3 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
