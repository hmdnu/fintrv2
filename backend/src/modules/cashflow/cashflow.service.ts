import { and, eq, gte, isNull, lt, lte, sum } from "drizzle-orm";
import { createDatabase } from "../../../database/client";
import { transactions } from "../../../database/schema/transactions.schema";
import { isoFromEpoch } from "../../libs/time.lib";
import type { AuthBindings } from "../../types/app-env.types";
import { transactionKindSchema } from "../transactions/transactions.dto";
import { getCashflowPeriodRange } from "./cashflow-period";
import type { CashflowPeriodFilter } from "./cashflow-period";

interface CashflowSummary {
  readonly currency: string;
  readonly income: number;
  readonly spending: number;
}

type CashflowErrorCode = "cashflow_out_of_range";

export class CashflowError extends Error {
  readonly name = "CashflowError";

  constructor(readonly code: CashflowErrorCode) {
    super(code);
  }
}

function requireSafeInteger(value: number): number {
  if (!Number.isSafeInteger(value)) {
    throw new CashflowError("cashflow_out_of_range");
  }
  return value;
}

export class CashflowService {
  constructor(
    private readonly createDb: typeof createDatabase,
    private readonly now: () => number,
  ) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  async getSummary(
    bindings: AuthBindings,
    userId: string,
    timeZone: string,
    period: CashflowPeriodFilter,
    currency: string,
  ): Promise<CashflowSummary> {
    const nowEpoch = this.now();
    const range =
      period === "all"
        ? null
        : getCashflowPeriodRange(period, nowEpoch, timeZone);
    const rows = await this.db(bindings)
      .select({
        kind: transactions.kind,
        total: sum(transactions.amount),
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.currency, currency),
          isNull(transactions.deletedAt),
          ...(range
            ? [
                gte(
                  transactions.postedAt,
                  isoFromEpoch(range.startEpochMs),
                ),
                lt(transactions.postedAt, isoFromEpoch(range.endEpochMs)),
              ]
            : []),
          lte(transactions.postedAt, isoFromEpoch(nowEpoch)),
        ),
      )
      .groupBy(transactions.kind);

    let income = 0;
    let spending = 0;
    for (const row of rows) {
      const kind = transactionKindSchema.parse(row.kind);
      if (kind === "transfer") {
        continue;
      }
      const total = requireSafeInteger(Number(row.total ?? 0));
      if (kind === "income") {
        income = requireSafeInteger(income + total);
      } else {
        spending = requireSafeInteger(spending + total);
      }
    }

    return { currency, income, spending };
  }
}
