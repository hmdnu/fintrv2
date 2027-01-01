import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { createDatabase } from "../../../database/client";
import { categories } from "../../../database/schema/categories.schema";
import { incomeSchedules } from "../../../database/schema/income-schedules.schema";
import { transactions } from "../../../database/schema/transactions.schema";
import { users } from "../../../database/schema/users.schema";
import type { AuthBindings } from "../../types/app-env.types";
import { isoFromEpoch } from "../../libs/time.lib";
import { categoryKindSchema } from "../categories/categories.dto";
import { getIncomeScheduleMetadata } from "./income-schedule-occurrence";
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
  readonly nextPostingAt: string | null;
  readonly missedOccurrenceCount: number;
}

interface IncomeScheduleContext {
  readonly nowEpochMs: number;
  readonly timeZone: string;
  readonly postedLocalDates: ReadonlyMap<string, ReadonlySet<string>>;
}

type IncomeScheduleErrorCode =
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

  private toIncomeSchedule(
    row: IncomeScheduleRow,
    context: IncomeScheduleContext,
  ): IncomeSchedule {
    const metadata = getIncomeScheduleMetadata(
      context.nowEpochMs,
      context.timeZone,
      row.dayOfMonth,
      row.timeOfDay,
      new Date(row.createdAt).getTime(),
      new Date(row.updatedAt).getTime(),
      context.postedLocalDates.get(row.id) ?? new Set<string>(),
    );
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
      nextPostingAt:
        metadata.nextPostingEpochMs === null
          ? null
          : isoFromEpoch(metadata.nextPostingEpochMs),
      missedOccurrenceCount: metadata.missedOccurrenceCount,
    };
  }

  private async loadContext(
    bindings: AuthBindings,
    userId: string,
    nowEpochMs: number,
    rows: readonly IncomeScheduleRow[],
  ): Promise<IncomeScheduleContext> {
    const userRows = await this.db(bindings)
      .select({ timezone: users.timezone })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const timeZone = userRows[0]?.timezone;
    if (!timeZone) {
      throw new Error("Income schedule owner is missing");
    }

    const scheduleIds = [...new Set(rows.map((row) => row.id))];
    const postedLocalDates = new Map<string, Set<string>>();
    if (scheduleIds.length > 0) {
      const postedRows = await this.db(bindings)
        .select({
          incomeScheduleId: transactions.incomeScheduleId,
          scheduledFor: transactions.scheduledFor,
        })
        .from(transactions)
        .where(inArray(transactions.incomeScheduleId, scheduleIds));
      for (const posted of postedRows) {
        if (posted.incomeScheduleId === null || posted.scheduledFor === null) {
          continue;
        }
        const localDate = posted.scheduledFor.slice(0, 10);
        const dates =
          postedLocalDates.get(posted.incomeScheduleId) ?? new Set<string>();
        dates.add(localDate);
        postedLocalDates.set(posted.incomeScheduleId, dates);
      }
    }

    return { nowEpochMs, timeZone, postedLocalDates };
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

    const nowEpochMs = this.now();
    const now = isoFromEpoch(nowEpochMs);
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
    const context = await this.loadContext(bindings, userId, nowEpochMs, [
      row,
    ]);
    return this.toIncomeSchedule(row, context);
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
    const nowEpochMs = this.now();
    const context = await this.loadContext(bindings, userId, nowEpochMs, rows);
    return rows.map((row) => this.toIncomeSchedule(row, context));
  }

  async findOne(
    bindings: AuthBindings,
    userId: string,
    id: string,
  ): Promise<IncomeSchedule | null> {
    const row = await this.findActiveRow(bindings, userId, id);
    if (!row) {
      return null;
    }
    const context = await this.loadContext(bindings, userId, this.now(), [row]);
    return this.toIncomeSchedule(row, context);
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

    const nowEpochMs = this.now();
    const changes: IncomeScheduleChanges = {
      updatedAt: isoFromEpoch(nowEpochMs),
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
    const context = await this.loadContext(bindings, userId, nowEpochMs, [row]);
    return this.toIncomeSchedule(row, context);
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
