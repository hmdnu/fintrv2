import {
  ShopeePayEmailParseError,
  ShopeePayEmailParser,
  type ShopeePayTransaction,
} from "../src/modules/gmail/parsers/shopeepay-email-parser";
import { EMAIL_PARSER_PLUGINS } from "../src/modules/gmail/parsers";
import { EmailParserRegistry } from "../src/modules/gmail/engine/email-parser-registry";
import type { ParsedEmailTransaction } from "../src/modules/gmail/engine/email-parser-plugin";

const parser = new ShopeePayEmailParser();
const TEXT_ENCODER = new TextEncoder();
const BOUNDARY = "shopeepay-synthetic";
const ORDER = "1234567890123456789";
const PRODUCT = "Synthetic 9GB / 1 Hari";
const POSTED_AT = "2026-02-05T07:03:09.000Z";
const RECEIVED_AT = "2026-02-05T07:03:30.000Z";
const DEFAULT_DATE = "Thu, 5 Feb 2026 07:03:30 +0000";
const ERROR_MESSAGE = "Malformed ShopeePay transaction email";

const EXPECTED_TRANSACTION: ParsedEmailTransaction = {
  kind: "expense",
  amount: 12000,
  currency: "IDR",
  merchant: PRODUCT,
  postedAt: POSTED_AT,
  externalRef: ORDER,
  receivedAt: RECEIVED_AT,
};

type PdfRows = readonly (readonly string[])[];

interface PdfPart {
  readonly bytes: Uint8Array;
  readonly encoding?: string;
  readonly body?: string;
}

interface EmailOptions {
  readonly rows?: PdfRows;
  readonly pageCount?: number;
  readonly encoding?: string;
  readonly parts?: readonly PdfPart[];
  readonly dateHeader?: string | null;
  readonly html?: string;
}

const RECEIPT_ROWS: PdfRows = [
  ["Faktur Pesanan"],
  ["Powered By Shopee"],
  ["Bukti Pembayaran - Paket Data"],
  ["No. Pesanan", ORDER],
  ["Produk", PRODUCT],
  ["No. Handphone", "0800000000"],
  ["No. Serial", "0000000001"],
  ["Tanggal Transaksi", "05 Feb 2026 14:03:09"],
  ["Harga", "Rp12.000,00"],
];

const REQUIRED_LABELS = [
  "No. Pesanan",
  "Produk",
  "Tanggal Transaksi",
  "Harga",
] as const;

