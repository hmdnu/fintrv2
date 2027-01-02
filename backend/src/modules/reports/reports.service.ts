import {
  and,
  asc,
  eq,
  gt,
  gte,
  isNull,
  lt,
  lte,
  or,
} from "drizzle-orm";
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
  resolveAllReportRange,
  resolvePeriodRange,
  resolveReportRange,
  type ResolvedReportRange,
} from "./reports-period";

export type ReportKind = "expense" | "income";

interface ReportPoint {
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

interface ReportCursor {
  readonly id: string;
  readonly postedAt: string;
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

interface TimeAccumulator {
  readonly totals: Map<string, bigint>;
  total: bigint;
}

interface CategoryReportAccumulator {
  readonly totals: Map<string, CategoryAccumulator>;
  total: bigint;
}

const SAFE_INTEGER_MAX = BigInt(Number.MAX_SAFE_INTEGER);
const REPORT_BATCH_SIZE = 250;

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
  range: ResolvedReportRange | null,
  nowEpochMs: number,
): SQL[] {
  return [
    eq(transactions.userId, userId),
    eq(transactions.kind, kind),
    eq(transactions.currency, currency),
    isNull(transactions.deletedAt),
    ...(range
      ? [
          gte(transactions.postedAt, isoFromEpoch(range.startEpochMs)),
          lt(transactions.postedAt, isoFromEpoch(range.endEpochMs)),
        ]
      : []),
    lte(transactions.postedAt, isoFromEpoch(nowEpochMs)),
  ];
}

function reportBatchConditions(
  conditions: SQL[],
  cursor: ReportCursor | null,
): SQL[] {
  if (cursor === null) return conditions;
  const cursorCondition = or(
    gt(transactions.postedAt, cursor.postedAt),
    and(
      eq(transactions.postedAt, cursor.postedAt),
      gt(transactions.id, cursor.id),
    ),
  );
  return cursorCondition === undefined
    ? conditions
    : [...conditions, cursorCondition];
}

async function scanReportRows<TRow extends ReportCursor>(
  fetchPage: (cursor: ReportCursor | null) => Promise<TRow[]>,
  visit: (row: TRow, postedAtEpochMs: number) => void,
): Promise<string | undefined> {
  let cursor: ReportCursor | null = null;
  let earliestPostedAt: string | undefined;
  let earliestEpochMs: number | undefined;
  while (true) {
    const rows = await fetchPage(cursor);
    for (const row of rows) {
      const postedAtEpochMs = Date.parse(row.postedAt);
      if (
        earliestEpochMs === undefined ||
        postedAtEpochMs < earliestEpochMs
      ) {
        earliestEpochMs = postedAtEpochMs;
        earliestPostedAt = row.postedAt;
      }
      visit(row, postedAtEpochMs);
    }
    if (rows.length < REPORT_BATCH_SIZE) return earliestPostedAt;
    const lastRow = rows[rows.length - 1];
    cursor = { id: lastRow.id, postedAt: lastRow.postedAt };
  }
}

function createTimeAccumulator(
  keys: readonly string[] = [],
): TimeAccumulator {
  const totals = new Map<string, bigint>();
  for (const key of keys) totals.set(key, 0n);
  return { totals, total: 0n };
}

function addTimeRow(
  accumulator: TimeAccumulator,
  row: TimeRow,
  groupBy: "day" | "week" | "month",
  timeZone: string,
  allowNewBucket: boolean,
  postedAtEpochMs = Date.parse(row.postedAt),
): void {
  const key = getTimeBucketKey(groupBy, postedAtEpochMs, timeZone);
  const amount = BigInt(row.amount);
  const current = accumulator.totals.get(key);
  if (current === undefined) {
    if (!allowNewBucket) {
      throw new Error("Report bucket key outside resolved range");
    }
    accumulator.totals.set(key, amount);
  } else {
    accumulator.totals.set(key, current + amount);
  }
  accumulator.total += amount;
}

function finishTimeReport(
  groupBy: "day" | "week" | "month",
  currency: string,
  range: ResolvedReportRange,
  accumulator: TimeAccumulator,
  keys: readonly string[],
): ReportResult {
  const points = keys.map((key) => ({
    key,
    label: key,
    amount: requireSafeReportAmount(accumulator.totals.get(key) ?? 0n),
  }));
  return {
    currency,
    groupBy,
    from: range.from,
    to: range.to,
    total: requireSafeReportAmount(accumulator.total),
    points,
  };
}

function buildTimeReport(
  groupBy: "day" | "week" | "month",
  currency: string,
  range: ResolvedReportRange,
  rows: readonly TimeRow[],
  timeZone: string,
): ReportResult {
  const keys = listTimeBucketKeys(groupBy, range, timeZone);
  const accumulator = createTimeAccumulator(keys);
  for (const row of rows) {
    addTimeRow(accumulator, row, groupBy, timeZone, false);
  }
  return finishTimeReport(groupBy, currency, range, accumulator, keys);
}

function createCategoryReportAccumulator(): CategoryReportAccumulator {
  return { totals: new Map<string, CategoryAccumulator>(), total: 0n };
}

function addCategoryRow(
  accumulator: CategoryReportAccumulator,
  row: CategoryRow,
): void {
  const key = row.categoryId ?? "uncategorized";
  const label =
    row.categoryId === null
      ? "Uncategorized"
      : (row.categoryName ?? "Uncategorized");
  const amount = BigInt(row.amount);
  const current = accumulator.totals.get(key);
  if (current === undefined) {
    accumulator.totals.set(key, { label, amount });
  } else {
    accumulator.totals.set(key, {
      label: current.label,
      amount: current.amount + amount,
    });
  }
  accumulator.total += amount;
}

function finishCategoryReport(
  currency: string,
  range: ResolvedReportRange,
  accumulator: CategoryReportAccumulator,
): ReportResult {
  const points = [...accumulator.totals.entries()]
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
    total: requireSafeReportAmount(accumulator.total),
    points,
  };
}

