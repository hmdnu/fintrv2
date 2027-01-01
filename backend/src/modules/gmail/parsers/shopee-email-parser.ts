import { JAKARTA_OFFSET_MS } from "../../../constants";
import {
  normalizeWhitespace,
  parseJakartaDateTime,
  parseReceivedAt,
} from "../../../libs/email.lib";
import { extractEmailText } from "../../../libs/email-mime.lib";
import type { EmailParserPlugin } from "../engine/email-parser-plugin";

export const SHOPEE_PARSER_VERSION = "shopee-html-v2";

export interface ShopeeTransaction {
  kind: "expense";
  amount: number;
  currency: string;
  merchant: string;
  postedAt: string;
  externalRef: string;
  receivedAt: string;
}

export type ShopeeParseResult = readonly [ShopeeTransaction];

export class ShopeeEmailParseError extends Error {
  readonly code = "shopee_email_parse_failed";

  constructor() {
    super("Malformed Shopee transaction email");
    this.name = "ShopeeEmailParseError";
  }
}

type DetailField = "externalRef" | "transactionDate" | "merchant" | "amount";

const DETAIL_LABELS: Record<DetailField, string> = {
  externalRef: "No. Pesanan",
  transactionDate: "Tanggal Pemesanan",
  merchant: "Penjual",
  amount: "Total Pembayaran",
};

const DETAIL_MARKER = /^RINCIAN\s+PESANAN$/i;
const DETAIL_FOOTER_PATTERN =
  /^(?:Bagaimana jika|Semoga pengalaman|Salam,|Tim Shopee|Butuh bantuan|Ayo, Belanja|Kebijakan Privasi|Ini adalah email otomatis)/i;
const DETAIL_BOUNDARY_FRAGMENTS: Record<string, true> = {
  total: true,
  ongkos: true,
  diskon: true,
  kode: true,
};

interface DetailLabelMatch {
  readonly value: string | null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchDetailLabel(
  candidate: string,
  label: string,
): DetailLabelMatch | null {
  const labelPattern = escapeRegExp(label).replace(/\s+/g, "\\s+");
  const match = new RegExp(`^${labelPattern}([\\s\\S]*)$`, "i").exec(
    candidate,
  );
  if (match === null) {
    return null;
  }

  const rest = match[1] ?? "";
  if (rest.length === 0) {
    return { value: null };
  }
  if (/^\s*[:：]/.test(rest)) {
    return {
      value: normalizeWhitespace(rest.replace(/^\s*[:：]\s*/, "")),
    };
  }
  if (/^\s+/.test(rest)) {
    return { value: normalizeWhitespace(rest) };
  }
  return null;
}

function isDetailBoundary(value: string): boolean {
  const normalized = normalizeWhitespace(value);
  const lower = normalized.toLowerCase();
  const withoutTrailingColon = lower.replace(/[:：]$/, "");
  return (
    normalized.length === 0 ||
    /[:：]$/.test(normalized) ||
    DETAIL_BOUNDARY_FRAGMENTS[withoutTrailingColon] === true ||
    /^\d+\.$/.test(normalized) ||
    DETAIL_MARKER.test(normalized) ||
    DETAIL_FOOTER_PATTERN.test(normalized) ||
    Object.values(DETAIL_LABELS).some(
      (label) =>
        lower === label.toLowerCase() ||
        lower.startsWith(`${label.toLowerCase()}:`),
    )
  );
}

function readDetailValue(
  units: readonly string[],
  label: string,
): string | null {
  const labelUnitCount = label.split(" ").length;
  for (let index = 0; index < units.length; index += 1) {
    const lastLabelIndex = Math.min(
      units.length,
      index + labelUnitCount,
    );
    for (let endIndex = index; endIndex < lastLabelIndex; endIndex += 1) {
      const candidate = normalizeWhitespace(
        units.slice(index, endIndex + 1).join(" "),
      );
      const match = matchDetailLabel(candidate, label);
      if (match === null) {
        continue;
      }

      if (match.value !== null && match.value.length > 0) {
        return isDetailBoundary(match.value) ? null : match.value;
      }

      const nextUnit = units[endIndex + 1];
      if (nextUnit === undefined) {
        return null;
      }
      const value = normalizeWhitespace(nextUnit);
      return value.length > 0 && !isDetailBoundary(value) ? value : null;
    }
  }
  return null;
}

function readRequiredDetail(
  units: readonly string[],
  field: DetailField,
): string {
  const value = readDetailValue(units, DETAIL_LABELS[field]);
  if (value === null || value.length === 0) {
    throw new ShopeeEmailParseError();
  }
  return value;
}

function parseAmount(value: string): number {
  const match = /^Rp\s*(\d{1,3}(?:,\d{3})*|\d+)$/i.exec(
    normalizeWhitespace(value),
  );
  if (match === null) {
    throw new ShopeeEmailParseError();
  }
  const amount = Number.parseInt(match[1].replace(/,/g, ""), 10);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new ShopeeEmailParseError();
  }
  return amount;
}

