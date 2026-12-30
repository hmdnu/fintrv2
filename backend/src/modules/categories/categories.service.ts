import { and, asc, eq, isNull, ne } from "drizzle-orm";
import { createDatabase } from "../../../database/client";
import { categories } from "../../../database/schema/categories.schema";
import { incomeSchedules } from "../../../database/schema/income-schedules.schema";
import { merchantRules } from "../../../database/schema/merchant-rules.schema";
import { transactions } from "../../../database/schema/transactions.schema";
import type { AuthBindings } from "../../types/app-env.types";
import {
  matchesNormalizedSearch,
  normalizeSearch,
} from "../../libs/search.lib";
import { nowIso } from "../../libs/time.lib";
import {
  categoryKindSchema,
  type CategoryKind,
  type CreateCategoryInput,
  type CreateMerchantRuleInput,
  type ListCategoriesQuery,
  type UpdateCategoryInput,
  type UpdateMerchantRuleInput,
} from "./categories.dto";
import { normalizeMerchant } from "./merchant-rule-matcher";

type CategoryRow = typeof categories.$inferSelect;
type MerchantRuleRow = typeof merchantRules.$inferSelect;

interface Category {
  readonly id: string;
  readonly name: string;
  readonly kind: CategoryKind;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface MerchantRule {
  readonly id: string;
  readonly categoryId: string;
  readonly merchant: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

type CategoryErrorCode =
  | "category_not_found"
  | "category_name_taken"
  | "category_in_use"
  | "merchant_rule_not_found"
  | "merchant_rule_taken"
  | "merchant_rule_income";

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

  private toMerchantRule(row: MerchantRuleRow): MerchantRule {
    return {
      id: row.id,
      categoryId: row.categoryId,
      merchant: row.merchant,
      createdAt: new Date(row.createdAt).toISOString(),
      updatedAt: new Date(row.updatedAt).toISOString(),
    };
  }

  private async assertActiveCategory(
    bindings: AuthBindings,
    userId: string,
    categoryId: string,
  ): Promise<CategoryRow> {
    const category = await this.findActiveRow(bindings, userId, categoryId);
    if (!category) {
      throw new CategoryError("category_not_found");
    }
    return category;
  }

  private assertExpenseCategory(category: CategoryRow): void {
    if (category.kind !== "expense") {
      throw new CategoryError("merchant_rule_income");
    }
  }

  private async findActiveMerchantRule(
    bindings: AuthBindings,
    userId: string,
    categoryId: string,
    ruleId: string,
  ): Promise<MerchantRuleRow | null> {
    const rows = await this.db(bindings)
      .select()
      .from(merchantRules)
      .where(
        and(
          eq(merchantRules.userId, userId),
          eq(merchantRules.categoryId, categoryId),
          eq(merchantRules.id, ruleId),
          isNull(merchantRules.deletedAt),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  private async assertMerchantRuleAvailable(
    bindings: AuthBindings,
    userId: string,
    normalizedMerchant: string,
    excludeRuleId?: string,
  ): Promise<void> {
    const rows = await this.db(bindings)
      .select({ id: merchantRules.id })
      .from(merchantRules)
      .where(
        and(
          eq(merchantRules.userId, userId),
          eq(merchantRules.normalizedMerchant, normalizedMerchant),
          isNull(merchantRules.deletedAt),
          excludeRuleId === undefined
            ? undefined
            : ne(merchantRules.id, excludeRuleId),
        ),
      )
      .limit(1);
    if (rows.length > 0) {
      throw new CategoryError("merchant_rule_taken");
    }
  }

  private async assertKindChangeAllowed(
    bindings: AuthBindings,
    userId: string,
    categoryId: string,
  ): Promise<void> {
    const db = this.db(bindings);
    const [transactionRows, incomeScheduleRows, merchantRuleRows] =
      await Promise.all([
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
        db
          .select({ id: merchantRules.id })
          .from(merchantRules)
          .where(
            and(
              eq(merchantRules.userId, userId),
              eq(merchantRules.categoryId, categoryId),
              isNull(merchantRules.deletedAt),
            ),
          )
          .limit(1),
      ]);

    if (
      transactionRows.length > 0 ||
      incomeScheduleRows.length > 0 ||
      merchantRuleRows.length > 0
    ) {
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

  async list(
    bindings: AuthBindings,
    userId: string,
    query: ListCategoriesQuery,
  ): Promise<Category[]> {
    const normalizedSearch = normalizeSearch(query.search);
    const db = this.db(bindings);
    const rows = await db
      .select()
      .from(categories)
      .where(and(eq(categories.userId, userId), isNull(categories.deletedAt)))
      .orderBy(asc(categories.name), asc(categories.id));
    const items = rows.map((row) => this.toCategory(row));
    if (normalizedSearch.length === 0) {
      return items;
    }

    const ruleRows = await db
      .select({
        categoryId: merchantRules.categoryId,
        merchant: merchantRules.merchant,
      })
      .from(merchantRules)
      .innerJoin(
        categories,
        and(
          eq(merchantRules.categoryId, categories.id),
          eq(categories.userId, userId),
          isNull(categories.deletedAt),
        ),
      )
      .where(
        and(
          eq(merchantRules.userId, userId),
          isNull(merchantRules.deletedAt),
        ),
      );

    const ruleTextByCategoryId = new Map<string, string[]>();
    for (const rule of ruleRows) {
      const rules = ruleTextByCategoryId.get(rule.categoryId);
      if (rules) {
        rules.push(rule.merchant);
      } else {
        ruleTextByCategoryId.set(rule.categoryId, [rule.merchant]);
      }
    }

    return items.filter((category) =>
      matchesNormalizedSearch(
        [category.name, ...(ruleTextByCategoryId.get(category.id) ?? [])],
        normalizedSearch,
      ),
    );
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
    const db = this.db(bindings);
    const [rows] = await db.batch([
      db
        .update(categories)
        .set({ deletedAt: now, updatedAt: now })
        .where(
          and(
            eq(categories.userId, userId),
            eq(categories.id, id),
            isNull(categories.deletedAt),
          ),
        )
        .returning({ id: categories.id }),
      db
        .update(merchantRules)
        .set({ deletedAt: now, updatedAt: now })
        .where(
          and(
            eq(merchantRules.userId, userId),
            eq(merchantRules.categoryId, id),
            isNull(merchantRules.deletedAt),
          ),
        ),
    ]);
    if (!rows[0]) {
      throw new CategoryError("category_not_found");
    }
  }

  async listMerchantRules(
    bindings: AuthBindings,
    userId: string,
    categoryId: string,
  ): Promise<MerchantRule[]> {
    await this.assertActiveCategory(bindings, userId, categoryId);
    const rows = await this.db(bindings)
      .select()
      .from(merchantRules)
      .where(
        and(
          eq(merchantRules.userId, userId),
          eq(merchantRules.categoryId, categoryId),
          isNull(merchantRules.deletedAt),
        ),
      )
      .orderBy(asc(merchantRules.merchant), asc(merchantRules.id));
    return rows.map((row) => this.toMerchantRule(row));
  }

  async createMerchantRule(
    bindings: AuthBindings,
    userId: string,
    categoryId: string,
    input: CreateMerchantRuleInput,
  ): Promise<MerchantRule> {
    const category = await this.assertActiveCategory(
      bindings,
      userId,
      categoryId,
    );
    this.assertExpenseCategory(category);
    const merchant = input.merchant.trim();
    const normalizedMerchant = normalizeMerchant(merchant);
    await this.assertMerchantRuleAvailable(
      bindings,
      userId,
      normalizedMerchant,
    );

    const now = nowIso();
    try {
      const rows = await this.db(bindings)
        .insert(merchantRules)
        .values({
          id: crypto.randomUUID(),
          userId,
          categoryId,
          merchant,
          normalizedMerchant,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      const row = rows[0];
      if (!row) {
        throw new Error("Merchant rule insert returned no row");
      }
      return this.toMerchantRule(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new CategoryError("merchant_rule_taken");
      }
      throw error;
    }
  }

  async updateMerchantRule(
    bindings: AuthBindings,
    userId: string,
    categoryId: string,
    ruleId: string,
    input: UpdateMerchantRuleInput,
  ): Promise<MerchantRule> {
    const category = await this.assertActiveCategory(
      bindings,
      userId,
      categoryId,
    );
    const existing = await this.findActiveMerchantRule(
      bindings,
      userId,
      categoryId,
      ruleId,
    );
    if (!existing) {
      throw new CategoryError("merchant_rule_not_found");
    }
    this.assertExpenseCategory(category);

    const merchant = input.merchant?.trim();
    const normalizedMerchant =
      merchant === undefined ? undefined : normalizeMerchant(merchant);
    if (
      normalizedMerchant !== undefined &&
      normalizedMerchant !== existing.normalizedMerchant
    ) {
      await this.assertMerchantRuleAvailable(
        bindings,
        userId,
        normalizedMerchant,
        ruleId,
      );
    }

    const changes: {
      merchant?: string;
      normalizedMerchant?: string;
      updatedAt: string;
    } = { updatedAt: nowIso() };
    if (merchant !== undefined && normalizedMerchant !== undefined) {
      changes.merchant = merchant;
      changes.normalizedMerchant = normalizedMerchant;
    }

    try {
      const rows = await this.db(bindings)
        .update(merchantRules)
        .set(changes)
        .where(
          and(
            eq(merchantRules.userId, userId),
            eq(merchantRules.categoryId, categoryId),
            eq(merchantRules.id, ruleId),
            isNull(merchantRules.deletedAt),
          ),
        )
        .returning();
      const row = rows[0];
      if (!row) {
        throw new CategoryError("merchant_rule_not_found");
      }
      return this.toMerchantRule(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new CategoryError("merchant_rule_taken");
      }
      throw error;
    }
  }

  async deleteMerchantRule(
    bindings: AuthBindings,
    userId: string,
    categoryId: string,
    ruleId: string,
  ): Promise<void> {
    await this.assertActiveCategory(bindings, userId, categoryId);
    const now = nowIso();
    const rows = await this.db(bindings)
      .update(merchantRules)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          eq(merchantRules.userId, userId),
          eq(merchantRules.categoryId, categoryId),
          eq(merchantRules.id, ruleId),
          isNull(merchantRules.deletedAt),
        ),
      )
      .returning({ id: merchantRules.id });
    if (!rows[0]) {
      throw new CategoryError("merchant_rule_not_found");
    }
  }
}
