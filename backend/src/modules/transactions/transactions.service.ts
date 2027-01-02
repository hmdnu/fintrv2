import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  or,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { createDatabase } from "../../../database/client";
import { categories } from "../../../database/schema/categories.schema";
import { transactions } from "../../../database/schema/transactions.schema";
import type { AuthBindings } from "../../types/app-env.types";
import {
  zonedDayRange,
  zonedMonthRange,
} from "../../libs/zoned-date.lib";
import { isoFromEpoch, nowIso } from "../../libs/time.lib";
import {
  matchesNormalizedSearch,
  normalizeSearch,
} from "../../libs/search.lib";
import {
  categoryKindSchema,
  type CategoryKind,
} from "../categories/categories.dto";
import {
  transactionKindSchema,
  transactionOriginSchema,
  type CreateTransactionInput,
  type ListTransactionsQuery,
  type TransactionKind,
  type TransactionOrigin,
  type UpdateTransactionInput,
} from "./transactions.dto";
import { getTransactionSearchValues } from "./transaction-search";

const EDITABLE_TRANSACTION_ORIGINS = [
  "manual",
  "gmail",
  "scheduled",
] as const;
const DELETABLE_TRANSACTION_ORIGINS = ["manual", "gmail"] as const;
const SEARCH_BATCH_SIZE = 250;

type TransactionRow = typeof transactions.$inferSelect;
type TransactionChanges = Partial<
  Pick<
    typeof transactions.$inferInsert,
    | "categoryId"
    | "kind"
    | "amount"
    | "currency"
    | "merchant"
    | "postedAt"
    | "updatedAt"
    | "localModifiedAt"
  >
>;

export interface Transaction {
  readonly id: string;
  readonly categoryId: string | null;
  readonly kind: TransactionKind;
  readonly amount: number;
  readonly currency: string;
  readonly merchant: string | null;
  readonly postedAt: string;
  readonly origin: TransactionOrigin;
  readonly createdAt: string;
  readonly updatedAt: string;
}

type TransactionErrorCode =
  | "transaction_not_found"
  | "transaction_read_only"
  | "invalid_category"
  | "category_kind_mismatch"
  | "invalid_transaction_kind";

export class TransactionError extends Error {
  readonly name = "TransactionError";

  constructor(readonly code: TransactionErrorCode) {
    super(code);
  }
}

export class TransactionsService {
  constructor(private readonly createDb: typeof createDatabase) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  private toTransaction(row: TransactionRow): Transaction {
    const kind = transactionKindSchema.parse(row.kind);
    return {
      id: row.id,
      categoryId: kind === "transfer" ? null : row.categoryId,
      kind,
      amount: row.amount,
      currency: row.currency,
      merchant: row.merchant,
      postedAt: new Date(row.postedAt).toISOString(),
      origin: transactionOriginSchema.parse(row.origin),
      createdAt: new Date(row.createdAt).toISOString(),
      updatedAt: new Date(row.updatedAt).toISOString(),
    };
  }

  private async findActiveRow(
    bindings: AuthBindings,
    userId: string,
    id: string,
  ): Promise<TransactionRow | null> {
    const rows = await this.db(bindings)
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
    return rows[0] ?? null;
  }

  private async assertCategoryMatches(
    bindings: AuthBindings,
    userId: string,
    categoryId: string,
    kind: CategoryKind,
  ): Promise<void> {
    const rows = await this.db(bindings)
      .select({ kind: categories.kind })
      .from(categories)
      .where(
        and(
          eq(categories.id, categoryId),
          eq(categories.userId, userId),
          isNull(categories.deletedAt),
        ),
      )
      .limit(1);
    const category = rows[0];
    if (!category) {
      throw new TransactionError("invalid_category");
    }
    if (categoryKindSchema.parse(category.kind) !== kind) {
      throw new TransactionError("category_kind_mismatch");
    }
  }

