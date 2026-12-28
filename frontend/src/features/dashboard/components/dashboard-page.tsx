import { Suspense, lazy, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, RefreshCw } from "lucide-react";
import { RoutePending } from "@/app/route-state";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { currentUserQueryOptions } from "@/features/auth/api";
import { TransactionForm } from "@/features/transactions/components/transaction-form";
import { cn } from "@/lib/utils";
import type { CashflowPeriod } from "../api";
import { RecentTransactions } from "./recent-transactions";
import { SummaryCards } from "./summary-cards";

const SpendingCategoryChart = lazy(() => import("./spending-category-chart"));

const REFRESH_QUERY_KEYS: readonly (readonly string[])[] = [
  ["balances"],
  ["cashflow"],
  ["reports"],
  ["transactions"],
  ["categories"],
];

function ChartSkeleton() {
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          Spending by category
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3" aria-busy="true">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-44 w-full" />
      </CardContent>
    </Card>
  );
}

export default function DashboardPage() {
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState<CashflowPeriod>("month");
  const [formOpen, setFormOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const { data: user } = useQuery(currentUserQueryOptions());

  if (!user) return <RoutePending />;

  const timezone = user.timezone;

  const refresh = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all(
        REFRESH_QUERY_KEYS.map((queryKey) =>
          queryClient.refetchQueries({ queryKey, type: "active" }),
        ),
      );
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">Dashboard</h1>
          <p className="text-sm text-muted-foreground">
            Your money at a glance.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            className="h-11 lg:h-9"
            disabled={isRefreshing}
            onClick={() => {
              void refresh();
            }}
          >
            <RefreshCw
              aria-hidden="true"
              className={cn("size-4", isRefreshing && "animate-spin")}
            />
            {isRefreshing ? "Refreshing" : "Refresh"}
          </Button>
          <Button
            className="h-11 lg:h-9"
            onClick={() => setFormOpen(true)}
          >
            <Plus aria-hidden="true" className="size-4" />
            Add transaction
          </Button>
        </div>
      </header>

      <SummaryCards
        timezone={timezone}
        period={period}
        onPeriodChange={setPeriod}
        onAddTransaction={() => setFormOpen(true)}
      />

      <Suspense fallback={<ChartSkeleton />}>
        <SpendingCategoryChart
          timezone={timezone}
          onAddTransaction={() => setFormOpen(true)}
        />
      </Suspense>

      <RecentTransactions
        timezone={timezone}
        onAddTransaction={() => setFormOpen(true)}
      />

      <TransactionForm
        open={formOpen}
        onOpenChange={setFormOpen}
        timezone={timezone}
      />
    </div>
  );
}
