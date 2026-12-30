import {
  normalizeWhitespace,
  parseJakartaDateTime,
  parseReceivedAt,
  readLabelValue,
} from "../../../libs/email.lib";
import { extractEmailText } from "../../../libs/email-mime.lib";
import type { EmailParserPlugin } from "../engine/email-parser-plugin";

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

function readFieldValue(
  units: string[],
  labels: readonly string[],
): FieldMatch {
  for (const label of labels) {
    const match = readLabelValue(units, label, KNOWN_LABELS);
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
      (label) =>
        readLabelValue(units, label, KNOWN_LABELS).found,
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
    const postedAt = parseJakartaDateTime(
      readRequired(matches.transactionDate),
    );
    if (postedAt === null) {
      throw new BcaEmailParseError();
    }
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