  async create(
    bindings: AuthBindings,
    userId: string,
    input: CreateTransactionInput,
  ): Promise<Transaction> {
    if (input.categoryId != null) {
      await this.assertCategoryMatches(
        bindings,
        userId,
        input.categoryId,
        input.kind,
      );
    }

    const now = nowIso();
    const rows = await this.db(bindings)
      .insert(transactions)
      .values({
        id: crypto.randomUUID(),
        userId,
        categoryId: input.categoryId ?? null,
        kind: input.kind,
        amount: input.amount,
        currency: input.currency,
        merchant: input.merchant ?? null,
        postedAt: isoFromEpoch(input.postedAt),
        origin: "manual",
        parserId: null,
        rawEventId: null,
        incomeScheduleId: null,
        externalRef: null,
        scheduledFor: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      })
      .returning();
    const row = rows[0];
    if (!row) {
      throw new Error("Transaction insert returned no row");
    }
    return this.toTransaction(row);
  }

  async list(
    bindings: AuthBindings,
    userId: string,
    timeZone: string,
    query: ListTransactionsQuery,
  ): Promise<Transaction[]> {
    const conditions: SQL[] = [
      eq(transactions.userId, userId),
      isNull(transactions.deletedAt),
    ];
    if (query.month !== undefined) {
      const range = zonedMonthRange(query.month, timeZone);
      conditions.push(
        gte(transactions.postedAt, isoFromEpoch(range.startEpochMs)),
        lt(transactions.postedAt, isoFromEpoch(range.endEpochMs)),
      );
    }
    if (query.date !== undefined) {
      const range = zonedDayRange(query.date, timeZone);
      conditions.push(
        gte(transactions.postedAt, isoFromEpoch(range.startEpochMs)),
        lt(transactions.postedAt, isoFromEpoch(range.endEpochMs)),
      );
    }
    const orderBy =
      query.order === "asc"
        ? [asc(transactions.postedAt), asc(transactions.id)]
        : [desc(transactions.postedAt), desc(transactions.id)];
    const normalizedSearch = normalizeSearch(query.search);
    if (normalizedSearch.length === 0) {
      const rows = await this.db(bindings)
        .select()
        .from(transactions)
        .where(and(...conditions))
        .orderBy(...orderBy)
        .limit(query.limit)
        .offset(query.offset);
      return rows.map((row) => this.toTransaction(row));
    }

    const categoryRows = await this.db(bindings)
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(
        and(
          eq(categories.userId, userId),
          isNull(categories.deletedAt),
        ),
      );
    const categoryNames = new Map(
      categoryRows.map((category) => [category.id, category.name]),
    );

    const matches: Transaction[] = [];
    let skipped = 0;
    let cursor: { postedAt: string; id: string } | null = null;
    while (matches.length < query.limit) {
      const batchConditions = [...conditions];
      if (cursor) {
        const cursorCondition =
          query.order === "asc"
            ? or(
                gt(transactions.postedAt, cursor.postedAt),
                and(
                  eq(transactions.postedAt, cursor.postedAt),
                  gt(transactions.id, cursor.id),
                ),
              )
            : or(
                lt(transactions.postedAt, cursor.postedAt),
                and(
                  eq(transactions.postedAt, cursor.postedAt),
                  lt(transactions.id, cursor.id),
                ),
              );
        if (cursorCondition) {
          batchConditions.push(cursorCondition);
        }
      }
      const rows = await this.db(bindings)
        .select()
        .from(transactions)
        .where(and(...batchConditions))
        .orderBy(...orderBy)
        .limit(SEARCH_BATCH_SIZE);
      if (rows.length === 0) {
        break;
      }
      for (const row of rows) {
        const transaction = this.toTransaction(row);
        const categoryName =
          transaction.categoryId === null
            ? null
            : categoryNames.get(transaction.categoryId);
        const values = getTransactionSearchValues(
          transaction,
          categoryName,
          timeZone,
        );
        if (!matchesNormalizedSearch(values, normalizedSearch)) {
          continue;
        }
        if (skipped < query.offset) {
          skipped += 1;
          continue;
        }
        matches.push(transaction);
        if (matches.length >= query.limit) {
          break;
        }
      }
      if (rows.length < SEARCH_BATCH_SIZE) {
        break;
      }
      const last = rows[rows.length - 1];
      if (!last) {
        break;
      }
      cursor = { postedAt: last.postedAt, id: last.id };
    }
    return matches;
  }

