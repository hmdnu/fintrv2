import {
  extractEmailText,
  normalizeWhitespace,
  parseReceivedAt,
} from "./email-mime";
import type { EmailParserPlugin } from "./email-parser-plugin";

export const BCA_PARSER_VERSION = "bca-html-v3";

export interface BcaTransaction {
  kind: "expense" | "transfer";
  amount: number;
  currency: string;
  merchant: string;
  postedAt: string;
  externalRef: string;
  receivedAt: string;
}

export type BcaParseResult = readonly [
  BcaTransaction,
  ...BcaTransaction[],
];

export class BcaEmailParseError extends Error {
  readonly code = "bca_email_parse_failed";

  constructor() {
    super("Malformed BCA transaction email");
    this.name = "BcaEmailParseError";
  }
}

type TransactionField =
  | "status"
  | "transactionDate"
  | "merchant"
  | "amount"
  | "externalRef"
  | "transferType";

interface FieldMatch {
  readonly found: boolean;
  readonly value: string | null;
  readonly label: string | null;
}

const FIELD_LABELS: Record<TransactionField, readonly string[]> = {
  status: ["Status"],
  transactionDate: ["Transaction Date"],
  merchant: [
    "Payment to",
    "Beneficiary Name",
    "Company/Product Name",
    "Transaction Type",
    "Transfer Type",
    "Type of Transaction",
  ],
  amount: [
    "Total Payment",
    "Bill Total",
    "Total Transfer",
    "Pay Amount",
    "Transfer Amount",
    "Target Amount",
    "Amount",
  ],
  externalRef: ["Reference No."],
  transferType: ["Transfer Type", "Type of Transaction", "Transaction Type"],
};

const REQUIRED_FIELDS: readonly TransactionField[] = [
  "status",
  "transactionDate",
  "merchant",
  "amount",
  "externalRef",
];

const STRONG_LABELS: readonly string[] = [
  "Transaction Date",
  "Payment to",
  "Beneficiary Name",
  "Company/Product Name",
  "Total Payment",
  "Bill Total",
  "Total Transfer",
  "Pay Amount",
  "Transfer Amount",
  "Target Amount",
  "Reference No.",
];

const FEE_LABELS: readonly string[] = ["Admin Fee", "Fee"];
const TOTAL_AMOUNT_LABELS: Record<string, true> = {
  "Total Payment": true,
  "Bill Total": true,
  "Total Transfer": true,
};
const WALLET_PRINCIPAL_LABELS: readonly string[] = [
  "Pay Amount",
  "Transfer Amount",
  "Target Amount",
  "Amount",
];
const GOPAY_ADMIN_FEE = 1_000;
const SHOPEEPAY_ADMIN_FEE = 500;
const SHOPEEPAY_FREE_FEE_THRESHOLD = 50_000;
const KNOWN_LABELS: readonly string[] = [
  ...Object.values(FIELD_LABELS).flat(),
  ...FEE_LABELS,
];

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000;

function matchLabel(label: string, unit: string): RegExpExecArray | null {
  const pattern = label
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+");
  return new RegExp(
    `^${pattern}\\s*[:\\uff1a]?\\s*([\\s\\S]*)$`,
    "i",
  ).exec(unit);
}

function readLabelValue(
  units: string[],
  label: string,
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
      if (KNOWN_LABELS.some((label) => matchLabel(label, candidate) !== null)) {
        return { found: true, value: null };
      }
      return { found: true, value: candidate };
    }
    return { found: true, value: null };
  }
  return { found: false, value: null };
}

function readFieldValue(
  units: string[],
  labels: readonly string[],
): FieldMatch {
  for (const label of labels) {
    const match = readLabelValue(units, label);
    if (
      !match.found ||
      match.value === null ||
      match.value.length === 0 ||
      /^[-‐‑‒–—]$/.test(match.value)
    ) {
      continue;
    }
    return { found: true, value: match.value, label };
  }
  return { found: false, value: null, label: null };
}

function parseAmount(value: string, allowZero = false): number {
  const match = /^IDR\s+(\d{1,3}(?:,\d{3})*|\d+)\.00$/i.exec(value);
  if (match === null) {
    throw new BcaEmailParseError();
  }
  const amount = Number.parseInt(match[1].replace(/,/g, ""), 10);
  if (
    !Number.isSafeInteger(amount) ||
    amount < 0 ||
    (!allowZero && amount === 0)
  ) {
    throw new BcaEmailParseError();
  }
  return amount;
}

