import {
  addZonedDays,
  addZonedMonths,
  zonedDayStart,
  zonedMonthStart,
  zonedWeekStart,
} from "../../libs/zoned-date.lib";

export type CashflowPeriod = "today" | "week" | "month";
export type CashflowPeriodFilter = CashflowPeriod | "all";

interface CashflowPeriodRange {
  readonly startEpochMs: number;
  readonly endEpochMs: number;
}

export function getCashflowPeriodRange(
  period: CashflowPeriod,
  nowEpoch: number,
  timeZone: string,
): CashflowPeriodRange {
  if (period === "today") {
    const startEpochMs = zonedDayStart(nowEpoch, timeZone);
    return {
      startEpochMs,
      endEpochMs: addZonedDays(startEpochMs, 1, timeZone),
    };
  }

  if (period === "week") {
    const startEpochMs = zonedWeekStart(nowEpoch, timeZone);
    return {
      startEpochMs,
      endEpochMs: addZonedDays(startEpochMs, 7, timeZone),
    };
  }

  const startEpochMs = zonedMonthStart(nowEpoch, timeZone);
  return {
    startEpochMs,
    endEpochMs: addZonedMonths(startEpochMs, 1, timeZone),
  };
}
