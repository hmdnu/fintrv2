import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ReceiptText } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { categoriesQueryOptions } from "@/features/categories/api";
import { TransactionCollection } from "@/features/transactions/components/transaction-shared";
import { recentTransactionsQueryOptions } from "../api";

type RecentTransactionsProps = {
  timezone: string;
  onAddTransaction: () => void;
};

export function RecentTransactions({
  timezone,
  onAddTransaction,
}: RecentTransactionsProps) {
  const transactionsQuery = useQuery(recentTransactionsQueryOptions(timezone));
  const categoriesQuery = useQuery(categoriesQueryOptions());

  const names = new Map<string, string>();
  for (const category of categoriesQuery.data ?? []) {
    names.set(category.id, category.name);
  }

  const transactions = transactionsQuery.data ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          Recent transactions
        </CardTitle>
        <CardDescription>Newest 10 transactions</CardDescription>
        <CardAction>
          <Link
            to="/transactions"
            className="inline-flex min-h-11 items-center text-[13px] font-medium text-primary-text hover:underline lg:min-h-7"
          >
            View all
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent>
        {transactionsQuery.isPending ? (
          <div className="space-y-2" aria-busy="true">
            {Array.from({ length: 5 }, (_, index) => (
              <Skeleton key={index} className="h-12 w-full" />
            ))}
          </div>
        ) : transactionsQuery.isError ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm text-negative">
              Unable to load recent transactions
            </p>
            <Button
              variant="outline"
              size="sm"
              className="h-11 lg:h-7"
              onClick={() => {
                void transactionsQuery.refetch();
              }}
            >
              Retry
            </Button>
          </div>
        ) : transactions.length === 0 ? (
          <div className="flex flex-col items-start gap-2">
            <ReceiptText
              aria-hidden="true"
              className="size-5 text-muted-foreground"
            />
            <p className="text-sm font-medium">No transactions yet</p>
            <p className="text-sm text-muted-foreground">
              Add your first transaction to see it here.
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
          <TransactionCollection
            caption="Recent transactions"
            transactions={transactions}
            timezone={timezone}
            categoryNames={names}
          />
        )}
      </CardContent>
    </Card>
  );
}