const MISLEADING_HTML = `<html><body>
Bukti Pembayaran - Paket Data<br>
No. Pesanan 9999999999999999999<br>
Produk HTML Product<br>
Tanggal Transaksi 01 Jan 2020 00:00:00<br>
Harga Rp99.999,00
</body></html>`;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Assertion: ${message}`);
  }
}

function expectEqual(
  actual: unknown,
  expected: unknown,
  message: string,
): void {
  if (!Object.is(actual, expected)) {
    throw new Error(
      `Assertion: ${message}; expected ${String(expected)}, received ${String(actual)}`,
    );
  }
}

function expectTransaction(
  actual: ParsedEmailTransaction,
  expected: ParsedEmailTransaction,
  message: string,
): void {
  for (const field of [
    "kind",
    "amount",
    "currency",
    "merchant",
    "postedAt",
    "externalRef",
    "receivedAt",
  ] as const) {
    expectEqual(actual[field], expected[field], `${message} ${field}`);
  }
}

function escapePdfLiteral(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function contentStream(rows: PdfRows): string {
  const lines: string[] = [];
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    const y = 700 - rowIndex * 40;
    for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
      const x = 20 + columnIndex * 160;
      lines.push(
        "BT",
        "/F1 10 Tf",
        `1 0 0 1 ${x} ${y} Tm`,
        `(${escapePdfLiteral(row[columnIndex])}) Tj`,
        "ET",
      );
    }
  }
  return lines.join("\n");
}

function buildPdf(rows: PdfRows, pageCount = 1): Uint8Array {
  const pageObjectIds = Array.from(
    { length: pageCount },
    (_, index) => 3 + index * 2,
  );
  const fontObjectId = 3 + pageCount * 2;
  const objects: string[] = [];
  objects[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[1] = `<< /Type /Pages /Kids [${pageObjectIds
    .map((id) => `${id} 0 R`)
    .join(" ")}] /Count ${pageCount} >>`;

  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    const pageObjectId = pageObjectIds[pageIndex];
    const contentObjectId = pageObjectId + 1;
    const stream = contentStream(rows);
    objects[pageObjectId - 1] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 375 738] ` +
      `/Resources << /Font << /F1 ${fontObjectId} 0 R >> >> ` +
      `/Contents ${contentObjectId} 0 R >>`;
    objects[contentObjectId - 1] =
      `<< /Length ${TEXT_ENCODER.encode(stream).length} >>\n` +
      `stream\n${stream}\nendstream`;
  }
  objects[fontObjectId - 1] =
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(TEXT_ENCODER.encode(pdf).length);
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = TEXT_ENCODER.encode(pdf).length;
  const entries = offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  pdf +=
    `xref\n0 ${objects.length + 1}\n` +
    `0000000000 65535 f \n${entries}` +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`;
  return TEXT_ENCODER.encode(pdf);
}

function encodeBase64(bytes: Uint8Array): string {
  return (
    Buffer.from(bytes)
      .toString("base64")
      .match(/.{1,76}/g)
      ?.join("\r\n") ?? ""
  );
}

function encodeQuotedPrintable(bytes: Uint8Array): string {
  const encoded = Array.from(
    bytes,
    (byte) => `=${byte.toString(16).toUpperCase().padStart(2, "0")}`,
  ).join("");
  return encoded.match(/.{1,72}/g)?.join("=\r\n") ?? "";
}

function encodePdfPart(part: PdfPart): string {
  if (part.body !== undefined) {
    return part.body;
  }
  return part.encoding === "quoted-printable"
    ? encodeQuotedPrintable(part.bytes)
    : encodeBase64(part.bytes);
}

function syntheticEmail(options: EmailOptions = {}): string {
  const parts: readonly PdfPart[] = options.parts ?? [
    {
      bytes: buildPdf(options.rows ?? RECEIPT_ROWS, options.pageCount ?? 1),
      encoding: options.encoding ?? "base64",
    },
  ];
  const dateHeader =
    options.dateHeader === undefined ? DEFAULT_DATE : options.dateHeader;
  const lines = [
    "From: Shopee <booking.id@shopee.com>",
    "To: synthetic@example.com",
    "Subject: [ShopeePay] Synthetic receipt",
    ...(dateHeader === null ? [] : [`Date: ${dateHeader}`]),
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${BOUNDARY}"`,
    "",
    `--${BOUNDARY}`,
    "Content-Type: text/html; charset=UTF-8",
    "",
    options.html ?? MISLEADING_HTML,
  ];

  for (const part of parts) {
    lines.push(
      `--${BOUNDARY}`,
      'Content-Type: application/pdf; name="Synthetic.pdf"',
      `Content-Transfer-Encoding: ${part.encoding ?? "base64"}`,
      'Content-Disposition: attachment; filename="Synthetic.pdf"',
      "",
      encodePdfPart(part),
    );
  }
  lines.push(`--${BOUNDARY}--`, "");
  return lines.join("\r\n");
}

function withValue(label: string, value: string): PdfRows {
  return RECEIPT_ROWS.map((row) => (row[0] === label ? [label, value] : row));
}

async function requireTransaction(
  email: string,
  message: string,
): Promise<ShopeePayTransaction> {
  const result = await parser.parse(email);
  assert(result !== null, `${message}: expected a transaction`);
  expectEqual(result.length, 1, `${message}: tuple length`);
  return result[0];
}

async function expectParseError(
  email: string,
  message: string,
): Promise<void> {
  let thrown: unknown = null;
  try {
    await parser.parse(email);
  } catch (error) {
    thrown = error;
  }
  assert(
    thrown instanceof ShopeePayEmailParseError,
    `${message}: expected ShopeePayEmailParseError`,
  );
  expectEqual(thrown.name, "ShopeePayEmailParseError", `${message}: name`);
  expectEqual(thrown.message, ERROR_MESSAGE, `${message}: message`);
  const serialized = `${thrown.name}\n${thrown.message}\n${thrown.stack ?? ""}`;
  assert(
    !serialized.includes(ORDER) && !serialized.includes(PRODUCT),
    `${message}: error contains synthetic field values`,
  );
}

async function testValidReceipt(): Promise<void> {
  const registry = new EmailParserRegistry(EMAIL_PARSER_PLUGINS);
  const dispatch = await registry.parse(syntheticEmail());
  assert(dispatch.status === "parsed", "valid receipt dispatch");
  expectEqual(dispatch.plugin.id, "shopeepay", "valid receipt parser ID");
  expectEqual(dispatch.transactions.length, 1, "valid receipt batch length");
  expectTransaction(
    dispatch.transactions[0],
    EXPECTED_TRANSACTION,
    "valid receipt",
  );
}

async function testQuotedPrintable(): Promise<void> {
  const transaction = await requireTransaction(
    syntheticEmail({ encoding: "quoted-printable" }),
    "quoted-printable",
  );
  expectTransaction(transaction, EXPECTED_TRANSACTION, "quoted-printable");
}

