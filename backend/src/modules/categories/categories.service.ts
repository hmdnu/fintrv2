import { and, asc, eq, isNull, ne } from "drizzle-orm";

import type { Database } from "../../database/client";
import { categories } from "../../database/schema/categories.schema";
import { isUniqueViolation } from "../../lib/database-errors";
import type { TransactionsService } from "../transactions";
import type {
  CreateCategoryInput,
  UpdateCategoryInput,
} from "./categories.dto";
import { CategoriesHelper } from "./categories.helper";
import { CategoryFlowError } from "./categories.types";
import type { CategoryRow, CategoryView } from "./categories.types";

export class CategoriesService {
  constructor(
    private readonly db: Database,
    private readonly transactions: TransactionsService,
  ) {}

  async create(
    userId: string,
    input: CreateCategoryInput,
  ): Promise<CategoryView> {
    await this.assertNameAvailable(userId, input.name);

    let rows: CategoryRow[];
    try {
      rows = await this.db
        .insert(categories)
        .values({
          id: crypto.randomUUID(),
          userId,
          name: input.name,
          kind: input.kind,
          createdAt: new Date(),
        })
        .returning();
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new CategoryFlowError("category_name_taken");
      }
      throw err;
    }

    const row = rows.at(0);
    if (!row) {
      throw new Error("category insert returned no row");
    }

    return CategoriesHelper.toView(row);
  }

  async list(userId: string): Promise<CategoryView[]> {
    const rows = await this.db
      .select()
      .from(categories)
      .where(
        and(eq(categories.userId, userId), isNull(categories.deletedAt)),
      )
      .orderBy(asc(categories.name), asc(categories.id));

    return rows.map((row) => CategoriesHelper.toView(row));
  }

  async findOne(userId: string, id: string): Promise<CategoryView | null> {
    const row = await this.findOwned(userId, id);
    return row ? CategoriesHelper.toView(row) : null;
  }

  async update(
    userId: string,
    id: string,
    input: UpdateCategoryInput,
  ): Promise<CategoryView> {
    const existing = await this.findOwned(userId, id);
    if (!existing) {
      throw new CategoryFlowError("category_not_found");
    }

    if (input.name !== undefined && input.name !== existing.name) {
      await this.assertNameAvailable(userId, input.name, id);
    }

    if (
      input.kind !== undefined &&
      input.kind !== existing.kind &&
      (await this.transactions.hasActiveTransactionsForCategory(userId, id))
    ) {
      throw new CategoryFlowError("category_in_use");
    }

    const values: Partial<typeof categories.$inferInsert> = {};
    if (input.name !== undefined) {
      values.name = input.name;
    }
    if (input.kind !== undefined) {
      values.kind = input.kind;
    }

    let rows: CategoryRow[];
    try {
      rows = await this.db
        .update(categories)
        .set(values)
        .where(
          and(
            eq(categories.userId, userId),
            eq(categories.id, id),
            isNull(categories.deletedAt),
          ),
        )
        .returning();
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new CategoryFlowError("category_name_taken");
      }
      throw err;
    }

    const row = rows.at(0);
    if (!row) {
      throw new CategoryFlowError("category_not_found");
    }

    return CategoriesHelper.toView(row);
  }

  async remove(userId: string, id: string): Promise<void> {
    const rows = await this.db
      .update(categories)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(categories.userId, userId),
          eq(categories.id, id),
          isNull(categories.deletedAt),
        ),
      )
      .returning({ id: categories.id });

    if (rows.length === 0) {
      throw new CategoryFlowError("category_not_found");
    }
  }

  private async findOwned(
    userId: string,
    id: string,
  ): Promise<CategoryRow | undefined> {
    const rows = await this.db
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

    return rows.at(0);
  }

  private async assertNameAvailable(
    userId: string,
    name: string,
    excludeId?: string,
  ): Promise<void> {
    const rows = await this.db
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          eq(categories.userId, userId),
          eq(categories.name, name),
          isNull(categories.deletedAt),
          excludeId === undefined ? undefined : ne(categories.id, excludeId),
        ),
      )
      .limit(1);

    if (rows.length > 0) {
      throw new CategoryFlowError("category_name_taken");
    }
  }
}
