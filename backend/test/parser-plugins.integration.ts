import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { createDatabase } from "../database/client";
import { createApp } from "../src/app";
import { createGmailService } from "../src/app.module";
import {
  EmailParserRegistry,
  EmailParserRegistryError,
} from "../src/modules/gmail/engine/email-parser-registry";
import { BcaEmailParser } from "../src/modules/gmail/parsers/bca-email-parser";
import type {
  ImapClient,
  ImapCursor,
  ImapFetchBatch,
  ImapFetchOptions,
} from "../src/modules/gmail/engine/services/imap-client.service";
import { SESSION_COOKIE_NAME } from "../src/constants/auth.constants";
import { DEFAULT_USER_TIMEZONE } from "../src/constants/user.constants";
import { sha256Hex } from "../src/libs/auth.lib";
import {
  decryptSecret,
  encryptSecret,
} from "../src/libs/encryption.lib";
import { isoFromEpoch, nowIso } from "../src/libs/time.lib";
import type { AppEnv } from "../src/types/app-env.types";
import { BalancesService } from "../src/modules/balances/balances.service";
import { CashflowService } from "../src/modules/cashflow/cashflow.service";
import { ReportsService } from "../src/modules/reports/reports.service";
import type {
  EmailParserPlugin,
  ParsedEmailBatch,
  ParsedEmailTransaction,
  ParserDispatch,
} from "../src/modules/gmail/engine/email-parser-plugin";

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

function expectJsonEqual(
  actual: unknown,
  expected: unknown,
  message: string,
): void {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(
      `Assertion: ${message}; expected ${expectedJson}, received ${actualJson}`,
    );
  }
}

function expectRegistryError(
  create: () => unknown,
  message: string,
): void {
  let thrown: unknown = null;
  try {
    create();
  } catch (error) {
    thrown = error;
  }
  if (!(thrown instanceof EmailParserRegistryError)) {
    throw new Error(`Assertion: ${message}; expected registry error`);
  }
}

function transaction(
  overrides: Partial<ParsedEmailTransaction> = {},
): ParsedEmailTransaction {
  return {
    kind: "income",
    amount: 125000,
    currency: "IDR",
    merchant: "Synthetic Employer",
    postedAt: "2026-02-05T07:03:09.000Z",
    externalRef: "SHARED-REF",
    receivedAt: "2026-02-05T07:03:30.000Z",
    ...overrides,
  };
}

function batch(
  ...transactions: ParsedEmailTransaction[]
): ParsedEmailBatch {
  return transactions as unknown as ParsedEmailBatch;
}

function plugin(
  id: string,
  senderDomains: readonly string[],
  parse: EmailParserPlugin["parse"],
  version = `${id}-v1`,
): EmailParserPlugin {
  return { id, version, senderDomains, parse };
}

function email(from?: string): string {
  return [
    ...(from ? [`From: ${from}`] : []),
    "To: synthetic@example.com",
    "Subject: Synthetic notification",
    "",
    "Synthetic body",
  ].join("\r\n");
}

function failedPlugin(result: ParserDispatch): asserts result is Extract<
  ParserDispatch,
  { status: "failed" }
> {
  expectEqual(result.status, "failed", "dispatch failure status");
}

expectRegistryError(
  () => new EmailParserRegistry([]),
  "empty registry",
);
expectRegistryError(
  () =>
    new EmailParserRegistry([
      plugin("bca", ["bca.co.id"], () => null),
      plugin("bca", ["other.example"], () => null),
    ]),
  "duplicate parser ID",
);
expectRegistryError(
  () => new EmailParserRegistry([plugin("BCA", ["bca.co.id"], () => null)]),
  "uppercase parser ID",
);
expectRegistryError(
  () =>
    new EmailParserRegistry([
      plugin("bca", ["bca.co.id"], () => null, "   "),
    ]),
  "blank parser version",
);
expectRegistryError(
  () => new EmailParserRegistry([plugin("bca", [], () => null)]),
  "empty sender domains",
);
expectRegistryError(
  () =>
    new EmailParserRegistry([
      plugin("bca", ["bca.co.id", "bca.co.id"], () => null),
    ]),
  "duplicate plugin sender domain",
);
for (const domain of ["bad_domain", "bad..example", "-bad.example"]) {
  expectRegistryError(
    () => new EmailParserRegistry([plugin("bca", [domain], () => null)]),
    `invalid sender domain ${domain}`,
  );
}

const domainRegistry = new EmailParserRegistry([
  plugin("first", ["shared.example", "a.example"], () => null),
  plugin("second", ["shared.example", "b.example"], () => null),
]);
expectJsonEqual(
  domainRegistry.senderDomains,
  ["shared.example", "a.example", "b.example"],
  "combined sender domain order and deduplication",
);

const bcaPlugin = plugin("bca", ["bca.co.id"], () => null, "bca-html-v3");
const bcaRegistry = new EmailParserRegistry([bcaPlugin]);
expectEqual(
  bcaRegistry.parseFailedReason(bcaPlugin),
  "bca_email_parse_failed",
  "BCA parse failure reason compatibility",
);
expectEqual(
  bcaRegistry.notTransactionReason(bcaPlugin),
  "bca_email_not_transaction",
  "BCA not-transaction reason compatibility",
);

let walletCalls = 0;
const walletPlugin = plugin("wallet", ["wallet.example"], () => {
  walletCalls += 1;
  return batch(transaction());
});
const walletRegistry = new EmailParserRegistry([walletPlugin]);
const walletResult = await walletRegistry.parse(
  email("Wallet <no-reply@wallet.example>"),
);
expectEqual(walletResult.status, "parsed", "matching sender dispatch");
if (walletResult.status === "parsed") {
  expectEqual(walletResult.plugin.id, "wallet", "matching plugin ID");
  expectEqual(walletResult.transactions.length, 1, "matching batch size");
  expectEqual(
    walletResult.transactions[0].amount,
    125000,
    "matching transaction amount",
  );
}
expectEqual(walletCalls, 1, "matching plugin call count");

let mismatchedCalls = 0;
const mismatchedRegistry = new EmailParserRegistry([
  plugin("other", ["other.example"], () => {
    mismatchedCalls += 1;
    throw new Error("Must not run");
  }),
  walletPlugin,
]);
const mismatchedResult = await mismatchedRegistry.parse(
  email("Wallet <no-reply@wallet.example>"),
);
expectEqual(mismatchedResult.status, "parsed", "mismatched plugin skipped");
expectEqual(mismatchedCalls, 0, "mismatched plugin never invoked");

let missingFromCalls = 0;
const missingFromRegistry = new EmailParserRegistry([
  plugin("wallet", ["wallet.example"], () => {
    missingFromCalls += 1;
    return batch(transaction());
  }),
]);
expectEqual(
  (await missingFromRegistry.parse(email())).status,
  "ignored",
  "missing From ignored",
);
expectEqual(missingFromCalls, 0, "missing From invokes no plugin");
expectEqual(
  (await missingFromRegistry.parse(
    email("Wallet <no-reply@other.example>"),
  )).status,
  "ignored",
  "mismatched From ignored",
);

let sharedACalls = 0;
let sharedBCalls = 0;
const sharedA = plugin("a", ["shared.example"], () => {
  sharedACalls += 1;
  throw new Error("Synthetic A failure");
});
const sharedB = plugin("b", ["shared.example"], () => {
  sharedBCalls += 1;
  return batch(transaction({ kind: "expense" }));
});
const sharedRegistry = new EmailParserRegistry([sharedA, sharedB]);
const sharedSuccess = await sharedRegistry.parse(
  email("Shared <no-reply@shared.example>"),
);
expectEqual(sharedSuccess.status, "parsed", "later shared plugin succeeds");
if (sharedSuccess.status === "parsed") {
  expectEqual(sharedSuccess.plugin.id, "b", "later successful plugin owns result");
}
expectEqual(sharedACalls, 1, "shared A called once");
expectEqual(sharedBCalls, 1, "shared B called once");

sharedBCalls = 0;
const sharedNullRegistry = new EmailParserRegistry([
  sharedA,
  plugin("b", ["shared.example"], () => {
    sharedBCalls += 1;
    return null;
  }),
]);
const sharedFailure = await sharedNullRegistry.parse(
  email("Shared <no-reply@shared.example>"),
);
failedPlugin(sharedFailure);
expectEqual(sharedFailure.plugin.id, "a", "first shared failure owns result");
expectEqual(
  sharedNullRegistry.parseFailedReason(sharedFailure.plugin),
  "a_email_parse_failed",
  "shared failure derived reason",
);

