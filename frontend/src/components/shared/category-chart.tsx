import {
  Bar,
  BarChart,
  Cell,
  LabelList,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { formatIDR } from "@/lib/format";
import type { CategoryChartType } from "./chart-type-options";

export type CategoryChartPoint = {
  readonly key: string;
  readonly label: string;
  readonly amount: number;
  readonly amountFormatted?: string;
};

type CategoryChartProps = {
  title: string;
  label: string;
  color: string;
  points: readonly CategoryChartPoint[];
  chartType: CategoryChartType;
};

const CHART_COLOR_COUNT = 6;

function chartColor(index: number): string {
  return `var(--chart-${(index % CHART_COLOR_COUNT) + 1})`;
}

function truncateLabel(value: string): string {
  return value.length > 18 ? `${value.slice(0, 17)}…` : value;
}

const VALUE_LABEL_CHAR_WIDTH = 7.5;
const VALUE_LABEL_PADDING = 12;
const MIN_VALUE_MARGIN = 88;
const MAX_VALUE_MARGIN = 132;

function valueMargin(points: readonly CategoryChartPoint[]): number {
  let longest = 0;
  for (const point of points) {
    const value = point.amountFormatted ?? formatIDR(point.amount);
    if (value.length > longest) longest = value.length;
  }
  return Math.min(
    MAX_VALUE_MARGIN,
    Math.max(
      MIN_VALUE_MARGIN,
      Math.ceil(longest * VALUE_LABEL_CHAR_WIDTH) + VALUE_LABEL_PADDING,
    ),
  );
}

export function CategoryChart({
  title,
  label,
  color,
  points,
  chartType,
}: CategoryChartProps) {
  const chartConfig = {
    amount: {
      label,
      color,
    },
  } satisfies ChartConfig;

  if (chartType === "bar") {
    return (
      <ChartContainer
        config={chartConfig}
        role="img"
        aria-label={`${title} chart`}
        data-chart-type="bar"
        className="aspect-auto w-full"
        style={{ height: Math.max(220, points.length * 40 + 32) }}
      >
        <BarChart
          data={points}
          layout="vertical"
          margin={{ top: 4, right: valueMargin(points), bottom: 4, left: 4 }}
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
    );
  }

  const piePoints = points.filter((point) => point.amount > 0);
  if (piePoints.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No activity in this range.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <ChartContainer
        config={chartConfig}
        role="img"
        aria-label={`${title} chart`}
        data-chart-type={chartType}
        className="aspect-auto h-72 w-full"
      >
        <PieChart>
          <Pie
            data={piePoints}
            dataKey="amount"
            nameKey="label"
            cx="50%"
            cy="50%"
            innerRadius={chartType === "donut" ? "55%" : 0}
            outerRadius="75%"
            paddingAngle={2}
            isAnimationActive={false}
          >
            {piePoints.map((point, index) => (
              <Cell key={point.key} fill={chartColor(index)} />
            ))}
          </Pie>
          <ChartTooltip
            content={
              <ChartTooltipContent
                formatter={(value, name) =>
                  `${String(name ?? label)}: ${formatIDR(Number(value))}`
                }
              />
            }
          />
        </PieChart>
      </ChartContainer>
      <ul
        aria-label={`${title} legend`}
        className="grid gap-2 text-xs sm:grid-cols-2"
      >
        {piePoints.map((point, index) => (
          <li key={point.key} className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className="size-2.5 shrink-0 rounded-sm"
              style={{ backgroundColor: chartColor(index) }}
            />
            <span className="min-w-0 flex-1 truncate" title={point.label}>
              {point.label}
            </span>
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {point.amountFormatted ?? formatIDR(point.amount)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
