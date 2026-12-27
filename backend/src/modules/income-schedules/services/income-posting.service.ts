import { and, eq, inArray, isNull } from "drizzle-orm";
import { createDatabase } from "../../../../database/client";
import { incomeSchedules } from "../../../../database/schema/income-schedules.schema";
import { transactions } from "../../../../database/schema/transactions.schema";
import { users } from "../../../../database/schema/users.schema";
import type { AuthBindings } from "../../../types/app-env.types";
import { isoFromEpoch } from "../../../libs/time.lib";
import { getDueIncomeOccurrence } from "../income-schedule-occurrence";

interface IncomePostingSummary {
  readonly schedules: number;
  readonly due: number;
  readonly posted: number;
  readonly alreadyPosted: number;
  readonly failed: number;
}

export class IncomePostingService {
  constructor(
    private readonly createDb: typeof createDatabase,
    private readonly now: () => number,
  ) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  async postDue(bindings: AuthBindings): Promise<IncomePostingSummary> {
    const nowEpochMs = this.now();
    const rows = await this.db(bindings)
      .select({
        id: incomeSchedules.id,
        userId: incomeSchedules.userId,
        categoryId: incomeSchedules.categoryId,
        amount: incomeSchedules.amount,
        currency: incomeSchedules.currency,
        dayOfMonth: incomeSchedules.dayOfMonth,
        timeOfDay: incomeSchedules.timeOfDay,
        createdAt: incomeSchedules.createdAt,
        timeZone: users.timezone,
      })
      .from(incomeSchedules)
      .innerJoin(users, eq(incomeSchedules.userId, users.id))
      .where(isNull(incomeSchedules.deletedAt));

    let due = 0;
    let posted = 0;
    let alreadyPosted = 0;
    let failed = 0;
    const executionTimestamp = isoFromEpoch(nowEpochMs);

    for (const row of rows) {
      try {
        const occurrence = getDueIncomeOccurrence(
          nowEpochMs,
          row.timeZone,
          row.dayOfMonth,
          row.timeOfDay,
          Date.parse(row.createdAt),
        );
        if (occurrence === null) {
          continue;
        }
        due += 1;

        const existingBeforeInsertRows = await this.db(bindings)
          .select({ id: transactions.id })
          .from(transactions)
          .where(
            and(
              eq(transactions.incomeScheduleId, row.id),
              inArray(transactions.scheduledFor, [
                occurrence.localDate,
                `${occurrence.localDate}T00:00:00.000Z`,
              ]),
            ),
          )
          .limit(1);
        if (existingBeforeInsertRows[0]) {
          alreadyPosted += 1;
          continue;
        }

        const inserted = await this.db(bindings)
          .insert(transactions)
          .values({
            id: crypto.randomUUID(),
            userId: row.userId,
            categoryId: row.categoryId,
            rawEventId: null,
            incomeScheduleId: row.id,
            kind: "income",
            amount: row.amount,
            currency: row.currency,
            merchant: null,
            postedAt: isoFromEpoch(occurrence.postedAtEpochMs),
            origin: "scheduled",
            parserId: null,
            externalRef: null,
            scheduledFor: occurrence.localDate,
            createdAt: executionTimestamp,
            updatedAt: executionTimestamp,
            deletedAt: null,
          })
          .onConflictDoNothing()
          .returning({ id: transactions.id });
        if (inserted[0]) {
          posted += 1;
          continue;
        }

        const existing = await this.db(bindings)
          .select({ id: transactions.id })
          .from(transactions)
          .where(
            and(
              eq(transactions.incomeScheduleId, row.id),
              eq(transactions.scheduledFor, occurrence.localDate),
            ),
          )
          .limit(1);
        if (existing[0]) {
          alreadyPosted += 1;
          continue;
        }
        throw new Error(
          "Scheduled income insert conflicted without an occurrence row",
        );
      } catch (error) {
        failed += 1;
        console.error("Scheduled income posting failed", {
          scheduleId: row.id,
          userId: row.userId,
          error,
        });
      }
    }

    return {
      schedules: rows.length,
      due,
      posted,
      alreadyPosted,
      failed,
    };
  }
}