const invalidOutputs: Array<{
  readonly label: string;
  readonly value: unknown;
}> = [
  { label: "zero amount", value: batch(transaction({ amount: 0 })) },
  {
    label: "unsafe amount",
    value: batch(transaction({ amount: Number.MAX_SAFE_INTEGER + 1 })),
  },
  { label: "bad currency", value: batch(transaction({ currency: "idr" })) },
  { label: "bad kind", value: batch(transaction({ kind: "refund" as "income" })) },
  { label: "empty batch", value: [] },
  {
    label: "65 rows",
    value: Array.from({ length: 65 }, (_, index) =>
      transaction({ externalRef: `ref-${index}` }),
    ),
  },
  { label: "blank reference", value: batch(transaction({ externalRef: " " })) },
  {
    label: "long reference",
    value: batch(transaction({ externalRef: "x".repeat(201) })),
  },
  {
    label: "duplicate references",
    value: batch(transaction(), transaction()),
  },
];
for (const invalid of invalidOutputs) {
  const registry = new EmailParserRegistry([
    plugin("wallet", ["wallet.example"], () => invalid.value as ParsedEmailBatch),
  ]);
  const result = await registry.parse(email("no-reply@wallet.example"));
  failedPlugin(result);
  expectEqual(result.plugin.id, "wallet", `${invalid.label} owner`);
}

for (const postedAt of [
  "not-a-date",
  "2026-13-01T00:00:00.000Z",
  "2026-02-30T00:00:00.000Z",
  "2026-02-05T14:03:09+07:00",
  "2026-02-05T07:03:09Z",
]) {
  const registry = new EmailParserRegistry([
    plugin("wallet", ["wallet.example"], () =>
      batch(transaction({ postedAt })),
    ),
  ]);
  const result = await registry.parse(email("no-reply@wallet.example"));
  failedPlugin(result);
}

const boundaryRegistry = new EmailParserRegistry([
  plugin("wallet", ["wallet.example"], () =>
    Array.from({ length: 64 }, (_, index) =>
      transaction({ externalRef: `ref-${index}` }),
    ) as unknown as ParsedEmailBatch,
  ),
]);
expectEqual(
  (await boundaryRegistry.parse(
    email("no-reply@wallet.example"),
  )).status,
  "parsed",
  "64-row boundary accepted",
);

let ownedCalls = 0;
const ownedRegistry = new EmailParserRegistry([
  plugin("wallet", ["wallet.example"], () => {
    ownedCalls += 1;
    return batch(transaction());
  }),
]);
expectEqual(
  (await ownedRegistry.parseOwned(
    "missing",
    email("no-reply@wallet.example"),
  )).status,
  "unregistered",
  "unknown owned parser",
);
expectEqual(ownedCalls, 0, "unknown owned parser invokes nothing");
const ownedResult = await ownedRegistry.parseOwned(
  "wallet",
  email("Legacy <no-reply@other.example>"),
);
expectEqual(ownedResult.status, "parsed", "owned parse ignores From gate");
expectEqual(ownedCalls, 1, "owned parser called once");
expectEqual(
  ownedRegistry.get("wallet")?.id,
  "wallet",
  "registry get owned plugin",
);
expectEqual(ownedRegistry.get("missing"), undefined, "registry get unknown");

const asyncRegistry = new EmailParserRegistry([
  plugin("async", ["async.example"], async () =>
    batch(transaction({ externalRef: "ASYNC-REF" })),
  ),
]);
const asyncResult = await asyncRegistry.parse(
  email("no-reply@async.example"),
);
expectEqual(asyncResult.status, "parsed", "async plugin resolved batch");
if (asyncResult.status === "parsed") {
  expectEqual(
    asyncResult.transactions[0].externalRef,
    "ASYNC-REF",
    "async plugin result",
  );
}

const asyncFailureRegistry = new EmailParserRegistry([
  plugin("async-failure", ["async-failure.example"], async () => {
    throw new Error("Synthetic async failure");
  }),
]);
const asyncFailure = await asyncFailureRegistry.parse(
  email("no-reply@async-failure.example"),
);
failedPlugin(asyncFailure);
expectEqual(
  asyncFailure.plugin.id,
  "async-failure",
  "async rejection owner",
);

console.log("parser registry integration passed");

const GMAIL_TOKEN_ENCRYPTION_KEY =
  "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";

const PRE_0016_MIGRATIONS = [
  "database/migrations/0000_initial_schema.sql",
  "database/migrations/0001_google_oauth.sql",
  "database/migrations/0002_openid_client_nonce.sql",
  "database/migrations/0003_special_iron_patriot.sql",
  "database/migrations/0004_early_nightcrawler.sql",
  "database/migrations/0005_handy_guardian.sql",
  "database/migrations/0006_iso_timestamp_data.sql",
  "database/migrations/0007_lucky_fixer.sql",
  "database/migrations/0008_gmail_imap_data.sql",
  "database/migrations/0009_worthless_shatterstar.sql",
  "database/migrations/0010_round_leo.sql",
  "database/migrations/0011_careless_valkyrie.sql",
  "database/migrations/0012_smiling_tattoo.sql",
  "database/migrations/0013_confused_stephen_strange.sql",
  "database/migrations/0014_luxuriant_katie_power.sql",
  "database/migrations/0015_low_korg.sql",
] as const;

const ALL_MIGRATIONS = [
  ...PRE_0016_MIGRATIONS,
  "database/migrations/0016_mute_celestials.sql",
  "database/migrations/0017_old_sentinels.sql",
  "database/migrations/0018_furry_guardian.sql",
  "database/migrations/0019_dear_marvel_zombies.sql",
  "database/migrations/0020_workable_speedball.sql",
] as const;

function migrationStatements(path: string): string[] {
  return readFileSync(path, "utf8")
    .split("--> statement-breakpoint")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

async function applyMigrationFile(db: D1Database, path: string): Promise<void> {
  for (const statement of migrationStatements(path)) {
    await db.prepare(statement).run();
  }
}

async function d1All<T>(
  db: D1Database,
  sql: string,
  ...bindings: unknown[]
): Promise<T[]> {
  const statement = db.prepare(sql);
  const result =
    bindings.length > 0
      ? await statement.bind(...bindings).all<T>()
      : await statement.all<T>();
  return result.results;
}

async function d1One<T>(
  db: D1Database,
  sql: string,
  ...bindings: unknown[]
): Promise<T | null> {
  const rows = await d1All<T>(db, sql, ...bindings);
  return rows[0] ?? null;
}

async function d1Run(
  db: D1Database,
  sql: string,
  ...bindings: unknown[]
): Promise<void> {
  const statement = db.prepare(sql);
  if (bindings.length > 0) {
    await statement.bind(...bindings).run();
  } else {
    await statement.run();
  }
}

function expectCondition(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) {
    throw new Error(`Assertion: ${message}`);
  }
}

type IndexCount = { count: number };
type RawBackfillRow = { id: string; parser_id: string };
type TransactionBackfillRow = {
  id: string;
  origin: string;
  parser_id: string | null;
  external_ref: string | null;
};

