import { Temporal } from "@js-temporal/polyfill";

const idrFormatter = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

const compactIDRFormatter = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  notation: "compact",
  maximumFractionDigits: 1,
});

const dateOptions: Intl.DateTimeFormatOptions = {
  day: "2-digit",
  month: "short",
  year: "numeric",
};

export function formatIDR(amount: number): string {
  return idrFormatter.format(amount);
}

export function formatCompactIDR(amount: number): string {
  return compactIDRFormatter.format(amount).replace(/[\u00a0\u202f]/g, " ");
}

export function formatCurrency(amount: number, currency: string): string {
  const formatter = new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  return formatter.format(amount).replace(/[\u00a0\u202f]/g, " ");
}

export function formatDate(value: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    ...dateOptions,
    timeZone,
  }).format(new Date(value));
}

export function formatTime(value: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(new Date(value));
}

export function formatDateOnly(value: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    ...dateOptions,
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00Z`));
}

export function currentLocalDate(timeZone: string): string {
  return Temporal.Instant.fromEpochMilliseconds(Date.now())
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .toString();
}

export function currentLocalDateTime(timeZone: string): string {
  return Temporal.Instant.fromEpochMilliseconds(Date.now())
    .toZonedDateTimeISO(timeZone)
    .toPlainDateTime()
    .toString()
    .slice(0, 16);
}

export function toLocalDateTime(value: string, timeZone: string): string {
  return Temporal.Instant.from(value)
    .toZonedDateTimeISO(timeZone)
    .toPlainDateTime()
    .toString()
    .slice(0, 16);
}

export function getCalendarMonthRange(
  timeZone: string,
  fromMonthOffset: number,
  toMonthOffset = fromMonthOffset,
): { from: string; to: string } {
  const currentMonth = Temporal.Instant.fromEpochMilliseconds(Date.now())
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .with({ day: 1 });
  const fromMonth = currentMonth.add({ months: fromMonthOffset });
  const toMonth = currentMonth.add({ months: toMonthOffset });
  return {
    from: fromMonth.toString(),
    to: toMonth.with({ day: toMonth.daysInMonth }).toString(),
  };
}

export function toPostedAtIso(localValue: string, timeZone: string): string {
  return Temporal.PlainDateTime.from(localValue)
    .toZonedDateTime(timeZone, { disambiguation: "compatible" })
    .toInstant()
    .toString();
}
