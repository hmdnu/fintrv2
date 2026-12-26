const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type CashflowPeriod = "today" | "week" | "month";

export interface CashflowPeriodRange {
  readonly startEpochMs: number;
  readonly endEpochMs: number;
}

export function getCashflowPeriodRange(
  period: CashflowPeriod,
  nowEpoch: number,
): CashflowPeriodRange {
  const local = new Date(nowEpoch + JAKARTA_OFFSET_MS);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  const day = local.getUTCDate();

  if (period === "today") {
    const startEpochMs = Date.UTC(year, month, day) - JAKARTA_OFFSET_MS;
    return { startEpochMs, endEpochMs: startEpochMs + DAY_MS };
  }

  if (period === "week") {
    const daysSinceMonday = (local.getUTCDay() + 6) % 7;
    const startEpochMs =
      Date.UTC(year, month, day - daysSinceMonday) - JAKARTA_OFFSET_MS;
    return { startEpochMs, endEpochMs: startEpochMs + 7 * DAY_MS };
  }

  const startEpochMs = Date.UTC(year, month, 1) - JAKARTA_OFFSET_MS;
  const endEpochMs = Date.UTC(year, month + 1, 1) - JAKARTA_OFFSET_MS;
  return { startEpochMs, endEpochMs };
}
