import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { ChartPie } from "lucide-react";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { RoutePending } from "@/app/route-state";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { currentUserQueryOptions } from "@/features/auth/api";
import {
  formatDateOnly,
  formatIDR,
  getCalendarMonthRange,
} from "@/lib/format";
import {
  incomeReportQueryOptions,
  spendingReportQueryOptions,
  type Report,
  type ReportQuery,
} from "../api";
import { getReportRangeErrors } from "../schemas";

const ReportChart = lazy(() => import("./report-chart"));

const TREND_GROUPINGS = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
] as const;

type TrendGrouping = (typeof TREND_GROUPINGS)[number]["value"];

function isTrendGrouping(value: string): value is TrendGrouping {
  return TREND_GROUPINGS.some((grouping) => grouping.value === value);
}

const RANGE_PRESETS = [
  { value: "this-month", label: "This month" },
  { value: "last-month", label: "Last month" },
  { value: "last-3-months", label: "Last 3 months" },
  { value: "custom", label: "Custom range" },
] as const;

type RangePreset = (typeof RANGE_PRESETS)[number]["value"];

function isRangePreset(value: string): value is RangePreset {
  return RANGE_PRESETS.some((preset) => preset.value === value);
}

function WidgetSkeleton({ title }: { title: string }) {
  return (
    <Card aria-busy="true">
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-44 w-full" />
      </CardContent>
    </Card>
  );
}

