import {
  SHOPEE_PARSER_VERSION,
  ShopeeEmailParseError,
  ShopeeEmailParser,
  type ShopeeTransaction,
} from "../src/modules/gmail/parsers/shopee-email-parser";
import { EMAIL_PARSER_PLUGINS } from "../src/modules/gmail/parsers";
import { EmailParserRegistry } from "../src/modules/gmail/engine/email-parser-registry";
import { extractEmailText } from "../src/libs/email-mime.lib";

const parser = new ShopeeEmailParser();
const ORDER = "SYNTHETIC123";
const SELLER = "Synthetic Seller";
const POSTED_AT = "2026-02-05T07:03:09.000Z";
const RECEIVED_AT = "2026-02-05T07:03:30.000Z";
const DATE_HEADER = "Thu, 5 Feb 2026 07:03:30 +0000";
const ERROR_MESSAGE = "Malformed Shopee transaction email";

const EXPECTED_TRANSACTION: ShopeeTransaction = {
  kind: "expense",
  amount: 125000,
  currency: "IDR",
  merchant: SELLER,
  postedAt: POSTED_AT,
  externalRef: ORDER,
  receivedAt: RECEIVED_AT,
};

type DetailKey = "order" | "date" | "seller" | "total";

interface HtmlOptions {
  readonly order?: string;
  readonly date?: string;
  readonly seller?: string;
  readonly total?: string;
  readonly omit?: readonly DetailKey[];
  readonly inline?: boolean;
  readonly marker?: string;
}

interface EmailOptions {
  readonly dateHeader?: string | null;
  readonly from?: string;
  readonly subject?: string;
  readonly encoding?: "none" | "quoted-printable" | "base64";
}

function shopeeHtml(options: HtmlOptions = {}): string {
  const order = options.order ?? `#${ORDER}`;
  const date = options.date ?? "05/02/2026 14:03:09";
  const seller = options.seller ?? "Synthetic&nbsp;Seller";
  const total = options.total ?? "Rp 125,000";
  const omitted = options.omit ?? [];
  const row = (key: DetailKey, label: string, value: string): string => {
    if (omitted.includes(key)) {
      return "";
    }
    return options.inline
      ? `<tr><td>${label}: ${value}</td></tr>`
      : `<tr><td>${label}:</td><td>${value}</td></tr>`;
  };
  const totalRow = omitted.includes("total")
    ? ""
    : options.inline
      ? `<tr><td>Total Pembayaran: ${total}</td></tr>`
      : `<tr><td>Total</td><td>Pembayaran:</td><td>${total}</td></tr>`;

  return `<html><head><style>.base_font { color: #000000; }</style></head><body>
<p>Preamble before the order details</p>
<h2>${options.marker ?? "RINCIAN&nbsp;PESANAN"}</h2>
<table>
${row("order", "No. Pesanan", order)}
${row("date", "Tanggal Pemesanan", date)}
${row("seller", "Penjual", seller)}
<tr><td>1.</td><td>Synthetic &amp; Product</td></tr>
<tr><td>Harga:</td><td>Rp 999,000</td></tr>
<tr><td>Total Proteksi Produk:</td><td>Rp 500</td></tr>
<tr><td>Subtotal:</td><td>Rp 999,500</td></tr>
<tr><td>Ongkos</td><td>Kirim:</td><td>Rp 0</td></tr>
<tr><td>Diskon</td><td>Voucher Shopee:</td><td>Rp 9,000</td></tr>
<tr><td>Biaya Layanan:</td><td>Rp 2,000</td></tr>
${totalRow}
</table>
<p>Bagaimana jika barang yang diterima tidak sesuai?</p>
<p>Semoga pengalaman belanjamu di Shopee menyenangkan.</p>
</body></html>`;
}

function encodeQuotedPrintable(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let output = "";
  let lineLength = 0;
  for (const byte of bytes) {
    const token =
      byte === 61 || byte < 33 || byte > 126
        ? `=${byte.toString(16).toUpperCase().padStart(2, "0")}`
        : String.fromCharCode(byte);
    if (lineLength + token.length > 70) {
      output += "=\r\n";
      lineLength = 0;
    }
    output += token;
    lineLength += token.length;
  }
  return output;
}

