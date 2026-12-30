import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, ReceiptText, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { RoutePending } from "@/app/route-state";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import { currentLocalDate } from "@/lib/format";
import { currentUserQueryOptions } from "@/features/auth/api";
import { categoriesQueryOptions } from "@/features/categories/api";
import {
  deleteTransaction,
  fetchTransactions,
  isDeletableTransaction,
  isEditableTransaction,
  TRANSACTION_PAGE_SIZE,
  transactionsKeys,
  type DeletableTransaction,
  type EditableTransaction,
  type Transaction,
} from "../api";
import { TransactionForm } from "./transaction-form";
import { TransactionCollection } from "./transaction-shared";

const INVALIDATION_KEYS: readonly (readonly string[])[] = [
  ["transactions"],
  ["balances"],
  ["cashflow"],
  ["reports"],
];

type TransactionsViewProps = {
  timezone: string;
};

function getDefaultFilters(timezone: string) {
  const date = currentLocalDate(timezone);
  return { date };
}

function TransactionsView({ timezone }: TransactionsViewProps) {
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState(() => getDefaultFilters(timezone));
  const { date } = filters;
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const normalizedSearch = debouncedSearch.trim().slice(0, 100);
  const searchPending =
    searchInput.trim().slice(0, 100) !== normalizedSearch;
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<EditableTransaction | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeletableTransaction | null>(
    null,
  );
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    const timeout = setTimeout(() => {
      setDebouncedSearch(searchInput);
    }, 300);
    return () => clearTimeout(timeout);
  }, [searchInput]);

  const categoriesQuery = useQuery(categoriesQueryOptions());
  const categoryNames = new Map<string, string>();
  for (const category of categoriesQuery.data ?? []) {
    categoryNames.set(category.id, category.name);
  }

  const transactionsQuery = useInfiniteQuery({
    queryKey: transactionsKeys.page(
      timezone,
      null,
      date || null,
      normalizedSearch,
    ),
    queryFn: ({ pageParam }) =>
      fetchTransactions({
        limit: TRANSACTION_PAGE_SIZE,
        offset: pageParam,
        date: date || undefined,
        search: normalizedSearch,
      }),
    initialPageParam: 0,
    getNextPageParam: (lastPage) =>
      lastPage.transactions.length === TRANSACTION_PAGE_SIZE
        ? lastPage.offset + TRANSACTION_PAGE_SIZE
        : undefined,
  });

  const transactions =
    transactionsQuery.data?.pages.flatMap((page) => page.transactions) ?? [];
  const hasFilters = date !== "" || searchInput.trim() !== "";

  function clearFilters() {
    setFilters({ date: "" });
    setSearchInput("");
    setDebouncedSearch("");
  }

  function openCreate() {
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(transaction: EditableTransaction) {
    setEditing(transaction);
    setFormOpen(true);
  }

  function openDelete(transaction: DeletableTransaction) {
    setDeleteTarget(transaction);
    setDeleteError(null);
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      await deleteTransaction(deleteTarget.id);
      await Promise.all(
        INVALIDATION_KEYS.map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
      setDeleteTarget(null);
      toast.success("Transaction deleted");
    } catch (error) {
      setDeleteError(
        error instanceof ApiError
          ? error.message
          : "Unable to delete transaction. Try again.",
      );
    } finally {
      setDeletePending(false);
    }
  }

  const renderActions = (transaction: Transaction) => {
    if (!isEditableTransaction(transaction)) return null;
    const actionTarget = transaction.merchant ?? `transaction ${transaction.id}`;
    return (
      <div className="flex shrink-0 justify-end gap-1">
        <Button
          type="button"
          variant="default"
          size="icon"
          className="size-11 md:size-8"
          aria-label={`Edit ${actionTarget}`}
          title={`Edit ${actionTarget}`}
          onClick={() => openEdit(transaction)}
        >
          <Pencil aria-hidden="true" />
        </Button>
        {isDeletableTransaction(transaction) ? (
          <Button
            type="button"
            variant="destructive"
            size="icon"
            className="size-11 md:size-8"
            aria-label={`Delete ${actionTarget}`}
            title={`Delete ${actionTarget}`}
            onClick={() => openDelete(transaction)}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        ) : null}
      </div>
    );
  };

  const deleteDescription = deleteTarget
    ? `Remove ${deleteTarget.merchant ?? "transaction"} (${deleteTarget.amountFormatted}) from your transaction list.${deleteTarget.origin === "gmail" ? " Later Gmail syncs will not restore this row." : ""}`
    : "";

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">Transactions</h1>
          <p className="text-sm text-muted-foreground">
            Review, add, and edit transactions.
          </p>
        </div>
        <Button className="h-11 lg:h-9" onClick={openCreate}>
          <Plus aria-hidden="true" className="size-4" />
          Add transaction
        </Button>
      </header>

      <Card>
        <CardContent className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-end">
          <div className="flex flex-col gap-2">
            <Label htmlFor="transactions-date">Date</Label>
            <Input
              id="transactions-date"
              type="date"
              className="min-h-11 md:min-h-0"
              value={date}
              onChange={(event) => {
                const value = event.target.value;
                setFilters({ date: value });
              }}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="transactions-search">Search transactions</Label>
            <Input
              id="transactions-search"
              type="search"
              maxLength={100}
              className="min-h-11 md:min-h-0"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
            />
          </div>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 md:min-h-0"
            onClick={() => {
              if (hasFilters) {
                clearFilters();
              } else {
                setFilters(getDefaultFilters(timezone));
                setSearchInput("");
                setDebouncedSearch("");
              }
            }}
          >
            {hasFilters ? "View all transactions" : "Back to today"}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          {searchPending || transactionsQuery.isPending ? (
            <div className="space-y-2" aria-busy="true">
              {Array.from({ length: 5 }, (_, index) => (
                <Skeleton key={index} className="h-12 w-full" />
              ))}
            </div>
          ) : !searchPending &&
            transactionsQuery.isError &&
            transactions.length === 0 ? (
            <div className="flex flex-col items-start gap-2">
              <p className="text-sm text-negative">
                Unable to load transactions
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-11 md:h-7"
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
              <p className="text-sm font-medium">
                {normalizedSearch
                  ? "No transactions match"
                  : "No transactions yet"}
              </p>
              <p className="text-sm text-muted-foreground">
                {normalizedSearch
                  ? "Try a different search or date."
                  : "Add your first transaction to see it here."}
              </p>
              {normalizedSearch ? (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 md:h-7"
                  onClick={clearFilters}
                >
                  Clear filters
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 md:h-7"
                  onClick={openCreate}
                >
                  Add transaction
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <TransactionCollection
                caption="Transactions"
                transactions={transactions}
                timezone={timezone}
                categoryNames={categoryNames}
                renderActions={renderActions}
              />

              {transactionsQuery.isFetchNextPageError ? (
                <div className="flex flex-col items-start gap-2" role="alert">
                  <p className="text-sm text-negative">
                    Unable to load more transactions
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-11 md:h-7"
                    onClick={() => {
                      void transactionsQuery.fetchNextPage();
                    }}
                  >
                    Retry
                  </Button>
                </div>
              ) : null}

              {transactionsQuery.hasNextPage ? (
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 w-full"
                  disabled={transactionsQuery.isFetchingNextPage}
                  aria-busy={transactionsQuery.isFetchingNextPage}
                  onClick={() => {
                    void transactionsQuery.fetchNextPage();
                  }}
                >
                  Load more
                </Button>
              ) : null}
            </div>
          )}
        </CardContent>
      </Card>

      <TransactionForm
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setEditing(null);
        }}
        timezone={timezone}
        transaction={editing}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete transaction"
        description={deleteDescription}
        confirmLabel="Delete"
        pending={deletePending}
        error={deleteError}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

export default function TransactionsPage() {
  const { data: user } = useQuery(currentUserQueryOptions());

  if (!user) return <RoutePending />;

  return <TransactionsView timezone={user.timezone} />;
}
