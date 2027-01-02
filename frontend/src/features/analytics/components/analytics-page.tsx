import {
  keepPreviousData,
  useQuery,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChartPie } from "lucide-react";
import { Suspense, lazy, useEffect } from "react";
import { RoutePending } from "@/app/route-state";
import { PageHeader } from "@/components/shared/page-header";
import { WidgetError } from "@/components/shared/widget-error";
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
import { cn } from "@/lib/utils";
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
import { getReportRangeErrors, type ReportRangeErrors } from "../schemas";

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
  { value: "all", label: "All time" },
  { value: "custom", label: "Custom range" },
] as const;

type RangePreset = (typeof RANGE_PRESETS)[number]["value"];

function isRangePreset(value: string): value is RangePreset {
  return RANGE_PRESETS.some((preset) => preset.value === value);
}

type ReportRangeState =
  | { status: "ready" }
  | { status: "waiting" }
  | { status: "idle"; message: string }
  | { status: "invalid" };

const INVALID_RANGE_COPY = "Fix the dates to view this report";

function getRangeErrorDescriptionIds(
  errors: ReportRangeErrors | null,
): string | undefined {
  const ids = [
    errors?.from ? "analytics-from-error" : null,
    errors?.to ? "analytics-to-error" : null,
  ].filter((id): id is string => id !== null);
  return ids.length > 0 ? ids.join(" ") : undefined;
}

function getReportRangeState(
  hasUser: boolean,
  presetDatesMatch: boolean,
  ignoresDates: boolean,
  from: string,
  to: string,
  errors: ReportRangeErrors | null,
): ReportRangeState {
  if (!hasUser || !presetDatesMatch) return { status: "waiting" };
  if (ignoresDates) return { status: "ready" };
  if (from === "" && to === "") {
    return {
      status: "idle",
      message: "Choose a start and end date to view this report",
    };
  }
  if (from === "") {
    return { status: "idle", message: "Choose a start date to view this report" };
  }
  if (to === "") {
    return { status: "idle", message: "Choose an end date to view this report" };
  }
  if (errors !== null) return { status: "invalid" };
  return { status: "ready" };
}

function rangeForPreset(
  preset: RangePreset,
  timeZone: string,
): { from: string; to: string } {
  if (preset === "last-month") return getCalendarMonthRange(timeZone, -1);
  if (preset === "last-3-months") return getCalendarMonthRange(timeZone, -2, 0);
  return getCalendarMonthRange(timeZone, 0);
}

function reportQueryFor(
  groupBy: ReportQuery["groupBy"],
  preset: RangePreset,
  from: string,
  to: string,
): ReportQuery {
  if (preset === "all") return { groupBy, period: "all" };
  return {
    groupBy,
    ...(from === "" ? {} : { from }),
    ...(to === "" ? {} : { to }),
  };
}

function UpdatingNotice() {
  return (
    <p role="status" className="text-xs text-muted-foreground">
      Updating results…
    </p>
  );
}

function StaleError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <p className="text-sm text-negative">
      {message}{" "}
      <button
        type="button"
        className="-my-3 inline-flex min-h-11 items-center underline underline-offset-2 md:my-0 md:min-h-0"
        onClick={onRetry}
      >
        Retry
      </button>
    </p>
  );
}

function WidgetSkeleton({
  title,
  variant,
}: {
  title: string;
  variant: "trend" | "category";
}) {
  return (
    <Card aria-busy="true">
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {title}
        </CardTitle>
        <Skeleton className="h-5 w-40" />
      </CardHeader>
      <CardContent>
        <Skeleton
          className={variant === "category" ? "h-[220px] w-full" : "h-64 w-full"}
        />
      </CardContent>
    </Card>
  );
}