async function testInlineLabels(): Promise<void> {
  const rows: PdfRows = [
    ["Bukti Pembayaran - Paket Data"],
    [`No. Pesanan ${ORDER}`],
    [`Produk${PRODUCT}`],
    ["No. Handphone 0800000000"],
    ["No. Serial 0000000001"],
    ["Tanggal Transaksi 5 Feb 2026 14:03:09"],
    ["HargaRp12000,00"],
  ];
  const transaction = await requireTransaction(
    syntheticEmail({ rows }),
    "inline labels",
  );
  expectTransaction(transaction, EXPECTED_TRANSACTION, "inline labels");
}

async function testNoPdf(): Promise<void> {
  const email = syntheticEmail({ parts: [] });
  expectEqual(await parser.parse(email), null, "no PDF direct parse");
  const dispatch = await new EmailParserRegistry(EMAIL_PARSER_PLUGINS).parse(
    email,
  );
  expectEqual(dispatch.status, "ignored", "no PDF registry dispatch");
}

async function testUnrelatedPdf(): Promise<void> {
  const result = await parser.parse(
    syntheticEmail({ rows: [["Synthetic unrelated document"]] }),
  );
  expectEqual(result, null, "unrelated PDF");
}

async function testRequiredFields(): Promise<void> {
  for (const label of REQUIRED_LABELS) {
    await expectParseError(
      syntheticEmail({
        rows: RECEIPT_ROWS.filter((row) => row[0] !== label),
      }),
      `missing ${label}`,
    );
    await expectParseError(
      syntheticEmail({
        rows: RECEIPT_ROWS.map((row) => (row[0] === label ? [label] : row)),
      }),
      `blank ${label}`,
    );
  }
}

async function testInvalidAmounts(): Promise<void> {
  for (const amount of ["Rp0,00", "Rp12.00,00", "Rp12.000,50"]) {
    await expectParseError(
      syntheticEmail({ rows: withValue("Harga", amount) }),
      `invalid amount ${amount}`,
    );
  }
}

async function testInvalidDates(): Promise<void> {
  for (const date of [
    "31 Feb 2026 14:03:09",
    "05 Feb 2026 24:03:09",
  ]) {
    await expectParseError(
      syntheticEmail({ rows: withValue("Tanggal Transaksi", date) }),
      `invalid date ${date}`,
    );
  }
}

async function testFieldValidation(): Promise<void> {
  await expectParseError(
    syntheticEmail({ rows: withValue("No. Pesanan", "ABC") }),
    "non-numeric order",
  );
  await expectParseError(
    syntheticEmail({
      rows: withValue("Harga", "Rp999999999999999999999,00"),
    }),
    "unsafe amount",
  );
}

async function testMalformedBase64(): Promise<void> {
  await expectParseError(
    syntheticEmail({
      parts: [
        { bytes: buildPdf(RECEIPT_ROWS), body: "%%%not-base64%%%" },
      ],
    }),
    "malformed base64",
  );
}

async function testUnsupportedEncodings(): Promise<void> {
  const bytes = buildPdf(RECEIPT_ROWS);
  for (const encoding of ["7bit", ""]) {
    await expectParseError(
      syntheticEmail({ parts: [{ bytes, encoding }] }),
      `unsupported encoding ${encoding}`,
    );
  }
}

async function testMultiplePdfs(): Promise<void> {
  const bytes = buildPdf(RECEIPT_ROWS);
  await expectParseError(
    syntheticEmail({ parts: [{ bytes }, { bytes }] }),
    "multiple PDFs",
  );
}

async function testMultiplePages(): Promise<void> {
  await expectParseError(
    syntheticEmail({ pageCount: 2 }),
    "multiple pages",
  );
}

async function testOversizePdf(): Promise<void> {
  const pdf = buildPdf(RECEIPT_ROWS);
  const suffix = TEXT_ENCODER.encode(`%${"x".repeat(1_000_000)}\n`);
  const oversized = new Uint8Array(pdf.length + suffix.length);
  oversized.set(pdf);
  oversized.set(suffix, pdf.length);
  await expectParseError(
    syntheticEmail({ parts: [{ bytes: oversized }] }),
    "oversize PDF",
  );
}

async function testReceivedAtFallback(): Promise<void> {
  for (const dateHeader of [null, "not-a-date"]) {
    const transaction = await requireTransaction(
      syntheticEmail({ dateHeader }),
      "receivedAt fallback",
    );
    expectTransaction(
      transaction,
      { ...EXPECTED_TRANSACTION, receivedAt: POSTED_AT },
      "receivedAt fallback",
    );
  }
}

async function main(): Promise<void> {
  await testValidReceipt();
  await testQuotedPrintable();
  await testInlineLabels();
  await testNoPdf();
  await testUnrelatedPdf();
  await testRequiredFields();
  await testInvalidAmounts();
  await testInvalidDates();
  await testFieldValidation();
  await testMalformedBase64();
  await testUnsupportedEncodings();
  await testMultiplePdfs();
  await testMultiplePages();
  await testOversizePdf();
  await testReceivedAtFallback();
  console.log("shopeepay email parser integration passed");
}

await main();
