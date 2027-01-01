import { Temporal } from "../../libs/temporal.lib";

export interface IncomeOccurrence {
  readonly localDate: string;
  readonly postedAtEpochMs: number;
}

export const INCOME_MISSED_GRACE_MS = 5 * 60 * 1000;

export interface IncomeScheduleMetadata {
  readonly nextPostingEpochMs: number | null;
  readonly missedOccurrenceCount: number;
}

interface MonthOccurrence {
  readonly localDate: string;
  readonly epochMs: number;
}

const monthIndex = (date: Temporal.PlainDate): number =>
  date.year * 12 + (date.month - 1);

const monthStartOf = (
  epochMs: number,
  timeZone: string,
): Temporal.PlainDate =>
  Temporal.Instant.fromEpochMilliseconds(epochMs)
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .with({ day: 1 });

function buildMonthOccurrence(
  monthStart: Temporal.PlainDate,
  dayOfMonth: number,
  timeOfDay: string,
  timeZone: string,
): MonthOccurrence {
  const targetDay = Math.min(dayOfMonth, monthStart.daysInMonth);
  const plainDate = monthStart.with({ day: targetDay });
  const occurrence = plainDate
    .toPlainDateTime(Temporal.PlainTime.from(timeOfDay))
    .toZonedDateTime(timeZone, { disambiguation: "compatible" });
  return {
    localDate: plainDate.toString(),
    epochMs: occurrence.epochMilliseconds,
  };
}

export function getDueIncomeOccurrence(
  nowEpochMs: number,
  timeZone: string,
  dayOfMonth: number,
  timeOfDay: string,
  createdAtEpochMs: number,
): IncomeOccurrence | null {
  const currentPlain = Temporal.Instant.fromEpochMilliseconds(nowEpochMs)
    .toZonedDateTimeISO(timeZone)
    .toPlainDate();
  const occurrence = buildMonthOccurrence(
    currentPlain.with({ day: 1 }),
    dayOfMonth,
    timeOfDay,
    timeZone,
  );
  if (occurrence.localDate !== currentPlain.toString()) {
    return null;
  }
  if (
    occurrence.epochMs > nowEpochMs ||
    createdAtEpochMs > occurrence.epochMs
  ) {
    return null;
  }

  return {
    localDate: occurrence.localDate,
    postedAtEpochMs: occurrence.epochMs,
  };
}

export function getIncomeScheduleMetadata(
  nowEpochMs: number,
  timeZone: string,
  dayOfMonth: number,
  timeOfDay: string,
  createdAtEpochMs: number,
  updatedAtEpochMs: number,
  postedLocalDates: ReadonlySet<string>,
): IncomeScheduleMetadata {
  const currentPlain = Temporal.Instant.fromEpochMilliseconds(nowEpochMs)
    .toZonedDateTimeISO(timeZone)
    .toPlainDate();
  const currentMonthStart = currentPlain.with({ day: 1 });
  const creationMonthStart = monthStartOf(createdAtEpochMs, timeZone);

  const currentOccurrence = buildMonthOccurrence(
    currentMonthStart,
    dayOfMonth,
    timeOfDay,
    timeZone,
  );
  const currentDayIsDue =
    currentOccurrence.localDate === currentPlain.toString() &&
    currentOccurrence.epochMs >= createdAtEpochMs &&
    !postedLocalDates.has(currentOccurrence.localDate);

  let nextPostingEpochMs: number | null = null;
  if (currentDayIsDue) {
    nextPostingEpochMs = currentOccurrence.epochMs;
  } else {
    let cursor =
      monthIndex(creationMonthStart) > monthIndex(currentMonthStart)
        ? creationMonthStart
        : currentMonthStart;
    const candidateLimit = postedLocalDates.size + 2;
    for (let index = 0; index < candidateLimit; index += 1) {
      const candidate = buildMonthOccurrence(
        cursor,
        dayOfMonth,
        timeOfDay,
        timeZone,
      );
      if (
        candidate.epochMs > nowEpochMs &&
        candidate.epochMs >= createdAtEpochMs &&
        !postedLocalDates.has(candidate.localDate)
      ) {
        nextPostingEpochMs = candidate.epochMs;
        break;
      }
      cursor = cursor.add({ months: 1 });
    }
  }

  const missedBefore = nowEpochMs - INCOME_MISSED_GRACE_MS;
  const currentMonthIndex = monthIndex(currentMonthStart);
  let missedOccurrenceCount = 0;
  let cursor = monthStartOf(updatedAtEpochMs, timeZone);
  while (monthIndex(cursor) <= currentMonthIndex) {
    const candidate = buildMonthOccurrence(
      cursor,
      dayOfMonth,
      timeOfDay,
      timeZone,
    );
    if (
      candidate.epochMs >= updatedAtEpochMs &&
      candidate.epochMs < missedBefore &&
      candidate.epochMs >= createdAtEpochMs &&
      !postedLocalDates.has(candidate.localDate)
    ) {
      missedOccurrenceCount += 1;
    }
    cursor = cursor.add({ months: 1 });
  }

  return { nextPostingEpochMs, missedOccurrenceCount };
}