function makeEmail(html: string, options: EmailOptions = {}): string {
  const dateHeader =
    options.dateHeader === undefined ? DATE_HEADER : options.dateHeader;
  const encoding = options.encoding ?? "none";
  const body =
    encoding === "quoted-printable"
      ? encodeQuotedPrintable(html)
      : encoding === "base64"
        ? btoa(html)
        : html;
  return [
    `From: ${options.from ?? "Shopee <info@mail.shopee.co.id>"}`,
    "To: synthetic@example.com",
    `Subject: ${options.subject ?? `Pesanan #${ORDER} Telah Dikirim`}`,
    ...(dateHeader === null ? [] : [`Date: ${dateHeader}`]),
    "MIME-Version: 1.0",
    'Content-Type: text/html; charset="utf-8"',
    ...(encoding === "none"
      ? []
      : [`Content-Transfer-Encoding: ${encoding}`]),
    "",
    body,
  ].join("\r\n");
}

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

function requireTransaction(email: string): ShopeeTransaction {
  const result = parser.parse(email);
  assert(result !== null, "expected a parsed transaction");
  expectEqual(result.length, 1, "expected exactly one transaction");
  return result[0];
}

function expectTransaction(
  actual: ShopeeTransaction,
  expected: ShopeeTransaction = EXPECTED_TRANSACTION,
  message = "transaction",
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

function expectParseError(email: string, message: string): ShopeeEmailParseError {
  try {
    parser.parse(email);
  } catch (error: unknown) {
    assert(error instanceof ShopeeEmailParseError, `${message}: wrong error type`);
    expectEqual(error.message, ERROR_MESSAGE, `${message}: sanitized message`);
    assert(!error.message.includes(ORDER), `${message}: leaked order`);
    assert(!error.message.includes(SELLER), `${message}: leaked seller`);
    return error;
  }
  throw new Error(`Assertion: ${message}: expected a parse error`);
}

function testValidQuotedPrintable(): void {
  const email = makeEmail(shopeeHtml(), { encoding: "quoted-printable" });
  const units = extractEmailText(email).units;
  const totalIndex = units.findIndex((unit) => unit === "Total");
  assert(totalIndex >= 0, "fixture contains the split Total label");
  expectEqual(units[totalIndex + 1], "Pembayaran:", "split total fixture");
  expectTransaction(requireTransaction(email), EXPECTED_TRANSACTION, "quoted-printable");
}

function testInlineLabelsAndEntities(): void {
  const transaction = requireTransaction(
    makeEmail(
      shopeeHtml({
        inline: true,
        seller: "Synthetic&nbsp;Seller &amp; Co",
      }),
    ),
  );
  expectTransaction(
    transaction,
    { ...EXPECTED_TRANSACTION, merchant: "Synthetic Seller & Co" },
    "inline entities",
  );
}

function testEnglishMonthDate(): void {
  const transaction = requireTransaction(
    makeEmail(
      shopeeHtml({ inline: true, date: "05 Feb 2026 14:03:09" }),
    ),
  );
  expectTransaction(
    transaction,
    EXPECTED_TRANSACTION,
    "English-month date",
  );
}

function testBase64(): void {
  expectTransaction(
    requireTransaction(makeEmail(shopeeHtml(), { encoding: "base64" })),
    EXPECTED_TRANSACTION,
    "base64",
  );
}

function testNoMarker(): void {
  const email = makeEmail(
    `<html><body><p>No. Pesanan: #${ORDER}</p><p>Total Pembayaran: Rp 125,000</p></body></html>`,
    { subject: `Pesanan #${ORDER} Telah Dikirim` },
  );
  expectEqual(parser.parse(email), null, "subject alone is not a transaction");
}

function testRequiredFields(): void {
  for (const field of ["order", "date", "seller", "total"] as const) {
    expectParseError(
      makeEmail(shopeeHtml({ omit: [field] })),
      `missing ${field}`,
    );
  }
  expectParseError(makeEmail(shopeeHtml({ seller: "" })), "empty seller");
}

function testInvalidReferences(): void {
  for (const order of ["#", "#BAD REF", `#${"x".repeat(201)}`, "#ABC-DEF"]) {
    expectParseError(makeEmail(shopeeHtml({ order })), `invalid reference ${order}`);
  }
}

function testInvalidSeller(): void {
  expectParseError(
    makeEmail(shopeeHtml({ seller: "x".repeat(501) })),
    "seller too long",
  );
}

function testInvalidAmounts(): void {
  for (const total of [
    "Rp 0",
    "Rp -1",
    "Rp 125.000",
    "Rp 125,00",
    "Rp 125,000.00",
    "Rp abc",
    "IDR 125,000",
  ]) {
    expectParseError(makeEmail(shopeeHtml({ total })), `invalid amount ${total}`);
  }
}

function testInvalidDates(): void {
  for (const date of [
    "31/02/2026 14:03:09",
    "05/13/2026 14:03:09",
    "05/02/2026 24:00:00",
    "05/02/2026 14:60:00",
    "2026-02-05 14:03:09",
    "31 Feb 2026 14:03:09",
    "05 Foo 2026 14:03:09",
    "",
  ]) {
    expectParseError(makeEmail(shopeeHtml({ date })), `invalid date ${date}`);
  }
}

function testReceivedAtFallback(): void {
  for (const dateHeader of [null, "not-a-date"]) {
    const transaction = requireTransaction(
      makeEmail(shopeeHtml(), { dateHeader }),
    );
    expectTransaction(
      transaction,
      { ...EXPECTED_TRANSACTION, receivedAt: POSTED_AT },
      "receivedAt fallback",
    );
  }
}

function testStableReference(): void {
  const first = requireTransaction(
    makeEmail(shopeeHtml(), { subject: `Pesanan #${ORDER} Telah Dikirim` }),
  );
  const second = requireTransaction(
    makeEmail(shopeeHtml(), { subject: `Pesanan #${ORDER} Telah Sampai` }),
  );
  expectEqual(first.externalRef, ORDER, "first stable reference");
  expectEqual(second.externalRef, first.externalRef, "second stable reference");
}

function testMalformedBase64(): void {
  const email = [
    "From: Shopee <info@mail.shopee.co.id>",
    'Content-Type: text/html; charset="utf-8"',
    "Content-Transfer-Encoding: base64",
    "",
    "%%%",
  ].join("\r\n");
  expectParseError(email, "malformed base64");
}

async function testRegistryDispatch(): Promise<void> {
  expectEqual(parser.id, "shopee", "parser ID");
  expectEqual(SHOPEE_PARSER_VERSION, "shopee-html-v2", "parser version constant");
  expectEqual(parser.version, SHOPEE_PARSER_VERSION, "parser version");
  expectEqual(parser.senderDomains[0], "mail.shopee.co.id", "sender domain");
  const dispatch = await new EmailParserRegistry(EMAIL_PARSER_PLUGINS).parse(
    makeEmail(shopeeHtml(), { encoding: "quoted-printable" }),
  );
  assert(dispatch.status === "parsed", "registry dispatch status");
  expectEqual(dispatch.plugin.id, "shopee", "registry plugin ID");
  expectEqual(dispatch.plugin.version, SHOPEE_PARSER_VERSION, "registry version");
  expectEqual(dispatch.transactions.length, 1, "registry transaction count");
}

async function main(): Promise<void> {
  testValidQuotedPrintable();
  testInlineLabelsAndEntities();
  testEnglishMonthDate();
  testBase64();
  testNoMarker();
  testRequiredFields();
  testInvalidReferences();
  testInvalidSeller();
  testInvalidAmounts();
  testInvalidDates();
  testReceivedAtFallback();
  testStableReference();
  testMalformedBase64();
  await testRegistryDispatch();
  console.log("shopee email parser integration passed");
}

await main();