function parseOrderDate(value: string): string {
  const normalized = normalizeWhitespace(value);
  const englishDate = parseJakartaDateTime(normalized);
  if (englishDate !== null) {
    return englishDate;
  }
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/.exec(
    normalized,
  );
  if (match === null) {
    throw new ShopeeEmailParseError();
  }

  const day = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const year = Number.parseInt(match[3], 10);
  const hours = Number.parseInt(match[4], 10);
  const minutes = Number.parseInt(match[5], 10);
  const seconds = Number.parseInt(match[6], 10);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hours > 23 ||
    minutes > 59 ||
    seconds > 59
  ) {
    throw new ShopeeEmailParseError();
  }

  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    throw new ShopeeEmailParseError();
  }

  const epoch =
    Date.UTC(year, month - 1, day, hours, minutes, seconds) -
    JAKARTA_OFFSET_MS;
  return new Date(epoch).toISOString();
}

export class ShopeeEmailParser implements EmailParserPlugin {
  readonly id = "shopee";
  readonly version = SHOPEE_PARSER_VERSION;
  readonly senderDomains = ["mail.shopee.co.id"] as const;

  parse(rawEmail: string): ShopeeParseResult | null {
    try {
      return this.parseEmail(rawEmail);
    } catch (error) {
      if (error instanceof ShopeeEmailParseError) {
        throw error;
      }
      throw new ShopeeEmailParseError();
    }
  }

  private parseEmail(rawEmail: string): ShopeeParseResult | null {
    const { units, dateHeader } = extractEmailText(rawEmail);
    const normalizedUnits = units
      .map((unit) => normalizeWhitespace(unit))
      .filter((unit) => unit.length > 0);
    const markerIndex = normalizedUnits.findIndex((unit) =>
      DETAIL_MARKER.test(unit),
    );
    if (markerIndex < 0) {
      return null;
    }

    const footerIndex = normalizedUnits.findIndex(
      (unit, index) => index > markerIndex && DETAIL_FOOTER_PATTERN.test(unit),
    );
    const detailUnits = normalizedUnits.slice(
      markerIndex + 1,
      footerIndex < 0 ? undefined : footerIndex,
    );

    const externalRef = readRequiredDetail(detailUnits, "externalRef")
      .replace(/^#/, "");
    if (!/^[A-Za-z0-9]{1,200}$/.test(externalRef)) {
      throw new ShopeeEmailParseError();
    }

    const merchant = readRequiredDetail(detailUnits, "merchant");
    if (merchant.length > 500) {
      throw new ShopeeEmailParseError();
    }

    const postedAt = parseOrderDate(
      readRequiredDetail(detailUnits, "transactionDate"),
    );
    const amount = parseAmount(readRequiredDetail(detailUnits, "amount"));

    return [
      {
        kind: "expense",
        amount,
        currency: "IDR",
        merchant,
        postedAt,
        externalRef,
        receivedAt: parseReceivedAt(dateHeader, postedAt),
      },
    ];
  }
}
