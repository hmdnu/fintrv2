import type { paths } from "@/lib/api-types";
import { apiFetch } from "@/lib/api-client";
import type { TransactionDateOrder } from "@/app/filter-search";

type CreateTransactionBody = NonNullable<
  paths["/transactions"]["post"]["requestBody"]
>["content"]["application/json"];

type CreateTransactionResponse =
  paths["/transactions"]["post"]["responses"][201]["content"]["application/json"];

type UpdateTransactionBody = NonNullable<
  paths["/transactions/{id}"]["patch"]["requestBody"]
>["content"]["application/json"];

export type Transaction = CreateTransactionResponse["data"]["transaction"];

export type EditableTransaction = Transaction & {
  origin: "manual" | "gmail" | "scheduled";
};

export type DeletableTransaction = Transaction & {
  origin: "manual" | "gmail";
};

export type CreateTransactionInput = {
  readonly kind: CreateTransactionBody["kind"];
  readonly amount: CreateTransactionBody["amount"];
  readonly currency: "IDR";
  readonly categoryId: string | null;
  readonly merchant: string | null;
  readonly postedAt: CreateTransactionBody["postedAt"];
};

export type UpdateTransactionInput = UpdateTransactionBody;

export type TransactionListResult = {
  readonly transactions: readonly Transaction[];
  readonly limit: number;
  readonly offset: number;
};

export type FetchTransactionsParams = {
  readonly limit: number;
  readonly offset: number;
  readonly month?: string;
  readonly date?: string;
  readonly search?: string;
  readonly order?: TransactionDateOrder;
};

export const TRANSACTION_PAGE_SIZE = 20;

export const transactionsKeys = {
  page: (
    timezone: string,
    month: string | null,
    date: string | null,
    search = "",
    order: TransactionDateOrder = "desc",
  ) =>
    [
      "transactions",
      "list",
      "page",
      timezone,
      month,
      date,
      search.trim(),
      order,
    ] as const,
};

export function isDeletableTransaction(
  transaction: Transaction,
): transaction is DeletableTransaction {
  return (
    transaction.origin === "gmail" ||
    (transaction.origin === "manual" &&
      (transaction.kind === "income" || transaction.kind === "expense"))
  );
}

export function isEditableTransaction(
  transaction: Transaction,
): transaction is EditableTransaction {
  return (
    isDeletableTransaction(transaction) ||
    (transaction.origin === "scheduled" && transaction.kind === "income")
  );
}

export async function fetchTransactions(
  params: FetchTransactionsParams,
): Promise<TransactionListResult> {
  const search = new URLSearchParams();
  search.set("limit", String(params.limit));
  search.set("offset", String(params.offset));
  if (params.month !== undefined) search.set("month", params.month);
  if (params.date !== undefined) search.set("date", params.date);
  const normalizedSearch = params.search?.trim() ?? "";
  if (normalizedSearch) search.set("search", normalizedSearch);
  if (params.order !== undefined) search.set("order", params.order);

  const data = await apiFetch<{
    transactions: Transaction[];
    limit: number;
    offset: number;
  }>(`/transactions?${search.toString()}`);

  return {
    transactions: data.transactions,
    limit: data.limit,
    offset: data.offset,
  };
}

export async function createTransaction(
  input: CreateTransactionInput,
): Promise<Transaction> {
  const { transaction } = await apiFetch<{ transaction: Transaction }>(
    "/transactions",
    {
      method: "POST",
      body: JSON.stringify({
        kind: input.kind,
        amount: input.amount,
        currency: input.currency,
        categoryId: input.categoryId,
        merchant: input.merchant,
        postedAt: input.postedAt,
      }),
    },
  );

  return transaction;
}

export async function updateTransaction(
  id: string,
  input: UpdateTransactionInput,
): Promise<Transaction> {
  const { transaction } = await apiFetch<{ transaction: Transaction }>(
    `/transactions/${id}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );

  return transaction;
}

export async function deleteTransaction(id: string): Promise<void> {
  await apiFetch<null>(`/transactions/${id}`, { method: "DELETE" });
}
