import { and, desc, eq, isNull } from "drizzle-orm";

import type { Database } from "../../database/client";
import { categories } from "../../database/schema/categories.schema";
import { transactions } from "../../database/schema/transactions.schema";
import type { AccountsService } from "../accounts";
import type {
  CreateTransactionInput,
  ListTransactionsQuery,
  UpdateTransactionInput,
} from "./transactions.dto";
import { TransactionsHelper } from "./transactions.helper";
import { TransactionFlowError } from "./transactions.types";
import type { TransactionKind, TransactionView } from "./transactions.types";

export class TransactionsService {
  constructor(
    private readonly db: Database,
    private readonly accounts: AccountsService,
  ) {}

  async create(
    userId: string,
    input: CreateTransactionInput,
  ): Promise<TransactionView> {
    await this.assertAccountOwned(userId, input.accountId);
    await this.assertCategoryMatches(userId, input.categoryId, input.kind);

    const now = new Date();
    const rows = await this.db
      .insert(transactions)
      .values({
        id: crypto.randomUUID(),
        userId,
        accountId: input.accountId,
        postedAt: now,
        amountIdr: TransactionsHelper.signedAmount(input.amountIdr, input.kind),
        description: input.description,
        merchant: null,
        categoryId: input.categoryId,
        origin: "manual",
        status: "confirmed",
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const row = rows.at(0);
    if (!row) {
      throw new Error("transaction insert returned no row");
    }

    return TransactionsHelper.toView(row);
  }

  async list(
    userId: string,
    query: ListTransactionsQuery,
  ): Promise<TransactionView[]> {
    const conditions = [
      eq(transactions.userId, userId),
      isNull(transactions.deletedAt),
    ];
    if (query.accountId !== undefined) {
      conditions.push(eq(transactions.accountId, query.accountId));
    }
    if (query.categoryId !== undefined) {
      conditions.push(eq(transactions.categoryId, query.categoryId));
    }

    const rows = await this.db
      .select()
      .from(transactions)
      .where(and(...conditions))
      .orderBy(desc(transactions.postedAt), desc(transactions.id))
      .limit(query.limit)
      .offset(query.offset);

    return rows.map((row) => TransactionsHelper.toView(row));
  }

  async findOne(userId: string, id: string): Promise<TransactionView | null> {
    const rows = await this.db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.id, id),
          isNull(transactions.deletedAt),
        ),
      )
      .limit(1);

    const row = rows.at(0);
    return row ? TransactionsHelper.toView(row) : null;
  }

  async update(
    userId: string,
    id: string,
    input: UpdateTransactionInput,
  ): Promise<TransactionView> {
    const existingRows = await this.db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.id, id),
          eq(transactions.origin, "manual"),
          isNull(transactions.deletedAt),
        ),
      )
      .limit(1);

    const existing = existingRows.at(0);
    if (!existing) {
      throw new TransactionFlowError("transaction_not_found");
    }

    if (input.accountId !== undefined) {
      await this.assertAccountOwned(userId, input.accountId);
    }

    const effectiveKind =
      input.kind ?? TransactionsHelper.kindOf(existing.amountIdr);
    const effectiveMagnitude =
      input.amountIdr ?? Math.abs(existing.amountIdr);
    const effectiveCategoryId = input.categoryId ?? existing.categoryId;

    if (
      effectiveCategoryId !== null &&
      (input.categoryId !== undefined || input.kind !== undefined)
    ) {
      await this.assertCategoryMatches(
        userId,
        effectiveCategoryId,
        effectiveKind,
      );
    }

    const values: Partial<typeof transactions.$inferInsert> = {
      amountIdr: TransactionsHelper.signedAmount(
        effectiveMagnitude,
        effectiveKind,
      ),
      updatedAt: new Date(),
    };
    if (input.accountId !== undefined) {
      values.accountId = input.accountId;
    }
    if (input.categoryId !== undefined) {
      values.categoryId = input.categoryId;
    }
    if (input.description !== undefined) {
      values.description = input.description;
    }

    const rows = await this.db
      .update(transactions)
      .set(values)
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.id, id),
          eq(transactions.origin, "manual"),
          isNull(transactions.deletedAt),
        ),
      )
      .returning();

    const row = rows.at(0);
    if (!row) {
      throw new TransactionFlowError("transaction_not_found");
    }

    return TransactionsHelper.toView(row);
  }

  async remove(userId: string, id: string): Promise<void> {
    const now = new Date();
    const rows = await this.db
      .update(transactions)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.id, id),
          eq(transactions.origin, "manual"),
          isNull(transactions.deletedAt),
        ),
      )
      .returning({ id: transactions.id });

    if (rows.length === 0) {
      throw new TransactionFlowError("transaction_not_found");
    }
  }

  async hasActiveTransactionsForCategory(
    userId: string,
    categoryId: string,
  ): Promise<boolean> {
    const rows = await this.db
      .select({ id: transactions.id })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.categoryId, categoryId),
          isNull(transactions.deletedAt),
        ),
      )
      .limit(1);

    return rows.length > 0;
  }

  private async assertAccountOwned(
    userId: string,
    accountId: string,
  ): Promise<void> {
    const account = await this.accounts.findOwned(userId, accountId);
    if (!account) {
      throw new TransactionFlowError("invalid_account");
    }
  }

  private async assertCategoryMatches(
    userId: string,
    categoryId: string,
    kind: TransactionKind,
  ): Promise<void> {
    const rows = await this.db
      .select({ id: categories.id, kind: categories.kind })
      .from(categories)
      .where(
        and(
          eq(categories.id, categoryId),
          eq(categories.userId, userId),
          isNull(categories.deletedAt),
        ),
      )
      .limit(1);

    const category = rows.at(0);
    if (!category) {
      throw new TransactionFlowError("invalid_category");
    }

    if (category.kind !== kind) {
      throw new TransactionFlowError("category_kind_mismatch");
    }
  }
}
