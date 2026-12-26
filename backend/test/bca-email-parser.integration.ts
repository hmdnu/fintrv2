import {
  BCA_PARSER_VERSION,
  BcaEmailParseError,
  BcaEmailParser,
  type BcaTransaction,
} from "../src/modules/gmail/services/bca-email-parser.service";

const parser = new BcaEmailParser();

const VALID_HTML = `<html><body>
<table>
<tr><td>Status</td><td>Success</td></tr>
<tr><td>Transaction Date</td><td>05 Feb 2026 14:03:09</td></tr>
<tr><td>Payment to</td><td>PT Synthetic Merchant</td></tr>
<tr><td>Total Payment</td><td>IDR 125,000.00</td></tr>
<tr><td>Reference No.</td><td>123456789012</td></tr>
</table>
</body></html>`;

const VALID_EMAIL = [
  "From: BCA <no-reply@synthetic.example>",
  "To: synthetic@example.com",
  "Subject: BCA transaction notification",
  "Date: Thu, 5 Feb 2026 07:03:30 +0000",
  "MIME-Version: 1.0",
  'Content-Type: multipart/alternative; boundary="bca-boundary-1"',
  "",
  "--bca-boundary-1",
  'Content-Type: text/plain; charset="utf-8"',
  "",
  "Your transaction was successful.",
  "--bca-boundary-1",
  'Content-Type: text/html; charset="utf-8"',
  "",
  VALID_HTML,
  "--bca-boundary-1--",
  "",
].join("\r\n");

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

function singlePartEmail(
  headers: readonly string[],
  body: string,
): string {
  return [...headers, "", body].join("\n");
}

function labeledEmail(rows: readonly (readonly [string, string])[]): string {
  const cells = rows
    .map(([label, value]) => `<tr><td>${label}</td><td>${value}</td></tr>`)
    .join("");
  return singlePartEmail(
    ['Content-Type: text/html; charset="utf-8"'],
    `<html><body><table>${cells}</table></body></html>`,
  );
}

function requireTransaction(email: string, message: string): BcaTransaction {
  const transaction = parser.parse(email);
  assert(transaction !== null, `${message}: expected a transaction`);
  return transaction;
}

function expectParseError(email: string, message: string): BcaEmailParseError {
  try {
    parser.parse(email);
  } catch (error: unknown) {
    assert(error instanceof BcaEmailParseError, `${message}: wrong error type`);
    return error;
  }
  throw new Error(`Assertion: ${message}: expected a parse error`);
}

function testValidEmail(): void {
  expectEqual(BCA_PARSER_VERSION, "bca-html-v2", "parser version");
  const transaction = requireTransaction(VALID_EMAIL, "valid email");
  expectEqual(transaction.kind, "expense", "kind");
  expectEqual(transaction.amount, 125000, "amount");
  expectEqual(transaction.currency, "IDR", "currency");
  expectEqual(transaction.merchant, "PT Synthetic Merchant", "merchant");
  expectEqual(
    transaction.description,
    "PT Synthetic Merchant",
    "description",
  );
  expectEqual(transaction.postedAt, "2026-02-05T07:03:09.000Z", "postedAt");
  expectEqual(transaction.externalRef, "123456789012", "externalRef");
  expectEqual(transaction.receivedAt, "2026-02-05T07:03:30.000Z", "receivedAt");
}

function testFailedStatus(): void {
  const email = VALID_HTML.replace("Success", "Failed");
  expectEqual(parser.parse(email), null, "failed transaction");
}

function testVirtualAccount(): void {
  const transaction = requireTransaction(
    labeledEmail([
      ["Status", "successful"],
      ["Transaction Date", "05 Feb 2026 14:03:09"],
      ["Transfer Type", "Transfer to BCA Virtual Account"],
      ["Name", "Synthetic Customer"],
      ["Company/Product Name", "Synthetic Biller"],
      ["Pay Amount", "IDR 100,000.00"],
      ["Admin Fee", "IDR 1,000.00"],
      ["Total Payment", "IDR 101,000.00"],
      ["Reference No.", "VA-SYNTHETIC-001"],
    ]),
    "virtual account",
  );
  expectEqual(transaction.amount, 101000, "virtual account total");
  expectEqual(transaction.merchant, "Synthetic Biller", "virtual account merchant");
  expectEqual(transaction.externalRef, "VA-SYNTHETIC-001", "virtual account reference");
}

