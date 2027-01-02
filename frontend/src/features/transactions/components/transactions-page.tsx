import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useLocation, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { Plus, ReceiptText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { RoutePending } from "@/app/route-state";
import { validateTransactionsSearch } from "@/app/filter-search";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { RowActions } from "@/components/shared/row-actions";
import { WidgetError } from "@/components/shared/widget-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ApiError } from "@/lib/api-client";
import { currentLocalDate, formatDateOnly } from "@/lib/format";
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

const DATE_ORDER_LABELS = {
  desc: "Descending (newest first)",
  asc: "Ascending (oldest first)",
} as const;
const DATE_ORDER_OPTIONS = [
  { value: "desc", label: DATE_ORDER_LABELS.desc },
  { value: "asc", label: DATE_ORDER_LABELS.asc },
] as const;

const INVALIDATION_KEYS: readonly (readonly string[])[] = [
  ["transactions"],
  ["balances"],
  ["cashflow"],
  ["reports"],
];

type TransactionsViewProps = {
  timezone: string;
};

function normalizeSearch(value: string): string {
  return value.trim().slice(0, 100);
}

function TransactionsView({ timezone }: TransactionsViewProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const filters = useSearch({ from: "/authenticated/transactions" });
  const location = useLocation();
  const rawDate = new URLSearchParams(location.searchStr).get("date");
  const urlSearch = filters.search ?? "";
  const normalizedSearch = normalizeSearch(urlSearch);
  const today = currentLocalDate(timezone);
  const date = filters.date ?? today;
  const dateOrder = filters.order ?? "desc";
  const isToday = date === today;
  const [searchInput, setSearchInput] = useState(urlSearch);
  const committedSearch = useRef(urlSearch);
  const debounceVersion = useRef(0);
  const searchPending = normalizeSearch(searchInput) !== normalizedSearch;
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<EditableTransaction | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeletableTransaction | null>(
    null,
  );
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (
      rawDate === null ||
      validateTransactionsSearch({ date: rawDate }).date !== undefined
    ) {
      return;
    }
    void navigate({
      to: "/transactions",
      search: (previous) => ({
        ...previous,
        date: undefined,
        search: previous.search === "" ? undefined : previous.search,
      }),
      replace: true,
    });
  }, [navigate, rawDate]);

  useEffect(() => {
    if (urlSearch === committedSearch.current) return;
    committedSearch.current = urlSearch;
    setSearchInput(urlSearch);
  }, [urlSearch]);

  useEffect(() => {
    const unsubscribe = router.history.subscribe(
      ({ location: nextLocation, action }) => {
        if (
          action.type !== "BACK" &&
          action.type !== "FORWARD" &&
          action.type !== "GO"
        ) {
          return;
        }
        debounceVersion.current += 1;
        const nextSearch =
          validateTransactionsSearch(
            Object.fromEntries(new URLSearchParams(nextLocation.search)),
          ).search ?? "";
        committedSearch.current = nextSearch;
        setSearchInput(nextSearch);
      },
    );
    return unsubscribe;
  }, [router]);

  useEffect(() => {
    const normalized = normalizeSearch(searchInput);
    if (normalized === normalizedSearch) return;
    const version = debounceVersion.current;
    const timeout = setTimeout(() => {
      if (version !== debounceVersion.current) return;
      committedSearch.current = normalized;
      void navigate({
        to: "/transactions",
        search: (previous) => ({
          ...previous,
          search: normalized === "" ? undefined : normalized,
        }),
        replace: false,
      });
    }, 300);
    return () => clearTimeout(timeout);
  }, [navigate, normalizedSearch, searchInput]);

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
      dateOrder,
    ),
    queryFn: ({ pageParam }) =>
      fetchTransactions({
        limit: TRANSACTION_PAGE_SIZE,
        offset: pageParam,
        date: date || undefined,
        search: normalizedSearch,
        order: dateOrder === "desc" ? undefined : dateOrder,
      }),
    initialPageParam: 0,
    placeholderData: keepPreviousData,
    getNextPageParam: (lastPage) =>
      lastPage.transactions.length === TRANSACTION_PAGE_SIZE
        ? lastPage.offset + TRANSACTION_PAGE_SIZE
        : undefined,
  });

  const [lastLoadedData, setLastLoadedData] = useState(transactionsQuery.data);
  if (
    transactionsQuery.data !== undefined &&
    !transactionsQuery.isPlaceholderData &&
    transactionsQuery.data !== lastLoadedData
  ) {
    setLastLoadedData(transactionsQuery.data);
  }

  const queryRows =
    transactionsQuery.data?.pages.flatMap((page) => page.transactions) ?? [];
  const transactions =
    queryRows.length > 0
      ? queryRows
      : transactionsQuery.isError
        ? (lastLoadedData?.pages.flatMap((page) => page.transactions) ?? [])
        : queryRows;
  const hasQueryData = transactionsQuery.data !== undefined;
  const isUpdating =
    searchPending ||
    transactionsQuery.isPending ||
    transactionsQuery.isPlaceholderData ||
    transactionsQuery.isFetching;
  const isAllDates = date === "";
  const hasSearch = normalizedSearch !== "";

  function viewAllTransactions() {
    committedSearch.current = "";
    setSearchInput("");
    void navigate({
      to: "/transactions",
      search: (previous) => ({
        ...previous,
        date: "",
        search: undefined,
      }),
      replace: false,
    });
  }

  function backToToday() {
    void navigate({
      to: "/transactions",
      search: (previous) => ({ ...previous, date: undefined }),
      replace: false,
    });
  }

  function changeDateOrder(value: string) {
    if (value !== "asc" && value !== "desc") return;
    void navigate({
      to: "/transactions",
      search: (previous) => ({
        ...previous,
        order: value === "desc" ? undefined : value,
      }),
      replace: false,
    });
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
    const deletable = isDeletableTransaction(transaction);
    return (
      <RowActions
        editLabel={`Edit ${actionTarget}`}
        onEdit={() => openEdit(transaction)}
        deleteLabel={deletable ? `Delete ${actionTarget}` : undefined}
        onDelete={deletable ? () => openDelete(transaction) : undefined}
      />
    );
  };

  const deleteDescription = deleteTarget
    ? `Remove ${deleteTarget.merchant ?? "transaction"} (${deleteTarget.amountFormatted}) from your transaction list.${deleteTarget.origin === "gmail" ? " Later Gmail syncs will not restore this row." : ""}`
    : "";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Transactions"
        description="Review, add, and edit account activity."
        actions={
          <Button className="h-11 lg:h-9" onClick={openCreate}>
            <Plus aria-hidden="true" className="size-4" />
            Add transaction
          </Button>
        }
      />

      <Card>
        <CardHeader className="gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle role="heading" aria-level={2}>
              Filter transactions
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">
                {isAllDates ? "All dates" : `Showing ${formatDateOnly(date)}`}
              </Badge>
              {hasSearch ? (
                <Badge variant="outline">Search: {normalizedSearch}</Badge>
              ) : null}
            </div>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex flex-col gap-2">
              <Label htmlFor="transactions-date">Date</Label>
              <Input
                id="transactions-date"
                type="date"
                className="min-h-11 md:min-h-0"
                value={date}
                onChange={(event) => {
                  const value = event.target.value;
                  void navigate({
                    to: "/transactions",
                    search: (previous) => ({ ...previous, date: value }),
                    replace: false,
                  });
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
            <div className="flex flex-col gap-2">
              <Label htmlFor="transactions-order">Date order</Label>
              <Select value={dateOrder} onValueChange={changeDateOrder}>
                <SelectTrigger
                  id="transactions-order"
                  className="w-full sm:w-48"
                  aria-label="Date order"
                >
                  <SelectValue>{DATE_ORDER_LABELS[dateOrder]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {DATE_ORDER_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-wrap gap-2">
              {!isAllDates || hasSearch ? (
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 md:min-h-0"
                  onClick={viewAllTransactions}
                >
                  View all transactions
                </Button>
              ) : null}
              {!isToday ? (
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 md:min-h-0"
                  onClick={backToToday}
                >
                  Back to today
                </Button>
              ) : null}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {transactions.length === 0 &&
          !hasQueryData &&
          (transactionsQuery.isPending || isUpdating) ? (
            <div className="space-y-2" aria-busy="true">
              {Array.from({ length: 5 }, (_, index) => (
                <Skeleton key={index} className="h-12 w-full" />
              ))}
            </div>
          ) : transactionsQuery.isError && transactions.length === 0 ? (
            <WidgetError
              message="Unable to load transactions"
              onRetry={() => {
                void transactionsQuery.refetch();
              }}
            />
          ) : transactions.length === 0 && isUpdating ? (
            <div className="space-y-2" aria-busy="true">
              <p role="status" className="text-sm text-muted-foreground">
                Updating results…
              </p>
            </div>
          ) : transactions.length === 0 ? (
            <div className="flex flex-col items-start gap-2">
              <ReceiptText
                aria-hidden="true"
                className="size-5 text-muted-foreground"
              />
              <p className="text-sm font-medium">
                {hasSearch
                  ? "No transactions match"
                  : isAllDates
                    ? "No transactions yet"
                    : `No transactions on ${formatDateOnly(date)}`}
              </p>
              <p className="text-sm text-muted-foreground">
                {hasSearch
                  ? "Try a different search or date."
                  : isAllDates
                    ? "Add your first transaction to see it here."
                    : "Try another date or view all transactions."}
              </p>
              {hasSearch ? (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 md:h-7"
                  onClick={viewAllTransactions}
                >
                  Clear filters
                </Button>
              ) : isAllDates ? (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 md:h-7"
                  onClick={openCreate}
                >
                  Add transaction
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 md:h-7"
                  onClick={viewAllTransactions}
                >
                  View all transactions
                </Button>
              )}
            </div>
          ) : (
            <div
              className="space-y-4"
              aria-busy={isUpdating || undefined}
            >
              {isUpdating ? (
                <p role="status" className="text-sm text-muted-foreground">
                  Updating results…
                </p>
              ) : null}

              {transactionsQuery.isError &&
              !transactionsQuery.isFetchNextPageError ? (
                <div
                  className="flex flex-wrap items-center gap-2"
                  role="alert"
                >
                  <p className="text-sm text-negative">
                    Unable to update transactions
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
              ) : null}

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