function buildCategoryReport(
  currency: string,
  range: ResolvedReportRange,
  rows: readonly CategoryRow[],
): ReportResult {
  const accumulator = createCategoryReportAccumulator();
  for (const row of rows) addCategoryRow(accumulator, row);
  return finishCategoryReport(currency, range, accumulator);
}

export class ReportsService {
  constructor(
    private readonly createDb: typeof createDatabase,
    private readonly now: () => number,
  ) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  private async getAllTimeReport(
    bindings: AuthBindings,
    userId: string,
    timeZone: string,
    kind: ReportKind,
    query: ReportsQuery,
    nowEpochMs: number,
  ): Promise<ReportResult> {
    const conditions = reportConditions(
      userId,
      kind,
      query.currency,
      null,
      nowEpochMs,
    );
    const groupBy = query.groupBy;

    if (groupBy === "category") {
      const accumulator = createCategoryReportAccumulator();
      const fetchPage = async (cursor: ReportCursor | null) => {
        const batchConditions = reportBatchConditions(conditions, cursor);
        return this.db(bindings)
          .select({
            id: transactions.id,
            postedAt: transactions.postedAt,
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
          .where(and(...batchConditions))
          .orderBy(asc(transactions.postedAt), asc(transactions.id))
          .limit(REPORT_BATCH_SIZE);
      };
      const earliestPostedAt = await scanReportRows(fetchPage, (row) => {
        addCategoryRow(accumulator, row);
      });
      const range = resolveAllReportRange(
        earliestPostedAt,
        nowEpochMs,
        timeZone,
      );
      return finishCategoryReport(query.currency, range, accumulator);
    }

    const accumulator = createTimeAccumulator();
    const fetchPage = async (cursor: ReportCursor | null) => {
      const batchConditions = reportBatchConditions(conditions, cursor);
      return this.db(bindings)
        .select({
          id: transactions.id,
          postedAt: transactions.postedAt,
          amount: transactions.amount,
        })
        .from(transactions)
        .where(and(...batchConditions))
        .orderBy(asc(transactions.postedAt), asc(transactions.id))
        .limit(REPORT_BATCH_SIZE);
    };
    const earliestPostedAt = await scanReportRows(
      fetchPage,
      (row, postedAtEpochMs) => {
        addTimeRow(accumulator, row, groupBy, timeZone, true, postedAtEpochMs);
      },
    );
    const range = resolveAllReportRange(
      earliestPostedAt,
      nowEpochMs,
      timeZone,
    );
    const keys = [...accumulator.totals.keys()].sort();
    return finishTimeReport(
      groupBy,
      query.currency,
      range,
      accumulator,
      keys,
    );
  }

  async getReport(
    bindings: AuthBindings,
    userId: string,
    timeZone: string,
    kind: ReportKind,
    query: ReportsQuery,
  ): Promise<ReportResult> {
    const nowEpochMs = this.now();
    if (query.period === "all") {
      return this.getAllTimeReport(
        bindings,
        userId,
        timeZone,
        kind,
        query,
        nowEpochMs,
      );
    }

    const range =
      query.period !== undefined
        ? resolvePeriodRange(query.period, nowEpochMs, timeZone)
        : resolveReportRange(query.from, query.to, nowEpochMs, timeZone);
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
