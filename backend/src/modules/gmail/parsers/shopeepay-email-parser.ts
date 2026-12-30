import { extractTextItems } from "unpdf";
import {
  normalizeWhitespace,
  parseJakartaDateTime,
  parseReceivedAt,
  readLabelValue,
} from "../../../libs/email.lib";
import { extractEmailPdfAttachments } from "../../../libs/email-mime.lib";
import type { EmailParserPlugin } from "../engine/email-parser-plugin";

export const SHOPEEPAY_PARSER_VERSION = "shopeepay-pdf-v1";

export interface ShopeePayTransaction {
  kind: "expense";
  amount: number;
  currency: string;
  merchant: string;
  postedAt: string;
  externalRef: string;
  receivedAt: string;
}

export type ShopeePayParseResult = readonly [ShopeePayTransaction];

export class ShopeePayEmailParseError extends Error {
  readonly code = "shopeepay_email_parse_failed";

  constructor() {
    super("Malformed ShopeePay transaction email");
    this.name = "ShopeePayEmailParseError";
  }
}

type TransactionField =
  | "externalRef"
  | "merchant"
  | "transactionDate"
  | "amount";

const FIELD_LABELS: Record<TransactionField, string> = {
  externalRef: "No. Pesanan",
  merchant: "Produk",
  transactionDate: "Tanggal Transaksi",
  amount: "Harga",
};

const KNOWN_LABELS: readonly string[] = [
  ...Object.values(FIELD_LABELS),
  "No. Handphone",
  "No. Serial",
];

const RECEIPT_MARKER = /^Bukti Pembayaran(?:\s|-|$)/i;
const MAX_PDF_BYTES = 1_000_000;

function readRequiredValue(
  units: readonly string[],
  field: TransactionField,
): string {
  const match = readLabelValue(
    units,
    FIELD_LABELS[field],
    KNOWN_LABELS,
  );
  if (!match.found || match.value === null || match.value.length === 0) {
    throw new ShopeePayEmailParseError();
  }
  return match.value;
}

function parseAmount(value: string): number {
  const match = /^Rp\s*(\d{1,3}(?:\.\d{3})*|\d+),00$/i.exec(value);
  if (match === null) {
    throw new ShopeePayEmailParseError();
  }
  const amount = Number.parseInt(match[1].replace(/\./g, ""), 10);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new ShopeePayEmailParseError();
  }
  return amount;
}

export class ShopeePayEmailParser implements EmailParserPlugin {
  readonly id = "shopeepay";
  readonly version = SHOPEEPAY_PARSER_VERSION;
  readonly senderDomains = ["shopee.com"] as const;

  async parse(rawEmail: string): Promise<ShopeePayParseResult | null> {
    try {
      return await this.parseEmail(rawEmail);
    } catch (error) {
      if (error instanceof ShopeePayEmailParseError) {
        throw error;
      }
      throw new ShopeePayEmailParseError();
    }
  }

  private async parseEmail(
    rawEmail: string,
  ): Promise<ShopeePayParseResult | null> {
    const { dateHeader, attachments } = extractEmailPdfAttachments(rawEmail);
    if (attachments.length === 0) {
      return null;
    }
    if (attachments.length !== 1) {
      throw new ShopeePayEmailParseError();
    }
    const [attachment] = attachments;
    if (attachment.byteLength > MAX_PDF_BYTES) {
      throw new ShopeePayEmailParseError();
    }

    const { totalPages, items } = await extractTextItems(
      {
        data: attachment,
        useSystemFonts: false,
        maxImageSize: 16_777_216,
        verbosity: 0,
      },
      { pages: [1] },
    );
    if (totalPages !== 1) {
      throw new ShopeePayEmailParseError();
    }
    const units = items
      .flat()
      .map((item) => normalizeWhitespace(item.str))
      .filter((unit) => unit.length > 0);

    if (!units.some((unit) => RECEIPT_MARKER.test(unit))) {
      return null;
    }

    const externalRef = readRequiredValue(units, "externalRef");
    const merchant = readRequiredValue(units, "merchant");
    const transactionDate = readRequiredValue(units, "transactionDate");
    const amountText = readRequiredValue(units, "amount");
    if (!/^\d{1,200}$/.test(externalRef) || merchant.length > 500) {
      throw new ShopeePayEmailParseError();
    }

    const postedAt = parseJakartaDateTime(transactionDate);
    if (postedAt === null) {
      throw new ShopeePayEmailParseError();
    }
    const amount = parseAmount(amountText);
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