function testBankTransferFee(): void {
  const transaction = requireTransaction(
    labeledEmail([
      ["Status", "successful"],
      ["Transaction Date", "05 Feb 2026 14:03:09"],
      ["Transfer Type", "Transfer to Bank Synthetic"],
      ["Beneficiary Name", "Synthetic Receiver"],
      ["Amount", "IDR 100,000.00"],
      ["Fee", "IDR 2,500.00"],
      ["Transfer Method", "BI Fast"],
      ["Reference No.", "BANK-SYNTHETIC-001"],
    ]),
    "bank transfer fee",
  );
  expectEqual(transaction.amount, 102500, "bank transfer total");
  expectEqual(transaction.merchant, "Synthetic Receiver", "bank transfer merchant");
}

function testZeroFee(): void {
  const transaction = requireTransaction(
    labeledEmail([
      ["Status", "successful"],
      ["Transaction Date", "05 Feb 2026 14:03:09"],
      ["Transfer Type", "Transfer to Bank Synthetic"],
      ["Beneficiary Name", "Synthetic Receiver"],
      ["Amount", "IDR 10,000.00"],
      ["Fee", "IDR 0.00"],
      ["Reference No.", "ZERO-FEE-SYNTHETIC-001"],
    ]),
    "zero fee",
  );
  expectEqual(transaction.amount, 10000, "zero fee total");
}

function testTargetAmount(): void {
  const transaction = requireTransaction(
    labeledEmail([
      ["Status", "successful"],
      ["Transaction Date", "05 Feb 2026 14:03:09"],
      ["Transfer Type", "Transfer to BCA Account"],
      ["Beneficiary Name", "Synthetic Receiver"],
      ["Target Currency", "IDR - Indonesian Rupiah"],
      ["Target Amount", "IDR 75,000.00"],
      ["Reference No.", "TARGET-SYNTHETIC-001"],
    ]),
    "target amount",
  );
  expectEqual(transaction.amount, 75000, "target amount total");
  expectEqual(transaction.merchant, "Synthetic Receiver", "target amount merchant");
}

function testDescriptorFallback(): void {
  const transaction = requireTransaction(
    labeledEmail([
      ["Status", "successful"],
      ["Transaction Date", "05 Feb 2026 14:03:09"],
      ["Transfer Type", "ATM - Cash Withdrawal"],
      ["Amount", "IDR 50,000.00"],
      ["Reference No.", "ATM-SYNTHETIC-001"],
    ]),
    "descriptor fallback",
  );
  expectEqual(transaction.amount, 50000, "descriptor amount");
  expectEqual(transaction.merchant, "ATM - Cash Withdrawal", "descriptor merchant");
}

function testPlaceholderTotalAndFee(): void {
  const transaction = requireTransaction(
    labeledEmail([
      ["Status", "successful"],
      ["Transaction Date", "05 Feb 2026 14:03:09"],
      ["Type of Transaction", "Synthetic Transfer"],
      ["Beneficiary Name", "Synthetic Receiver"],
      ["Amount", "IDR 100,000.00"],
      ["Fee", "-"],
      ["Total Transfer", "-"],
      ["Reference No.", "PLACEHOLDER-SYNTHETIC-001"],
    ]),
    "placeholder total and fee",
  );
  expectEqual(transaction.amount, 100000, "placeholder total amount");
  expectEqual(transaction.merchant, "Synthetic Receiver", "placeholder merchant");
}

function testIrrelevantEmail(): void {
  const irrelevant = singlePartEmail(
    [
      'Content-Type: text/html; charset="utf-8"',
      "Date: Thu, 5 Feb 2026 07:03:30 +0000",
    ],
    "<html><body><p>Status: paid</p><p>Your invoice is ready.</p></body></html>",
  );
  expectEqual(parser.parse(irrelevant), null, "irrelevant email");
}

function testMalformedAmount(): void {
  const malformed = singlePartEmail(
    ['Content-Type: text/html; charset="utf-8"'],
    VALID_HTML.replace("IDR 125,000.00", "IDR 125.000,00"),
  );
  const error = expectParseError(malformed, "malformed amount");
  expectEqual(error.message, "Malformed BCA transaction email", "error message");
  assert(
    !error.message.includes("125.000,00"),
    "error message must not include the amount",
  );
  assert(
    !error.message.includes("Synthetic Merchant"),
    "error message must not include the merchant",
  );
}