async function runIsolatedMigrationTest(): Promise<void> {
  const proxy = await getPlatformProxy<AppEnv["Bindings"]>({
    configPath: "test/wrangler.jsonc",
    persist: false,
    remoteBindings: false,
    envFiles: ["empty.env"],
  });
  const env = proxy.env;

  try {
    for (const path of PRE_0016_MIGRATIONS) {
      await applyMigrationFile(env.DB, path);
    }

    const foreignKeys = await env.DB.prepare("PRAGMA foreign_keys").first<{
      foreign_keys: number;
    }>();
    expectEqual(
      foreignKeys?.foreign_keys,
      1,
      "isolated migration D1 foreign_keys enforcement",
    );

    const now = nowIso();
    const userId = "isolated-migration-user";
    const parsedRawId = "isolated-raw-parsed";
    const failedRawId = "isolated-raw-failed";
    const gmailTransactionId = "isolated-gmail-transaction";
    const manualTransactionId = "isolated-manual-transaction";
    const source = "gmail:isolated@example.test";

    await d1Run(
      env.DB,
      "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      userId,
      "isolated-migration-google-sub",
      "isolated@example.test",
      now,
      now,
    );
    await d1Run(
      env.DB,
      "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      parsedRawId,
      userId,
      source,
      "1:1",
      "2026-02-05T07:03:30.000Z",
      "Synthetic isolated raw email",
      "parsed",
      "bca-html-v2",
      null,
      "2026-02-05T07:03:31.000Z",
      now,
    );
    await d1Run(
      env.DB,
      "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      failedRawId,
      userId,
      source,
      "1:2",
      "2026-02-05T07:04:30.000Z",
      null,
      "failed",
      null,
      "bca_email_parse_failed",
      null,
      now,
    );
    await d1Run(
      env.DB,
      "INSERT INTO transactions (id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, external_ref, scheduled_for, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      gmailTransactionId,
      userId,
      null,
      parsedRawId,
      null,
      "expense",
      30000,
      "IDR",
      "Isolated Gmail Merchant",
      "2026-02-05T07:03:09.000Z",
      "gmail",
      "LEGACY-GMAIL-REF",
      null,
      now,
      now,
      null,
    );
    await d1Run(
      env.DB,
      "INSERT INTO transactions (id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, external_ref, scheduled_for, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      manualTransactionId,
      userId,
      null,
      null,
      null,
      "income",
      40000,
      "IDR",
      "Isolated Manual Employer",
      "2026-02-05T07:05:00.000Z",
      "manual",
      null,
      null,
      now,
      now,
      null,
    );

    const oldIndex = await d1One<IndexCount>(
      env.DB,
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'index' AND name = 'transactions_user_external_ref_unique'",
    );
    expectEqual(oldIndex?.count, 1, "pre-0016 legacy index present");

    const referenceHashBefore = await d1All<{
      id: string;
      external_ref: string | null;
    }>(
      env.DB,
      "SELECT id, external_ref FROM transactions WHERE origin = 'gmail' ORDER BY id",
    );

    const statements = migrationStatements(
      "database/migrations/0016_mute_celestials.sql",
    );
    await env.DB.batch(statements.map((statement) => env.DB.prepare(statement)));

    const rawRows = await d1All<RawBackfillRow>(
      env.DB,
      "SELECT id, parser_id FROM raw_events ORDER BY id",
    );
    expectEqual(rawRows.length, 2, "0016 raw event count");
    for (const row of rawRows) {
      expectEqual(row.parser_id, "bca", `raw event ${row.id} parser backfill`);
    }

    const transactionRows = await d1All<TransactionBackfillRow>(
      env.DB,
      "SELECT id, origin, parser_id, external_ref FROM transactions ORDER BY id",
    );
    expectEqual(transactionRows.length, 2, "0016 transaction count");
    const gmailRow = transactionRows.find((row) => row.id === gmailTransactionId);
    const manualRow = transactionRows.find((row) => row.id === manualTransactionId);
    expectEqual(gmailRow?.parser_id, "bca", "gmail transaction parser backfill");
    expectEqual(manualRow?.parser_id, null, "manual transaction parser null");
    expectEqual(
      gmailRow?.external_ref,
      "LEGACY-GMAIL-REF",
      "gmail reference unchanged",
    );
    expectEqual(manualRow?.external_ref, null, "manual reference unchanged");

    const referenceHashAfter = await d1All<{
      id: string;
      external_ref: string | null;
    }>(
      env.DB,
      "SELECT id, external_ref FROM transactions WHERE origin = 'gmail' ORDER BY id",
    );
    expectJsonEqual(
      referenceHashAfter,
      referenceHashBefore,
      "0016 gmail references byte-identical",
    );

    const oldIndexAfter = await d1One<IndexCount>(
      env.DB,
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'index' AND name = 'transactions_user_external_ref_unique'",
    );
    expectEqual(oldIndexAfter?.count, 0, "old external reference index removed");

    const transactionIndexes = await d1One<IndexCount>(
      env.DB,
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'index' AND name IN ('transactions_user_parser_external_ref_unique', 'transactions_raw_event_external_ref_unique', 'transactions_schedule_occurrence_unique', 'transactions_user_posted_idx', 'transactions_user_kind_posted_idx', 'transactions_user_category_idx')",
    );
    expectEqual(transactionIndexes?.count, 6, "six transaction indexes present");

    const rawIndexes = await d1One<IndexCount>(
      env.DB,
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'index' AND name IN ('raw_events_user_source_external_unique', 'raw_events_user_status_idx', 'raw_events_user_received_idx')",
    );
    expectEqual(rawIndexes?.count, 3, "three raw event indexes present");

    const newIndexColumns = await d1All<{ name: string }>(
      env.DB,
      "SELECT name FROM pragma_index_info('transactions_user_parser_external_ref_unique') ORDER BY seqno",
    );
    expectJsonEqual(
      newIndexColumns.map((row) => row.name),
      ["user_id", "parser_id", "external_ref"],
      "new unique index columns",
    );

    const temporaryTables = await d1One<IndexCount>(
      env.DB,
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE name IN ('__new_raw_events', '__old_transactions')",
    );
    expectEqual(temporaryTables?.count, 0, "temporary tables removed");

    const transactionForeignKeys = await d1All<{
      table: string;
      from: string;
      on_delete: string;
    }>(
      env.DB,
      "SELECT \"table\", \"from\", on_delete FROM pragma_foreign_key_list('transactions')",
    );
    expectEqual(transactionForeignKeys.length, 4, "transaction foreign key count");
    const rawEventForeignKey = transactionForeignKeys.find(
      (row) => row.table === "raw_events" && row.from === "raw_event_id",
    );
    expectEqual(
      rawEventForeignKey?.on_delete,
      "RESTRICT",
      "raw_event_id RESTRICT foreign key",
    );

    const rawEventForeignKeyCount = await d1One<IndexCount>(
      env.DB,
      "SELECT COUNT(*) AS count FROM pragma_foreign_key_list('raw_events') WHERE \"table\" = 'users' AND \"from\" = 'user_id' AND on_delete = 'RESTRICT'",
    );
    expectEqual(
      rawEventForeignKeyCount?.count,
      1,
      "raw_events user RESTRICT foreign key",
    );

    const rawParserNotNull = await d1One<{ notnull: number }>(
      env.DB,
      "SELECT \"notnull\" AS \"notnull\" FROM pragma_table_info('raw_events') WHERE name = 'parser_id'",
    );
    expectEqual(rawParserNotNull?.notnull, 1, "raw_events parser_id required");

    const transactionParserNotNull = await d1One<{ notnull: number }>(
      env.DB,
      "SELECT \"notnull\" AS \"notnull\" FROM pragma_table_info('transactions') WHERE name = 'parser_id'",
    );
    expectEqual(
      transactionParserNotNull?.notnull,
      0,
      "transactions parser_id nullable",
    );

    const foreignKeyViolations = await d1All<Record<string, unknown>>(
      env.DB,
      "PRAGMA foreign_key_check",
    );
    expectEqual(
      foreignKeyViolations.length,
      0,
      "0016 foreign key check empty",
    );
  } finally {
    await proxy.dispose();
  }
}

type RawEventRecord = {
  id: string;
  external_id: string;
  status: string;
  parser_id: string;
  parser_version: string | null;
  error_reason: string | null;
  raw_email: string | null;
  received_at: string;
  processed_at: string | null;
};

type TransactionRecord = {
  id: string;
  kind: string;
  amount: number;
  origin: string;
  parser_id: string | null;
  external_ref: string | null;
  local_modified_at?: string | null;
  updated_at?: string;
  deleted_at?: string | null;
};

type SyncRecord = { cursor: string | null };

function bcaNotification(options: {
  reference: string;
  amount?: string;
  merchant?: string;
  from?: string;
}): string {
  const amount = options.amount ?? "IDR 25,000.00";
  const merchant = options.merchant ?? "PT Synthetic Plugin Merchant";
  const html = `<html><body><table>
<tr><td>Status</td><td>Success</td></tr>
<tr><td>Transaction Date</td><td>05 Feb 2026 14:03:09</td></tr>
<tr><td>Payment to</td><td>${merchant}</td></tr>
<tr><td>Total Payment</td><td>${amount}</td></tr>
<tr><td>Reference No.</td><td>${options.reference}</td></tr>
</table></body></html>`;
  return [
    `From: ${options.from ?? "BCA <no-reply@bca.co.id>"}`,
    "To: synthetic@example.com",
    "Subject: BCA transaction notification",
    "Date: Thu, 5 Feb 2026 07:03:30 +0000",
    "MIME-Version: 1.0",
    'Content-Type: text/html; charset="utf-8"',
    "",
    html,
  ].join("\r\n");
}

function walletNotification(options: {
  reference: string;
  from?: string;
}): string {
  return [
    `From: ${options.from ?? "Wallet <no-reply@wallet.example>"}`,
    "To: synthetic@example.com",
    "Subject: Wallet notification",
    "Date: Thu, 5 Feb 2026 07:03:30 +0000",
    `X-Wallet-Reference: ${options.reference}`,
    "",
    "Synthetic wallet notification",
  ].join("\r\n");
}

function merchantNotification(options: {
  reference: string;
  kind: "income" | "expense" | "transfer";
  merchant: string | null;
}): string {
  const payload = JSON.stringify({
    kind: options.kind,
    merchant: options.merchant,
    reference: options.reference,
  });
  return [
    "From: Merchant <no-reply@merchant.example>",
    "To: synthetic@example.com",
    "Subject: Merchant notification",
    "Date: Fri, 6 Feb 2026 03:00:30 +0000",
    `Merchant-Payload: ${payload}`,
    "",
    "Synthetic merchant notification",
  ].join("\r\n");
}

const syntheticMerchantPlugin: EmailParserPlugin = {
  id: "merchant-synthetic",
  version: "merchant-v1",
  senderDomains: ["merchant.example"],
  parse(rawEmail: string): ParsedEmailBatch {
    const payload = /^Merchant-Payload:\s*(\{.*\})\s*$/m.exec(rawEmail)?.[1];
    if (payload === undefined) {
      throw new Error("Synthetic merchant payload missing");
    }
    const parsed = JSON.parse(payload) as {
      kind: "income" | "expense" | "transfer";
      merchant: string | null;
      reference: string;
    };
    return batch(
      transaction({
        kind: parsed.kind,
        amount: 42000,
        merchant: parsed.merchant,
        externalRef: parsed.reference,
        postedAt: "2026-02-06T03:00:00.000Z",
        receivedAt: "2026-02-06T03:00:30.000Z",
      }),
    );
  },
};

type WalletState = {
  version: string;
  fail: boolean;
  invalidOutput: boolean;
  calls: string[];
};

const walletState: WalletState = {
  version: "wallet-v1",
  fail: false,
  invalidOutput: false,
  calls: [],
};