function SummaryCard({
  title,
  kind,
  query,
  rangeState,
  rangeErrorIds,
  errorCopy,
}: {
  title: string;
  kind: "income" | "spending";
  query: UseQueryResult<Report>;
  rangeState: ReportRangeState;
  rangeErrorIds?: string;
  errorCopy: string;
}) {
  const report = query.data;
  const isUpdating =
    rangeState.status === "ready" && query.isFetching && report !== undefined;

  return (
    <Card aria-busy={isUpdating ? true : undefined}>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {title}
        </CardTitle>
        <CardDescription>
          {rangeState.status === "ready" && report
            ? `${formatDateOnly(report.from)} – ${formatDateOnly(report.to)}`
            : `Total ${title.toLowerCase()} for the selected range`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rangeState.status === "idle" || rangeState.status === "invalid" ? (
          <p
            className="text-sm text-muted-foreground"
            aria-describedby={
              rangeState.status === "invalid" ? rangeErrorIds : undefined
            }
          >
            {rangeState.status === "idle" ? rangeState.message : INVALID_RANGE_COPY}
          </p>
        ) : query.isPending ? (
          <div aria-busy="true">
            <Skeleton className="h-8 w-40" />
          </div>
        ) : report === undefined ? (
          query.isError ? (
            <WidgetError
              message={errorCopy}
              onRetry={() => {
                void query.refetch();
              }}
            />
          ) : null
        ) : (
          <div className="space-y-2">
            {query.isError ? (
              <StaleError
                message="Unable to refresh this total."
                onRetry={() => {
                  void query.refetch();
                }}
              />
            ) : isUpdating ? (
              <UpdatingNotice />
            ) : null}
            <p
              className={cn(
                "text-2xl font-semibold tabular-nums",
                kind === "income" ? "text-income" : "text-negative",
              )}
            >
              {formatIDR(report.total)}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ReportWidget({
  title,
  kind,
  variant,
  query,
  rangeState,
  rangeErrorIds,
  errorCopy,
  emptyCopy,
}: {
  title: string;
  kind: "income" | "spending";
  variant: "trend" | "category";
  query: UseQueryResult<Report>;
  rangeState: ReportRangeState;
  rangeErrorIds?: string;
  errorCopy: string;
  emptyCopy: string;
}) {
  if (rangeState.status === "idle" || rangeState.status === "invalid") {
    return (
      <Card>
        <CardHeader>
          <CardTitle role="heading" aria-level={2}>
            {title}
          </CardTitle>
          <CardDescription>
            {rangeState.status === "idle"
              ? "Choose a date range to see this report."
              : "The selected date range is invalid."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p
            className="text-sm text-muted-foreground"
            aria-describedby={
              rangeState.status === "invalid" ? rangeErrorIds : undefined
            }
          >
            {rangeState.status === "idle" ? rangeState.message : INVALID_RANGE_COPY}
          </p>
        </CardContent>
      </Card>
    );
  }

  if (query.isPending)
    return <WidgetSkeleton title={title} variant={variant} />;

  if (!query.data) {
    if (!query.isError) return null;
    return (
      <Card>
        <CardHeader>
          <CardTitle role="heading" aria-level={2}>
            {title}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <WidgetError
            message={errorCopy}
            onRetry={() => {
              void query.refetch();
            }}
          />
        </CardContent>
      </Card>
    );
  }

  const isUpdating = query.isFetching;
  const reportTitle =
    variant === "trend" && isTrendGrouping(query.data.groupBy)
      ? title.replace(/by (day|week|month)$/, `by ${query.data.groupBy}`)
      : title;

  if (query.data.total === 0 || query.data.points.length === 0) {
    return (
      <Card aria-busy={isUpdating ? true : undefined}>
        <CardHeader>
          <CardTitle role="heading" aria-level={2}>
            {reportTitle}
          </CardTitle>
          <CardDescription>
            {formatDateOnly(query.data.from)} –{" "}
            {formatDateOnly(query.data.to)}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {query.isError ? (
            <StaleError
              message="Unable to refresh this report."
              onRetry={() => {
                void query.refetch();
              }}
            />
          ) : isUpdating ? (
            <UpdatingNotice />
          ) : null}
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
    <div className="space-y-2" aria-busy={isUpdating ? true : undefined}>
      {query.isError ? (
        <StaleError
          message="Unable to refresh this report."
          onRetry={() => {
            void query.refetch();
          }}
        />
      ) : isUpdating ? (
        <UpdatingNotice />
      ) : null}
      <Suspense
        fallback={<WidgetSkeleton title={reportTitle} variant={variant} />}
      >
        <ReportChart
          title={reportTitle}
          kind={kind}
          variant={variant}
          report={query.data}
        />
      </Suspense>
    </div>
  );
}

export default function AnalyticsPage() {
  const { data: user } = useQuery(currentUserQueryOptions());
  const search = useSearch({ from: "/authenticated/analytics" });
  const navigate = useNavigate({ from: "/analytics" });

  const rangePreset: RangePreset = search.range ?? "this-month";
  const groupBy: TrendGrouping = search.groupBy ?? "month";
  const from = search.from ?? "";
  const to = search.to ?? "";

  const timezone = user?.timezone ?? "UTC";
  const canonicalRange =
    user && rangePreset !== "custom" && rangePreset !== "all"
      ? rangeForPreset(rangePreset, user.timezone)
      : null;

  useEffect(() => {
    if (!user || rangePreset === "custom") return;
    if (rangePreset === "all") {
      if (from === "" && to === "") return;
      void navigate({
        replace: true,
        search: (previous) => ({
          ...previous,
          range: "all",
          from: undefined,
          to: undefined,
        }),
      });
      return;
    }
    const expected = rangeForPreset(rangePreset, user.timezone);
    if (from === expected.from && to === expected.to) return;
    void navigate({
      replace: true,
      search: (previous) => ({
        ...previous,
        range: rangePreset === "this-month" ? undefined : rangePreset,
        from: expected.from,
        to: expected.to,
      }),
    });
  }, [from, navigate, rangePreset, to, user]);

  function selectRangePreset(value: string) {
    if (!isRangePreset(value) || value === rangePreset) return;

    if (value === "custom") {
      const current =
        rangePreset === "all"
          ? rangeForPreset("this-month", timezone)
          : rangeForPreset(rangePreset, timezone);
      const keepDates = rangePreset !== "all";
      void navigate({
        search: (previous) => ({
          ...previous,
          range: "custom",
          from: keepDates && from !== "" ? from : current.from,
          to: keepDates && to !== "" ? to : current.to,
        }),
      });
      return;
    }

    if (value === "all") {
      void navigate({
        search: (previous) => ({
          ...previous,
          range: "all",
          from: undefined,
          to: undefined,
        }),
      });
      return;
    }

    const range = rangeForPreset(value, timezone);
    void navigate({
      search: (previous) => ({
        ...previous,
        range: value === "this-month" ? undefined : value,
        from: range.from,
        to: range.to,
      }),
    });
  }

  function selectGrouping(value: string) {
    if (!isTrendGrouping(value) || value === groupBy) return;
    void navigate({
      search: (previous) => ({
        ...previous,
        groupBy: value === "month" ? undefined : value,
      }),
    });
  }

  function updateBound(bound: "from" | "to", value: string) {
    void navigate({
      search: (previous) => ({
        ...previous,
        range: "custom",
        [bound]: value === "" ? undefined : value,
      }),
    });
  }

  const rangeErrors = getReportRangeErrors(from, to);
  const rangeErrorIds = getRangeErrorDescriptionIds(rangeErrors);
  const rangeState = getReportRangeState(
    Boolean(user),
    canonicalRange === null ||
      (from === canonicalRange.from && to === canonicalRange.to),
    rangePreset === "all",
    from,
    to,
    rangeErrors,
  );
  const isRangeValid = rangeState.status === "ready";

  const trendQuery = reportQueryFor(groupBy, rangePreset, from, to);
  const categoryQuery = reportQueryFor("category", rangePreset, from, to);

  const incomeQuery = useQuery({
    ...incomeReportQueryOptions(timezone, trendQuery),
    enabled: isRangeValid,
    placeholderData: keepPreviousData,
  });
  const spendingQuery = useQuery({
    ...spendingReportQueryOptions(timezone, trendQuery),
    enabled: isRangeValid,
    placeholderData: keepPreviousData,
  });
  const categoryReportQuery = useQuery({
    ...spendingReportQueryOptions(timezone, categoryQuery),
    enabled: isRangeValid,
    placeholderData: keepPreviousData,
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
      <PageHeader
        title="Analytics"
        description="Compare income and spending by period and category."
      />

      <Card>
        <CardHeader>
          <CardTitle role="heading" aria-level={2}>
            Filters
          </CardTitle>
          <CardDescription className="text-pretty">
            Dates are inclusive in {timezone}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="w-full max-w-xs space-y-1.5">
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
            <div className="w-full max-w-xs space-y-1.5">
              <Label htmlFor="analytics-grouping">Group by</Label>
              <Select value={groupBy} onValueChange={selectGrouping}>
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
                <div className="w-full max-w-xs space-y-1.5">
                  <Label htmlFor="analytics-from">From</Label>
                  <Input
                    id="analytics-from"
                    type="date"
                    className="min-h-11 md:min-h-0"
                    value={from}
                    aria-invalid={Boolean(rangeErrors?.from)}
                    aria-describedby={
                      rangeErrors?.from ? "analytics-from-error" : undefined
                    }
                    onChange={(event) => {
                      updateBound("from", event.target.value);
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
                <div className="w-full max-w-xs space-y-1.5">
                  <Label htmlFor="analytics-to">To</Label>
                  <Input
                    id="analytics-to"
                    type="date"
                    className="min-h-11 md:min-h-0"
                    value={to}
                    aria-invalid={Boolean(rangeErrors?.to)}
                    aria-describedby={
                      rangeErrors?.to ? "analytics-to-error" : undefined
                    }
                    onChange={(event) => {
                      updateBound("to", event.target.value);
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
          kind="income"
          query={incomeQuery}
          rangeState={rangeState}
          rangeErrorIds={rangeErrorIds}
          errorCopy="Unable to load income total"
        />
        <SummaryCard
          title="Spending"
          kind="spending"
          query={spendingQuery}
          rangeState={rangeState}
          rangeErrorIds={rangeErrorIds}
          errorCopy="Unable to load spending total"
        />
      </section>

      <section aria-label="Trends" className="grid gap-4 xl:grid-cols-2">
        <ReportWidget
          title={`Income trend by ${groupBy}`}
          kind="income"
          variant="trend"
          query={incomeQuery}
          rangeState={rangeState}
          rangeErrorIds={rangeErrorIds}
          errorCopy="Unable to load income trend"
          emptyCopy="No income in this range."
        />
        <ReportWidget
          title={`Spending trend by ${groupBy}`}
          kind="spending"
          variant="trend"
          query={spendingQuery}
          rangeState={rangeState}
          rangeErrorIds={rangeErrorIds}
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
          rangeState={rangeState}
          rangeErrorIds={rangeErrorIds}
          errorCopy="Unable to load category breakdown"
          emptyCopy="No category spending in this range."
        />
      </section>
    </div>
  );
}
