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

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  hellip: "\u2026",
  lt: "<",
  mdash: "\u2014",
  nbsp: "\u00a0",
  ndash: "\u2013",
  quot: '"',
};

const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000;
const MAX_MIME_DEPTH = 10;

interface MimeHeaders {
  get(name: string): string | undefined;
}

interface ContentType {
  mediaType: string;
  boundary: string | null;
  charset: string | null;
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function matchLabel(label: string, unit: string): RegExpExecArray | null {
  const pattern = label
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+");
  return new RegExp(
    `^${pattern}\\s*[:\\uff1a]?\\s*([\\s\\S]*)$`,
    "i",
  ).exec(unit);
}

function decodeEntities(value: string): string {
  return value.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]+));/gi,
    (match: string, decimal: string | undefined, hex: string | undefined, name: string | undefined) => {
      if (decimal !== undefined) {
        const code = Number.parseInt(decimal, 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      if (hex !== undefined) {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      if (name !== undefined) {
        return NAMED_ENTITIES[name.toLowerCase()] ?? match;
      }
      return match;
    },
  );
}

function parseHeaders(rawHeaders: string): MimeHeaders {
  const entries = new Map<string, string>();
  const lines = rawHeaders.split(/\r?\n/);
  let currentName: string | null = null;
  let currentValue: string[] = [];

  const flush = (): void => {
    if (currentName !== null) {
      entries.set(currentName, currentValue.join(" ").trim());
    }
    currentName = null;
    currentValue = [];
  };

  for (const line of lines) {
    if (/^[ \t]/.test(line)) {
      if (currentName !== null) {
        currentValue.push(line.trim());
      }
      continue;
    }
    flush();
    const separator = line.indexOf(":");
    if (separator <= 0) {
      continue;
    }
    currentName = line.slice(0, separator).trim().toLowerCase();
    currentValue = [line.slice(separator + 1).trim()];
  }
  flush();

  return { get: (name) => entries.get(name.toLowerCase()) };
}

function splitHeaderBody(text: string): { headers: MimeHeaders; body: string } {
  const match = /\r?\n\r?\n/.exec(text);
  if (match === null) {
    return { headers: parseHeaders(""), body: text };
  }
  return {
    headers: parseHeaders(text.slice(0, match.index)),
    body: text.slice(match.index + match[0].length),
  };
}

function parseContentType(value: string | undefined): ContentType {
  if (value === undefined || value.trim().length === 0) {
    return { mediaType: "text/html", boundary: null, charset: null };
  }
  const sections = value.split(";");
  const mediaType = sections[0]?.trim().toLowerCase() ?? "text/html";
  let boundary: string | null = null;
  let charset: string | null = null;
  for (const section of sections.slice(1)) {
    const separator = section.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    const name = section.slice(0, separator).trim().toLowerCase();
    let parameter = section.slice(separator + 1).trim();
    if (parameter.startsWith('"') && parameter.endsWith('"')) {
      parameter = parameter.slice(1, -1).replace(/\\(.)/g, "$1");
    }
    if (name === "boundary") {
      boundary = parameter;
    } else if (name === "charset") {
      charset = parameter.toLowerCase();
    }
  }
  return { mediaType, boundary, charset };
}

function decodeQuotedPrintable(value: string): Uint8Array {
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  let index = 0;
  while (index < value.length) {
    const char = value[index];
    if (char === "=") {
      if (value.startsWith("=\r\n", index)) {
        index += 3;
        continue;
      }
      if (value.startsWith("=\n", index)) {
        index += 2;
        continue;
      }
      const hex = value.slice(index + 1, index + 3);
      if (/^[0-9a-f]{2}$/i.test(hex)) {
        bytes.push(Number.parseInt(hex, 16));
        index += 3;
        continue;
      }
    }
    const codePoint = value.codePointAt(index) ?? 0;
    const character = String.fromCodePoint(codePoint);
    bytes.push(...encoder.encode(character));
    index += character.length;
  }
  return Uint8Array.from(bytes);
}

function base64Bytes(value: string): Uint8Array {
  const compact = value.replace(/\s+/g, "");
  const binary = atob(compact);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function decodeTransfer(
  body: string,
  encoding: string | undefined,
  charset: string | null,
): string {
  const normalized = (encoding ?? "7bit").trim().toLowerCase();
  const decoder =
    charset === "iso-8859-1" ||
    charset === "latin1" ||
    charset === "us-ascii"
      ? new TextDecoder("latin1")
      : new TextDecoder("utf-8");
  if (normalized === "quoted-printable") {
    return decoder.decode(decodeQuotedPrintable(body));
  }
  if (normalized === "base64") {
    return decoder.decode(base64Bytes(body));
  }
  return body;
}

function splitMultipart(body: string, boundary: string): string[] {
  const marker = `--${boundary}`;
  const parts: string[] = [];
  const lines = body.split(/\r?\n/);
  let current: string[] | null = null;

  for (const line of lines) {
    if (line.startsWith(marker)) {
      if (current !== null) {
        parts.push(current.join("\n"));
      }
      if (line.startsWith(`${marker}--`)) {
        current = null;
        break;
      }
      current = [];
      continue;
    }
    if (current !== null) {
      current.push(line);
    }
  }
  if (current !== null) {
    parts.push(current.join("\n"));
  }
  return parts.filter((part) => part.trim().length > 0);
}

function collectTextParts(
  text: string,
  charsetHint: string | null,
  depth: number,
  output: string[],
): void {
  if (depth > MAX_MIME_DEPTH) {
    throw new BcaEmailParseError();
  }
  const { headers, body } = splitHeaderBody(text);
  const contentType = parseContentType(headers.get("content-type"));
  const charset = contentType.charset ?? charsetHint;
  const decodedBody = decodeTransfer(
    body,
    headers.get("content-transfer-encoding"),
    charset,
  );

  if (contentType.mediaType.startsWith("multipart/")) {
    if (contentType.boundary === null) {
      throw new BcaEmailParseError();
    }
    for (const part of splitMultipart(decodedBody, contentType.boundary)) {
      collectTextParts(part, charset, depth + 1, output);
    }
    return;
  }

  if (
    contentType.mediaType === "text/html" ||
    contentType.mediaType === "text/plain"
  ) {
    output.push(decodedBody);
  }
}

const BLOCK_TAG_PATTERN =
  /^(?:br|p|div|tr|li|ul|ol|h[1-6]|table|tbody|thead|tfoot|section|article|header|footer)$/i;

function htmlUnits(html: string): string[] {
  const units: string[] = [];
  let cell = "";
  let skipTag: string | null = null;

  const flushCell = (): void => {
    const decoded = decodeEntities(cell);
    for (const line of decoded.split(/\r?\n/)) {
      const unit = normalizeWhitespace(line);
      if (unit.length > 0) {
        units.push(unit);
      }
    }
    cell = "";
  };

  const tokens = /<!--[\s\S]*?-->|<[^>]*>|[^<]+/g;
  let match: RegExpExecArray | null;
  while ((match = tokens.exec(html)) !== null) {
    const token = match[0];
    if (token.startsWith("<!--")) {
      continue;
    }
    if (token.startsWith("<")) {
      const tagMatch = /^<\s*(\/?)\s*([a-z0-9]+)/i.exec(token);
      if (tagMatch === null) {
        continue;
      }
      const closing = tagMatch[1] === "/";
      const name = tagMatch[2].toLowerCase();
      if (skipTag !== null) {
        if (closing && name === skipTag) {
          skipTag = null;
        }
        continue;
      }
      if (!closing && (name === "script" || name === "style")) {
        skipTag = name;
        continue;
      }
      if (name === "td" || name === "th") {
        flushCell();
        continue;
      }
      if (BLOCK_TAG_PATTERN.test(name)) {
        cell += "\n";
      }
      continue;
    }
    cell += token;
  }
  flushCell();
  return units;
}

function extractUnits(rawEmail: string): { units: string[]; dateHeader: string | null } {
  const { headers } = splitHeaderBody(rawEmail);
  const textParts: string[] = [];
  collectTextParts(rawEmail, null, 0, textParts);
  const units: string[] = [];
  for (const part of textParts) {
    units.push(...htmlUnits(part));
  }
  return { units, dateHeader: headers.get("date") ?? null };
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

function parseReceivedAt(dateHeader: string | null, postedAt: string): string {
  if (dateHeader === null) {
    return postedAt;
  }
  const epoch = Date.parse(dateHeader);
  if (!Number.isFinite(epoch)) {
    return postedAt;
  }
  return new Date(epoch).toISOString();
}

export class BcaEmailParser {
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
    const { units, dateHeader } = extractUnits(rawEmail);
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
