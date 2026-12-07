import type { transactions } from "../../database/schema/transactions.schema";

export type TransactionKind = "income" | "expense";

export type TransactionErrorCode =
  | "invalid_account"
  | "invalid_category"
  | "category_kind_mismatch"
  | "transaction_not_found";

export class TransactionFlowError extends Error {
  constructor(readonly code: TransactionErrorCode) {
    super(code);
    this.name = "TransactionFlowError";
  }
}

export interface TransactionView {
  readonly id: string;
  readonly accountId: string;
  readonly amountIdr: number;
  readonly kind: TransactionKind;
  readonly currency: string;
  readonly description: string;
  readonly categoryId: string | null;
  readonly origin: "auto" | "manual" | "imported";
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type TransactionRow = typeof transactions.$inferSelect;