  async findOne(
    bindings: AuthBindings,
    userId: string,
    id: string,
  ): Promise<Transaction | null> {
    const row = await this.findActiveRow(bindings, userId, id);
    return row ? this.toTransaction(row) : null;
  }

  async update(
    bindings: AuthBindings,
    userId: string,
    id: string,
    input: UpdateTransactionInput,
  ): Promise<Transaction> {
    const existing = await this.findActiveRow(bindings, userId, id);
    if (!existing) {
      throw new TransactionError("transaction_not_found");
    }
    if (
      existing.origin !== "manual" &&
      existing.origin !== "gmail" &&
      existing.origin !== "scheduled"
    ) {
      throw new TransactionError("transaction_read_only");
    }

    const existingKind = transactionKindSchema.parse(existing.kind);
    const effectiveKind = input.kind ?? existingKind;
    const existingCategoryId =
      existingKind === "transfer" ? null : existing.categoryId;
    const effectiveCategoryId =
      effectiveKind === "transfer"
        ? null
        : input.categoryId !== undefined
          ? input.categoryId
          : existingCategoryId;
    if (existing.origin === "manual" && effectiveKind === "transfer") {
      throw new TransactionError("invalid_transaction_kind");
    }
    if (existing.origin === "scheduled" && effectiveKind !== "income") {
      throw new TransactionError("invalid_transaction_kind");
    }
    if (
      effectiveKind !== "transfer" &&
      (input.kind !== undefined || input.categoryId !== undefined) &&
      effectiveCategoryId !== null
    ) {
      await this.assertCategoryMatches(
        bindings,
        userId,
        effectiveCategoryId,
        effectiveKind,
      );
    }

    const now = nowIso();
    const changes: TransactionChanges = { updatedAt: now };
    if (existing.origin === "gmail") {
      changes.localModifiedAt = now;
    }
    if (
      effectiveKind === "transfer" ||
      existingKind === "transfer" ||
      input.categoryId !== undefined
    ) {
      changes.categoryId = effectiveCategoryId;
    }
    if (input.kind !== undefined) {
      changes.kind = input.kind;
    }
    if (input.amount !== undefined) {
      changes.amount = input.amount;
    }
    if (input.currency !== undefined) {
      changes.currency = input.currency;
    }
    if (input.merchant !== undefined) {
      changes.merchant = input.merchant;
    }
    if (input.postedAt !== undefined) {
      changes.postedAt = isoFromEpoch(input.postedAt);
    }

    const rows = await this.db(bindings)
      .update(transactions)
      .set(changes)
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.id, id),
          inArray(transactions.origin, EDITABLE_TRANSACTION_ORIGINS),
          isNull(transactions.deletedAt),
        ),
      )
      .returning();
    const row = rows[0];
    if (!row) {
      throw new TransactionError("transaction_not_found");
    }
    return this.toTransaction(row);
  }

  async remove(
    bindings: AuthBindings,
    userId: string,
    id: string,
  ): Promise<void> {
    const existing = await this.findActiveRow(bindings, userId, id);
    if (!existing) {
      throw new TransactionError("transaction_not_found");
    }
    if (existing.origin !== "manual" && existing.origin !== "gmail") {
      throw new TransactionError("transaction_read_only");
    }

    const now = nowIso();
    const rows = await this.db(bindings)
      .update(transactions)
      .set({
        deletedAt: now,
        updatedAt: now,
        ...(existing.origin === "gmail" ? { localModifiedAt: now } : {}),
      })
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.id, id),
          inArray(transactions.origin, DELETABLE_TRANSACTION_ORIGINS),
          isNull(transactions.deletedAt),
        ),
      )
      .returning({ id: transactions.id });
    if (!rows[0]) {
      throw new TransactionError("transaction_not_found");
    }
  }
}
