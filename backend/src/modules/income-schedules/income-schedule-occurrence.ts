import { Temporal } from "../../libs/temporal.lib";

export interface IncomeOccurrence {
  readonly localDate: string;
  readonly postedAtEpochMs: number;
}

export function getDueIncomeOccurrence(
  nowEpochMs: number,
  timeZone: string,
  dayOfMonth: number,
  timeOfDay: string,
  createdAtEpochMs: number,
): IncomeOccurrence | null {
  const currentPlain = Temporal.Instant.fromEpochMilliseconds(
    nowEpochMs,
  )
    .toZonedDateTimeISO(timeZone)
    .toPlainDate();
  const targetDay = Math.min(dayOfMonth, currentPlain.daysInMonth);
  const occurrencePlain = currentPlain.with({ day: targetDay });
  if (!occurrencePlain.equals(currentPlain)) {
    return null;
  }

  const plainDateTime = occurrencePlain.toPlainDateTime(
    Temporal.PlainTime.from(timeOfDay),
  );
  const occurrence = plainDateTime.toZonedDateTime(timeZone, {
    disambiguation: "compatible",
  });
  if (
    occurrence.epochMilliseconds > nowEpochMs ||
    createdAtEpochMs > occurrence.epochMilliseconds
  ) {
    return null;
  }

  return {
    localDate: occurrencePlain.toString(),
    postedAtEpochMs: occurrence.epochMilliseconds,
  };
}
