import { and, eq, gte, isNull, lt, lte } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { createDatabase } from "../../../database/client";
import { categories } from "../../../database/schema/categories.schema";
import { transactions } from "../../../database/schema/transactions.schema";
import { isoFromEpoch } from "../../libs/time.lib";
import type { AuthBindings } from "../../types/app-env.types";
import type { ReportGroupBy, ReportsQuery } from "./reports.dto";
import {
  getTimeBucketKey,
  listTimeBucketKeys,
  resolveReportRange,
  type ResolvedReportRange,
} from "./reports-period";

export type ReportKind = "expense" | "income";

export interface ReportPoint {
  readonly key: string;
  readonly label: string;
  readonly amount: number;
}

export interface ReportResult {
  readonly currency: string;
  readonly groupBy: ReportGroupBy;
  readonly from: string;
  readonly to: string;
  readonly total: number;
  readonly points: readonly ReportPoint[];
}

export class ReportError extends Error {
  readonly name = "ReportError";

  constructor(readonly code: "report_out_of_range") {
    super(code);
  }
}

interface TimeRow {
  readonly postedAt: string;
  readonly amount: number;
}

interface CategoryRow {
  readonly amount: number;
  readonly categoryId: string | null;
  readonly categoryName: string | null;
}

interface CategoryAccumulator {
  readonly label: string;
  readonly amount: bigint;
}

const SAFE_INTEGER_MAX = BigInt(Number.MAX_SAFE_INTEGER);

function requireSafeReportAmount(value: bigint): number {
  if (value > SAFE_INTEGER_MAX) {
    throw new ReportError("report_out_of_range");
  }
  return Number(value);
}

function reportConditions(
  userId: string,
  kind: ReportKind,
  currency: string,
  range: ResolvedReportRange,
  nowEpochMs: number,
): SQL[] {
  return [
    eq(transactions.userId, userId),
    eq(transactions.kind, kind),
    eq(transactions.currency, currency),
    isNull(transactions.deletedAt),
    gte(transactions.postedAt, isoFromEpoch(range.startEpochMs)),
    lt(transactions.postedAt, isoFromEpoch(range.endEpochMs)),
    lte(transactions.postedAt, isoFromEpoch(nowEpochMs)),
  ];
}

function buildTimeReport(
  groupBy: "day" | "week" | "month",
  currency: string,
  range: ResolvedReportRange,
  rows: readonly TimeRow[],
  timeZone: string,
): ReportResult {
  const totals = new Map<string, bigint>();
  for (const key of listTimeBucketKeys(groupBy, range, timeZone)) {
    totals.set(key, 0n);
  }

  let total = 0n;
  for (const row of rows) {
    const key = getTimeBucketKey(groupBy, Date.parse(row.postedAt), timeZone);
    const current = totals.get(key);
    if (current === undefined) {
      throw new Error("Report bucket key outside resolved range");
    }
    const amount = BigInt(row.amount);
    totals.set(key, current + amount);
    total += amount;
  }

  const points = [...totals.entries()].map(([key, amount]) => ({
    key,
    label: key,
    amount: requireSafeReportAmount(amount),
  }));
  return {
    currency,
    groupBy,
    from: range.from,
    to: range.to,
    total: requireSafeReportAmount(total),
    points,
  };
}

function buildCategoryReport(
  currency: string,
  range: ResolvedReportRange,
  rows: readonly CategoryRow[],
): ReportResult {
  const totals = new Map<string, CategoryAccumulator>();
  let total = 0n;

  for (const row of rows) {
    const key = row.categoryId ?? "uncategorized";
    const label =
      row.categoryId === null
        ? "Uncategorized"
        : (row.categoryName ?? "Uncategorized");
    const amount = BigInt(row.amount);
    const current = totals.get(key);
    if (current === undefined) {
      totals.set(key, { label, amount });
    } else {
      totals.set(key, { label: current.label, amount: current.amount + amount });
    }
    total += amount;
  }

  const points = [...totals.entries()]
    .map(([key, value]) => ({
      key,
      label: value.label,
      amount: value.amount,
    }))
    .sort((left, right) => {
      if (left.amount !== right.amount) {
        return left.amount < right.amount ? 1 : -1;
      }
      const labelOrder = left.label.localeCompare(right.label);
      return labelOrder !== 0 ? labelOrder : left.key.localeCompare(right.key);
    })
    .map((point) => ({
      key: point.key,
      label: point.label,
      amount: requireSafeReportAmount(point.amount),
    }));

  return {
    currency,
    groupBy: "category",
    from: range.from,
    to: range.to,
    total: requireSafeReportAmount(total),
    points,
  };
}

export class ReportsService {
  constructor(
    private readonly createDb: typeof createDatabase,
    private readonly now: () => number,
  ) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  async getReport(
    bindings: AuthBindings,
    userId: string,
    timeZone: string,
    kind: ReportKind,
    query: ReportsQuery,
  ): Promise<ReportResult> {
    const nowEpochMs = this.now();
    const range = resolveReportRange(query.from, query.to, nowEpochMs, timeZone);
    const groupBy = query.groupBy;
    const conditions = reportConditions(
      userId,
      kind,
      query.currency,
      range,
      nowEpochMs,
    );

    if (groupBy === "category") {
      const rows = await this.db(bindings)
        .select({
          amount: transactions.amount,
          categoryId: transactions.categoryId,
          categoryName: categories.name,
        })
        .from(transactions)
        .leftJoin(
          categories,
          and(
            eq(transactions.categoryId, categories.id),
            eq(categories.userId, userId),
          ),
        )
        .where(and(...conditions));
      return buildCategoryReport(query.currency, range, rows);
    }

    const rows = await this.db(bindings)
      .select({
        postedAt: transactions.postedAt,
        amount: transactions.amount,
      })
      .from(transactions)
      .where(and(...conditions));
    return buildTimeReport(groupBy, query.currency, range, rows, timeZone);
  }
}