function testMalformedDate(): void {
  const malformed = singlePartEmail(
    ['Content-Type: text/html; charset="utf-8"'],
    VALID_HTML.replace("05 Feb 2026 14:03:09", "32 Feb 2026 14:03:09"),
  );
  expectParseError(malformed, "malformed date");
}

function testQuotedPrintable(): void {
  const body = [
    "<table>",
    "<tr><td>Status</td><td>Succ=",
    "ess</td></tr>",
    "<tr><td>Transaction Date</td><td>05 Feb 2026 14:03:09</td></tr>",
    "<tr><td>Payment to</td><td>PT Synthetic Merchant</td></tr>",
    "<tr><td>Total Payment</td><td>IDR 8,000.00</td></tr>",
    "<tr><td>Reference No.</td><td>9001=",
    "2345</td></tr>",
    "</table>",
  ].join("\n");
  const email = singlePartEmail(
    [
      'Content-Type: text/html; charset="utf-8"',
      "Content-Transfer-Encoding: quoted-printable",
    ],
    body,
  );
  const transaction = requireTransaction(email, "quoted-printable email");
  expectEqual(transaction.amount, 8000, "quoted-printable amount");
  expectEqual(transaction.externalRef, "90012345", "quoted-printable ref");
  expectEqual(
    transaction.postedAt,
    "2026-02-05T07:03:09.000Z",
    "quoted-printable postedAt",
  );
  expectEqual(
    transaction.receivedAt,
    transaction.postedAt,
    "quoted-printable receivedAt fallback",
  );
}

function testBase64(): void {
  const encoded = btoa(VALID_HTML).replace(/(.{40})/g, "$1\r\n");
  const email = singlePartEmail(
    [
      'Content-Type: text/html; charset="utf-8"',
      "Content-Transfer-Encoding: base64",
    ],
    encoded,
  );
  const transaction = requireTransaction(email, "base64 email");
  expectEqual(transaction.amount, 125000, "base64 amount");
  expectEqual(transaction.merchant, "PT Synthetic Merchant", "base64 merchant");
  expectEqual(
    transaction.receivedAt,
    transaction.postedAt,
    "base64 receivedAt fallback",
  );
}

function testEntities(): void {
  const body = [
    "<table>",
    "<tr><td>Status</td><td>Success</td></tr>",
    "<tr><td>Transaction&nbsp;Date</td>",
    "<td>05&nbsp;Feb&nbsp;2026 14:03:09</td></tr>",
    "<tr><td>Payment to</td><td>PT&nbsp;Synthetic &amp; Co</td></tr>",
    "<tr><td>Total Payment</td><td>IDR&nbsp;42,500.00</td></tr>",
    "<tr><td>Reference No.</td><td>&#49;23456789</td></tr>",
    "</table>",
  ].join("\n");
  const email = singlePartEmail(
    ['Content-Type: text/html; charset="utf-8"'],
    body,
  );
  const transaction = requireTransaction(email, "entity email");
  expectEqual(transaction.amount, 42500, "entity amount");
  expectEqual(transaction.merchant, "PT Synthetic & Co", "entity merchant");
  expectEqual(
    transaction.description,
    "PT Synthetic & Co",
    "entity description",
  );
  expectEqual(transaction.externalRef, "123456789", "entity reference");
}

function testMalformedBase64(): void {
  const email = singlePartEmail(
    [
      'Content-Type: text/html; charset="utf-8"',
      "Content-Transfer-Encoding: base64",
    ],
    "%%%not-base64%%%",
  );
  const error = expectParseError(email, "malformed base64");
  expectEqual(error.message, "Malformed BCA transaction email", "base64 error message");
}

function testLongMerchant(): void {
  const email = singlePartEmail(
    ['Content-Type: text/html; charset="utf-8"'],
    VALID_HTML.replace("PT Synthetic Merchant", "M".repeat(501)),
  );
  expectParseError(email, "long merchant");
}

function main(): void {
  testValidEmail();
  testFailedStatus();
  testVirtualAccount();
  testBankTransferFee();
  testZeroFee();
  testTargetAmount();
  testDescriptorFallback();
  testPlaceholderTotalAndFee();
  testIrrelevantEmail();
  testMalformedAmount();
  testMalformedDate();
  testQuotedPrintable();
  testBase64();
  testEntities();
  testMalformedBase64();
  testLongMerchant();
  console.log("bca email parser integration passed");
}

main();
