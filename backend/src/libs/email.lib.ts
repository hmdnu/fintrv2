import {
  ENGLISH_MONTHS,
  JAKARTA_OFFSET_MS,
} from "../constants/date.constants";

export function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function parseReceivedAt(
  dateHeader: string | null,
  postedAt: string,
): string {
  if (dateHeader === null) {
    return postedAt;
  }
  const epoch = Date.parse(dateHeader);
  if (!Number.isFinite(epoch)) {
    return postedAt;
  }
  return new Date(epoch).toISOString();
}

function matchLabel(label: string, unit: string): RegExpExecArray | null {
  const pattern = label
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+");
  return new RegExp(
    `^${pattern}\\s*[:：]?\\s*([\\s\\S]*)$`,
    "i",
  ).exec(unit);
}

export function readLabelValue(
  units: readonly string[],
  label: string,
  knownLabels: readonly string[],
): { found: boolean; value: string | null } {
  for (let index = 0; index < units.length; index += 1) {
    const match = matchLabel(label, units[index]);
    if (match === null) {
      continue;
    }
    const inline = normalizeWhitespace(match[1] ?? "");
    if (inline.length > 0 && !/^[:：]$/.test(inline)) {
      return { found: true, value: inline };
    }
    for (let next = index + 1; next < units.length; next += 1) {
      const candidate = units[next];
      if (candidate.length === 0 || /^[:：]$/.test(candidate)) {
        continue;
      }
      if (
        knownLabels.some(
          (knownLabel) => matchLabel(knownLabel, candidate) !== null,
        )
      ) {
        return { found: true, value: null };
      }
      return { found: true, value: candidate };
    }
    return { found: true, value: null };
  }
  return { found: false, value: null };
}

export function parseJakartaDateTime(value: string): string | null {
  const match =
    /^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/.exec(
      value,
    );
  if (match === null) {
    return null;
  }
  const day = Number.parseInt(match[1], 10);
  const month = ENGLISH_MONTHS[match[2].toLowerCase()];
  const year = Number.parseInt(match[3], 10);
  const hours = Number.parseInt(match[4], 10);
  const minutes = Number.parseInt(match[5], 10);
  const seconds = Number.parseInt(match[6], 10);
  if (
    month === undefined ||
    day < 1 ||
    day > 31 ||
    hours > 23 ||
    minutes > 59 ||
    seconds > 59
  ) {
    return null;
  }
  const calendarCheck = new Date(Date.UTC(year, month, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month ||
    calendarCheck.getUTCDate() !== day
  ) {
    return null;
  }
  const epoch =
    Date.UTC(year, month, day, hours, minutes, seconds) - JAKARTA_OFFSET_MS;
  return new Date(epoch).toISOString();
}
