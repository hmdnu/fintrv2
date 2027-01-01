import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatIDR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { balancesQueryOptions } from "@/features/balances/api";
import { cashflowQueryOptions, type CashflowPeriod } from "../api";

const PERIODS: { readonly value: CashflowPeriod; readonly label: string }[] = [
  { value: "all", label: "All" },
  { value: "today", label: "Today" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
];

const PERIOD_DESCRIPTIONS: Record<CashflowPeriod, string> = {
  all: "All through now",
  today: "Today",
  week: "This week",
  month: "This month",
};

function isCashflowPeriod(value: string): value is CashflowPeriod {
  return PERIODS.some((option) => option.value === value);
}

function WidgetError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-sm text-negative">{message}</p>
      <Button
        variant="outline"
        size="sm"
        className="h-11 lg:h-7"
        onClick={onRetry}
      >
        Retry
      </Button>
    </div>
  );
}

type SummaryCardsProps = {
  timezone: string;
  period: CashflowPeriod;
  onPeriodChange: (period: CashflowPeriod) => void;
  onAddTransaction: () => void;
};

export function SummaryCards({
  timezone,
  period,
  onPeriodChange,
  onAddTransaction,
}: SummaryCardsProps) {
  const balancesQuery = useQuery(balancesQueryOptions());
  const cashflowQuery = useQuery(cashflowQueryOptions(period, timezone));

  const idrBalance = balancesQuery.data?.find(
    (balance) => balance.currency === "IDR",
  );
  const summary = cashflowQuery.data;
  const noCashflowActivity =
    summary !== undefined && summary.income === 0 && summary.spending === 0;
  const periodLabel =
    PERIODS.find((option) => option.value === period)?.label ?? "Month";

  return (
    <section className="space-y-3" aria-label="Cashflow summary">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-muted-foreground">
          Cashflow period
        </h2>
        <Select
          value={period}
          onValueChange={(value) => {
            if (isCashflowPeriod(value)) onPeriodChange(value);
          }}
        >
          <SelectTrigger
            id="cashflow-period"
            aria-label="Cashflow period"
            className="h-11 w-36 lg:h-8"
          >
            <SelectValue>{periodLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {PERIODS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle role="heading" aria-level={2}>
              Current balance
            </CardTitle>
            <CardDescription>IDR</CardDescription>
          </CardHeader>
          <CardContent>
            {balancesQuery.isPending ? (
              <Skeleton className="h-8 w-36" />
            ) : balancesQuery.isError ? (
              <WidgetError
                message="Unable to load balance"
                onRetry={() => {
                  void balancesQuery.refetch();
                }}
              />
            ) : !idrBalance ? (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">
                  No IDR balance yet.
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
              <p
                className={cn(
                  "text-2xl font-semibold tabular-nums",
                  idrBalance.currentBalance < 0 && "text-negative",
                )}
              >
                {idrBalance.currentBalanceFormatted}
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle role="heading" aria-level={2}>
              Income
            </CardTitle>
            <CardDescription>
              {PERIOD_DESCRIPTIONS[period]}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {cashflowQuery.isPending ? (
              <Skeleton className="h-8 w-32" />
            ) : cashflowQuery.isError ? (
              <WidgetError
                message="Unable to load income"
                onRetry={() => {
                  void cashflowQuery.refetch();
                }}
              />
            ) : summary ? (
              <div className="space-y-1">
                <p className="text-2xl font-semibold tabular-nums text-income">
                  {formatIDR(summary.income)}
                </p>
                {noCashflowActivity ? (
                  <p className="text-xs text-muted-foreground">
                    No activity in this period
                  </p>
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle role="heading" aria-level={2}>
              Spending
            </CardTitle>
            <CardDescription>
              {PERIOD_DESCRIPTIONS[period]}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {cashflowQuery.isPending ? (
              <Skeleton className="h-8 w-32" />
            ) : cashflowQuery.isError ? (
              <WidgetError
                message="Unable to load spending"
                onRetry={() => {
                  void cashflowQuery.refetch();
                }}
              />
            ) : summary ? (
              <div className="space-y-1">
                <p className="text-2xl font-semibold tabular-nums">
                  {formatIDR(summary.spending)}
                </p>
                {noCashflowActivity ? (
                  <p className="text-xs text-muted-foreground">
                    No activity in this period
                  </p>
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
