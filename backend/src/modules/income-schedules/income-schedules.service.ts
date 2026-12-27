import { and, asc, eq, isNull } from "drizzle-orm";
import { createDatabase } from "../../../database/client";
import { categories } from "../../../database/schema/categories.schema";
import { incomeSchedules } from "../../../database/schema/income-schedules.schema";
import type { AuthBindings } from "../../types/app-env.types";
import { isoFromEpoch } from "../../libs/time.lib";
import { categoryKindSchema } from "../categories/categories.dto";
import type {
  CreateIncomeScheduleInput,
  UpdateIncomeScheduleInput,
} from "./income-schedules.dto";

type IncomeScheduleRow = typeof incomeSchedules.$inferSelect;
type IncomeScheduleChanges = Partial<
  Pick<
    typeof incomeSchedules.$inferInsert,
    | "categoryId"
    | "amount"
    | "currency"
    | "description"
    | "dayOfMonth"
    | "timeOfDay"
    | "updatedAt"
  >
>;

export interface IncomeSchedule {
  readonly id: string;
  readonly categoryId: string | null;
  readonly amount: number;
  readonly currency: string;
  readonly description: string;
  readonly dayOfMonth: number;
  readonly timeOfDay: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type IncomeScheduleErrorCode =
  | "income_schedule_not_found"
  | "invalid_category"
  | "category_kind_mismatch";

export class IncomeScheduleError extends Error {
  readonly name = "IncomeScheduleError";

  constructor(readonly code: IncomeScheduleErrorCode) {
    super(code);
  }
}

export class IncomeSchedulesService {
  constructor(
    private readonly createDb: typeof createDatabase,
    private readonly now: () => number,
  ) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  private toIncomeSchedule(row: IncomeScheduleRow): IncomeSchedule {
    return {
      id: row.id,
      categoryId: row.categoryId,
      amount: row.amount,
      currency: row.currency,
      description: row.description,
      dayOfMonth: row.dayOfMonth,
      timeOfDay: row.timeOfDay,
      createdAt: new Date(row.createdAt).toISOString(),
      updatedAt: new Date(row.updatedAt).toISOString(),
    };
  }

  private async findActiveRow(
    bindings: AuthBindings,
    userId: string,
    id: string,
  ): Promise<IncomeScheduleRow | null> {
    const rows = await this.db(bindings)
      .select()
      .from(incomeSchedules)
      .where(
        and(
          eq(incomeSchedules.userId, userId),
          eq(incomeSchedules.id, id),
          isNull(incomeSchedules.deletedAt),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  private async assertCategoryMatches(
    bindings: AuthBindings,
    userId: string,
    categoryId: string,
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
      throw new IncomeScheduleError("invalid_category");
    }
    if (categoryKindSchema.parse(category.kind) !== "income") {
      throw new IncomeScheduleError("category_kind_mismatch");
    }
  }

  async create(
    bindings: AuthBindings,
    userId: string,
    input: CreateIncomeScheduleInput,
  ): Promise<IncomeSchedule> {
    if (input.categoryId != null) {
      await this.assertCategoryMatches(
        bindings,
        userId,
        input.categoryId,
      );
    }

    const now = isoFromEpoch(this.now());
    const rows = await this.db(bindings)
      .insert(incomeSchedules)
      .values({
        id: crypto.randomUUID(),
        userId,
        categoryId: input.categoryId ?? null,
        amount: input.amount,
        currency: input.currency,
        description: input.description,
        dayOfMonth: input.dayOfMonth,
        timeOfDay: input.timeOfDay,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      })
      .returning();
    const row = rows[0];
    if (!row) {
      throw new Error("Income schedule insert returned no row");
    }
    return this.toIncomeSchedule(row);
  }

  async list(
    bindings: AuthBindings,
    userId: string,
  ): Promise<IncomeSchedule[]> {
    const rows = await this.db(bindings)
      .select()
      .from(incomeSchedules)
      .where(
        and(
          eq(incomeSchedules.userId, userId),
          isNull(incomeSchedules.deletedAt),
        ),
      )
      .orderBy(
        asc(incomeSchedules.dayOfMonth),
        asc(incomeSchedules.timeOfDay),
        asc(incomeSchedules.id),
      );
    return rows.map((row) => this.toIncomeSchedule(row));
  }

  async findOne(
    bindings: AuthBindings,
    userId: string,
    id: string,
  ): Promise<IncomeSchedule | null> {
    const row = await this.findActiveRow(bindings, userId, id);
    return row ? this.toIncomeSchedule(row) : null;
  }

  async update(
    bindings: AuthBindings,
    userId: string,
    id: string,
    input: UpdateIncomeScheduleInput,
  ): Promise<IncomeSchedule> {
    const existing = await this.findActiveRow(bindings, userId, id);
    if (!existing) {
      throw new IncomeScheduleError("income_schedule_not_found");
    }
    if (input.categoryId != null) {
      await this.assertCategoryMatches(
        bindings,
        userId,
        input.categoryId,
      );
    }

    const changes: IncomeScheduleChanges = {
      updatedAt: isoFromEpoch(this.now()),
    };
    if (input.categoryId !== undefined) {
      changes.categoryId = input.categoryId;
    }
    if (input.amount !== undefined) {
      changes.amount = input.amount;
    }
    if (input.currency !== undefined) {
      changes.currency = input.currency;
    }
    if (input.description !== undefined) {
      changes.description = input.description;
    }
    if (input.dayOfMonth !== undefined) {
      changes.dayOfMonth = input.dayOfMonth;
    }
    if (input.timeOfDay !== undefined) {
      changes.timeOfDay = input.timeOfDay;
    }

    const rows = await this.db(bindings)
      .update(incomeSchedules)
      .set(changes)
      .where(
        and(
          eq(incomeSchedules.userId, userId),
          eq(incomeSchedules.id, id),
          isNull(incomeSchedules.deletedAt),
        ),
      )
      .returning();
    const row = rows[0];
    if (!row) {
      throw new IncomeScheduleError("income_schedule_not_found");
    }
    return this.toIncomeSchedule(row);
  }

  async remove(
    bindings: AuthBindings,
    userId: string,
    id: string,
  ): Promise<void> {
    const now = isoFromEpoch(this.now());
    const rows = await this.db(bindings)
      .update(incomeSchedules)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          eq(incomeSchedules.userId, userId),
          eq(incomeSchedules.id, id),
          isNull(incomeSchedules.deletedAt),
        ),
      )
      .returning({ id: incomeSchedules.id });
    if (!rows[0]) {
      throw new IncomeScheduleError("income_schedule_not_found");
    }
  }
}
