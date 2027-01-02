import { Suspense, lazy, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Plus, RefreshCw } from "lucide-react";
import { RoutePending } from "@/app/route-state";
import { PageHeader } from "@/components/shared/page-header";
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
import { GmailImportSummary } from "./gmail-import-summary";
import { RecentTransactions } from "./recent-transactions";
import { SummaryCards } from "./summary-cards";

const SpendingCategoryChart = lazy(() => import("./spending-category-chart"));

const REFRESH_QUERY_KEYS: readonly (readonly string[])[] = [
  ["balances"],
  ["cashflow"],
  ["reports"],
  ["transactions"],
  ["categories"],
  ["gmail"],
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
  const navigate = useNavigate();
  const search = useSearch({ from: "/authenticated/" });
  const period: CashflowPeriod = search.period ?? "month";
  const [formOpen, setFormOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const { data: user } = useQuery(currentUserQueryOptions());

  const setPeriod = (nextPeriod: CashflowPeriod) => {
    if (nextPeriod === period) return;

    void navigate({
      to: "/",
      search: (previous) => ({
        ...previous,
        period: nextPeriod === "month" ? undefined : nextPeriod,
      }),
      replace: false,
    });
  };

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
      <PageHeader
        title="Dashboard"
        description="Income, spending, and imported activity in IDR."
        actions={
          <>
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
          </>
        }
      />

      <SummaryCards
        timezone={timezone}
        period={period}
        onPeriodChange={setPeriod}
        onAddTransaction={() => setFormOpen(true)}
      />

      <GmailImportSummary timezone={timezone} />

      <Suspense fallback={<ChartSkeleton />}>
        <SpendingCategoryChart
          timezone={timezone}
          period={period}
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
