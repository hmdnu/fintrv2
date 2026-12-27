import { Temporal } from "./temporal.lib";

export interface ZonedDateRange {
  readonly startEpochMs: number;
  readonly endEpochMs: number;
}

function toZonedDateTime(epochMs: number, timeZone: string) {
  return Temporal.Instant.fromEpochMilliseconds(epochMs).toZonedDateTimeISO(
    timeZone,
  );
}

export function zonedDayStart(epochMs: number, timeZone: string): number {
  return toZonedDateTime(epochMs, timeZone)
    .toPlainDate()
    .toZonedDateTime(timeZone).epochMilliseconds;
}

export function zonedWeekStart(epochMs: number, timeZone: string): number {
  const plainDate = toZonedDateTime(epochMs, timeZone).toPlainDate();
  return plainDate
    .subtract({ days: plainDate.dayOfWeek - 1 })
    .toZonedDateTime(timeZone).epochMilliseconds;
}

export function zonedMonthStart(epochMs: number, timeZone: string): number {
  return toZonedDateTime(epochMs, timeZone)
    .toPlainDate()
    .with({ day: 1 })
    .toZonedDateTime(timeZone).epochMilliseconds;
}

export function addZonedDays(
  epochMs: number,
  days: number,
  timeZone: string,
): number {
  return toZonedDateTime(epochMs, timeZone)
    .toPlainDate()
    .add({ days })
    .toZonedDateTime(timeZone).epochMilliseconds;
}

export function addZonedMonths(
  epochMs: number,
  months: number,
  timeZone: string,
): number {
  return toZonedDateTime(epochMs, timeZone)
    .toPlainDate()
    .with({ day: 1 })
    .add({ months })
    .toZonedDateTime(timeZone).epochMilliseconds;
}

export function zonedDateKey(epochMs: number, timeZone: string): string {
  return toZonedDateTime(epochMs, timeZone).toPlainDate().toString();
}

export function zonedDayRange(
  date: string,
  timeZone: string,
): ZonedDateRange {
  const startPlain = Temporal.PlainDate.from(date);
  const endPlain = startPlain.add({ days: 1 });
  return {
    startEpochMs: startPlain.toZonedDateTime(timeZone).epochMilliseconds,
    endEpochMs: endPlain.toZonedDateTime(timeZone).epochMilliseconds,
  };
}

export function zonedMonthRange(
  month: string,
  timeZone: string,
): ZonedDateRange {
  const startPlain = Temporal.PlainDate.from(`${month}-01`);
  const endPlain = startPlain.add({ months: 1 });
  return {
    startEpochMs: startPlain.toZonedDateTime(timeZone).epochMilliseconds,
    endEpochMs: endPlain.toZonedDateTime(timeZone).epochMilliseconds,
  };
}
