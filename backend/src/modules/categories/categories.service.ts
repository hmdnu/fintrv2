import { and, asc, eq, isNull, ne } from "drizzle-orm";
import { createDatabase } from "../../../database/client";
import { categories } from "../../../database/schema/categories.schema";
import { incomeSchedules } from "../../../database/schema/income-schedules.schema";
import { transactions } from "../../../database/schema/transactions.schema";
import type { AuthBindings } from "../../types/app-env.types";
import { nowIso } from "../../libs/time.lib";
import {
  categoryKindSchema,
  type CategoryKind,
  type CreateCategoryInput,
  type UpdateCategoryInput,
} from "./categories.dto";

type CategoryRow = typeof categories.$inferSelect;

export interface Category {
  readonly id: string;
  readonly name: string;
  readonly kind: CategoryKind;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type CategoryErrorCode =
  | "category_not_found"
  | "category_name_taken"
  | "category_in_use";

export class CategoryError extends Error {
  readonly name = "CategoryError";

  constructor(readonly code: CategoryErrorCode) {
    super(code);
  }
}

function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const { message, cause } = error as {
    message?: unknown;
    cause?: unknown;
  };
  if (typeof message === "string" && /unique constraint failed/i.test(message)) {
    return true;
  }

  return cause !== error && isUniqueViolation(cause);
}

export class CategoriesService {
  constructor(private readonly createDb: typeof createDatabase) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  private toCategory(row: CategoryRow): Category {
    return {
      id: row.id,
      name: row.name,
      kind: categoryKindSchema.parse(row.kind),
      createdAt: new Date(row.createdAt).toISOString(),
      updatedAt: new Date(row.updatedAt).toISOString(),
    };
  }

  private async findActiveRow(
    bindings: AuthBindings,
    userId: string,
    id: string,
  ): Promise<CategoryRow | null> {
    const rows = await this.db(bindings)
      .select()
      .from(categories)
      .where(
        and(
          eq(categories.userId, userId),
          eq(categories.id, id),
          isNull(categories.deletedAt),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  private async assertKindChangeAllowed(
    bindings: AuthBindings,
    userId: string,
    categoryId: string,
  ): Promise<void> {
    const db = this.db(bindings);
    const [transactionRows, incomeScheduleRows] = await Promise.all([
      db
        .select({ id: transactions.id })
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, userId),
            eq(transactions.categoryId, categoryId),
            isNull(transactions.deletedAt),
          ),
        )
        .limit(1),
      db
        .select({ id: incomeSchedules.id })
        .from(incomeSchedules)
        .where(
          and(
            eq(incomeSchedules.userId, userId),
            eq(incomeSchedules.categoryId, categoryId),
            isNull(incomeSchedules.deletedAt),
          ),
        )
        .limit(1),
    ]);

    if (transactionRows.length > 0 || incomeScheduleRows.length > 0) {
      throw new CategoryError("category_in_use");
    }
  }

  async create(
    bindings: AuthBindings,
    userId: string,
    input: CreateCategoryInput,
  ): Promise<Category> {
    const db = this.db(bindings);
    const name = input.name.trim();
    const existingRows = await db
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          eq(categories.userId, userId),
          eq(categories.name, name),
          isNull(categories.deletedAt),
        ),
      )
      .limit(1);
    if (existingRows.length > 0) {
      throw new CategoryError("category_name_taken");
    }

    const now = nowIso();
    try {
      const rows = await db
        .insert(categories)
        .values({
          id: crypto.randomUUID(),
          userId,
          name,
          kind: input.kind,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      const row = rows[0];
      if (!row) {
        throw new Error("Category insert returned no row");
      }
      return this.toCategory(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new CategoryError("category_name_taken");
      }
      throw error;
    }
  }

  async list(bindings: AuthBindings, userId: string): Promise<Category[]> {
    const rows = await this.db(bindings)
      .select()
      .from(categories)
      .where(and(eq(categories.userId, userId), isNull(categories.deletedAt)))
      .orderBy(asc(categories.name), asc(categories.id));
    return rows.map((row) => this.toCategory(row));
  }

  async findOne(
    bindings: AuthBindings,
    userId: string,
    id: string,
  ): Promise<Category | null> {
    const row = await this.findActiveRow(bindings, userId, id);
    return row ? this.toCategory(row) : null;
  }

  async update(
    bindings: AuthBindings,
    userId: string,
    id: string,
    input: UpdateCategoryInput,
  ): Promise<Category> {
    const existing = await this.findActiveRow(bindings, userId, id);
    if (!existing) {
      throw new CategoryError("category_not_found");
    }

    const db = this.db(bindings);
    const name = input.name?.trim();
    if (name !== undefined && name !== existing.name) {
      const duplicateRows = await db
        .select({ id: categories.id })
        .from(categories)
        .where(
          and(
            eq(categories.userId, userId),
            eq(categories.name, name),
            ne(categories.id, id),
            isNull(categories.deletedAt),
          ),
        )
        .limit(1);
      if (duplicateRows.length > 0) {
        throw new CategoryError("category_name_taken");
      }
    }

    if (input.kind !== undefined && input.kind !== existing.kind) {
      await this.assertKindChangeAllowed(bindings, userId, id);
    }

    const changes: {
      name?: string;
      kind?: CategoryKind;
      updatedAt: string;
    } = { updatedAt: nowIso() };
    if (name !== undefined) {
      changes.name = name;
    }
    if (input.kind !== undefined) {
      changes.kind = input.kind;
    }

    try {
      const rows = await db
        .update(categories)
        .set(changes)
        .where(
          and(
            eq(categories.userId, userId),
            eq(categories.id, id),
            isNull(categories.deletedAt),
          ),
        )
        .returning();
      const row = rows[0];
      if (!row) {
        throw new CategoryError("category_not_found");
      }
      return this.toCategory(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new CategoryError("category_name_taken");
      }
      throw error;
    }
  }

  async remove(bindings: AuthBindings, userId: string, id: string): Promise<void> {
    const existing = await this.findActiveRow(bindings, userId, id);
    if (!existing) {
      throw new CategoryError("category_not_found");
    }

    const activeSchedules = await this.db(bindings)
      .select({ id: incomeSchedules.id })
      .from(incomeSchedules)
      .where(
        and(
          eq(incomeSchedules.userId, userId),
          eq(incomeSchedules.categoryId, id),
          isNull(incomeSchedules.deletedAt),
        ),
      )
      .limit(1);
    if (activeSchedules.length > 0) {
      throw new CategoryError("category_in_use");
    }

    const now = nowIso();
    const rows = await this.db(bindings)
      .update(categories)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          eq(categories.userId, userId),
          eq(categories.id, id),
          isNull(categories.deletedAt),
        ),
      )
      .returning({ id: categories.id });
    if (!rows[0]) {
      throw new CategoryError("category_not_found");
    }
  }
}
