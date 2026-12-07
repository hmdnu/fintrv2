import type {
  TransactionKind,
  TransactionRow,
  TransactionView,
} from "./transactions.types";

export class TransactionsHelper {
  private constructor() {}

  static signedAmount(amountIdr: number, kind: TransactionKind): number {
    return kind === "expense" ? -amountIdr : amountIdr;
  }

  static kindOf(amountIdr: number): TransactionKind {
    return amountIdr < 0 ? "expense" : "income";
  }

  static toView(row: TransactionRow): TransactionView {
    return {
      id: row.id,
      accountId: row.accountId,
      amountIdr: Math.abs(row.amountIdr),
      kind: TransactionsHelper.kindOf(row.amountIdr),
      currency: row.currency,
      description: row.description,
      categoryId: row.categoryId,
      origin: row.origin,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