function SummaryCard({
  title,
  query,
  errorCopy,
}: {
  title: string;
  query: UseQueryResult<Report>;
  errorCopy: string;
}) {
  const report = query.data;

  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {title}
        </CardTitle>
        <CardDescription>
          {report
            ? `${formatDateOnly(report.from)} – ${formatDateOnly(report.to)}`
            : `Total ${title.toLowerCase()} for the selected range`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {query.isPending ? (
          <div className="space-y-2" aria-busy="true">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-4 w-24" />
          </div>
        ) : query.isError ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm text-negative">{errorCopy}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-11 lg:h-7"
              onClick={() => {
                void query.refetch();
              }}
            >
              Retry
            </Button>
          </div>
        ) : report ? (
          <p className="text-2xl font-semibold tabular-nums">
            {formatIDR(report.total)}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ReportWidget({
  title,
  kind,
  variant,
  query,
  errorCopy,
  emptyCopy,
}: {
  title: string;
  kind: "income" | "spending";
  variant: "trend" | "category";
  query: UseQueryResult<Report>;
  errorCopy: string;
  emptyCopy: string;
}) {
  if (query.isPending) return <WidgetSkeleton title={title} />;

  if (query.isError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle role="heading" aria-level={2}>
            {title}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-start gap-2">
          <p className="text-sm text-negative">{errorCopy}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11 lg:h-7"
            onClick={() => {
              void query.refetch();
            }}
          >
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!query.data) return null;

  if (query.data.total === 0 || query.data.points.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle role="heading" aria-level={2}>
            {title}
          </CardTitle>
          <CardDescription>
            {formatDateOnly(query.data.from)} –{" "}
            {formatDateOnly(query.data.to)}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col items-start gap-2">
            <ChartPie
              aria-hidden="true"
              className="size-5 text-muted-foreground"
            />
            <p className="text-sm text-muted-foreground">{emptyCopy}</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Suspense fallback={<WidgetSkeleton title={title} />}>
      <ReportChart
        title={title}
        kind={kind}
        variant={variant}
        report={query.data}
      />
    </Suspense>
  );
}

export default function AnalyticsPage() {
  const { data: user } = useQuery(currentUserQueryOptions());
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [groupBy, setGroupBy] = useState<TrendGrouping>("month");
  const [rangePreset, setRangePreset] = useState<RangePreset>("this-month");
  const initialized = useRef(false);

  useEffect(() => {
    if (!user || initialized.current) return;
    const range = getCalendarMonthRange(user.timezone, 0);
    setFrom(range.from);
    setTo(range.to);
    initialized.current = true;
  }, [user]);

  const timezone = user?.timezone ?? "UTC";

  function selectRangePreset(value: string) {
    if (!isRangePreset(value)) return;
    setRangePreset(value);
    if (value === "custom") return;

    let range: { from: string; to: string };
    if (value === "last-month") {
      range = getCalendarMonthRange(timezone, -1);
    } else if (value === "last-3-months") {
      range = getCalendarMonthRange(timezone, -2, 0);
    } else {
      range = getCalendarMonthRange(timezone, 0);
    }
    setFrom(range.from);
    setTo(range.to);
  }

  const rangeErrors = getReportRangeErrors(from, to);
  const isRangeValid =
    Boolean(user) && from !== "" && to !== "" && rangeErrors === null;

  const trendQuery: ReportQuery = {
    groupBy,
    ...(from !== "" ? { from } : {}),
    ...(to !== "" ? { to } : {}),
  };
  const categoryQuery: ReportQuery = {
    groupBy: "category",
    ...(from !== "" ? { from } : {}),
    ...(to !== "" ? { to } : {}),
  };

  const incomeQuery = useQuery({
    ...incomeReportQueryOptions(timezone, trendQuery),
    enabled: isRangeValid,
  });
  const spendingQuery = useQuery({
    ...spendingReportQueryOptions(timezone, trendQuery),
    enabled: isRangeValid,
  });
  const categoryReportQuery = useQuery({
    ...spendingReportQueryOptions(timezone, categoryQuery),
    enabled: isRangeValid,
  });

  if (!user) return <RoutePending />;

  const rangeLabel =
    RANGE_PRESETS.find((preset) => preset.value === rangePreset)?.label ??
    "This month";
  const groupingLabel =
    TREND_GROUPINGS.find((grouping) => grouping.value === groupBy)?.label ??
    "Month";

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">Analytics</h1>
        <p className="text-sm text-muted-foreground">
          Income and spending over the range you choose.
        </p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle role="heading" aria-level={2}>
            Filters
          </CardTitle>
          <CardDescription>
            Dates are inclusive in {timezone}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="analytics-range">Range</Label>
              <Select value={rangePreset} onValueChange={selectRangePreset}>
                <SelectTrigger
                  id="analytics-range"
                  className="h-11 w-full lg:h-8"
                  aria-label="Range"
                >
                  <SelectValue>{rangeLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {RANGE_PRESETS.map((preset) => (
                    <SelectItem key={preset.value} value={preset.value}>
                      {preset.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="analytics-grouping">Group by</Label>
              <Select
                value={groupBy}
                onValueChange={(value) => {
                  if (isTrendGrouping(value)) setGroupBy(value);
                }}
              >
                <SelectTrigger
                  id="analytics-grouping"
                  className="h-11 w-full lg:h-8"
                  aria-label="Group by"
                >
                  <SelectValue>{groupingLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {TREND_GROUPINGS.map((grouping) => (
                    <SelectItem key={grouping.value} value={grouping.value}>
                      {grouping.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {rangePreset === "custom" ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="analytics-from">From</Label>
                  <Input
                    id="analytics-from"
                    type="date"
                    value={from}
                    aria-invalid={Boolean(rangeErrors?.from)}
                    aria-describedby={
                      rangeErrors?.from ? "analytics-from-error" : undefined
                    }
                    onChange={(event) => {
                      setFrom(event.target.value);
                    }}
                  />
                  {rangeErrors?.from ? (
                    <p
                      id="analytics-from-error"
                      className="text-sm text-negative"
                    >
                      {rangeErrors.from}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="analytics-to">To</Label>
                  <Input
                    id="analytics-to"
                    type="date"
                    value={to}
                    aria-invalid={Boolean(rangeErrors?.to)}
                    aria-describedby={
                      rangeErrors?.to ? "analytics-to-error" : undefined
                    }
                    onChange={(event) => {
                      setTo(event.target.value);
                    }}
                  />
                  {rangeErrors?.to ? (
                    <p
                      id="analytics-to-error"
                      className="text-sm text-negative"
                    >
                      {rangeErrors.to}
                    </p>
                  ) : null}
                </div>
              </>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <section aria-label="Totals" className="grid gap-4 sm:grid-cols-2">
        <SummaryCard
          title="Income"
          query={incomeQuery}
          errorCopy="Unable to load income total"
        />
        <SummaryCard
          title="Spending"
          query={spendingQuery}
          errorCopy="Unable to load spending total"
        />
      </section>

      <section aria-label="Trends" className="grid gap-4 xl:grid-cols-2">
        <ReportWidget
          title={`Income trend by ${groupBy}`}
          kind="income"
          variant="trend"
          query={incomeQuery}
          errorCopy="Unable to load income trend"
          emptyCopy="No income in this range."
        />
        <ReportWidget
          title={`Spending trend by ${groupBy}`}
          kind="spending"
          variant="trend"
          query={spendingQuery}
          errorCopy="Unable to load spending trend"
          emptyCopy="No spending in this range."
        />
      </section>

      <section aria-label="Category breakdown">
        <ReportWidget
          title="Spending by category"
          kind="spending"
          variant="category"
          query={categoryReportQuery}
          errorCopy="Unable to load category breakdown"
          emptyCopy="No category spending in this range."
        />
      </section>
    </div>
  );
}