const syntheticWalletPlugin: EmailParserPlugin = {
  id: "wallet",
  get version(): string {
    return walletState.version;
  },
  senderDomains: ["wallet.example"],
  parse(rawEmail: string): ParsedEmailBatch {
    walletState.calls.push(rawEmail);
    if (walletState.fail) {
      throw new Error("Synthetic wallet parse failure");
    }
    if (walletState.invalidOutput) {
      return batch(
        transaction({
          amount: 0,
          externalRef: "WALLET-INVALID-OUTPUT",
        }),
      );
    }
    const reference =
      /^X-Wallet-Reference:\s*(\S+)\s*$/im.exec(rawEmail)?.[1] ?? "SHARED-REF";
    return batch(
      transaction({
        kind: "income",
        amount: 125000,
        merchant: "Synthetic Wallet",
        externalRef: reference,
        postedAt: "2026-02-05T07:03:09.000Z",
        receivedAt: "2026-02-05T07:03:30.000Z",
      }),
    );
  },
};

class QueueImapClient implements ImapClient {
  readonly calls: {
    email: string;
    appPassword: string;
    cursor: ImapCursor | null;
    options: ImapFetchOptions;
  }[] = [];
  private readonly batches: ImapFetchBatch[] = [];

  queue(batchValue: ImapFetchBatch): void {
    this.batches.push(batchValue);
  }

  async verifyCredentials(): Promise<void> {
    return;
  }

  async fetchBatch(
    email: string,
    appPassword: string,
    cursor: ImapCursor | null,
    options: ImapFetchOptions,
  ): Promise<ImapFetchBatch> {
    this.calls.push({ email, appPassword, cursor, options });
    return (
      this.batches.shift() ?? emptyImapBatch(10, 4, cursor?.lastUid ?? 0)
    );
  }
}

function imapBatch(
  uidValidity: number,
  uidNext: number,
  scannedThroughUid: number,
  messages: { uid: number; rawEmail: string }[],
): ImapFetchBatch {
  return { uidValidity, uidNext, scannedThroughUid, messages };
}

function emptyImapBatch(
  uidValidity: number,
  uidNext: number,
  scannedThroughUid: number,
): ImapFetchBatch {
  return { uidValidity, uidNext, scannedThroughUid, messages: [] };
}

async function encryptRawEvent(
  rawEventId: string,
  rawEmail: string,
): Promise<string> {
  return await encryptSecret(
    rawEmail,
    GMAIL_TOKEN_ENCRYPTION_KEY,
    `gmail-raw-event:${rawEventId}`,
  );
}

