import {
  addZonedDays,
  addZonedMonths,
  zonedDateKey,
  zonedDayRange,
  zonedDayStart,
  zonedMonthStart,
  zonedWeekStart,
  type ZonedDateRange,
} from "../../libs/zoned-date.lib";
import {
  getCashflowPeriodRange,
  type CashflowPeriodFilter,
} from "../cashflow/cashflow-period";

export interface ResolvedReportRange extends ZonedDateRange {
  readonly from: string;
  readonly to: string;
}

export function resolveReportRange(
  from: string | undefined,
  to: string | undefined,
  nowEpochMs: number,
  timeZone: string,
): ResolvedReportRange {
  if (from !== undefined && to !== undefined) {
    const fromRange = zonedDayRange(from, timeZone);
    const toRange = zonedDayRange(to, timeZone);
    return {
      from,
      to,
      startEpochMs: fromRange.startEpochMs,
      endEpochMs: toRange.endEpochMs,
    };
  }

  const startEpochMs = zonedMonthStart(nowEpochMs, timeZone);
  const endEpochMs = addZonedMonths(startEpochMs, 1, timeZone);
  return {
    from: zonedDateKey(startEpochMs, timeZone),
    to: zonedDateKey(addZonedDays(endEpochMs, -1, timeZone), timeZone),
    startEpochMs,
    endEpochMs,
  };
}

export function resolvePeriodRange(
  period: Exclude<CashflowPeriodFilter, "all">,
  nowEpochMs: number,
  timeZone: string,
): ResolvedReportRange {
  const range = getCashflowPeriodRange(period, nowEpochMs, timeZone);
  return {
    startEpochMs: range.startEpochMs,
    endEpochMs: range.endEpochMs,
    from: zonedDateKey(range.startEpochMs, timeZone),
    to: zonedDateKey(addZonedDays(range.endEpochMs, -1, timeZone), timeZone),
  };
}

export function resolveAllReportRange(
  earliestPostedAt: string | undefined,
  nowEpochMs: number,
  timeZone: string,
): ResolvedReportRange {
  const currentDayStart = zonedDayStart(nowEpochMs, timeZone);
  const startEpochMs = zonedDayStart(
    earliestPostedAt === undefined
      ? nowEpochMs
      : Date.parse(earliestPostedAt),
    timeZone,
  );
  const endEpochMs = addZonedDays(currentDayStart, 1, timeZone);
  return {
    startEpochMs,
    endEpochMs,
    from: zonedDateKey(startEpochMs, timeZone),
    to: zonedDateKey(nowEpochMs, timeZone),
  };
}

export function listTimeBucketKeys(
  groupBy: "day" | "week" | "month",
  range: ResolvedReportRange,
  timeZone: string,
): string[] {
  const keys: string[] = [];
  const lastDayStart = addZonedDays(range.endEpochMs, -1, timeZone);

  if (groupBy === "day") {
    for (
      let cursor = range.startEpochMs;
      cursor < range.endEpochMs;
      cursor = addZonedDays(cursor, 1, timeZone)
    ) {
      keys.push(zonedDateKey(cursor, timeZone));
    }
    return keys;
  }

  if (groupBy === "week") {
    const lastWeekStart = zonedWeekStart(lastDayStart, timeZone);
    for (
      let cursor = zonedWeekStart(range.startEpochMs, timeZone);
      cursor <= lastWeekStart;
      cursor = addZonedDays(cursor, 7, timeZone)
    ) {
      keys.push(zonedDateKey(cursor, timeZone));
    }
    return keys;
  }

  const lastMonthStart = zonedMonthStart(lastDayStart, timeZone);
  for (
    let cursor = zonedMonthStart(range.startEpochMs, timeZone);
    cursor <= lastMonthStart;
    cursor = addZonedMonths(cursor, 1, timeZone)
  ) {
    keys.push(zonedDateKey(cursor, timeZone).slice(0, 7));
  }
  return keys;
}

export function getTimeBucketKey(
  groupBy: "day" | "week" | "month",
  postedAtEpochMs: number,
  timeZone: string,
): string {
  if (groupBy === "day") {
    return zonedDateKey(postedAtEpochMs, timeZone);
  }
  if (groupBy === "week") {
    return zonedDateKey(zonedWeekStart(postedAtEpochMs, timeZone), timeZone);
  }
  return zonedDateKey(zonedMonthStart(postedAtEpochMs, timeZone), timeZone).slice(0, 7);
}