function parsePostedAt(value: string): string {
  const match =
    /^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/.exec(
      value,
    );
  if (match === null) {
    throw new BcaEmailParseError();
  }
  const day = Number.parseInt(match[1], 10);
  const month = MONTHS[match[2].toLowerCase()];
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
    throw new BcaEmailParseError();
  }
  const calendarCheck = new Date(Date.UTC(year, month, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month ||
    calendarCheck.getUTCDate() !== day
  ) {
    throw new BcaEmailParseError();
  }
  const epoch =
    Date.UTC(year, month, day, hours, minutes, seconds) - JAKARTA_OFFSET_MS;
  return new Date(epoch).toISOString();
}

export class BcaEmailParser implements EmailParserPlugin {
  readonly id = "bca";
  readonly version = BCA_PARSER_VERSION;
  readonly senderDomains = ["bca.co.id"] as const;

  parse(rawEmail: string): BcaParseResult | null {
    try {
      return this.parseEmail(rawEmail);
    } catch (error) {
      if (error instanceof BcaEmailParseError) {
        throw error;
      }
      throw new BcaEmailParseError();
    }
  }

  private parseEmail(rawEmail: string): BcaParseResult | null {
    const { units, dateHeader } = extractEmailText(rawEmail);
    const matches = {
      status: readFieldValue(units, FIELD_LABELS.status),
      transactionDate: readFieldValue(units, FIELD_LABELS.transactionDate),
      merchant: readFieldValue(units, FIELD_LABELS.merchant),
      amount: readFieldValue(units, FIELD_LABELS.amount),
      externalRef: readFieldValue(units, FIELD_LABELS.externalRef),
      transferType: readFieldValue(units, FIELD_LABELS.transferType),
    } satisfies Record<TransactionField, FieldMatch>;

    const hasAnyMatch = Object.values(matches).some((match) => match.found);
    const hasStrongMatch = STRONG_LABELS.some(
      (label) => readLabelValue(units, label).found,
    );
    if (!hasAnyMatch || !hasStrongMatch) {
      return null;
    }

    if (
      matches.status.value !== null &&
      !/^success(?:ful)?$/i.test(matches.status.value)
    ) {
      return null;
    }

    for (const field of REQUIRED_FIELDS) {
      if (!matches[field].found) {
        throw new BcaEmailParseError();
      }
    }

    const readRequired = (match: FieldMatch): string => {
      if (match.value === null || match.value.length === 0) {
        throw new BcaEmailParseError();
      }
      return match.value;
    };

    readRequired(matches.status);
    const postedAt = parsePostedAt(readRequired(matches.transactionDate));
    const merchant = readRequired(matches.merchant);
    const externalRef = readRequired(matches.externalRef);
    if (merchant.length > 500) {
      throw new BcaEmailParseError();
    }
    const receivedAt = parseReceivedAt(dateHeader, postedAt);
    const transferType = normalizeWhitespace(
      matches.transferType.value ?? "",
    ).toLowerCase();

    if (transferType === "transfer to bca virtual account") {
      const provider = /\bgopay\b/i.test(merchant)
        ? "gopay"
        : /\bshopee(?:pay)?\b/i.test(merchant)
          ? "shopeepay"
          : null;
      if (provider !== null) {
        const principal = parseAmount(
          readRequired(readFieldValue(units, WALLET_PRINCIPAL_LABELS)),
        );
        const fee =
          provider === "gopay"
            ? GOPAY_ADMIN_FEE
            : principal > SHOPEEPAY_FREE_FEE_THRESHOLD
              ? 0
              : SHOPEEPAY_ADMIN_FEE;
        const principalTransaction: BcaTransaction = {
          kind: "transfer",
          amount: principal,
          currency: "IDR",
          merchant,
          postedAt,
          externalRef,
          receivedAt,
        };
        if (fee === 0) {
          return [principalTransaction];
        }
        return [
          principalTransaction,
          {
            kind: "expense",
            amount: fee,
            currency: "IDR",
            merchant:
              provider === "gopay"
                ? "Gopay admin fee"
                : "ShopeePay admin fee",
            postedAt,
            externalRef: `${externalRef}:admin-fee`,
            receivedAt,
          },
        ];
      }
    }

    const amountMatch = matches.amount;
    const amountLabel = amountMatch.label;
    if (amountLabel === null) {
      throw new BcaEmailParseError();
    }
    let amount = parseAmount(readRequired(amountMatch));
    if (TOTAL_AMOUNT_LABELS[amountLabel] !== true) {
      const fee = readFieldValue(units, FEE_LABELS);
      if (fee.found) {
        amount += parseAmount(readRequired(fee), true);
      }
    }
    if (!Number.isSafeInteger(amount)) {
      throw new BcaEmailParseError();
    }

    return [
      {
        kind: "expense",
        amount,
        currency: "IDR",
        merchant,
        postedAt,
        externalRef,
        receivedAt,
      },
    ];
  }
}
