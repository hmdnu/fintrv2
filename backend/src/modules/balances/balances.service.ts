import { and, eq, isNull, sum } from "drizzle-orm";
import { createDatabase } from "../../../database/client";
import { starterBalances } from "../../../database/schema/starter-balances.schema";
import { transactions } from "../../../database/schema/transactions.schema";
import type { AuthBindings } from "../../types/app-env.types";
import { nowIso } from "../../libs/time.lib";
import { transactionKindSchema } from "../transactions/transactions.dto";
import type { SetStarterBalanceInput } from "./balances.dto";

export interface StarterBalance {
  readonly currency: string;
  readonly starterBalance: number;
}

export interface Balance extends StarterBalance {
  readonly currentBalance: number;
}

export type BalanceErrorCode = "balance_out_of_range";

export class BalanceError extends Error {
  readonly name = "BalanceError";

  constructor(readonly code: BalanceErrorCode) {
    super(code);
  }
}

interface CurrencyTotals {
  readonly currency: string;
  readonly starterBalance: number;
  income: number;
  expense: number;
}

const SAFE_INTEGER_MIN = BigInt(Number.MIN_SAFE_INTEGER);
const SAFE_INTEGER_MAX = BigInt(Number.MAX_SAFE_INTEGER);

function requireSafeInteger(value: number): number {
  if (!Number.isSafeInteger(value)) {
    throw new BalanceError("balance_out_of_range");
  }
  return value;
}

function calculateCurrentBalance(totals: CurrencyTotals): number {
  const current =
    BigInt(totals.starterBalance) +
    BigInt(totals.income) -
    BigInt(totals.expense);
  if (current < SAFE_INTEGER_MIN || current > SAFE_INTEGER_MAX) {
    throw new BalanceError("balance_out_of_range");
  }
  return Number(current);
}

export class BalancesService {
  constructor(private readonly createDb: typeof createDatabase) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  async list(
    bindings: AuthBindings,
    userId: string,
  ): Promise<Balance[]> {
    const db = this.db(bindings);
    const [starterRows, transactionTotals] = await db.batch([
      db
        .select({
          currency: starterBalances.currency,
          starterBalance: starterBalances.starterBalance,
        })
        .from(starterBalances)
        .where(eq(starterBalances.userId, userId)),
      db
        .select({
          currency: transactions.currency,
          kind: transactions.kind,
          total: sum(transactions.amount),
        })
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, userId),
            isNull(transactions.deletedAt),
          ),
        )
        .groupBy(transactions.currency, transactions.kind),
    ]);

    const totalsByCurrency = new Map<string, CurrencyTotals>();
    for (const row of starterRows) {
      totalsByCurrency.set(row.currency, {
        currency: row.currency,
        starterBalance: requireSafeInteger(row.starterBalance),
        income: 0,
        expense: 0,
      });
    }
    for (const row of transactionTotals) {
      const kind = transactionKindSchema.parse(row.kind);
      if (kind === "transfer") {
        continue;
      }
      const total = requireSafeInteger(Number(row.total ?? 0));
      const totals = totalsByCurrency.get(row.currency) ?? {
        currency: row.currency,
        starterBalance: 0,
        income: 0,
        expense: 0,
      };
      if (kind === "income") {
        totals.income += total;
      } else {
        totals.expense += total;
      }
      totalsByCurrency.set(row.currency, totals);
    }

    return [...totalsByCurrency.values()]
      .sort((left, right) => left.currency.localeCompare(right.currency))
      .map((totals) => ({
        currency: totals.currency,
        starterBalance: totals.starterBalance,
        currentBalance: calculateCurrentBalance(totals),
      }));
  }

  async setStarter(
    bindings: AuthBindings,
    userId: string,
    input: SetStarterBalanceInput,
  ): Promise<StarterBalance> {
    const now = nowIso();
    const starterBalance = requireSafeInteger(input.starterBalance);
    const rows = await this.db(bindings)
      .insert(starterBalances)
      .values({
        userId,
        currency: input.currency,
        starterBalance,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [starterBalances.userId, starterBalances.currency],
        set: {
          starterBalance,
          updatedAt: now,
        },
      })
      .returning({
        currency: starterBalances.currency,
        starterBalance: starterBalances.starterBalance,
      });
    const row = rows[0];
    if (!row) {
      throw new Error("Starter balance upsert returned no row");
    }
    return row;
  }
}