async function runSyntheticPluginIntegration(): Promise<void> {
  const proxy = await getPlatformProxy<AppEnv["Bindings"]>({
    configPath: "test/wrangler.jsonc",
    persist: false,
    remoteBindings: false,
    envFiles: ["empty.env"],
  });
  const env = proxy.env;

  try {
    Object.assign(env, {
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
      GOOGLE_REDIRECT_URI: "http://localhost/auth/google/callback",
      GMAIL_TOKEN_ENCRYPTION_KEY,
    });
    for (const path of ALL_MIGRATIONS) {
      await applyMigrationFile(env.DB, path);
    }

    const now = nowIso();
    const userId = crypto.randomUUID();
    const sessionToken = "parser-plugins-session-token";
    await d1Run(
      env.DB,
      "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      userId,
      "parser-plugins-google-sub",
      "parser-plugins@example.test",
      now,
      now,
    );
    await d1Run(
      env.DB,
      "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
      await sha256Hex(sessionToken),
      userId,
      isoFromEpoch(Date.now() + 3_600_000),
      now,
    );

    const imap = new QueueImapClient();
    const plugins = [new BcaEmailParser(), syntheticWalletPlugin] as const;
    const app = createApp({ imapClient: imap, parserPlugins: plugins });
    const fetchService = createGmailService({
      imapClient: imap,
      parserPlugins: plugins,
    });
    const balances = new BalancesService(createDatabase);
    const cashflow = new CashflowService(
      createDatabase,
      () => Date.parse("2026-02-05T23:00:00+07:00"),
    );
    const reports = new ReportsService(
      createDatabase,
      () => Date.parse("2026-02-05T23:00:00+07:00"),
    );

    const account = await fetchService.connect(env, userId, {
      email: "plugins@example.test",
      appPassword: "synthetic-plugin-password",
    });
    expectCondition(account.id.length > 0, "connected account id");

    const initialBcaRaw = bcaNotification({ reference: "SHARED-REF" });
    const initialWalletRaw = walletNotification({ reference: "SHARED-REF" });
    imap.queue(
      imapBatch(10, 3, 2, [
        { uid: 1, rawEmail: initialBcaRaw },
        { uid: 2, rawEmail: initialWalletRaw },
      ]),
    );

    const initialSummary = await fetchService.fetchAll(env);
    expectEqual(initialSummary.accounts, 1, "initial fetch account count");
    expectEqual(initialSummary.messages, 2, "initial fetch message count");
    expectEqual(initialSummary.failed, 0, "initial fetch failed count");
    expectEqual(initialSummary.lockSkipped, false, "initial fetch lock");

    expectEqual(imap.calls.length, 1, "one initial IMAP fetch call");
    const initialCall = imap.calls[0];
    expectCondition(initialCall !== undefined, "initial IMAP call present");
    expectJsonEqual(
      initialCall.options,
      { senderDomains: ["bca.co.id", "wallet.example"], limit: 20 },
      "combined sender domains in one fetch",
    );

    const cursorRow = await d1One<SyncRecord>(
      env.DB,
      "SELECT cursor FROM sync_state WHERE user_id = ? AND source = ?",
      userId,
      "gmail:plugins@example.test",
    );
    expectEqual(
      cursorRow?.cursor,
      JSON.stringify({ uidValidity: 10, lastUid: 2 }),
      "single advancing cursor",
    );

    const rawBca = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE user_id = ? AND external_id = ?",
      userId,
      "10:1",
    );
    const rawWallet = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE user_id = ? AND external_id = ?",
      userId,
      "10:2",
    );
    expectCondition(rawBca !== null, "BCA raw event present");
    expectCondition(rawWallet !== null, "wallet raw event present");
    expectEqual(rawBca.status, "parsed", "BCA raw event parsed");
    expectEqual(rawBca.parser_id, "bca", "BCA raw parser id");
    expectEqual(rawBca.parser_version, "bca-html-v3", "BCA raw parser version");
    expectEqual(rawBca.received_at, "2026-02-05T07:03:30.000Z", "BCA raw receivedAt");
    expectEqual(rawWallet.status, "parsed", "wallet raw event parsed");
    expectEqual(rawWallet.parser_id, "wallet", "wallet raw parser id");
    expectEqual(rawWallet.parser_version, "wallet-v1", "wallet raw parser version");
    expectEqual(
      rawWallet.received_at,
      "2026-02-05T07:03:30.000Z",
      "wallet raw receivedAt",
    );
    expectCondition(rawBca.raw_email !== null, "BCA raw ciphertext present");
    expectCondition(rawWallet.raw_email !== null, "wallet raw ciphertext present");
    expectCondition(
      !rawBca.raw_email.includes("SHARED-REF"),
      "BCA raw email encrypted",
    );
    expectCondition(
      !rawWallet.raw_email.includes("SHARED-REF"),
      "wallet raw email encrypted",
    );
    expectEqual(
      await decryptSecret(
        rawBca.raw_email,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-raw-event:${rawBca.id}`,
      ),
      initialBcaRaw,
      "BCA raw email decryption",
    );
    expectEqual(
      await decryptSecret(
        rawWallet.raw_email,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-raw-event:${rawWallet.id}`,
      ),
      initialWalletRaw,
      "wallet raw email decryption",
    );

    const initialTransactions = await d1All<TransactionRecord>(
      env.DB,
      "SELECT id, kind, amount, origin, parser_id, external_ref FROM transactions WHERE user_id = ? ORDER BY amount",
      userId,
    );
    expectEqual(initialTransactions.length, 2, "two shared reference transactions");
    const bcaTransaction = initialTransactions.find((row) => row.parser_id === "bca");
    const walletTransaction = initialTransactions.find(
      (row) => row.parser_id === "wallet",
    );
    expectCondition(bcaTransaction !== undefined, "BCA transaction present");
    expectCondition(walletTransaction !== undefined, "wallet transaction present");
    expectEqual(bcaTransaction.kind, "expense", "BCA transaction kind");
    expectEqual(bcaTransaction.amount, 25000, "BCA transaction amount");
    expectEqual(bcaTransaction.origin, "gmail", "BCA transaction origin");
    expectEqual(bcaTransaction.external_ref, "SHARED-REF", "BCA shared reference");
    expectEqual(walletTransaction.kind, "income", "wallet transaction kind");
    expectEqual(walletTransaction.amount, 125000, "wallet transaction amount");
    expectEqual(walletTransaction.origin, "gmail", "wallet transaction origin");
    expectEqual(
      walletTransaction.external_ref,
      "SHARED-REF",
      "wallet shared reference",
    );

    const balanceRows = await balances.list(env, userId);
    const idrBalance = balanceRows.find((row) => row.currency === "IDR");
    expectCondition(idrBalance !== undefined, "IDR balance present");
    expectEqual(idrBalance.currentBalance, 100000, "combined current balance");

    const cashflowSummary = await cashflow.getSummary(
      env,
      userId,
      DEFAULT_USER_TIMEZONE,
      "today",
      "IDR",
    );
    expectEqual(cashflowSummary.income, 125000, "cashflow income");
    expectEqual(cashflowSummary.spending, 25000, "cashflow spending");

    const incomeReport = await reports.getReport(
      env,
      userId,
      DEFAULT_USER_TIMEZONE,
      "income",
      { groupBy: "day", currency: "IDR" },
    );
    expectEqual(incomeReport.total, 125000, "income report total");
    const expenseReport = await reports.getReport(
      env,
      userId,
      DEFAULT_USER_TIMEZONE,
      "expense",
      { groupBy: "day", currency: "IDR" },
    );
    expectEqual(expenseReport.total, 25000, "expense report total");

    const listResponse = await app.fetch(
      new Request("http://localhost/transactions", {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
      env,
      proxy.ctx,
    );
    expectEqual(listResponse.status, 200, "transactions list status");
    const listBody = (await listResponse.json()) as {
      data: { transactions: Record<string, unknown>[] };
    };
    expectEqual(
      listBody.data.transactions.length,
      2,
      "transactions list size",
    );
    for (const item of listBody.data.transactions) {
      expectCondition(!("parserId" in item), "parser id not exposed");
      expectCondition(!("parser_id" in item), "raw parser id not exposed");
    }

    const patchResponse = await app.fetch(
      new Request(
        `http://localhost/transactions/${walletTransaction.id}`,
        {
          method: "PATCH",
          headers: {
            Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ amount: 1 }),
        },
      ),
      env,
      proxy.ctx,
    );
    expectEqual(patchResponse.status, 200, "Gmail transaction patch status");
    const patchBody = (await patchResponse.json()) as {
      message: string;
      data: {
        transaction: {
          amount: number;
          origin: string;
          localModifiedAt?: unknown;
        };
      };
    };
    expectEqual(
      patchBody.message,
      "Transaction updated",
      "Gmail transaction update message",
    );
    expectEqual(patchBody.data.transaction.amount, 1, "Gmail patched amount");
    expectEqual(
      patchBody.data.transaction.origin,
      "gmail",
      "Gmail patch preserves origin",
    );
    expectCondition(
      !("localModifiedAt" in patchBody.data.transaction),
      "internal local marker is not exposed",
    );
    const mutatedWalletTransaction = await d1One<TransactionRecord>(
      env.DB,
      "SELECT id, kind, amount, origin, parser_id, external_ref, local_modified_at, updated_at, deleted_at FROM transactions WHERE id = ?",
      walletTransaction.id,
    );
    expectCondition(mutatedWalletTransaction !== null, "mutated wallet row present");
    expectEqual(mutatedWalletTransaction.amount, 1, "wallet patch persisted");
    expectEqual(
      typeof mutatedWalletTransaction.local_modified_at,
      "string",
      "wallet patch stamps local marker",
    );
    expectEqual(
      mutatedWalletTransaction.local_modified_at,
      mutatedWalletTransaction.updated_at,
      "wallet marker matches updatedAt",
    );
    expectEqual(
      mutatedWalletTransaction.deleted_at,
      null,
      "wallet patch stays active",
    );

    const walletCallsBeforeBcaReplay = walletState.calls.length;
    const mismatchedBcaRaw = bcaNotification({
      reference: "SHARED-REF",
      amount: "IDR 26,000.00",
      from: "Legacy <legacy@other.example>",
    });
    await d1Run(
      env.DB,
      "UPDATE raw_events SET parser_version = ?, raw_email = ? WHERE id = ?",
      "bca-html-v0",
      await encryptRawEvent(rawBca.id, mismatchedBcaRaw),
      rawBca.id,
    );
    imap.queue(emptyImapBatch(10, 4, 2));
    await fetchService.fetchAll(env);
    const replayedBca = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE id = ?",
      rawBca.id,
    );
    expectEqual(
      replayedBca?.parser_version,
      "bca-html-v3",
      "stale BCA replay uses current version",
    );
    expectEqual(replayedBca?.status, "parsed", "stale BCA replay status");
    expectEqual(
      walletState.calls.length,
      walletCallsBeforeBcaReplay,
      "stale BCA replay never invokes wallet",
    );

    const walletCallsBeforeWalletReplay = walletState.calls.length;
    const mismatchedWalletRaw = walletNotification({
      reference: "SHARED-REF",
      from: "BCA <no-reply@bca.co.id>",
    });
    await d1Run(
      env.DB,
      "UPDATE raw_events SET parser_version = ?, raw_email = ? WHERE id = ?",
      "wallet-v0",
      await encryptRawEvent(rawWallet.id, mismatchedWalletRaw),
      rawWallet.id,
    );
    imap.queue(emptyImapBatch(10, 4, 2));
    await fetchService.fetchAll(env);
    const replayedWallet = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE id = ?",
      rawWallet.id,
    );
    expectEqual(
      replayedWallet?.parser_version,
      "wallet-v1",
      "stale wallet replay uses owned plugin",
    );
    expectEqual(replayedWallet?.status, "parsed", "stale wallet replay status");
    expectEqual(
      walletState.calls.length,
      walletCallsBeforeWalletReplay + 1,
      "stale wallet replay invokes owned plugin once",
    );

    const replayedBcaTransaction = await d1One<TransactionRecord>(
      env.DB,
      "SELECT id, kind, amount, origin, parser_id, external_ref, local_modified_at, updated_at, deleted_at FROM transactions WHERE id = ?",
      bcaTransaction.id,
    );
    expectCondition(replayedBcaTransaction !== null, "replayed BCA row present");
    expectEqual(
      replayedBcaTransaction.amount,
      26000,
      "unmarked BCA row reconciles normally",
    );
    expectEqual(
      replayedBcaTransaction.local_modified_at,
      null,
      "unmarked BCA row stays unmarked",
    );
    const replayedWalletTransaction = await d1One<TransactionRecord>(
      env.DB,
      "SELECT id, kind, amount, origin, parser_id, external_ref, local_modified_at, updated_at, deleted_at FROM transactions WHERE id = ?",
      walletTransaction.id,
    );
    expectCondition(
      replayedWalletTransaction !== null,
      "replayed wallet row present",
    );
    expectEqual(
      replayedWalletTransaction.amount,
      1,
      "locally edited wallet row survives replay",
    );
    expectEqual(
      replayedWalletTransaction.local_modified_at,
      mutatedWalletTransaction.local_modified_at,
      "wallet replay preserves local marker",
    );
    expectEqual(
      replayedWalletTransaction.updated_at,
      mutatedWalletTransaction.updated_at,
      "wallet replay preserves updatedAt",
    );
    expectEqual(
      replayedWalletTransaction.deleted_at,
      null,
      "wallet replay does not delete locally edited row",
    );

    const walletCallsBeforeCurrentNoop = walletState.calls.length;
    imap.queue(emptyImapBatch(10, 4, 2));
    await fetchService.fetchAll(env);
    expectEqual(
      walletState.calls.length,
      walletCallsBeforeCurrentNoop,
      "current parser rows never replay",
    );

    const ghostRawId = crypto.randomUUID();
    const ghostRaw = walletNotification({ reference: "GHOST-REF" });
    await d1Run(
      env.DB,
      "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ghostRawId,
      userId,
      "gmail:plugins@example.test",
      "10:99",
      "2026-02-05T07:05:00.000Z",
      await encryptRawEvent(ghostRawId, ghostRaw),
      "failed",
      "ghost",
      null,
      "ghost_email_parse_failed",
      null,
      now,
    );
    imap.queue(emptyImapBatch(10, 4, 2));
    await fetchService.fetchAll(env);
    const ghostRow = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE id = ?",
      ghostRawId,
    );
    expectEqual(ghostRow?.parser_id, "ghost", "unknown parser ID retained");
    expectEqual(ghostRow?.status, "failed", "unknown parser row untouched");
    expectEqual(ghostRow?.parser_version, null, "unknown parser version untouched");
    expectEqual(
      ghostRow?.error_reason,
      "ghost_email_parse_failed",
      "unknown parser reason untouched",
    );

    walletState.version = "wallet-v2";
    const walletCallsBeforeVersionBump = walletState.calls.length;
    imap.queue(emptyImapBatch(10, 4, 2));
    await fetchService.fetchAll(env);
    const bumpedWallet = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE id = ?",
      rawWallet.id,
    );
    const unchangedBca = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE id = ?",
      rawBca.id,
    );
    expectEqual(
      walletState.calls.length,
      walletCallsBeforeVersionBump + 1,
      "wallet version bump replays wallet rows",
    );
    expectEqual(
      bumpedWallet?.parser_version,
      "wallet-v2",
      "wallet version bump updates wallet row",
    );
    expectEqual(
      unchangedBca?.parser_version,
      "bca-html-v3",
      "wallet version bump leaves BCA row untouched",
    );

    const bcaRetryId = crypto.randomUUID();
    const bcaRetryRaw = bcaNotification({
      reference: "BCA-RETRY-REF",
      amount: "IDR 7,000.00",
    });
    const bcaRetryCiphertext = await encryptRawEvent(bcaRetryId, bcaRetryRaw);
    await d1Run(
      env.DB,
      "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      bcaRetryId,
      userId,
      "gmail:plugins@example.test",
      "10:90",
      "2026-02-05T07:06:00.000Z",
      bcaRetryCiphertext,
      "failed",
      "bca",
      "bca-html-v3",
      "bca_email_parse_failed",
      null,
      now,
    );
    const bcaNotTransactionId = crypto.randomUUID();
    await d1Run(
      env.DB,
      "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      bcaNotTransactionId,
      userId,
      "gmail:plugins@example.test",
      "10:91",
      "2026-02-05T07:07:00.000Z",
      await encryptRawEvent(
        bcaNotTransactionId,
        bcaNotification({ reference: "BCA-NOT-TRANSACTION" }),
      ),
      "failed",
      "bca",
      "bca-html-v3",
      "bca_email_not_transaction",
      null,
      now,
    );
    const walletNotTransactionId = crypto.randomUUID();
    await d1Run(
      env.DB,
      "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      walletNotTransactionId,
      userId,
      "gmail:plugins@example.test",
      "10:92",
      "2026-02-05T07:08:00.000Z",
      await encryptRawEvent(
        walletNotTransactionId,
        walletNotification({ reference: "WALLET-NOT-TRANSACTION" }),
      ),
      "failed",
      "wallet",
      "wallet-v2",
      "wallet_email_not_transaction",
      null,
      now,
    );
    const invalidCiphertextId = crypto.randomUUID();
    const invalidCiphertext = "v1.invalid.ciphertext";
    await d1Run(
      env.DB,
      "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      invalidCiphertextId,
      userId,
      "gmail:plugins@example.test",
      "10:93",
      "2026-02-05T07:09:00.000Z",
      invalidCiphertext,
      "failed",
      "wallet",
      "wallet-v1",
      "wallet_email_parse_failed",
      null,
      now,
    );

    const insertFailedBca = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE id = ?",
      bcaRetryId,
    );
    expectEqual(insertFailedBca?.parser_id, "bca", "failed BCA row keeps owner");
    expectEqual(
      insertFailedBca?.raw_email,
      bcaRetryCiphertext,
      "failed BCA row keeps encrypted raw email",
    );
    expectCondition(insertFailedBca !== null, "failed BCA row present");
    expectCondition(
      insertFailedBca.raw_email !== null,
      "failed BCA row keeps ciphertext",
    );
    expectCondition(
      !insertFailedBca.raw_email.includes("BCA-RETRY-REF"),
      "failed BCA raw email not plaintext",
    );

    walletState.fail = true;
    const walletFailureRaw = walletNotification({ reference: "WALLET-RETRY-REF" });
    imap.queue(
      imapBatch(10, 4, 3, [{ uid: 3, rawEmail: walletFailureRaw }]),
    );
    await fetchService.fetchAll(env);
    const failedWalletRow = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE user_id = ? AND external_id = ?",
      userId,
      "10:3",
    );
    expectCondition(failedWalletRow !== null, "failed wallet raw event present");
    expectEqual(failedWalletRow.status, "failed", "wallet ingest failure status");
    expectEqual(failedWalletRow.parser_id, "wallet", "failed wallet row keeps owner");
    expectEqual(
      failedWalletRow.parser_version,
      "wallet-v2",
      "failed wallet row keeps current version",
    );
    expectEqual(
      failedWalletRow.error_reason,
      "wallet_email_parse_failed",
      "failed wallet row keeps derived reason",
    );
    expectCondition(failedWalletRow.raw_email !== null, "failed wallet ciphertext");
    expectCondition(
      !failedWalletRow.raw_email.includes("WALLET-RETRY-REF"),
      "failed wallet raw email not plaintext",
    );
    expectEqual(
      await decryptSecret(
        failedWalletRow.raw_email,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-raw-event:${failedWalletRow.id}`,
      ),
      walletFailureRaw,
      "failed wallet raw email decryption",
    );

    imap.queue(emptyImapBatch(10, 4, 3));
    await fetchService.fetchAll(env);
    const retryFailedWalletRow = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE id = ?",
      failedWalletRow.id,
    );
    expectEqual(
      retryFailedWalletRow?.status,
      "failed",
      "throwing retry keeps wallet row failed",
    );
    expectEqual(
      retryFailedWalletRow?.parser_id,
      "wallet",
      "throwing retry keeps wallet owner",
    );
    expectEqual(
      retryFailedWalletRow?.parser_version,
      "wallet-v2",
      "throwing retry writes current wallet version",
    );
    expectEqual(
      retryFailedWalletRow?.error_reason,
      "wallet_email_parse_failed",
      "throwing retry writes wallet parse-failed reason",
    );

    const invalidCiphertextRow = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE id = ?",
      invalidCiphertextId,
    );
    expectEqual(
      invalidCiphertextRow?.status,
      "failed",
      "invalid ciphertext row stays failed",
    );
    expectEqual(
      invalidCiphertextRow?.parser_id,
      "wallet",
      "invalid ciphertext row keeps owner",
    );
    expectEqual(
      invalidCiphertextRow?.parser_version,
      "wallet-v2",
      "invalid ciphertext failure writes current version",
    );
    expectEqual(
      invalidCiphertextRow?.error_reason,
      "raw_email_encryption_failed",
      "invalid ciphertext failure reason",
    );
    expectEqual(
      invalidCiphertextRow?.raw_email,
      invalidCiphertext,
      "invalid ciphertext retained",
    );

    walletState.fail = false;
    imap.queue(emptyImapBatch(10, 4, 3));
    await fetchService.fetchAll(env);

    const retriedBcaRow = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE id = ?",
      bcaRetryId,
    );
    expectEqual(retriedBcaRow?.status, "parsed", "BCA parse-failed row retried");
    expectEqual(
      retriedBcaRow?.parser_version,
      "bca-html-v3",
      "BCA retry current version",
    );
    const retriedWalletRow = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE id = ?",
      failedWalletRow.id,
    );
    expectEqual(
      retriedWalletRow?.status,
      "parsed",
      "wallet parse-failed row retried",
    );
    expectEqual(
      retriedWalletRow?.parser_version,
      "wallet-v2",
      "wallet retry current version",
    );
    expectEqual(
      retriedWalletRow?.parser_id,
      "wallet",
      "wallet retry keeps owner",
    );

    const bcaRetryTransaction = await d1One<TransactionRecord>(
      env.DB,
      "SELECT id, kind, amount, origin, parser_id, external_ref FROM transactions WHERE user_id = ? AND external_ref = ?",
      userId,
      "BCA-RETRY-REF",
    );
    expectCondition(bcaRetryTransaction !== null, "BCA retry transaction");
    expectEqual(bcaRetryTransaction.amount, 7000, "BCA retry amount");
    expectEqual(bcaRetryTransaction.parser_id, "bca", "BCA retry parser");
    const walletRetryTransaction = await d1One<TransactionRecord>(
      env.DB,
      "SELECT id, kind, amount, origin, parser_id, external_ref FROM transactions WHERE user_id = ? AND external_ref = ?",
      userId,
      "WALLET-RETRY-REF",
    );
    expectCondition(walletRetryTransaction !== null, "wallet retry transaction");
    expectEqual(walletRetryTransaction.amount, 125000, "wallet retry amount");
    expectEqual(walletRetryTransaction.parser_id, "wallet", "wallet retry parser");

    const bcaNotTransactionRow = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE id = ?",
      bcaNotTransactionId,
    );
    expectEqual(
      bcaNotTransactionRow?.status,
      "failed",
      "BCA not-transaction row excluded from retry",
    );
    expectEqual(
      bcaNotTransactionRow?.error_reason,
      "bca_email_not_transaction",
      "BCA not-transaction reason retained",
    );
    const walletNotTransactionRow = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE id = ?",
      walletNotTransactionId,
    );
    expectEqual(
      walletNotTransactionRow?.status,
      "failed",
      "wallet not-transaction row excluded from retry",
    );
    expectEqual(
      walletNotTransactionRow?.error_reason,
      "wallet_email_not_transaction",
      "wallet not-transaction reason retained",
    );
    expectEqual(
      walletNotTransactionRow?.parser_version,
      "wallet-v2",
      "wallet not-transaction version retained",
    );

    const finalGhostRow = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE id = ?",
      ghostRawId,
    );
    expectEqual(finalGhostRow?.status, "failed", "unknown parser row still failed");
    expectEqual(finalGhostRow?.parser_id, "ghost", "unknown parser row still ghost");

    const cursorAfterFailure = await d1One<SyncRecord>(
      env.DB,
      "SELECT cursor FROM sync_state WHERE user_id = ? AND source = ?",
      userId,
      "gmail:plugins@example.test",
    );
    expectEqual(
      cursorAfterFailure?.cursor,
      JSON.stringify({ uidValidity: 10, lastUid: 3 }),
      "failed ingest still advances cursor",
    );

    const sharedReferenceCount = await d1One<IndexCount>(
      env.DB,
      "SELECT COUNT(*) AS count FROM transactions WHERE user_id = ? AND external_ref = ?",
      userId,
      "SHARED-REF",
    );
    expectEqual(
      sharedReferenceCount?.count,
      2,
      "shared reference persists once per parser",
    );
    const walletReferenceCount = await d1One<IndexCount>(
      env.DB,
      "SELECT COUNT(*) AS count FROM transactions WHERE user_id = ? AND external_ref = ?",
      userId,
      "WALLET-RETRY-REF",
    );
    expectEqual(
      walletReferenceCount?.count,
      1,
      "wallet retry transaction count",
    );

    imap.queue(
      imapBatch(10, 5, 4, [
        {
          uid: 4,
          rawEmail: walletNotification({ reference: "SHARED-REF" }),
        },
      ]),
    );
    await fetchService.fetchAll(env);
    const duplicateWalletRow = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE user_id = ? AND external_id = ?",
      userId,
      "10:4",
    );
    expectCondition(
      duplicateWalletRow !== null,
      "duplicate wallet raw event present",
    );
    expectEqual(
      duplicateWalletRow.status,
      "parsed",
      "duplicate wallet raw event parsed",
    );
    expectEqual(
      duplicateWalletRow.parser_id,
      "wallet",
      "duplicate wallet raw event owner",
    );
    expectEqual(
      duplicateWalletRow.parser_version,
      "wallet-v2",
      "duplicate wallet raw event version",
    );
    const sharedReferenceCountAfterDuplicate = await d1One<IndexCount>(
      env.DB,
      "SELECT COUNT(*) AS count FROM transactions WHERE user_id = ? AND external_ref = ?",
      userId,
      "SHARED-REF",
    );
    expectEqual(
      sharedReferenceCountAfterDuplicate?.count,
      2,
      "same-parser duplicate reference creates no transaction",
    );
    const cursorAfterDuplicate = await d1One<SyncRecord>(
      env.DB,
      "SELECT cursor FROM sync_state WHERE user_id = ? AND source = ?",
      userId,
      "gmail:plugins@example.test",
    );
    expectEqual(
      cursorAfterDuplicate?.cursor,
      JSON.stringify({ uidValidity: 10, lastUid: 4 }),
      "duplicate wallet email advances cursor",
    );

    const transactionCountBeforeInvalid = await d1One<IndexCount>(
      env.DB,
      "SELECT COUNT(*) AS count FROM transactions WHERE user_id = ?",
      userId,
    );
    walletState.invalidOutput = true;
    imap.queue(
      imapBatch(10, 6, 5, [
        {
          uid: 5,
          rawEmail: walletNotification({ reference: "WALLET-INVALID-OUTPUT" }),
        },
      ]),
    );
    await fetchService.fetchAll(env);
    walletState.invalidOutput = false;
    const invalidOutputRow = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE user_id = ? AND external_id = ?",
      userId,
      "10:5",
    );
    expectCondition(
      invalidOutputRow !== null,
      "invalid parser output raw event present",
    );
    expectEqual(
      invalidOutputRow.status,
      "failed",
      "invalid parser output raw event failed",
    );
    expectEqual(
      invalidOutputRow.parser_id,
      "wallet",
      "invalid parser output owner",
    );
    expectEqual(
      invalidOutputRow.parser_version,
      "wallet-v2",
      "invalid parser output current version",
    );
    expectEqual(
      invalidOutputRow.error_reason,
      "wallet_email_parse_failed",
      "invalid parser output derived reason",
    );
    const transactionCountAfterInvalid = await d1One<IndexCount>(
      env.DB,
      "SELECT COUNT(*) AS count FROM transactions WHERE user_id = ?",
      userId,
    );
    expectEqual(
      transactionCountAfterInvalid?.count,
      transactionCountBeforeInvalid?.count,
      "invalid parser output writes no transaction",
    );
    const cursorAfterInvalid = await d1One<SyncRecord>(
      env.DB,
      "SELECT cursor FROM sync_state WHERE user_id = ? AND source = ?",
      userId,
      "gmail:plugins@example.test",
    );
    expectEqual(
      cursorAfterInvalid?.cursor,
      JSON.stringify({ uidValidity: 10, lastUid: 5 }),
      "invalid parser output advances cursor",
    );

    const staleWalletReplayId = crypto.randomUUID();
    const staleWalletReplayRaw = walletNotification({
      reference: "WALLET-STALE-REPLAY",
    });
    const staleWalletReplayCiphertext = await encryptRawEvent(
      staleWalletReplayId,
      staleWalletReplayRaw,
    );
    await d1Run(
      env.DB,
      "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      staleWalletReplayId,
      userId,
      "gmail:plugins@example.test",
      "10:94",
      "2026-02-05T07:10:00.000Z",
      staleWalletReplayCiphertext,
      "parsed",
      "wallet",
      "wallet-v1",
      null,
      "2026-02-05T07:10:01.000Z",
      now,
    );
    walletState.fail = true;
    imap.queue(emptyImapBatch(10, 6, 5));
    await fetchService.fetchAll(env);
    walletState.fail = false;
    const staleReplayFailedRow = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE id = ?",
      staleWalletReplayId,
    );
    expectEqual(
      staleReplayFailedRow?.status,
      "failed",
      "throwing stale replay marks failed",
    );
    expectEqual(
      staleReplayFailedRow?.parser_id,
      "wallet",
      "throwing stale replay keeps wallet owner",
    );
    expectEqual(
      staleReplayFailedRow?.parser_version,
      "wallet-v2",
      "throwing stale replay writes current wallet version",
    );
    expectEqual(
      staleReplayFailedRow?.error_reason,
      "wallet_email_parse_failed",
      "throwing stale replay writes derived reason",
    );
    expectEqual(
      staleReplayFailedRow?.raw_email,
      staleWalletReplayCiphertext,
      "throwing stale replay keeps raw ciphertext",
    );
  } finally {
    await proxy.dispose();
  }
}

async function runMerchantCategorizationIntegration(): Promise<void> {
  const proxy = await getPlatformProxy<AppEnv["Bindings"]>({
    configPath: "test/wrangler.jsonc",
    persist: false,
    remoteBindings: false,
    envFiles: ["empty.env"],
  });
  const env = proxy.env;

  try {
    Object.assign(env, { GMAIL_TOKEN_ENCRYPTION_KEY });
    for (const path of ALL_MIGRATIONS) {
      await applyMigrationFile(env.DB, path);
    }

    const now = nowIso();
    const userId = crypto.randomUUID();
    const otherUserId = crypto.randomUUID();
    await d1Run(
      env.DB,
      "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      userId,
      "merchant-categorization-google-sub",
      "merchant-categorization@example.test",
      now,
      now,
    );
    await d1Run(
      env.DB,
      "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      otherUserId,
      "merchant-categorization-other-google-sub",
      "merchant-categorization-other@example.test",
      now,
      now,
    );

    const seedCategory = async (
      ownerId: string,
      name: string,
      kind: "income" | "expense",
    ): Promise<string> => {
      const id = crypto.randomUUID();
      await d1Run(
        env.DB,
        "INSERT INTO categories (id, user_id, name, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        id,
        ownerId,
        name,
        kind,
        now,
        now,
      );
      return id;
    };
    const seedRule = async (
      ownerId: string,
      categoryId: string,
      merchant: string,
      normalizedMerchant: string,
    ): Promise<string> => {
      const id = crypto.randomUUID();
      await d1Run(
        env.DB,
        "INSERT INTO merchant_rules (id, user_id, category_id, merchant, normalized_merchant, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        id,
        ownerId,
        categoryId,
        merchant,
        normalizedMerchant,
        now,
        now,
      );
      return id;
    };

    const foodCategoryId = await seedCategory(userId, "Food", "expense");
    const shoppingCategoryId = await seedCategory(
      userId,
      "Shopping",
      "expense",
    );
    const otherUserCategoryId = await seedCategory(
      otherUserId,
      "Other Food",
      "expense",
    );
    const naspadRuleId = await seedRule(
      userId,
      foodCategoryId,
      "Naspad Suhat",
      "naspad suhat",
    );
    await seedRule(userId, foodCategoryId, "Warung A", "warung a");
    await seedRule(
      otherUserId,
      otherUserCategoryId,
      "Other User Shop",
      "other user shop",
    );

    const imap = new QueueImapClient();
    const plugins = [syntheticMerchantPlugin] as const;
    const service = createGmailService({
      imapClient: imap,
      parserPlugins: plugins,
    });
    const account = await service.connect(env, userId, {
      email: "merchant@example.test",
      appPassword: "synthetic-merchant-password",
    });
    expectCondition(account.id.length > 0, "merchant account id");

    const messages: {
      uid: number;
      reference: string;
      kind: "income" | "expense" | "transfer";
      merchant: string | null;
    }[] = [
      {
        uid: 1,
        reference: "NASPAD-SUHAT-SPACED",
        kind: "expense",
        merchant: "  NASPAD   SUHAT ",
      },
      {
        uid: 2,
        reference: "WARUNG-A",
        kind: "expense",
        merchant: "Warung A",
      },
      {
        uid: 3,
        reference: "NASPAD-SUHAT-EXTRA",
        kind: "expense",
        merchant: "Naspad Suhat Extra",
      },
      {
        uid: 4,
        reference: "INCOME-NASPAD",
        kind: "income",
        merchant: "Naspad Suhat",
      },
      {
        uid: 5,
        reference: "TRANSFER-NASPAD",
        kind: "transfer",
        merchant: "Naspad Suhat",
      },
      {
        uid: 6,
        reference: "OTHER-USER-SHOP",
        kind: "expense",
        merchant: "Other User Shop",
      },
      {
        uid: 7,
        reference: "REPLAY-MERCHANT",
        kind: "expense",
        merchant: "Replay Merchant",
      },
      {
        uid: 8,
        reference: "NASPAD-SUHAT-PLAIN",
        kind: "expense",
        merchant: "Naspad Suhat",
      },
    ];
    imap.queue(
      imapBatch(
        10,
        messages.length + 1,
        messages.length,
        messages.map((message) => ({
          uid: message.uid,
          rawEmail: merchantNotification(message),
        })),
      ),
    );

    const initialSummary = await service.fetchAll(env);
    expectEqual(initialSummary.accounts, 1, "merchant fetch account count");
    expectEqual(
      initialSummary.messages,
      messages.length,
      "merchant fetch message count",
    );
    expectEqual(initialSummary.failed, 0, "merchant fetch failed count");

    const readCategoryByRef = async (): Promise<
      Map<string, string | null>
    > => {
      const rows = await d1All<{
        external_ref: string;
        category_id: string | null;
      }>(
        env.DB,
        "SELECT external_ref, category_id FROM transactions WHERE user_id = ?",
        userId,
      );
      return new Map(
        rows.map((row) => [row.external_ref, row.category_id]),
      );
    };

    const initialCategories = await readCategoryByRef();
    expectEqual(
      initialCategories.size,
      messages.length,
      "merchant fetch transaction count",
    );
    expectEqual(
      initialCategories.get("NASPAD-SUHAT-SPACED"),
      foodCategoryId,
      "normalized merchant match categorizes transaction",
    );
    expectEqual(
      initialCategories.get("WARUNG-A"),
      foodCategoryId,
      "second rule on same category categorizes transaction",
    );
    expectEqual(
      initialCategories.get("NASPAD-SUHAT-EXTRA"),
      null,
      "merchant matching is exact only",
    );
    expectEqual(
      initialCategories.get("INCOME-NASPAD"),
      null,
      "income transaction ignores expense rule",
    );
    expectEqual(
      initialCategories.get("TRANSFER-NASPAD"),
      null,
      "transfer transaction ignores expense rule",
    );
    expectEqual(
      initialCategories.get("OTHER-USER-SHOP"),
      null,
      "another user's rule does not match",
    );
    expectEqual(
      initialCategories.get("REPLAY-MERCHANT"),
      null,
      "unmatched merchant stays uncategorized",
    );
    expectEqual(
      initialCategories.get("NASPAD-SUHAT-PLAIN"),
      foodCategoryId,
      "plain merchant match categorizes transaction",
    );

    const otherUserTransactions = await d1One<{ count: number }>(
      env.DB,
      "SELECT COUNT(*) AS count FROM transactions WHERE user_id = ?",
      otherUserId,
    );
    expectEqual(otherUserTransactions?.count, 0, "other user has no rows");

    await seedRule(
      userId,
      foodCategoryId,
      "Replay Merchant",
      "replay merchant",
    );
    await d1Run(
      env.DB,
      "UPDATE merchant_rules SET category_id = ?, updated_at = ? WHERE id = ?",
      shoppingCategoryId,
      now,
      naspadRuleId,
    );
    const movedRule = await d1One<{ category_id: string }>(
      env.DB,
      "SELECT category_id FROM merchant_rules WHERE id = ?",
      naspadRuleId,
    );
    expectEqual(
      movedRule?.category_id,
      shoppingCategoryId,
      "rule moved to another category",
    );

    for (const externalId of ["10:1", "10:7", "10:8"]) {
      await d1Run(
        env.DB,
        "UPDATE raw_events SET parser_version = ? WHERE user_id = ? AND external_id = ?",
        "merchant-v0",
        userId,
        externalId,
      );
    }
    imap.queue(emptyImapBatch(10, messages.length + 1, messages.length));
    const replaySummary = await service.fetchAll(env);
    expectEqual(replaySummary.accounts, 1, "replay account count");
    expectEqual(replaySummary.messages, 0, "replay has no new messages");
    expectEqual(replaySummary.failed, 0, "replay failed count");

    const replayedCategories = await readCategoryByRef();
    expectEqual(
      replayedCategories.get("REPLAY-MERCHANT"),
      foodCategoryId,
      "replay fills null category from new rule",
    );
    expectEqual(
      replayedCategories.get("NASPAD-SUHAT-SPACED"),
      foodCategoryId,
      "replay keeps already categorized row",
    );
    expectEqual(
      replayedCategories.get("NASPAD-SUHAT-PLAIN"),
      foodCategoryId,
      "replay never replaces non-null category",
    );
    expectEqual(
      replayedCategories.get("NASPAD-SUHAT-EXTRA"),
      null,
      "replay leaves unmatched row uncategorized",
    );
    expectEqual(
      replayedCategories.get("INCOME-NASPAD"),
      null,
      "replay keeps income row uncategorized",
    );
    expectEqual(
      replayedCategories.get("TRANSFER-NASPAD"),
      null,
      "replay keeps transfer row uncategorized",
    );
    expectEqual(
      replayedCategories.get("OTHER-USER-SHOP"),
      null,
      "replay ignores another user's rule",
    );

    const replayedRawEvents = await d1All<{
      external_id: string;
      status: string;
      parser_version: string;
    }>(
      env.DB,
      "SELECT external_id, status, parser_version FROM raw_events WHERE user_id = ? ORDER BY external_id",
      userId,
    );
    expectEqual(
      replayedRawEvents.length,
      messages.length,
      "one raw event per message",
    );
    for (const rawEvent of replayedRawEvents) {
      expectEqual(
        rawEvent.status,
        "parsed",
        `raw event ${rawEvent.external_id} parsed`,
      );
      expectEqual(
        rawEvent.parser_version,
        "merchant-v1",
        `raw event ${rawEvent.external_id} replay version`,
      );
    }
  } finally {
    await proxy.dispose();
  }
}

async function runDefaultFactorySmokeTest(): Promise<void> {
  const proxy = await getPlatformProxy<AppEnv["Bindings"]>({
    configPath: "test/wrangler.jsonc",
    persist: false,
    remoteBindings: false,
    envFiles: ["empty.env"],
  });
  const env = proxy.env;

  try {
    Object.assign(env, { GMAIL_TOKEN_ENCRYPTION_KEY });
    for (const path of ALL_MIGRATIONS) {
      await applyMigrationFile(env.DB, path);
    }

    const now = nowIso();
    const userId = crypto.randomUUID();
    await d1Run(
      env.DB,
      "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      userId,
      "default-factory-google-sub",
      "default-factory@example.test",
      now,
      now,
    );

    const imap = new QueueImapClient();
    const service = createGmailService({ imapClient: imap });
    await service.connect(env, userId, {
      email: "default-factory@example.test",
      appPassword: "synthetic-default-password",
    });
    const rawEmail = bcaNotification({ reference: "DEFAULT-FACTORY-REF" });
    imap.queue(imapBatch(1, 2, 1, [{ uid: 1, rawEmail }]));
    const summary = await service.fetchAll(env);
    expectEqual(summary.messages, 1, "default factory fetch message count");
    expectEqual(summary.failed, 0, "default factory fetch failed count");

    const rawRow = await d1One<RawEventRecord>(
      env.DB,
      "SELECT id, external_id, status, parser_id, parser_version, error_reason, raw_email, received_at, processed_at FROM raw_events WHERE user_id = ? AND external_id = ?",
      userId,
      "1:1",
    );
    expectCondition(rawRow !== null, "default factory raw event present");
    expectEqual(rawRow.parser_id, "bca", "default factory raw owner");
    expectEqual(rawRow.parser_version, "bca-html-v3", "default factory raw version");
    expectEqual(rawRow.status, "parsed", "default factory raw status");

    const transactionRow = await d1One<TransactionRecord>(
      env.DB,
      "SELECT id, kind, amount, origin, parser_id, external_ref FROM transactions WHERE user_id = ? AND external_ref = ?",
      userId,
      "DEFAULT-FACTORY-REF",
    );
    expectCondition(transactionRow !== null, "default factory transaction present");
    expectEqual(transactionRow.parser_id, "bca", "default factory transaction owner");
    expectEqual(transactionRow.origin, "gmail", "default factory transaction origin");
  } finally {
    await proxy.dispose();
  }
}

await runIsolatedMigrationTest();
console.log("parser plugin migration integration passed");
await runSyntheticPluginIntegration();
console.log("parser plugin synthetic integration passed");
await runMerchantCategorizationIntegration();
console.log("merchant categorization integration passed");
await runDefaultFactorySmokeTest();
console.log("parser plugin default factory smoke passed");
