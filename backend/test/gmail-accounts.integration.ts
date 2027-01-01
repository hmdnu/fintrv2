import { readFileSync } from "node:fs";
import type { BatchItem, BatchResponse } from "drizzle-orm/batch";
import { getPlatformProxy } from "wrangler";
import { createDatabase } from "../database/client";
import { createApp } from "../src/app";
import { createGmailService } from "../src/app.module";
import {
  DEFAULT_USER_TIMEZONE,
  SESSION_COOKIE_NAME,
} from "../src/constants";
import type { AppEnv } from "../src/types/app-env.types";
import { sha256Hex } from "../src/libs/auth.lib";
import {
  decryptSecret,
  encryptSecret,
  EncryptionError,
} from "../src/libs/encryption.lib";
import { isoFromEpoch, nowIso } from "../src/libs/time.lib";
import { EmailParserRegistry } from "../src/modules/gmail/engine/email-parser-registry";
import { GmailService } from "../src/modules/gmail/engine/gmail.service";
import { BcaEmailParser } from "../src/modules/gmail/parsers/bca-email-parser";
import { GmailFetchLockService } from "../src/modules/gmail/engine/services/gmail-fetch-lock.service";
import {
  BalancesService,
  type Balance,
} from "../src/modules/balances/balances.service";
import { CashflowService } from "../src/modules/cashflow/cashflow.service";
import { TransactionsService } from "../src/modules/transactions/transactions.service";
import {
  ImapError,
  type ImapClient,
  type ImapCursor,
  type ImapFetchBatch,
  type ImapFetchOptions,
  type ImapMessage,
} from "../src/modules/gmail/engine/services/imap-client.service";

const GMAIL_TOKEN_ENCRYPTION_KEY =
  "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";

const PRIMARY_PASSWORD = "synthetic-app-password-primary";
const ROTATED_PASSWORD = "synthetic-app-password-rotated-2";
const FINAL_PASSWORD = "synthetic-app-password-rotated-3";
const USER_B_PASSWORD = "synthetic-app-password-user-b";
const FETCH_PASSWORD_A = "synthetic-fetch-password-a";
const FETCH_PASSWORD_MIXED = "synthetic-fetch-password-mixed";
const FETCH_PASSWORD_DEDUPE = "synthetic-fetch-password-dedupe";
const FETCH_PASSWORD_FAIL = "synthetic-fetch-password-fail";
const FETCH_PASSWORD_OK = "synthetic-fetch-password-ok";
const FETCH_PASSWORD_CORRUPT = "synthetic-fetch-password-corrupt";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type GmailAccountJson = {
  id: string;
  gmailAddress: string;
  status: "ok" | "syncing" | "error";
  lastAttemptAt: string | null;
  lastSuccessfulSyncAt: string | null;
  activeImportedTransactionCount: number;
  failedMessageCount: number;
  createdAt: string;
  updatedAt: string;
};

type GmailAccountData = { account: GmailAccountJson };
type GmailAccountListData = { accounts: GmailAccountJson[] };
type ErrorData = { issues?: unknown[]; reason?: string } | null;

type ApiEnvelope<T> = {
  code: number;
  message: string;
  data: T;
};

type ApiResult<T> = {
  response: Response;
  body: ApiEnvelope<T>;
  text: string;
};

type CredentialRow = {
  id: string;
  user_id: string;
  gmail_address: string;
  app_password_enc: string | null;
  status: string;
  last_attempt_at: string | null;
  last_successful_sync_at: string | null;
  created_at: string;
  updated_at: string;
};

type RawEventRow = {
  id: string;
  user_id: string;
  source: string;
  external_id: string;
  received_at: string;
  raw_email: string | null;
  status: string;
  parser_version: string | null;
  error_reason: string | null;
  processed_at: string | null;
  created_at: string;
};

type TransactionRow = {
  id: string;
  user_id: string;
  category_id: string | null;
  raw_event_id: string | null;
  income_schedule_id: string | null;
  kind: string;
  amount: number;
  currency: string;
  merchant: string | null;
  posted_at: string;
  origin: string;
  external_ref: string | null;
  scheduled_for: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  local_modified_at?: string | null;
};

type BatchGate = {
  readonly reached: PromiseWithResolvers<void>;
  readonly release: PromiseWithResolvers<void>;
};

type SyncRow = {
  user_id: string;
  source: string;
  cursor: string | null;
  updated_at: string;
};

type CountRow = { count: number };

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

function expectJsonEqual(
  actual: unknown,
  expected: unknown,
  message: string,
): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `Assertion: ${message}; expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`,
    );
  }
}

function expectFetchedExpenseBalanceDelta(
  before: readonly Balance[],
  after: readonly Balance[],
  expense: number,
  label: string,
): void {
  const beforeByCurrency = new Map(
    before.map((balance) => [balance.currency, balance]),
  );
  const afterByCurrency = new Map(
    after.map((balance) => [balance.currency, balance]),
  );
  expectEqual(
    after.length,
    before.length + (beforeByCurrency.has("IDR") ? 0 : 1),
    `${label} balance currency count mismatch`,
  );
  assert(afterByCurrency.has("IDR"), `${label} missing IDR balance`);
  for (const [currency, prior] of beforeByCurrency) {
    const current = afterByCurrency.get(currency);
    assert(current, `${label} lost ${currency} balance`);
    if (currency === "IDR") {
      expectEqual(
        current.starterBalance,
        prior.starterBalance,
        `${label} changed IDR starter balance`,
      );
      expectEqual(
        current.currentBalance,
        prior.currentBalance - expense,
        `${label} did not decrease IDR current balance by the expense`,
      );
    } else {
      expectJsonEqual(current, prior, `${label} changed ${currency} balance`);
    }
  }
}

function isIsoTimestamp(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value);
}

let stage = "setup";

async function applyMigration(db: D1Database, path: string): Promise<void> {
  const sql = readFileSync(path, "utf8");
  for (const part of sql.split("--> statement-breakpoint")) {
    const statement = part.trim();
    if (statement) {
      await db.prepare(statement).run();
    }
  }
}

const MIGRATIONS = [
  "database/migrations/0000_initial_schema.sql",
  "database/migrations/0001_google_oauth.sql",
  "database/migrations/0002_openid_client_nonce.sql",
  "database/migrations/0003_special_iron_patriot.sql",
  "database/migrations/0004_early_nightcrawler.sql",
  "database/migrations/0005_handy_guardian.sql",
  "database/migrations/0006_iso_timestamp_data.sql",
] as const;

const NEW_MIGRATIONS = [
  "database/migrations/0007_lucky_fixer.sql",
  "database/migrations/0008_gmail_imap_data.sql",
  "database/migrations/0009_worthless_shatterstar.sql",
  "database/migrations/0010_round_leo.sql",
  "database/migrations/0011_careless_valkyrie.sql",
  "database/migrations/0012_smiling_tattoo.sql",
  "database/migrations/0013_confused_stephen_strange.sql",
  "database/migrations/0014_luxuriant_katie_power.sql",
  "database/migrations/0015_low_korg.sql",
  "database/migrations/0016_mute_celestials.sql",
  "database/migrations/0017_old_sentinels.sql",
  "database/migrations/0018_furry_guardian.sql",
  "database/migrations/0019_dear_marvel_zombies.sql",
  "database/migrations/0020_workable_speedball.sql",
] as const;

async function applyAllMigrations(db: D1Database): Promise<void> {
  for (const path of [...MIGRATIONS, ...NEW_MIGRATIONS]) {
    await applyMigration(db, path);
  }
}

async function queryAll<T>(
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

async function queryOne<T>(
  db: D1Database,
  sql: string,
  ...bindings: unknown[]
): Promise<T | null> {
  const rows = await queryAll<T>(db, sql, ...bindings);
  return rows[0] ?? null;
}

async function execute(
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

async function expectExecuteFailure(
  db: D1Database,
  sql: string,
  bindings: unknown[],
  label: string,
): Promise<void> {
  let failure: unknown = null;
  try {
    await execute(db, sql, ...bindings);
  } catch (error: unknown) {
    failure = error;
  }
  assert(failure instanceof Error, label);
}

function emptyBatch(
  uidValidity = 1,
  uidNext = 1,
  scannedThroughUid = 0,
): ImapFetchBatch {
  return { uidValidity, uidNext, scannedThroughUid, messages: [] };
}

function batch(
  uidValidity: number,
  uidNext: number,
  scannedThroughUid: number,
  messages: ImapMessage[],
): ImapFetchBatch {
  return { uidValidity, uidNext, scannedThroughUid, messages };
}

type VerifyHandler = (
  email: string,
  appPassword: string,
) => void | Promise<void>;

type FetchHandler = (
  email: string,
  appPassword: string,
  cursor: ImapCursor | null,
  options: ImapFetchOptions,
) => ImapFetchBatch | Promise<ImapFetchBatch>;

class FakeImapClient implements ImapClient {
  readonly verifyCalls: { email: string; appPassword: string }[] = [];
  readonly fetchCalls: {
    email: string;
    appPassword: string;
    cursor: ImapCursor | null;
    options: ImapFetchOptions;
  }[] = [];
  private verifyHandler: VerifyHandler = () => undefined;
  private readonly fetchHandlers = new Map<string, FetchHandler>();

  setVerifyHandler(handler: VerifyHandler): void {
    this.verifyHandler = handler;
  }

  resetVerifyHandler(): void {
    this.verifyHandler = () => undefined;
  }

  setFetchHandler(email: string, handler: FetchHandler): void {
    this.fetchHandlers.set(email.toLowerCase(), handler);
  }

  resetFetchHandlers(): void {
    this.fetchHandlers.clear();
  }

  fetchCallsFor(email: string) {
    return this.fetchCalls.filter((call) => call.email === email.toLowerCase());
  }

  clearCalls(): void {
    this.verifyCalls.length = 0;
    this.fetchCalls.length = 0;
  }

  async verifyCredentials(
    email: string,
    appPassword: string,
  ): Promise<void> {
    this.verifyCalls.push({ email, appPassword });
    await this.verifyHandler(email, appPassword);
  }

  async fetchBatch(
    email: string,
    appPassword: string,
    cursor: ImapCursor | null,
    options: ImapFetchOptions,
  ): Promise<ImapFetchBatch> {
    this.fetchCalls.push({ email, appPassword, cursor, options });
    const handler = this.fetchHandlers.get(email.toLowerCase());
    if (!handler) {
      return emptyBatch();
    }
    return handler(email, appPassword, cursor, options);
  }
}

function bcaEmail(options: {
  reference: string;
  amount?: string;
  merchant?: string;
  date?: string;
  status?: string;
  transferType?: string;
  payAmount?: string;
  adminFee?: string;
}): string {
  const amount = options.amount ?? "IDR 125,000.00";
  const merchant = options.merchant ?? "PT Synthetic Merchant";
  const date = options.date ?? "05 Feb 2026 14:03:09";
  const status = options.status ?? "Success";
  const html = `<html><body><table>
<tr><td>Status</td><td>${status}</td></tr>
<tr><td>Transaction Date</td><td>${date}</td></tr>
<tr><td>Payment to</td><td>${merchant}</td></tr>
${options.transferType === undefined ? "" : `<tr><td>Transfer Type</td><td>${options.transferType}</td></tr>`}
${options.payAmount === undefined ? "" : `<tr><td>Pay Amount</td><td>${options.payAmount}</td></tr>`}
${options.adminFee === undefined ? "" : `<tr><td>Admin Fee</td><td>${options.adminFee}</td></tr>`}
<tr><td>Total Payment</td><td>${amount}</td></tr>
<tr><td>Reference No.</td><td>${options.reference}</td></tr>
</table></body></html>`;
  return [
    "From: BCA <no-reply@bca.co.id>",
    "To: synthetic@example.com",
    "Subject: BCA transaction notification",
    "Date: Thu, 5 Feb 2026 07:03:30 +0000",
    "MIME-Version: 1.0",
    'Content-Type: text/html; charset="utf-8"',
    "",
    html,
  ].join("\r\n");
}

function irrelevantEmail(): string {
  return [
    "From: BCA <no-reply@bca.co.id>",
    "To: synthetic@example.com",
    "Subject: Monthly statement",
    "Date: Thu, 5 Feb 2026 07:03:30 +0000",
    'Content-Type: text/html; charset="utf-8"',
    "",
    "<html><body><p>Your monthly statement is ready.</p></body></html>",
  ].join("\r\n");
}

function assertAccount(
  account: GmailAccountJson,
  expectedEmail: string,
  label: string,
  expectedActiveImported: number,
  expectedFailed: number,
): void {
  expectJsonEqual(
    Object.keys(account).sort(),
    [
      "activeImportedTransactionCount",
      "createdAt",
      "failedMessageCount",
      "gmailAddress",
      "id",
      "lastAttemptAt",
      "lastSuccessfulSyncAt",
      "status",
      "updatedAt",
    ],
    `${label} account keys`,
  );
  assert(UUID_PATTERN.test(account.id), `${label} account id is not a UUID`);
  expectEqual(account.gmailAddress, expectedEmail, `${label} account email`);
  expectEqual(
    account.activeImportedTransactionCount,
    expectedActiveImported,
    `${label} active imported transaction count`,
  );
  expectEqual(
    account.failedMessageCount,
    expectedFailed,
    `${label} failed message count`,
  );
  assert(
    ["ok", "syncing", "error"].includes(account.status),
    `${label} invalid status`,
  );
  if (account.lastAttemptAt !== null) {
    assert(isIsoTimestamp(account.lastAttemptAt), `${label} lastAttemptAt not ISO`);
  }
  if (account.lastSuccessfulSyncAt !== null) {
    assert(
      isIsoTimestamp(account.lastSuccessfulSyncAt),
      `${label} lastSuccessfulSyncAt not ISO`,
    );
  }
  assert(isIsoTimestamp(account.createdAt), `${label} createdAt not ISO`);
  assert(isIsoTimestamp(account.updatedAt), `${label} updatedAt not ISO`);
}

async function runLegacyMigrationTest(): Promise<void> {
  stage = "legacy migrations setup";
  const proxy = await getPlatformProxy<AppEnv["Bindings"]>({
    configPath: "test/wrangler.jsonc",
    persist: false,
    remoteBindings: false,
    envFiles: ["empty.env"],
  });
  const env = proxy.env;

  try {
    for (const path of MIGRATIONS) {
      await applyMigration(env.DB, path);
    }

    const now = nowIso();
    const future = isoFromEpoch(Date.now() + 3_600_000);
    const userId = "legacy-user-id";
    const accountId = "legacy-account-id";
    const rawId = "legacy-raw-id";
    const transactionId = "legacy-transaction-id";
    const gmailSource = "gmail:legacy@example.test";
    const rawEmail = "legacy plaintext raw email with transaction data";

    await execute(
      env.DB,
      "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      userId,
      "legacy-google-sub",
      "legacy-user@example.test",
      now,
      now,
    );
    await execute(
      env.DB,
      "INSERT INTO gmail_credentials (id, user_id, google_sub, gmail_address, refresh_token_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      accountId,
      userId,
      "legacy-google-sub",
      "legacy@example.test",
      "legacy-refresh-token-cipher",
      now,
      now,
    );
    await execute(
      env.DB,
      "INSERT INTO gmail_oauth_flow_states (id, state_hash, browser_hash, nonce, code_verifier, user_id, gmail_account_id, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      "legacy-flow-id",
      "legacy-state-hash",
      "legacy-browser-hash",
      "legacy-nonce",
      "legacy-code-verifier",
      userId,
      null,
      "connect",
      future,
      now,
    );
    await execute(
      env.DB,
      "INSERT INTO sync_state (user_id, source, cursor, updated_at) VALUES (?, ?, ?, ?)",
      userId,
      gmailSource,
      '{"refreshToken":"legacy"}',
      now,
    );
    await execute(
      env.DB,
      "INSERT INTO sync_state (user_id, source, cursor, updated_at) VALUES (?, ?, ?, ?)",
      userId,
      "bca",
      '{"lastUid":9}',
      now,
    );
    await execute(
      env.DB,
      "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      rawId,
      userId,
      gmailSource,
      "1:1",
      now,
      rawEmail,
      "parsed",
      "bca-html-v2",
      null,
      now,
      now,
    );
    await execute(
      env.DB,
      "INSERT INTO transactions (id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, description, merchant, posted_at, origin, external_ref, scheduled_for, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      transactionId,
      userId,
      null,
      rawId,
      null,
      "expense",
      50000,
      "IDR",
      "Legacy description",
      "Legacy Merchant",
      now,
      "gmail",
      "LEGACY-REF-1",
      null,
      now,
      now,
      null,
    );

    stage = "migration 0007";
    await applyMigration(env.DB, "database/migrations/0007_lucky_fixer.sql");

    const flowTable = await queryOne<{ name: string }>(
      env.DB,
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'gmail_oauth_flow_states'",
    );
    expectEqual(flowTable, null, "0007 kept gmail_oauth_flow_states");

    const columns = await queryAll<{ name: string }>(
      env.DB,
      "SELECT name FROM pragma_table_info('gmail_credentials') ORDER BY name",
    );
    expectJsonEqual(
      columns.map((row) => row.name),
      [
        "app_password_enc",
        "created_at",
        "gmail_address",
        "id",
        "updated_at",
        "user_id",
      ],
      "0007 gmail_credentials columns",
    );

    const migratedAccount = await queryOne<CredentialRow>(
      env.DB,
      "SELECT id, user_id, gmail_address, app_password_enc, created_at, updated_at FROM gmail_credentials WHERE id = ?",
      accountId,
    );
    assert(migratedAccount, "0007 dropped the legacy Gmail account");
    expectEqual(migratedAccount.id, accountId, "0007 account id changed");
    expectEqual(
      migratedAccount.gmail_address,
      "legacy@example.test",
      "0007 account email changed",
    );
    expectEqual(
      migratedAccount.app_password_enc,
      null,
      "0007 legacy account should require credentials",
    );

    const gmailAddressIndex = await queryOne<{ name: string }>(
      env.DB,
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'gmail_credentials_gmail_address_unique'",
    );
    assert(gmailAddressIndex, "0007 missing gmail address unique index");

    const syncAfter0007 = await queryAll<SyncRow>(
      env.DB,
      "SELECT user_id, source, cursor, updated_at FROM sync_state ORDER BY source",
    );
    expectJsonEqual(
      syncAfter0007.map((row) => row.source),
      ["bca", gmailSource],
      "0007 should not clear Gmail sync cursors before 0008",
    );

    const rawBeforeDdata = await queryOne<RawEventRow>(
      env.DB,
      "SELECT id, user_id, source, external_id, received_at, raw_email, status, parser_version, error_reason, processed_at, created_at FROM raw_events WHERE id = ?",
      rawId,
    );
    assert(rawBeforeDdata, "0007 dropped the legacy raw event");
    expectEqual(
      rawBeforeDdata.raw_email,
      rawEmail,
      "0007 should not discard raw email before 0008",
    );

    stage = "migration 0008";
    await applyMigration(env.DB, "database/migrations/0008_gmail_imap_data.sql");

    const rawAfter = await queryOne<RawEventRow>(
      env.DB,
      "SELECT id, user_id, source, external_id, received_at, raw_email, status, parser_version, error_reason, processed_at, created_at FROM raw_events WHERE id = ?",
      rawId,
    );
    assert(rawAfter, "0008 dropped the legacy raw event");
    expectEqual(rawAfter.id, rawId, "0008 raw event id changed");
    expectEqual(rawAfter.raw_email, null, "0008 kept plaintext raw email");
    expectEqual(rawAfter.status, "failed", "0008 raw status");
    expectEqual(
      rawAfter.error_reason,
      "legacy_oauth_email_discarded",
      "0008 raw error reason",
    );
    expectEqual(rawAfter.parser_version, null, "0008 parser version");
    expectEqual(rawAfter.processed_at, null, "0008 processedAt");

    const transactionAfter = await queryOne<TransactionRow>(
      env.DB,
      "SELECT id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, external_ref, scheduled_for, created_at, updated_at, deleted_at FROM transactions WHERE id = ?",
      transactionId,
    );
    assert(transactionAfter, "0008 dropped the legacy transaction");
    expectEqual(
      transactionAfter.raw_event_id,
      rawId,
      "0008 transaction raw link changed",
    );

    const syncAfter0008 = await queryAll<SyncRow>(
      env.DB,
      "SELECT user_id, source, cursor, updated_at FROM sync_state ORDER BY source",
    );
    expectJsonEqual(
      syncAfter0008.map((row) => row.source),
      ["bca"],
      "0008 should clear only Gmail sync cursors",
    );
    expectEqual(
      syncAfter0008[0]?.cursor,
      '{"lastUid":9}',
      "0008 changed the bca cursor",
    );

    stage = "migration 0009 fixtures";
    const survivorId = "survivor-account-id";
    const survivorEmail = "survivor@example.test";
    await execute(
      env.DB,
      "INSERT INTO gmail_credentials (id, user_id, gmail_address, app_password_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      survivorId,
      userId,
      survivorEmail,
      "v1.survivor-app-password-ciphertext",
      now,
      now,
    );
    for (const [source, cursor] of [
      [gmailSource, '{"uidValidity":1,"lastUid":3}'],
      [`gmail:${survivorEmail}`, '{"uidValidity":2,"lastUid":8}'],
    ] as const) {
      await execute(
        env.DB,
        "INSERT INTO sync_state (user_id, source, cursor, updated_at) VALUES (?, ?, ?, ?)",
        userId,
        source,
        cursor,
        now,
      );
    }

    stage = "migration 0009";
    await applyMigration(
      env.DB,
      "database/migrations/0009_worthless_shatterstar.sql",
    );

    const passwordColumn = await queryOne<{ name: string; notnull: number }>(
      env.DB,
      "SELECT name, \"notnull\" FROM pragma_table_info('gmail_credentials') WHERE name = 'app_password_enc'",
    );
    assert(passwordColumn, "0009 app_password_enc column missing");
    expectEqual(passwordColumn.notnull, 1, "0009 app_password_enc not null");

    const accountsAfter0009 = await queryAll<CredentialRow>(
      env.DB,
      "SELECT id, user_id, gmail_address, app_password_enc, created_at, updated_at FROM gmail_credentials ORDER BY id",
    );
    expectJsonEqual(
      accountsAfter0009.map((row) => row.id),
      [survivorId],
      "0009 passwordless account survival",
    );
    expectEqual(
      accountsAfter0009[0]?.gmail_address,
      survivorEmail,
      "0009 survivor account email",
    );
    expectEqual(
      accountsAfter0009[0]?.app_password_enc,
      "v1.survivor-app-password-ciphertext",
      "0009 survivor password",
    );

    const syncAfter0009 = await queryAll<SyncRow>(
      env.DB,
      "SELECT user_id, source, cursor, updated_at FROM sync_state ORDER BY source",
    );
    expectJsonEqual(
      syncAfter0009.map((row) => row.source),
      ["bca", `gmail:${survivorEmail}`],
      "0009 should clear only passwordless Gmail cursors",
    );
    expectEqual(
      syncAfter0009[1]?.cursor,
      '{"uidValidity":2,"lastUid":8}',
      "0009 changed the survivor cursor",
    );

    stage = "migration 0010";
    await applyMigration(env.DB, "database/migrations/0010_round_leo.sql");
    const lockTable = await queryOne<{ name: string }>(
      env.DB,
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'gmail_fetch_lock'",
    );
    assert(lockTable, "0010 fetch lock table missing");

    stage = "migration 0011";
    await applyMigration(
      env.DB,
      "database/migrations/0011_careless_valkyrie.sql",
    );
    const descriptionColumn = await queryOne<{ name: string }>(
      env.DB,
      "SELECT name FROM pragma_table_info('transactions') WHERE name = 'description'",
    );
    expectEqual(descriptionColumn, null, "0011 description column remains");

    stage = "migration 0012";
    await applyMigration(
      env.DB,
      "database/migrations/0012_smiling_tattoo.sql",
    );
    const starterBalanceTable = await queryOne<{ name: string }>(
      env.DB,
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'starter_balances'",
    );
    assert(starterBalanceTable, "0012 starter balance table missing");
    const starterBalanceColumns = await queryAll<{
      name: string;
      notnull: number;
      pk: number;
    }>(
      env.DB,
      "SELECT name, \"notnull\", pk FROM pragma_table_info('starter_balances') ORDER BY cid",
    );
    expectJsonEqual(
      starterBalanceColumns.map((column) => [
        column.name,
        column.notnull,
        column.pk,
      ]),
      [
        ["user_id", 1, 1],
        ["currency", 1, 2],
        ["starter_balance", 1, 0],
        ["created_at", 1, 0],
        ["updated_at", 1, 0],
      ],
      "0012 starter balance columns",
    );

    stage = "migration 0013";
    await applyMigration(
      env.DB,
      "database/migrations/0013_confused_stephen_strange.sql",
    );
    const oldRawEventIndex = await queryOne<{ name: string }>(
      env.DB,
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'transactions_raw_event_unique'",
    );
    expectEqual(oldRawEventIndex, null, "0013 kept raw-event-only uniqueness");
    const compositeIndex = await queryOne<{ name: string }>(
      env.DB,
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'transactions_raw_event_external_ref_unique'",
    );
    assert(compositeIndex, "0013 composite raw-event index missing");
    const compositeColumns = await queryAll<{ name: string }>(
      env.DB,
      "SELECT name FROM pragma_index_info('transactions_raw_event_external_ref_unique') ORDER BY seqno",
    );
    expectJsonEqual(
      compositeColumns.map((column) => column.name),
      ["raw_event_id", "external_ref"],
      "0013 composite index columns",
    );
    const preservedLegacyTransaction = await queryOne<{
      id: string;
      kind: string;
      amount: number;
      external_ref: string;
    }>(
      env.DB,
      "SELECT id, kind, amount, external_ref FROM transactions WHERE id = ?",
      transactionId,
    );
    expectJsonEqual(
      preservedLegacyTransaction,
      {
        id: transactionId,
        kind: "expense",
        amount: 50000,
        external_ref: "LEGACY-REF-1",
      },
      "0013 dropped or changed the legacy transaction",
    );

    const legacyTransferId = "legacy-transfer-id";
    const insertLegacyTransfer = `
      INSERT INTO transactions (
        id, user_id, category_id, raw_event_id, income_schedule_id,
        kind, amount, currency, merchant, posted_at, origin, external_ref,
        scheduled_for, created_at, updated_at, deleted_at
      ) VALUES (?, ?, NULL, ?, NULL, ?, ?, 'IDR', NULL, ?, ?, ?, NULL, ?, ?, NULL)
    `;
    await execute(
      env.DB,
      insertLegacyTransfer,
      legacyTransferId,
      userId,
      rawId,
      "transfer",
      1000,
      now,
      "gmail",
      "LEGACY-REF-2",
      now,
      now,
    );
    await expectExecuteFailure(
      env.DB,
      insertLegacyTransfer,
      [
        "legacy-duplicate-transfer-id",
        userId,
        rawId,
        "transfer",
        1000,
        now,
        "gmail",
        "LEGACY-REF-2",
        now,
        now,
      ],
      "0013 allowed a duplicate raw-event/reference pair",
    );
    await expectExecuteFailure(
      env.DB,
      insertLegacyTransfer,
      [
        "legacy-manual-transfer-id",
        userId,
        null,
        "transfer",
        1000,
        now,
        "manual",
        null,
        now,
        now,
      ],
      "0013 allowed a manual transfer",
    );
    await expectExecuteFailure(
      env.DB,
      insertLegacyTransfer,
      [
        "legacy-gmail-income-id",
        userId,
        rawId,
        "income",
        1000,
        now,
        "gmail",
        "LEGACY-REF-3",
        now,
        now,
      ],
      "0013 allowed Gmail income",
    );
    await execute(
      env.DB,
      "DELETE FROM transactions WHERE id = ?",
      legacyTransferId,
    );

    stage = "migration 0014";
    await applyMigration(
      env.DB,
      "database/migrations/0014_luxuriant_katie_power.sql",
    );
    const legacyUser = await queryOne<{ timezone: string }>(
      env.DB,
      "SELECT timezone FROM users WHERE id = ?",
      userId,
    );
    expectEqual(
      legacyUser?.timezone,
      "Asia/Jakarta",
      "0014 legacy user timezone",
    );
    const defaultUserId = "legacy-timezone-default-user-id";
    await execute(
      env.DB,
      "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      defaultUserId,
      "legacy-timezone-default-google-sub",
      "legacy-timezone-default@example.test",
      now,
      now,
    );
    const defaultUser = await queryOne<{ timezone: string }>(
      env.DB,
      "SELECT timezone FROM users WHERE id = ?",
      defaultUserId,
    );
    expectEqual(
      defaultUser?.timezone,
      "Asia/Jakarta",
      "0014 inserted user timezone default",
    );
    await execute(
      env.DB,
      "DELETE FROM users WHERE id = ?",
      defaultUserId,
    );

    await applyMigration(
      env.DB,
      "database/migrations/0015_low_korg.sql",
    );
    await applyMigration(
      env.DB,
      "database/migrations/0016_mute_celestials.sql",
    );
    await applyMigration(
      env.DB,
      "database/migrations/0018_furry_guardian.sql",
    );

    stage = "legacy migration account listing";
    const service = createGmailService({
      imapClient: new FakeImapClient(),
      parserPlugins: [new BcaEmailParser()],
    });
    const accounts = await service.list(env, userId);
    expectEqual(accounts.length, 1, "legacy list size");
    const survivorAccount = accounts[0];
    assert(survivorAccount, "legacy list missing survivor account");
    expectEqual(survivorAccount.id, survivorId, "legacy list account id");
    expectEqual(
      survivorAccount.gmailAddress,
      survivorEmail,
      "legacy list account email",
    );
  } finally {
    await proxy.dispose();
  }
}

async function runStatusTransitionsTest(): Promise<void> {
  stage = "status transitions";
  const proxy = await getPlatformProxy<AppEnv["Bindings"]>({
    configPath: "test/wrangler.jsonc",
    persist: false,
    remoteBindings: false,
    envFiles: ["empty.env"],
  });
  const env = proxy.env;

  try {
    Object.assign(env, { GMAIL_TOKEN_ENCRYPTION_KEY });
    await applyAllMigrations(env.DB);
    const userId = crypto.randomUUID();
    const now = nowIso();
    await execute(
      env.DB,
      "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      userId,
      `status-${userId}`,
      `status-${userId}@example.test`,
      now,
      now,
    );
    const imap = new FakeImapClient();
    const service = createGmailService({
      imapClient: imap,
      parserPlugins: [new BcaEmailParser()],
    });
    const email = "status@example.test";
    const account = await service.connect(env, userId, {
      email,
      appPassword: "synthetic-status-password",
    });
    expectEqual(account.status, "ok", "status connect status");
    expectEqual(account.lastAttemptAt, null, "status connect attempt");
    expectEqual(account.lastSuccessfulSyncAt, null, "status connect success");

    const fetchStarted = Promise.withResolvers<void>();
    const fetchGate = Promise.withResolvers<void>();
    imap.setFetchHandler(email, async () => {
      fetchStarted.resolve();
      await fetchGate.promise;
      return emptyBatch();
    });
    const pendingFetch = service.fetchAll(env);
    let syncing: Awaited<ReturnType<typeof service.findOne>> = null;
    try {
      await fetchStarted.promise;
      syncing = await service.findOne(env, userId, account.id);
    } finally {
      fetchGate.resolve();
    }
    const successSummary = await pendingFetch;
    expectEqual(successSummary.failed, 0, "status success failure count");
    assert(syncing, "status syncing account missing");
    expectEqual(syncing.status, "syncing", "status pending state");
    assert(
      syncing.lastAttemptAt !== null && isIsoTimestamp(syncing.lastAttemptAt),
      "status pending attempt is not ISO",
    );
    expectEqual(syncing.lastSuccessfulSyncAt, null, "status pending success");

    const succeeded = await service.findOne(env, userId, account.id);
    assert(succeeded, "status succeeded account missing");
    expectEqual(succeeded.status, "ok", "status success state");
    expectEqual(succeeded.lastAttemptAt, syncing.lastAttemptAt, "status success attempt");
    assert(
      succeeded.lastSuccessfulSyncAt !== null &&
        isIsoTimestamp(succeeded.lastSuccessfulSyncAt),
      "status success timestamp is not ISO",
    );
    const successfulAt = succeeded.lastSuccessfulSyncAt;

    imap.setFetchHandler(email, () => {
      throw new ImapError("authentication_failed");
    });
    const failureSummary = await service.fetchAll(env);
    expectEqual(failureSummary.failed, 1, "status failure count");
    const failedAccount = await service.findOne(env, userId, account.id);
    assert(failedAccount, "status failed account missing");
    expectEqual(failedAccount.status, "error", "status failure state");
    expectEqual(
      failedAccount.lastSuccessfulSyncAt,
      successfulAt,
      "status failure erased previous success",
    );

    const reconnected = await service.reconnect(env, userId, account.id, {
      email,
      appPassword: "synthetic-status-rotated",
    });
    expectEqual(reconnected.status, "ok", "status reconnect state");
    expectEqual(
      reconnected.lastAttemptAt,
      failedAccount.lastAttemptAt,
      "status reconnect changed attempt",
    );
    expectEqual(
      reconnected.lastSuccessfulSyncAt,
      successfulAt,
      "status reconnect changed success",
    );

    const changed = await service.reconnect(env, userId, account.id, {
      email: "status-changed@example.test",
      appPassword: "synthetic-status-changed",
    });
    expectEqual(changed.status, "ok", "status changed reconnect state");
    expectEqual(changed.lastAttemptAt, null, "status changed reconnect attempt");
    expectEqual(changed.lastSuccessfulSyncAt, null, "status changed reconnect success");
  } finally {
    await proxy.dispose();
  }
}

async function main(): Promise<void> {
  await runLegacyMigrationTest();
  await runStatusTransitionsTest();
  const proxy = await getPlatformProxy<AppEnv["Bindings"]>({
    configPath: "test/wrangler.jsonc",
    persist: false,
    remoteBindings: false,
    envFiles: ["empty.env"],
  });
  const env = proxy.env;
  const fakeImap = new FakeImapClient();

  try {
    stage = "migrations";
    Object.assign(env, {
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
      GOOGLE_REDIRECT_URI: "http://localhost/auth/google/callback",
      GMAIL_TOKEN_ENCRYPTION_KEY,
    });
    await applyAllMigrations(env.DB);

    stage = "fixtures";
    const now = Date.now();
    const nowAt = isoFromEpoch(now);
    const userA = {
      id: crypto.randomUUID(),
      googleSub: "gmail-integration-user-a",
      email: "gmail-user-a@example.test",
    };
    const userB = {
      id: crypto.randomUUID(),
      googleSub: "gmail-integration-user-b",
      email: "gmail-user-b@example.test",
    };
    const tokenA = "gmail-integration-token-a";
    const tokenB = "gmail-integration-token-b";
    await execute(
      env.DB,
      "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      userA.id,
      userA.googleSub,
      userA.email,
      nowAt,
      nowAt,
    );
    await execute(
      env.DB,
      "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      userB.id,
      userB.googleSub,
      userB.email,
      nowAt,
      nowAt,
    );
    await execute(
      env.DB,
      "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
      await sha256Hex(tokenA),
      userA.id,
      isoFromEpoch(now + 3_600_000),
      nowAt,
    );
    await execute(
      env.DB,
      "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
      await sha256Hex(tokenB),
      userB.id,
      isoFromEpoch(now + 3_600_000),
      nowAt,
    );

    const parserPlugins = [new BcaEmailParser()];
    const app = createApp({ imapClient: fakeImap, parserPlugins });
    const fetchService = createGmailService({ imapClient: fakeImap, parserPlugins });
    const balancesService = new BalancesService(createDatabase);
    const cashflowService = new CashflowService(
      createDatabase,
      () => Date.parse("2026-02-05T23:00:00+07:00"),
    );
    const responseTexts: string[] = [];

    const request = async <T = unknown>(
      method: string,
      path: string,
      token?: string,
      requestBody?: unknown,
      rawBody?: string,
    ): Promise<ApiResult<T>> => {
      stage = `${method} ${path}`;
      const headers: Record<string, string> = {};
      if (token !== undefined) {
        headers.Cookie = `${SESSION_COOKIE_NAME}=${token}`;
      }
      let body: string | undefined = rawBody;
      if (requestBody !== undefined) {
        headers["Content-Type"] = "application/json";
        body =
          typeof requestBody === "string"
            ? requestBody
            : JSON.stringify(requestBody);
      }
      const response = await app.fetch(
        new Request(`http://localhost${path}`, { method, headers, body }),
        env,
        proxy.ctx,
      );
      const text = await response.clone().text();
      responseTexts.push(text);
      if (path.startsWith("/gmail")) {
        expectEqual(
          response.headers.get("cache-control"),
          "no-store",
          `${stage} cache control`,
        );
      }
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      return { response, body: parsed as ApiEnvelope<T>, text };
    };

    const accountRow = async (id: string): Promise<CredentialRow> => {
      const row = await queryOne<CredentialRow>(
        env.DB,
        "SELECT id, user_id, gmail_address, app_password_enc, status, last_attempt_at, last_successful_sync_at, created_at, updated_at FROM gmail_credentials WHERE id = ?",
        id,
      );
      assert(row, `Missing Gmail credential ${id}`);
      return row;
    };

    const credentialCount = async (): Promise<number> => {
      const row = await queryOne<CountRow>(
        env.DB,
        "SELECT COUNT(*) AS count FROM gmail_credentials",
      );
      assert(row, "Missing credential count");
      return row.count;
    };

    const syncRow = async (
      userId: string,
      source: string,
    ): Promise<SyncRow | null> =>
      queryOne<SyncRow>(
        env.DB,
        "SELECT user_id, source, cursor, updated_at FROM sync_state WHERE user_id = ? AND source = ?",
        userId,
        source,
      );

    const insertSync = async (
      userId: string,
      source: string,
      cursor: string | null,
    ): Promise<void> => {
      await execute(
        env.DB,
        "INSERT OR REPLACE INTO sync_state (user_id, source, cursor, updated_at) VALUES (?, ?, ?, ?)",
        userId,
        source,
        cursor,
        nowIso(),
      );
    };

    const connectAccount = async (
      token: string,
      email: string,
      appPassword: string,
    ): Promise<GmailAccountJson> => {
      const { response, body } = await request<GmailAccountData>(
        "POST",
        "/gmail/accounts/connect",
        token,
        { email, appPassword },
      );
      expectEqual(response.status, 201, `${stage} status`);
      assert(body.data?.account, `${stage} missing account`);
      return body.data.account;
    };

    stage = "missing session";
    const credentialCountBeforeSessionTests = await credentialCount();
    for (const [method, path] of [
      ["GET", "/gmail/accounts"],
      ["POST", "/gmail/accounts/connect"],
      ["POST", "/gmail/accounts/any-id/reconnect"],
      ["GET", "/gmail/accounts/any-id"],
      ["DELETE", "/gmail/accounts/any-id"],
    ] as const) {
      const { response, body } = await request(method, path);
      expectEqual(response.status, 401, `${stage} status`);
      expectEqual(body.message, "Unauthorized", `${stage} message`);
    }
    await request("GET", "/gmail/accounts", "invalid-session-token");
    expectEqual(
      (await request("GET", "/gmail/accounts", "invalid-session-token"))
        .response.status,
      401,
      "invalid session status",
    );
    expectEqual(
      await credentialCount(),
      credentialCountBeforeSessionTests,
      "unauthorized requests wrote credentials",
    );

    stage = "connect validation";
    const verifyCallsBeforeValidation = fakeImap.verifyCalls.length;
    const validationCases: { label: string; body?: unknown; raw?: string }[] = [
      { label: "missing body" },
      { label: "non-json body", raw: "not-json" },
      { label: "empty object", body: {} },
      { label: "missing app password", body: { email: "primary@example.test" } },
      { label: "missing email", body: { appPassword: "synthetic-validation-password" } },
      {
        label: "invalid email",
        body: { email: "not-an-email", appPassword: "synthetic-validation-password" },
      },
      {
        label: "blank app password",
        body: { email: "primary@example.test", appPassword: "   " },
      },
      {
        label: "oversized app password",
        body: {
          email: "primary@example.test",
          appPassword: "x".repeat(129),
        },
      },
      {
        label: "oversized email",
        body: {
          email: `${"a".repeat(243)}@example.test`,
          appPassword: "synthetic-validation-password",
        },
      },
      {
        label: "non-string app password",
        body: { email: "primary@example.test", appPassword: 42 },
      },
    ];
    for (const testCase of validationCases) {
      const { response, body } = await request<ErrorData>(
        "POST",
        "/gmail/accounts/connect",
        tokenA,
        testCase.raw === undefined ? testCase.body : undefined,
        testCase.raw,
      );
      expectEqual(response.status, 400, `${testCase.label} status`);
      expectEqual(body.message, "Invalid request", `${testCase.label} message`);
      assert(
        Array.isArray(body.data?.issues) && body.data.issues.length > 0,
        `${testCase.label} missing issues`,
      );
    }
    const { response: invalidReconnect } = await request(
      "POST",
      `/gmail/accounts/${crypto.randomUUID()}/reconnect`,
      tokenA,
      {},
    );
    expectEqual(invalidReconnect.status, 400, "reconnect validation status");
    expectEqual(
      fakeImap.verifyCalls.length,
      verifyCallsBeforeValidation,
      "invalid payload reached IMAP verification",
    );
    expectEqual(
      await credentialCount(),
      credentialCountBeforeSessionTests,
      "invalid payload wrote credentials",
    );

    stage = "connect";
    const accountA = await connectAccount(
      tokenA,
      "Primary@Example.Test",
      PRIMARY_PASSWORD,
    );
    assertAccount(accountA, "primary@example.test", "connected primary", 0, 0);
    expectEqual(accountA.status, "ok", "connected primary status");
    expectEqual(accountA.lastAttemptAt, null, "connected primary last attempt");
    expectEqual(
      accountA.lastSuccessfulSyncAt,
      null,
      "connected primary last success",
    );
    const verifyCall = fakeImap.verifyCalls.at(-1);
    assert(verifyCall, "connect did not verify IMAP credentials");
    expectEqual(verifyCall.email, "primary@example.test", "verify email");
    expectEqual(verifyCall.appPassword, PRIMARY_PASSWORD, "verify password");

    const primaryRow = await accountRow(accountA.id);
    expectEqual(primaryRow.user_id, userA.id, "primary credential owner");
    expectEqual(
      primaryRow.gmail_address,
      "primary@example.test",
      "primary stored email",
    );
    assert(primaryRow.app_password_enc, "primary password not stored");
    assert(
      primaryRow.app_password_enc.startsWith("v1."),
      "primary password ciphertext format",
    );
    assert(
      !primaryRow.app_password_enc.includes(PRIMARY_PASSWORD),
      "primary password stored in plaintext",
    );
    expectEqual(
      await decryptSecret(
        primaryRow.app_password_enc,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${accountA.id}`,
      ),
      PRIMARY_PASSWORD,
      "primary password decryption",
    );
    let wrongAssociatedData = false;
    try {
      await decryptSecret(
        primaryRow.app_password_enc,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${crypto.randomUUID()}`,
      );
    } catch (error) {
      assert(
        error instanceof EncryptionError,
        "wrong associated data error type",
      );
      wrongAssociatedData = true;
    }
    assert(wrongAssociatedData, "wrong associated data decrypted");

    stage = "duplicate connect";
    const accountCountBeforeDuplicate = await credentialCount();
    const duplicateResponse = await request<ErrorData>(
      "POST",
      "/gmail/accounts/connect",
      tokenA,
      { email: "PRIMARY@example.test", appPassword: "another-password" },
    );
    expectEqual(duplicateResponse.response.status, 409, "duplicate status");
    expectEqual(
      duplicateResponse.body.message,
      "Gmail account is already linked",
      "duplicate message",
    );
    expectEqual(
      duplicateResponse.body.data?.reason,
      "gmail_account_already_linked",
      "duplicate reason",
    );
    expectEqual(
      await credentialCount(),
      accountCountBeforeDuplicate,
      "duplicate connect wrote a row",
    );

    stage = "list and get";
    const accountB = await connectAccount(
      tokenB,
      "User-B@Example.Test",
      USER_B_PASSWORD,
    );
    const userBList = await request<GmailAccountListData>(
      "GET",
      "/gmail/accounts",
      tokenB,
    );
    expectEqual(userBList.response.status, 200, "user B list status");
    expectEqual(userBList.body.data?.accounts.length, 1, "user B list size");
    const userBAccount = userBList.body.data?.accounts[0];
    assert(userBAccount, "user B list missing account");
    expectEqual(userBAccount.id, accountB.id, "user B list account id");

    const listResponse = await request<GmailAccountListData>(
      "GET",
      "/gmail/accounts",
      tokenA,
    );
    expectEqual(listResponse.response.status, 200, "list status");
    const listedAccounts = listResponse.body.data?.accounts ?? [];
    const expectedListIds = await queryAll<{ id: string }>(
      env.DB,
      "SELECT id FROM gmail_credentials WHERE user_id = ? ORDER BY created_at, id",
      userA.id,
    );
    expectJsonEqual(
      listedAccounts.map((account) => account.id),
      expectedListIds.map((row) => row.id),
      "list order",
    );
    expectEqual(listedAccounts.length, 1, "user A list size");
    const listedPrimary = listedAccounts.find(
      (account) => account.id === accountA.id,
    );
    assert(listedPrimary, "list missing primary account");
    assertAccount(listedPrimary, "primary@example.test", "listed primary", 0, 0);

    const getResponse = await request<GmailAccountData>(
      "GET",
      `/gmail/accounts/${accountA.id}`,
      tokenA,
    );
    expectEqual(getResponse.response.status, 200, "get status");
    assert(getResponse.body.data?.account, "get missing account");
    expectEqual(
      getResponse.body.data.account.id,
      accountA.id,
      "get account id",
    );
    assertAccount(
      getResponse.body.data.account,
      "primary@example.test",
      "fetched primary account",
      0,
      0,
    );
    const crossUserGet = await request<ErrorData>(
      "GET",
      `/gmail/accounts/${accountB.id}`,
      tokenA,
    );
    expectEqual(crossUserGet.response.status, 404, "cross user get status");
    expectEqual(
      crossUserGet.body.data?.reason,
      "gmail_account_not_found",
      "cross user get reason",
    );
    const missingGet = await request<ErrorData>(
      "GET",
      `/gmail/accounts/${crypto.randomUUID()}`,
      tokenA,
    );
    expectEqual(missingGet.response.status, 404, "missing get status");

    stage = "reconnect";
    await execute(
      env.DB,
      "UPDATE gmail_credentials SET status = 'error', last_attempt_at = ?, last_successful_sync_at = ? WHERE id = ?",
      "2026-01-01T00:00:00.000Z",
      "2026-01-02T00:00:00.000Z",
      accountA.id,
    );
    const reconnectSame = await request<GmailAccountData>(
      "POST",
      `/gmail/accounts/${accountA.id}/reconnect`,
      tokenA,
      { email: "primary@example.test", appPassword: ROTATED_PASSWORD },
    );
    expectEqual(reconnectSame.response.status, 200, "reconnect same status");
    assert(reconnectSame.body.data?.account, "reconnect missing account");
    expectEqual(
      reconnectSame.body.data.account.id,
      accountA.id,
      "reconnect account id",
    );
    expectEqual(
      reconnectSame.body.data.account.createdAt,
      accountA.createdAt,
      "reconnect changed createdAt",
    );
    expectEqual(reconnectSame.body.data.account.status, "ok", "reconnect same status");
    expectEqual(
      reconnectSame.body.data.account.lastAttemptAt,
      "2026-01-01T00:00:00.000Z",
      "reconnect same changed last attempt",
    );
    expectEqual(
      reconnectSame.body.data.account.lastSuccessfulSyncAt,
      "2026-01-02T00:00:00.000Z",
      "reconnect same changed last success",
    );
    const sameRow = await accountRow(accountA.id);
    assert(sameRow.app_password_enc, "reconnect password missing");
    expectEqual(
      await decryptSecret(
        sameRow.app_password_enc,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${accountA.id}`,
      ),
      ROTATED_PASSWORD,
      "reconnect same password decryption",
    );

    await insertSync(userA.id, "gmail:primary@example.test", '{"uidValidity":1,"lastUid":4}');
    await insertSync(userA.id, "gmail:rotated@example.test", '{"uidValidity":2,"lastUid":7}');
    await insertSync(userA.id, "bca", '{"lastUid":11}');
    const reconnectChanged = await request<GmailAccountData>(
      "POST",
      `/gmail/accounts/${accountA.id}/reconnect`,
      tokenA,
      { email: "Rotated@Example.Test", appPassword: FINAL_PASSWORD },
    );
    expectEqual(
      reconnectChanged.response.status,
      200,
      "reconnect changed status",
    );
    assert(reconnectChanged.body.data?.account, "reconnect changed account");
    assertAccount(
      reconnectChanged.body.data.account,
      "rotated@example.test",
      "reconnected account",
      0,
      0,
    );
    expectEqual(reconnectChanged.body.data.account.status, "ok", "reconnect changed status");
    expectEqual(reconnectChanged.body.data.account.lastAttemptAt, null, "reconnect changed last attempt");
    expectEqual(reconnectChanged.body.data.account.lastSuccessfulSyncAt, null, "reconnect changed last success");
    expectEqual(
      await syncRow(userA.id, "gmail:primary@example.test"),
      null,
      "reconnect kept old cursor",
    );
    expectEqual(
      await syncRow(userA.id, "gmail:rotated@example.test"),
      null,
      "reconnect kept new cursor",
    );
    const retainedBca = await syncRow(userA.id, "bca");
    assert(retainedBca, "reconnect deleted bca cursor");
    expectEqual(retainedBca.cursor, '{"lastUid":11}', "bca cursor changed");
    const changedRow = await accountRow(accountA.id);
    expectEqual(
      changedRow.gmail_address,
      "rotated@example.test",
      "reconnect address",
    );
    assert(changedRow.app_password_enc, "reconnect changed password missing");
    expectEqual(
      await decryptSecret(
        changedRow.app_password_enc,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${accountA.id}`,
      ),
      FINAL_PASSWORD,
      "reconnect changed password decryption",
    );

    const reconnectConflict = await request<ErrorData>(
      "POST",
      `/gmail/accounts/${accountA.id}/reconnect`,
      tokenA,
      { email: "user-b@example.test", appPassword: "conflict-password" },
    );
    expectEqual(reconnectConflict.response.status, 409, "reconnect conflict status");
    expectEqual(
      reconnectConflict.body.data?.reason,
      "gmail_account_already_linked",
      "reconnect conflict reason",
    );
    expectEqual(
      (await accountRow(accountA.id)).gmail_address,
      "rotated@example.test",
      "failed reconnect changed the address",
    );

    const reconnectMissing = await request<ErrorData>(
      "POST",
      `/gmail/accounts/${crypto.randomUUID()}/reconnect`,
      tokenA,
      { email: "rotated@example.test", appPassword: "missing-password" },
    );
    expectEqual(
      reconnectMissing.response.status,
      404,
      "reconnect missing status",
    );
    expectEqual(
      reconnectMissing.body.data?.reason,
      "gmail_account_not_found",
      "reconnect missing reason",
    );

    fakeImap.setVerifyHandler((_email, appPassword) => {
      if (appPassword === "reconnect-auth-fail") {
        throw new ImapError("authentication_failed");
      }
    });
    const reconnectAuthFail = await request<ErrorData>(
      "POST",
      `/gmail/accounts/${accountA.id}/reconnect`,
      tokenA,
      { email: "rotated@example.test", appPassword: "reconnect-auth-fail" },
    );
    expectEqual(
      reconnectAuthFail.response.status,
      401,
      "reconnect auth failure status",
    );
    expectEqual(
      reconnectAuthFail.body.data?.reason,
      "gmail_authentication_failed",
      "reconnect auth failure reason",
    );
    const afterAuthFailRow = await accountRow(accountA.id);
    assert(afterAuthFailRow.app_password_enc, "auth failure cleared password");
    expectEqual(
      await decryptSecret(
        afterAuthFailRow.app_password_enc,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${accountA.id}`,
      ),
      FINAL_PASSWORD,
      "auth failure changed password",
    );
    fakeImap.resetVerifyHandler();

    stage = "imap failures";
    fakeImap.setVerifyHandler((_email, appPassword) => {
      if (appPassword === "imap-auth-failure") {
        throw new ImapError("authentication_failed");
      }
      if (appPassword === "imap-connection-failure") {
        throw new ImapError("connection_failed");
      }
      if (appPassword === "imap-protocol-failure") {
        throw new ImapError("protocol_failed");
      }
    });
    const countBeforeImapFailures = await credentialCount();
    const authFailure = await request<ErrorData>(
      "POST",
      "/gmail/accounts/connect",
      tokenA,
      { email: "imap-auth@example.test", appPassword: "imap-auth-failure" },
    );
    expectEqual(authFailure.response.status, 401, "IMAP auth failure status");
    expectEqual(
      authFailure.body.data?.reason,
      "gmail_authentication_failed",
      "IMAP auth failure reason",
    );
    const connectionFailure = await request<ErrorData>(
      "POST",
      "/gmail/accounts/connect",
      tokenA,
      {
        email: "imap-connection@example.test",
        appPassword: "imap-connection-failure",
      },
    );
    expectEqual(
      connectionFailure.response.status,
      502,
      "IMAP connection failure status",
    );
    expectEqual(
      connectionFailure.body.data?.reason,
      "gmail_imap_failed",
      "IMAP connection failure reason",
    );
    const protocolFailure = await request<ErrorData>(
      "POST",
      "/gmail/accounts/connect",
      tokenA,
      {
        email: "imap-protocol@example.test",
        appPassword: "imap-protocol-failure",
      },
    );
    expectEqual(
      protocolFailure.response.status,
      502,
      "IMAP protocol failure status",
    );
    expectEqual(
      await credentialCount(),
      countBeforeImapFailures,
      "IMAP failures wrote credentials",
    );
    fakeImap.resetVerifyHandler();

    stage = "encryption not configured";
    const originalKey = env.GMAIL_TOKEN_ENCRYPTION_KEY;
    env.GMAIL_TOKEN_ENCRYPTION_KEY = "not-a-valid-encryption-key";
    const encryptionFailure = await request<ErrorData>(
      "POST",
      "/gmail/accounts/connect",
      tokenA,
      {
        email: "encryption@example.test",
        appPassword: "synthetic-encryption-password",
      },
    );
    expectEqual(
      encryptionFailure.response.status,
      500,
      "encryption failure status",
    );
    expectEqual(
      encryptionFailure.body.data?.reason,
      "gmail_encryption_not_configured",
      "encryption failure reason",
    );
    expectEqual(
      await credentialCount(),
      countBeforeImapFailures,
      "encryption failure wrote credentials",
    );
    env.GMAIL_TOKEN_ENCRYPTION_KEY = originalKey;

    stage = "disconnect";
    await insertSync(userA.id, "gmail:rotated@example.test", '{"uidValidity":3,"lastUid":9}');
    const disconnect = await request(
      "DELETE",
      `/gmail/accounts/${accountA.id}`,
      tokenA,
    );
    expectEqual(disconnect.response.status, 200, "disconnect status");
    expectEqual(
      disconnect.body.message,
      "Gmail account disconnected",
      "disconnect message",
    );
    expectEqual(
      await queryOne<CredentialRow>(
        env.DB,
        "SELECT id FROM gmail_credentials WHERE id = ?",
        accountA.id,
      ),
      null,
      "disconnect kept credential",
    );
    expectEqual(
      await syncRow(userA.id, "gmail:rotated@example.test"),
      null,
      "disconnect kept cursor",
    );
    const getDisconnected = await request<ErrorData>(
      "GET",
      `/gmail/accounts/${accountA.id}`,
      tokenA,
    );
    expectEqual(
      getDisconnected.response.status,
      404,
      "disconnected get status",
    );
    const disconnectAgain = await request<ErrorData>(
      "DELETE",
      `/gmail/accounts/${accountA.id}`,
      tokenA,
    );
    expectEqual(
      disconnectAgain.response.status,
      404,
      "second disconnect status",
    );

    stage = "removed OAuth callback";
    for (const method of ["GET", "POST"] as const) {
      const removed = await request(method, "/gmail/oauth/callback", tokenA);
      expectEqual(removed.response.status, 404, `${method} callback status`);
      expectEqual(
        removed.body.message,
        "Route not found",
        `${method} callback message`,
      );
    }
    const oauthTable = await queryOne<{ name: string }>(
      env.DB,
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('gmail_oauth_flow_states')",
    );
    expectEqual(oauthTable, null, "gmail_oauth_flow_states table still exists");

    stage = "fetch encryption and cursor";
    fakeImap.resetFetchHandlers();
    await fetchService.connect(env, userA.id, {
      email: "fetch-a@example.test",
      appPassword: FETCH_PASSWORD_A,
    });
    const rawA = bcaEmail({ reference: "BCA-REF-FETCH-A", amount: "IDR 125,000.00" });
    let fetchACalls = 0;
    fakeImap.setFetchHandler("fetch-a@example.test", () => {
      fetchACalls += 1;
      if (fetchACalls === 1) {
        return batch(77, 106, 101, [{ uid: 101, rawEmail: rawA }]);
      }
      return batch(77, 106, 105, []);
    });

    const cashflowBeforeFetchA = await cashflowService.getSummary(
      env,
      userA.id,
      DEFAULT_USER_TIMEZONE,
      "today",
      "IDR",
    );
    const balancesBeforeFetchA = await balancesService.list(env, userA.id);
    const expectedAccounts = await credentialCount();
    const fetchSummaryA = await fetchService.fetchAll(env);
    expectEqual(fetchSummaryA.accounts, expectedAccounts, "fetch A account count");
    expectEqual(fetchSummaryA.messages, 1, "fetch A message count");
    expectEqual(fetchSummaryA.failed, 0, "fetch A failed count");

    const firstFetchCall = fakeImap.fetchCallsFor("fetch-a@example.test")[0];
    assert(firstFetchCall, "fetch A never called IMAP");
    expectEqual(firstFetchCall.email, "fetch-a@example.test", "fetch A email");
    expectEqual(
      firstFetchCall.appPassword,
      FETCH_PASSWORD_A,
      "fetch A decrypted password",
    );
    expectEqual(firstFetchCall.cursor, null, "fetch A initial cursor");
    expectJsonEqual(
      firstFetchCall.options,
      { senderDomains: ["bca.co.id"], limit: 20 },
      "fetch A options",
    );

    const rawAEvent = await queryOne<RawEventRow>(
      env.DB,
      "SELECT id, user_id, source, external_id, received_at, raw_email, status, parser_version, error_reason, processed_at, created_at FROM raw_events WHERE user_id = ? AND source = ? AND external_id = ?",
      userA.id,
      "gmail:fetch-a@example.test",
      "77:101",
    );
    assert(rawAEvent, "fetch A raw event missing");
    expectEqual(rawAEvent.status, "parsed", "fetch A raw status");
    expectEqual(rawAEvent.parser_version, "bca-html-v3", "fetch A parser version");
    assert(rawAEvent.processed_at, "fetch A processedAt missing");
    expectEqual(rawAEvent.error_reason, null, "fetch A error reason");
    assert(rawAEvent.raw_email, "fetch A raw email missing");
    assert(
      !rawAEvent.raw_email.includes("BCA-REF-FETCH-A") &&
        !rawAEvent.raw_email.includes("PT Synthetic Merchant"),
      "fetch A stored raw email in plaintext",
    );
    expectEqual(
      await decryptSecret(
        rawAEvent.raw_email,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-raw-event:${rawAEvent.id}`,
      ),
      rawA,
      "fetch A raw email decryption",
    );

    const transactionA = await queryOne<TransactionRow>(
      env.DB,
      "SELECT id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, external_ref, scheduled_for, created_at, updated_at, deleted_at, local_modified_at FROM transactions WHERE user_id = ? AND external_ref = ?",
      userA.id,
      "BCA-REF-FETCH-A",
    );
    assert(transactionA, "fetch A transaction missing");
    expectEqual(transactionA.origin, "gmail", "fetch A transaction origin");
    expectEqual(transactionA.kind, "expense", "fetch A transaction kind");
    expectEqual(transactionA.amount, 125000, "fetch A transaction amount");
    expectEqual(transactionA.currency, "IDR", "fetch A transaction currency");
    expectEqual(
      transactionA.merchant,
      "PT Synthetic Merchant",
      "fetch A transaction merchant",
    );
    expectEqual(
      transactionA.posted_at,
      "2026-02-05T07:03:09.000Z",
      "fetch A transaction postedAt",
    );
    expectEqual(
      transactionA.raw_event_id,
      rawAEvent.id,
      "fetch A transaction raw link",
    );
    expectEqual(transactionA.category_id, null, "fetch A category");
    expectEqual(transactionA.income_schedule_id, null, "fetch A schedule");
    expectEqual(transactionA.scheduled_for, null, "fetch A scheduledFor");
    expectEqual(transactionA.deleted_at, null, "fetch A deletedAt");
    const balancesAfterFetchA = await balancesService.list(env, userA.id);
    expectFetchedExpenseBalanceDelta(
      balancesBeforeFetchA,
      balancesAfterFetchA,
      125_000,
      "fetch A",
    );
    const cashflowAfterFetchA = await cashflowService.getSummary(
      env,
      userA.id,
      DEFAULT_USER_TIMEZONE,
      "today",
      "IDR",
    );
    expectEqual(
      cashflowAfterFetchA.currency,
      "IDR",
      "fetch A cashflow currency",
    );
    expectEqual(
      cashflowAfterFetchA.spending - cashflowBeforeFetchA.spending,
      125_000,
      "fetch A cashflow spending delta",
    );
    expectEqual(
      cashflowAfterFetchA.income,
      cashflowBeforeFetchA.income,
      "fetch A cashflow income changed",
    );

    const cursorA = await syncRow(userA.id, "gmail:fetch-a@example.test");
    assert(cursorA, "fetch A cursor missing");
    expectJsonEqual(
      JSON.parse(cursorA.cursor ?? "null"),
      { uidValidity: 77, lastUid: 101 },
      "fetch A cursor value",
    );

    const summaryARepeat = await fetchService.fetchAll(env);
    expectEqual(summaryARepeat.messages, 0, "fetch A repeat message count");
    const secondFetchCall = fakeImap.fetchCallsFor("fetch-a@example.test")[1];
    assert(secondFetchCall, "fetch A repeat never called IMAP");
    expectJsonEqual(
      secondFetchCall.cursor,
      { uidValidity: 77, lastUid: 101 },
      "fetch A incremental cursor",
    );
    const cursorARefreshed = await syncRow(userA.id, "gmail:fetch-a@example.test");
    assert(cursorARefreshed, "fetch A refreshed cursor missing");
    expectJsonEqual(
      JSON.parse(cursorARefreshed.cursor ?? "null"),
      { uidValidity: 77, lastUid: 105 },
      "fetch A drained cursor value",
    );
    const rawACount = await queryOne<CountRow>(
      env.DB,
      "SELECT COUNT(*) AS count FROM raw_events WHERE user_id = ? AND source = ?",
      userA.id,
      "gmail:fetch-a@example.test",
    );
    expectEqual(rawACount?.count, 1, "fetch A duplicated raw events");
    const transactionACount = await queryOne<CountRow>(
      env.DB,
      "SELECT COUNT(*) AS count FROM transactions WHERE user_id = ? AND external_ref = ?",
      userA.id,
      "BCA-REF-FETCH-A",
    );
    expectEqual(transactionACount?.count, 1, "fetch A duplicated transaction");
    expectJsonEqual(
      await balancesService.list(env, userA.id),
      balancesAfterFetchA,
      "fetch A repeat fetch changed balances",
    );
    expectJsonEqual(
      await cashflowService.getSummary(
        env,
        userA.id,
        DEFAULT_USER_TIMEZONE,
        "today",
        "IDR",
      ),
      cashflowAfterFetchA,
      "fetch A repeat fetch changed cashflow",
    );

    stage = "fetch wallet transfer";
    await fetchService.connect(env, userA.id, {
      email: "fetch-wallet@example.test",
      appPassword: "wallet-app-password",
    });
    const walletEmail = bcaEmail({
      reference: "BCA-REF-WALLET",
      merchant: "Gopay",
      amount: "IDR 101,000.00",
      transferType: "Transfer to BCA Virtual Account",
      payAmount: "IDR 100,000.00",
      adminFee: "IDR 1,000.00",
    });
    let walletCalls = 0;
    fakeImap.setFetchHandler("fetch-wallet@example.test", () => {
      walletCalls += 1;
      if (walletCalls === 1) {
        return batch(88, 502, 501, [{ uid: 501, rawEmail: walletEmail }]);
      }
      return batch(88, 502, 505, []);
    });

    const balancesBeforeWallet = await balancesService.list(env, userA.id);
    const cashflowBeforeWallet = await cashflowService.getSummary(
      env,
      userA.id,
      DEFAULT_USER_TIMEZONE,
      "today",
      "IDR",
    );
    const walletSummary = await fetchService.fetchAll(env);
    expectEqual(walletSummary.messages, 1, "wallet message count");
    expectEqual(walletSummary.failed, 0, "wallet failed count");
    const walletRaw = await queryOne<RawEventRow>(
      env.DB,
      "SELECT id, user_id, source, external_id, received_at, raw_email, status, parser_version, error_reason, processed_at, created_at FROM raw_events WHERE user_id = ? AND source = ? AND external_id = ?",
      userA.id,
      "gmail:fetch-wallet@example.test",
      "88:501",
    );
    assert(walletRaw, "wallet raw event missing");
    expectEqual(walletRaw.status, "parsed", "wallet raw status");
    expectEqual(walletRaw.parser_version, "bca-html-v3", "wallet parser version");
    const walletRows = await queryAll<TransactionRow>(
      env.DB,
      "SELECT id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, external_ref, scheduled_for, created_at, updated_at, deleted_at, local_modified_at FROM transactions WHERE raw_event_id = ? ORDER BY external_ref",
      walletRaw.id,
    );
    expectEqual(walletRows.length, 2, "wallet transaction count");
    const walletPrincipal = walletRows.find(
      (row) => row.external_ref === "BCA-REF-WALLET",
    );
    const walletFee = walletRows.find(
      (row) => row.external_ref === "BCA-REF-WALLET:admin-fee",
    );
    assert(walletPrincipal, "wallet principal missing");
    assert(walletFee, "wallet admin fee missing");
    expectEqual(walletPrincipal.kind, "transfer", "wallet principal kind");
    expectEqual(walletPrincipal.amount, 100_000, "wallet principal amount");
    expectEqual(walletPrincipal.merchant, "Gopay", "wallet principal merchant");
    expectEqual(walletFee.kind, "expense", "wallet fee kind");
    expectEqual(walletFee.amount, 1_000, "wallet fee amount");
    expectEqual(walletFee.merchant, "Gopay admin fee", "wallet fee merchant");
    assert(
      walletPrincipal.id !== walletFee.id,
      "wallet rows share a transaction ID",
    );
    expectEqual(
      walletPrincipal.created_at,
      walletFee.created_at,
      "wallet createdAt timestamps differ",
    );
    expectEqual(
      walletPrincipal.created_at,
      walletRaw.processed_at,
      "wallet raw processedAt differs from transaction createdAt",
    );
    expectEqual(
      walletPrincipal.updated_at,
      walletRaw.processed_at,
      "wallet raw processedAt differs from transaction updatedAt",
    );
    const balancesAfterWallet = await balancesService.list(env, userA.id);
    expectFetchedExpenseBalanceDelta(
      balancesBeforeWallet,
      balancesAfterWallet,
      1_000,
      "wallet admin fee",
    );
    const cashflowAfterWallet = await cashflowService.getSummary(
      env,
      userA.id,
      DEFAULT_USER_TIMEZONE,
      "today",
      "IDR",
    );
    expectEqual(
      cashflowAfterWallet.spending - cashflowBeforeWallet.spending,
      1_000,
      "wallet cashflow fee delta",
    );
    expectEqual(
      cashflowAfterWallet.income,
      cashflowBeforeWallet.income,
      "wallet cashflow income changed",
    );

    const walletRepeatSummary = await fetchService.fetchAll(env);
    expectEqual(walletRepeatSummary.messages, 0, "wallet repeat message count");
    expectJsonEqual(
      await queryAll<TransactionRow>(
        env.DB,
        "SELECT id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, external_ref, scheduled_for, created_at, updated_at, deleted_at, local_modified_at FROM transactions WHERE raw_event_id = ? ORDER BY external_ref",
        walletRaw.id,
      ),
      walletRows,
      "wallet repeat changed transactions",
    );

    stage = "wallet sync atomicity";
    const atomicRawId = crypto.randomUUID();
    const atomicOldId = crypto.randomUUID();
    const atomicEmail = bcaEmail({
      reference: "BCA-REF-ATOMIC-NEW",
      amount: "IDR 888.00",
    });
    await execute(
      env.DB,
      "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'bca', ?, ?, ?, ?)",
      atomicRawId,
      userA.id,
      "gmail:fetch-wallet@example.test",
      "atomic:1",
      nowAt,
      await encryptSecret(
        atomicEmail,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-raw-event:${atomicRawId}`,
      ),
      "failed",
      null,
      "bca_email_parse_failed",
      null,
      nowAt,
    );
    await execute(
      env.DB,
      "INSERT INTO transactions (id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, parser_id, external_ref, scheduled_for, created_at, updated_at, deleted_at) VALUES (?, ?, NULL, ?, NULL, 'expense', 777, 'IDR', 'Atomic Old', ?, 'gmail', 'bca', 'BCA-REF-ATOMIC-OLD', NULL, ?, ?, NULL)",
      atomicOldId,
      userA.id,
      atomicRawId,
      nowAt,
      nowAt,
      nowAt,
    );
    const atomicBefore = await queryOne<TransactionRow>(
      env.DB,
      "SELECT id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, external_ref, scheduled_for, created_at, updated_at, deleted_at, local_modified_at FROM transactions WHERE id = ?",
      atomicOldId,
    );
    assert(atomicBefore, "atomic fixture old transaction missing");
    const balancesBeforeAtomic = await balancesService.list(env, userA.id);
    await execute(
      env.DB,
      "CREATE TRIGGER fail_wallet_sync BEFORE INSERT ON transactions WHEN NEW.external_ref = 'BCA-REF-ATOMIC-NEW' BEGIN SELECT RAISE(ABORT, 'forced sync failure'); END",
    );
    await fetchService.fetchAll(env);
    expectJsonEqual(
      await queryOne<TransactionRow>(
        env.DB,
        "SELECT id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, external_ref, scheduled_for, created_at, updated_at, deleted_at, local_modified_at FROM transactions WHERE id = ?",
        atomicOldId,
      ),
      atomicBefore,
      "failed sync deleted or changed the old transaction",
    );
    expectEqual(
      await queryOne<CountRow>(
        env.DB,
        "SELECT COUNT(*) AS count FROM transactions WHERE external_ref = 'BCA-REF-ATOMIC-NEW'",
      ).then((row) => row?.count),
      0,
      "failed sync inserted the new transaction",
    );
    expectJsonEqual(
      await balancesService.list(env, userA.id),
      balancesBeforeAtomic,
      "failed sync changed balances",
    );
    const atomicRaw = await queryOne<RawEventRow>(
      env.DB,
      "SELECT id, user_id, source, external_id, received_at, raw_email, status, parser_version, error_reason, processed_at, created_at FROM raw_events WHERE id = ?",
      atomicRawId,
    );
    assert(atomicRaw, "atomic raw event missing");
    expectEqual(atomicRaw.status, "failed", "atomic raw status");
    expectEqual(
      atomicRaw.error_reason,
      "transaction_store_failed",
      "atomic raw error reason",
    );
    await execute(env.DB, "DROP TRIGGER fail_wallet_sync");
    await execute(env.DB, "DELETE FROM transactions WHERE id = ?", atomicOldId);
    await execute(env.DB, "DELETE FROM raw_events WHERE id = ?", atomicRawId);

    stage = "fetch irrelevant and retry";
    await fetchService.connect(env, userA.id, {
      email: "fetch-mixed@example.test",
      appPassword: FETCH_PASSWORD_MIXED,
    });
    const irrelevant = irrelevantEmail();
    const malformed = bcaEmail({
      reference: "BCA-REF-MALFORMED",
      amount: "IDR 125.000,00",
    });
    const retryEmail = bcaEmail({
      reference: "BCA-REF-RETRY",
      amount: "IDR 42,500.00",
    });
    const retryNextEmail = bcaEmail({
      reference: "BCA-REF-NEXT",
      amount: "IDR 9,000.00",
      date: "06 Feb 2026 10:00:00",
    });
    let mixedCalls = 0;
    fakeImap.setFetchHandler("fetch-mixed@example.test", () => {
      mixedCalls += 1;
      if (mixedCalls === 1) {
        return batch(90, 210, 202, [
          { uid: 201, rawEmail: irrelevant },
          { uid: 202, rawEmail: malformed },
        ]);
      }
      if (mixedCalls === 2) {
        return batch(90, 211, 203, [
          { uid: 203, rawEmail: retryNextEmail },
        ]);
      }
      return batch(90, 211, 210, []);
    });

    const summaryMixed = await fetchService.fetchAll(env);
    expectEqual(summaryMixed.messages, 0, "mixed first message count");
    expectEqual(summaryMixed.failed, 0, "mixed first failed count");

    const ignoredRaw = await queryOne<RawEventRow>(
      env.DB,
      "SELECT id FROM raw_events WHERE user_id = ? AND source = ? AND external_id = ?",
      userA.id,
      "gmail:fetch-mixed@example.test",
      "90:201",
    );
    expectEqual(ignoredRaw, null, "irrelevant message was stored");

    const failedRaw = await queryOne<RawEventRow>(
      env.DB,
      "SELECT id, user_id, source, external_id, received_at, raw_email, status, parser_version, error_reason, processed_at, created_at FROM raw_events WHERE user_id = ? AND source = ? AND external_id = ?",
      userA.id,
      "gmail:fetch-mixed@example.test",
      "90:202",
    );
    assert(failedRaw, "failed parse raw event missing");
    expectEqual(failedRaw.status, "failed", "failed parse status");
    expectEqual(
      failedRaw.error_reason,
      "bca_email_parse_failed",
      "failed parse reason",
    );
    expectEqual(failedRaw.parser_version, "bca-html-v3", "failed parse parser version");
    expectEqual(failedRaw.processed_at, null, "failed parse processedAt");
    assert(failedRaw.raw_email, "failed parse raw email discarded");
    expectEqual(
      await decryptSecret(
        failedRaw.raw_email,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-raw-event:${failedRaw.id}`,
      ),
      malformed,
      "failed parse raw email decryption",
    );
    const mixedCursor = await syncRow(userA.id, "gmail:fetch-mixed@example.test");
    assert(mixedCursor, "mixed cursor missing after failed parse");
    expectJsonEqual(
      JSON.parse(mixedCursor.cursor ?? "null"),
      { uidValidity: 90, lastUid: 202 },
      "failed parse advanced cursor",
    );

    await execute(
      env.DB,
      "UPDATE raw_events SET raw_email = ? WHERE id = ?",
      await encryptSecret(
        retryEmail,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-raw-event:${failedRaw.id}`,
      ),
      failedRaw.id,
    );
    const summaryMixedRetry = await fetchService.fetchAll(env);
    expectEqual(summaryMixedRetry.messages, 2, "mixed retry message count");
    expectEqual(summaryMixedRetry.failed, 0, "mixed retry failed count");

    const retriedRaw = await queryOne<RawEventRow>(
      env.DB,
      "SELECT id, user_id, source, external_id, received_at, raw_email, status, parser_version, error_reason, processed_at, created_at FROM raw_events WHERE id = ?",
      failedRaw.id,
    );
    assert(retriedRaw, "retried raw event disappeared");
    expectEqual(retriedRaw.status, "parsed", "retried raw status");
    expectEqual(
      retriedRaw.parser_version,
      "bca-html-v3",
      "retried raw parser version",
    );
    assert(retriedRaw.processed_at, "retried raw processedAt missing");
    expectEqual(retriedRaw.error_reason, null, "retried raw error reason");

    const retryTransaction = await queryOne<TransactionRow>(
      env.DB,
      "SELECT id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, external_ref, scheduled_for, created_at, updated_at, deleted_at, local_modified_at FROM transactions WHERE user_id = ? AND external_ref = ?",
      userA.id,
      "BCA-REF-RETRY",
    );
    assert(retryTransaction, "retry transaction missing");
    expectEqual(retryTransaction.amount, 42500, "retry transaction amount");
    expectEqual(
      retryTransaction.raw_event_id,
      failedRaw.id,
      "retry transaction raw link",
    );
    const nextTransaction = await queryOne<TransactionRow>(
      env.DB,
      "SELECT id FROM transactions WHERE user_id = ? AND external_ref = ?",
      userA.id,
      "BCA-REF-NEXT",
    );
    assert(nextTransaction, "new message blocked by failed row");

    stage = "fetch deduplication";
    await fetchService.connect(env, userA.id, {
      email: "fetch-dedupe@example.test",
      appPassword: FETCH_PASSWORD_DEDUPE,
    });
    const dedupeFirst = bcaEmail({
      reference: "BCA-REF-DUPLICATE",
      amount: "IDR 111,000.00",
    });
    const dedupeSecond = bcaEmail({
      reference: "BCA-REF-DUPLICATE",
      amount: "IDR 222,000.00",
      date: "07 Feb 2026 09:00:00",
    });
    let dedupeCalls = 0;
    fakeImap.setFetchHandler("fetch-dedupe@example.test", () => {
      dedupeCalls += 1;
      if (dedupeCalls === 1) {
        return batch(100, 305, 302, [
          { uid: 301, rawEmail: dedupeFirst },
          { uid: 302, rawEmail: dedupeSecond },
        ]);
      }
      if (dedupeCalls === 3) {
        return batch(100, 305, 301, [
          { uid: 301, rawEmail: dedupeFirst },
        ]);
      }
      return batch(100, 305, 304, []);
    });

    const summaryDedupe = await fetchService.fetchAll(env);
    expectEqual(summaryDedupe.messages, 2, "dedupe first message count");
    const duplicateTransactions = await queryOne<CountRow>(
      env.DB,
      "SELECT COUNT(*) AS count FROM transactions WHERE user_id = ? AND external_ref = ?",
      userA.id,
      "BCA-REF-DUPLICATE",
    );
    expectEqual(duplicateTransactions?.count, 1, "duplicate transaction count");
    const duplicateRaw = await queryOne<CountRow>(
      env.DB,
      "SELECT COUNT(*) AS count FROM raw_events WHERE user_id = ? AND source = ?",
      userA.id,
      "gmail:fetch-dedupe@example.test",
    );
    expectEqual(duplicateRaw?.count, 2, "dedupe raw event count");
    const duplicateRawRows = await queryAll<{ status: string }>(
      env.DB,
      "SELECT status FROM raw_events WHERE user_id = ? AND source = ? ORDER BY external_id",
      userA.id,
      "gmail:fetch-dedupe@example.test",
    );
    expectJsonEqual(
      duplicateRawRows.map((row) => row.status),
      ["parsed", "parsed"],
      "duplicate raw statuses",
    );

    await execute(
      env.DB,
      "DELETE FROM sync_state WHERE user_id = ? AND source = ?",
      userA.id,
      "gmail:fetch-dedupe@example.test",
    );
    const summaryDedupeRepeat = await fetchService.fetchAll(env);
    expectEqual(summaryDedupeRepeat.messages, 0, "dedupe repeat message count");
    const duplicateRawAfter = await queryOne<CountRow>(
      env.DB,
      "SELECT COUNT(*) AS count FROM raw_events WHERE user_id = ? AND source = ?",
      userA.id,
      "gmail:fetch-dedupe@example.test",
    );
    expectEqual(duplicateRawAfter?.count, 2, "dedupe repeat raw count");
    const duplicateTransactionsAfter = await queryOne<CountRow>(
      env.DB,
      "SELECT COUNT(*) AS count FROM transactions WHERE user_id = ? AND external_ref = ?",
      userA.id,
      "BCA-REF-DUPLICATE",
    );
    expectEqual(
      duplicateTransactionsAfter?.count,
      1,
      "dedupe repeat transaction count",
    );

    stage = "fetch account isolation";
    fakeImap.resetFetchHandlers();
    const failAccount = await fetchService.connect(env, userA.id, {
      email: "fetch-fail@example.test",
      appPassword: FETCH_PASSWORD_FAIL,
    });
    const okAccount = await fetchService.connect(env, userA.id, {
      email: "fetch-ok@example.test",
      appPassword: FETCH_PASSWORD_OK,
    });
    const corruptAccount = await fetchService.connect(env, userA.id, {
      email: "fetch-corrupt@example.test",
      appPassword: FETCH_PASSWORD_CORRUPT,
    });
    await execute(
      env.DB,
      "UPDATE gmail_credentials SET app_password_enc = ? WHERE id = ?",
      "v1.invalid.payload",
      corruptAccount.id,
    );
    const okEmail = bcaEmail({
      reference: "BCA-REF-ISOLATED",
      amount: "IDR 9,000.00",
      date: "06 Feb 2026 10:00:00",
    });
    fakeImap.setFetchHandler("fetch-fail@example.test", () => {
      throw new ImapError("authentication_failed");
    });
    fakeImap.setFetchHandler("fetch-ok@example.test", () =>
      batch(120, 402, 401, [{ uid: 401, rawEmail: okEmail }]),
    );
    const expectedIsolationAccounts = await credentialCount();
    const summaryIsolation = await fetchService.fetchAll(env);
    expectEqual(
      summaryIsolation.accounts,
      expectedIsolationAccounts,
      "isolation account count",
    );
    expectEqual(summaryIsolation.messages, 1, "isolation message count");
    expectEqual(summaryIsolation.failed, 2, "isolation failed count");

    const isolatedTransaction = await queryOne<TransactionRow>(
      env.DB,
      "SELECT id, amount FROM transactions WHERE user_id = ? AND external_ref = ?",
      userA.id,
      "BCA-REF-ISOLATED",
    );
    assert(isolatedTransaction, "isolated healthy account was not processed");
    expectEqual(isolatedTransaction.amount, 9000, "isolated transaction amount");
    const okCursor = await syncRow(userA.id, "gmail:fetch-ok@example.test");
    assert(okCursor, "healthy account cursor missing");
    expectJsonEqual(
      JSON.parse(okCursor.cursor ?? "null"),
      { uidValidity: 120, lastUid: 401 },
      "healthy account cursor",
    );
    expectEqual(
      await syncRow(userA.id, "gmail:fetch-fail@example.test"),
      null,
      "failed account cursor should not exist",
    );
    expectEqual(
      await syncRow(userA.id, "gmail:fetch-corrupt@example.test"),
      null,
      "corrupt account cursor should not exist",
    );

    const failRow = await accountRow(failAccount.id);
    expectEqual(failRow.gmail_address, "fetch-fail@example.test", "fail account email");
    const okRow = await accountRow(okAccount.id);
    expectEqual(okRow.gmail_address, "fetch-ok@example.test", "ok account email");

    stage = "non-transaction replay";
    const notRetryId = crypto.randomUUID();
    const staleNotTransactionId = crypto.randomUUID();
    const staleNotTransactionRef = "BCA-REF-REPLAY-NOT-RETRY";
    for (const fixture of [
      {
        id: notRetryId,
        externalId: "120:999",
        rawEmail: irrelevantEmail(),
      },
      {
        id: staleNotTransactionId,
        externalId: "120:1000",
        rawEmail: bcaEmail({
          reference: staleNotTransactionRef,
          amount: "IDR 7,000.00",
        }),
      },
    ]) {
      await execute(
        env.DB,
        "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'bca', ?, ?, ?, ?)",
        fixture.id,
        userA.id,
        "gmail:fetch-ok@example.test",
        fixture.externalId,
        nowIso(),
        await encryptSecret(
          fixture.rawEmail,
          GMAIL_TOKEN_ENCRYPTION_KEY,
          `gmail-raw-event:${fixture.id}`,
        ),
        "failed",
        null,
        "bca_email_not_transaction",
        null,
        nowIso(),
      );
    }
    const nonTransactionSummary = await fetchService.fetchAll(env);
    expectEqual(
      nonTransactionSummary.messages,
      0,
      "global replay changed message summary",
    );
    const notRetried = await queryOne<RawEventRow>(
      env.DB,
      "SELECT id, user_id, source, external_id, received_at, raw_email, status, parser_version, error_reason, processed_at, created_at FROM raw_events WHERE id = ?",
      notRetryId,
    );
    assert(notRetried, "non-transaction raw event disappeared");
    expectEqual(notRetried.status, "failed", "non-transaction replay status");
    expectEqual(
      notRetried.error_reason,
      "bca_email_not_transaction",
      "non-transaction replay reason",
    );
    expectEqual(
      notRetried.parser_version,
      "bca-html-v3",
      "non-transaction parser version",
    );
    expectEqual(
      await queryOne<CountRow>(
        env.DB,
        "SELECT COUNT(*) AS count FROM transactions WHERE raw_event_id = ?",
        notRetryId,
      ).then((row) => row?.count),
      0,
      "irrelevant replay inserted a transaction",
    );
    const staleNotTransaction = await queryOne<RawEventRow>(
      env.DB,
      "SELECT id, user_id, source, external_id, received_at, raw_email, status, parser_version, error_reason, processed_at, created_at FROM raw_events WHERE id = ?",
      staleNotTransactionId,
    );
    assert(staleNotTransaction, "stale valid raw event disappeared");
    expectEqual(staleNotTransaction.status, "parsed", "stale valid raw status");
    expectEqual(
      staleNotTransaction.parser_version,
      "bca-html-v3",
      "stale valid parser version",
    );
    const staleNotTransactionRow = await queryOne<TransactionRow>(
      env.DB,
      "SELECT id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, external_ref, scheduled_for, created_at, updated_at, deleted_at, local_modified_at FROM transactions WHERE raw_event_id = ? AND external_ref = ?",
      staleNotTransactionId,
      staleNotTransactionRef,
    );
    assert(staleNotTransactionRow, "status-agnostic replay did not parse valid email");
    expectEqual(staleNotTransactionRow.kind, "expense", "stale valid kind");
    expectEqual(staleNotTransactionRow.amount, 7_000, "stale valid amount");

    stage = "fetch lock";
    const fetchStarted = Promise.withResolvers<void>();
    const fetchGate = Promise.withResolvers<void>();
    fakeImap.setFetchHandler("fetch-ok@example.test", async () => {
      fetchStarted.resolve();
      await fetchGate.promise;
      return batch(120, 402, 401, []);
    });

    const firstFetch = fetchService.fetchAll(env);
    await Promise.race([
      fetchStarted.promise,
      firstFetch.then(() => {
        throw new Error("fetch ended before the IMAP handler");
      }),
    ]);

    try {
      const overlappingFetch = await fetchService.fetchAll(env);
      expectEqual(overlappingFetch.lockSkipped, true, "overlap lock skipped");
      expectEqual(overlappingFetch.accounts, 0, "overlap account count");
      expectEqual(overlappingFetch.messages, 0, "overlap message count");
      expectEqual(overlappingFetch.failed, 0, "overlap failure count");
      const heldLock = await queryOne<{ owner: string }>(
        env.DB,
        "SELECT owner FROM gmail_fetch_lock WHERE id = 'default'",
      );
      assert(heldLock, "overlapping fetch released the active lock");
    } finally {
      fetchGate.resolve();
    }

    const firstSummary = await firstFetch;
    expectEqual(firstSummary.lockSkipped, false, "first fetch lock skipped");
    const releasedLock = await queryOne<{ owner: string }>(
      env.DB,
      "SELECT owner FROM gmail_fetch_lock WHERE id = 'default'",
    );
    expectEqual(releasedLock, null, "completed fetch lock release");

    await execute(
      env.DB,
      "INSERT INTO gmail_fetch_lock (id, owner, expires_at, acquired_at) VALUES ('default', 'stale-owner', '2000-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z')",
    );
    const staleSummary = await fetchService.fetchAll(env);
    expectEqual(staleSummary.lockSkipped, false, "stale lock takeover");
    const staleLock = await queryOne<{ owner: string }>(
      env.DB,
      "SELECT owner FROM gmail_fetch_lock WHERE id = 'default'",
    );
    expectEqual(staleLock, null, "stale takeover lock release");

    stage = "global replay fixtures";
    const insertReplayRaw = async (options: {
      id: string;
      userId?: string;
      source: string;
      externalId: string;
      rawEmail: string;
      status: "received" | "parsed" | "failed";
      parserVersion: string | null;
      errorReason?: string | null;
      processedAt?: string | null;
      createdAt: string;
    }): Promise<void> => {
      await execute(
        env.DB,
        "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'bca', ?, ?, ?, ?)",
        options.id,
        options.userId ?? userA.id,
        options.source,
        options.externalId,
        options.createdAt,
        await encryptSecret(
          options.rawEmail,
          GMAIL_TOKEN_ENCRYPTION_KEY,
          `gmail-raw-event:${options.id}`,
        ),
        options.status,
        options.parserVersion,
        options.errorReason ?? null,
        options.processedAt ?? null,
        options.createdAt,
      );
    };
    const insertReplayExpense = async (options: {
      id?: string;
      userId?: string;
      rawEventId: string;
      amount: number;
      externalRef: string;
      merchant?: string;
      postedAt?: string;
      createdAt?: string;
      kind?: string;
      categoryId?: string | null;
      localModifiedAt?: string | null;
      deletedAt?: string | null;
    }): Promise<string> => {
      const id = options.id ?? crypto.randomUUID();
      const createdAt = options.createdAt ?? nowAt;
      await execute(
        env.DB,
        "INSERT INTO transactions (id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, parser_id, external_ref, scheduled_for, created_at, updated_at, deleted_at, local_modified_at) VALUES (?, ?, ?, ?, NULL, ?, ?, 'IDR', ?, ?, 'gmail', 'bca', ?, NULL, ?, ?, ?, ?)",
        id,
        options.userId ?? userA.id,
        options.categoryId ?? null,
        options.rawEventId,
        options.kind ?? "expense",
        options.amount,
        options.merchant ?? "PT Synthetic Merchant",
        options.postedAt ?? "2026-02-05T07:03:09.000Z",
        options.externalRef,
        createdAt,
        createdAt,
        options.deletedAt ?? null,
        options.localModifiedAt ?? null,
      );
      return id;
    };
    const getReplayRaw = async (id: string): Promise<RawEventRow | null> =>
      queryOne<RawEventRow>(
        env.DB,
        "SELECT id, user_id, source, external_id, received_at, raw_email, status, parser_version, error_reason, processed_at, created_at FROM raw_events WHERE id = ?",
        id,
      );
    const getReplayTransactions = async (
      rawEventId: string,
    ): Promise<TransactionRow[]> =>
      queryAll<TransactionRow>(
        env.DB,
        "SELECT id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, external_ref, scheduled_for, created_at, updated_at, deleted_at, local_modified_at FROM transactions WHERE raw_event_id = ? ORDER BY external_ref",
        rawEventId,
      );

    stage = "global replay wallet conversion";
    const conversionRawId = crypto.randomUUID();
    const conversionRef = "BCA-REF-REPLAY-WALLET";
    const conversionCreatedAt = "2024-01-01T00:00:00.000Z";
    await insertReplayRaw({
      id: conversionRawId,
      source: "replay:conversion",
      externalId: "conversion:1",
      rawEmail: bcaEmail({
        reference: conversionRef,
        merchant: "Gopay",
        amount: "IDR 101,000.00",
        transferType: "Transfer to BCA Virtual Account",
        payAmount: "IDR 100,000.00",
        adminFee: "IDR 1,000.00",
      }),
      status: "parsed",
      parserVersion: "bca-html-v2",
      processedAt: conversionCreatedAt,
      createdAt: conversionCreatedAt,
    });
    const conversionOldId = await insertReplayExpense({
      rawEventId: conversionRawId,
      amount: 101_000,
      externalRef: conversionRef,
      merchant: "Gopay",
      createdAt: conversionCreatedAt,
    });
    const balancesBeforeConversion = await balancesService.list(env, userA.id);
    const cashflowBeforeConversion = await cashflowService.getSummary(
      env,
      userA.id,
      DEFAULT_USER_TIMEZONE,
      "today",
      "IDR",
    );
    await fetchService.fetchAll(env);
    const conversionRaw = await getReplayRaw(conversionRawId);
    assert(conversionRaw, "conversion raw event missing");
    expectEqual(conversionRaw.status, "parsed", "conversion raw status");
    expectEqual(
      conversionRaw.parser_version,
      "bca-html-v3",
      "conversion parser version",
    );
    const conversionFirstRows = await getReplayTransactions(conversionRawId);
    expectEqual(conversionFirstRows.length, 2, "conversion transaction count");
    const conversionPrincipal = conversionFirstRows.find(
      (row) => row.external_ref === conversionRef,
    );
    const conversionFee = conversionFirstRows.find(
      (row) => row.external_ref === `${conversionRef}:admin-fee`,
    );
    assert(conversionPrincipal, "conversion principal missing");
    assert(conversionFee, "conversion fee missing");
    expectEqual(conversionPrincipal.id, conversionOldId, "conversion changed principal ID");
    expectEqual(
      conversionPrincipal.created_at,
      conversionCreatedAt,
      "conversion changed principal createdAt",
    );
    expectEqual(conversionPrincipal.kind, "transfer", "conversion principal kind");
    expectEqual(conversionPrincipal.amount, 100_000, "conversion principal amount");
    assert(
      conversionPrincipal.updated_at !== conversionCreatedAt,
      "conversion did not update changed principal",
    );
    expectEqual(conversionFee.kind, "expense", "conversion fee kind");
    expectEqual(conversionFee.amount, 1_000, "conversion fee amount");
    const conversionBalanceBefore = balancesBeforeConversion.find(
      (balance) => balance.currency === "IDR",
    );
    const conversionBalanceAfter = (await balancesService.list(env, userA.id)).find(
      (balance) => balance.currency === "IDR",
    );
    assert(conversionBalanceBefore && conversionBalanceAfter, "conversion IDR balance missing");
    expectEqual(
      conversionBalanceAfter.currentBalance -
        conversionBalanceBefore.currentBalance,
      100_000,
      "conversion balance delta",
    );
    const cashflowAfterConversion = await cashflowService.getSummary(
      env,
      userA.id,
      DEFAULT_USER_TIMEZONE,
      "today",
      "IDR",
    );
    expectEqual(
      cashflowAfterConversion.spending - cashflowBeforeConversion.spending,
      -100_000,
      "conversion cashflow delta",
    );

    await execute(
      env.DB,
      "UPDATE raw_events SET parser_version = 'bca-html-v2' WHERE id = ?",
      conversionRawId,
    );
    await fetchService.fetchAll(env);
    expectJsonEqual(
      await getReplayTransactions(conversionRawId),
      conversionFirstRows,
      "second conversion replay changed transactions",
    );

    stage = "global replay unchanged expense";
    const unchangedRawId = crypto.randomUUID();
    const unchangedCreatedAt = "2024-01-02T00:00:00.000Z";
    await insertReplayRaw({
      id: unchangedRawId,
      source: "replay:unchanged",
      externalId: "unchanged:1",
      rawEmail: bcaEmail({ reference: "BCA-REF-REPLAY-UNCHANGED" }),
      status: "parsed",
      parserVersion: "bca-html-v2",
      processedAt: unchangedCreatedAt,
      createdAt: unchangedCreatedAt,
    });
    await insertReplayExpense({
      rawEventId: unchangedRawId,
      amount: 125_000,
      externalRef: "BCA-REF-REPLAY-UNCHANGED",
      createdAt: unchangedCreatedAt,
    });
    const unchangedBefore = await getReplayTransactions(unchangedRawId);
    await fetchService.fetchAll(env);
    expectJsonEqual(
      await getReplayTransactions(unchangedRawId),
      unchangedBefore,
      "unchanged replay modified transaction timestamps or values",
    );
    const unchangedRaw = await getReplayRaw(unchangedRawId);
    assert(unchangedRaw, "unchanged raw event missing");
    expectEqual(unchangedRaw.parser_version, "bca-html-v3", "unchanged parser version");
    assert(
      unchangedRaw.processed_at !== unchangedCreatedAt,
      "unchanged replay did not update raw metadata",
    );

    stage = "global replay failure preservation";
    const malformedReplayId = crypto.randomUUID();
    const afterFailureRawId = crypto.randomUUID();
    const malformedCreatedAt = "2024-01-03T00:00:00.000Z";
    await insertReplayRaw({
      id: malformedReplayId,
      source: "replay:malformed",
      externalId: "malformed:1",
      rawEmail: bcaEmail({
        reference: "BCA-REF-REPLAY-MALFORMED",
        merchant: "Gopay",
        amount: "IDR 50,500.00",
        transferType: "Transfer to BCA Virtual Account",
        adminFee: "IDR 500.00",
      }),
      status: "parsed",
      parserVersion: "bca-html-v2",
      processedAt: malformedCreatedAt,
      createdAt: malformedCreatedAt,
    });
    await insertReplayExpense({
      rawEventId: malformedReplayId,
      amount: 50_500,
      externalRef: "BCA-REF-REPLAY-MALFORMED",
      merchant: "Gopay",
      createdAt: malformedCreatedAt,
    });
    const malformedBefore = await getReplayTransactions(malformedReplayId);
    await insertReplayRaw({
      id: afterFailureRawId,
      source: "replay:malformed",
      externalId: "malformed:2",
      rawEmail: bcaEmail({ reference: "BCA-REF-AFTER-FAILURE" }),
      status: "received",
      parserVersion: null,
      createdAt: "2024-01-04T00:00:00.000Z",
    });
    await fetchService.fetchAll(env);
    expectJsonEqual(
      await getReplayTransactions(malformedReplayId),
      malformedBefore,
      "malformed replay changed the old transaction",
    );
    const malformedRaw = await getReplayRaw(malformedReplayId);
    assert(malformedRaw, "malformed replay raw event missing");
    expectEqual(malformedRaw.status, "failed", "malformed replay status");
    expectEqual(
      malformedRaw.parser_version,
      "bca-html-v3",
      "malformed replay parser version",
    );
    expectEqual(
      malformedRaw.error_reason,
      "bca_email_parse_failed",
      "malformed replay error",
    );
    const afterFailureRaw = await getReplayRaw(afterFailureRawId);
    assert(afterFailureRaw, "row after failure was not attempted");
    expectEqual(afterFailureRaw.status, "parsed", "row after failure status");
    expectEqual(
      await queryOne<CountRow>(
        env.DB,
        "SELECT COUNT(*) AS count FROM transactions WHERE raw_event_id = ?",
        afterFailureRawId,
      ).then((row) => row?.count),
      1,
      "replay stopped after a failure",
    );

    stage = "global replay batch matrix";
    const activeReplayId = crypto.randomUUID();
    await insertReplayRaw({
      id: activeReplayId,
      source: "gmail:fetch-ok@example.test",
      externalId: "replay-active:1",
      rawEmail: bcaEmail({
        reference: "BCA-REF-REPLAY-ACTIVE",
        amount: "IDR 125.000,00",
      }),
      status: "failed",
      parserVersion: "bca-html-v3",
      errorReason: "bca_email_parse_failed",
      createdAt: "2000-01-01T00:00:00.000Z",
    });
    for (let index = 0; index < 50; index += 1) {
      await insertReplayRaw({
        id: crypto.randomUUID(),
        source: "replay:current",
        externalId: `current:${index}`,
        rawEmail: bcaEmail({ reference: `REPLAY-CURRENT-${index}` }),
        status: "failed",
        parserVersion: "bca-html-v3",
        errorReason: "stale_replay",
        createdAt: isoFromEpoch(Date.UTC(2001, 0, 1) + index * 1000),
      });
    }
    for (let index = 0; index < 51; index += 1) {
      const status =
        index % 3 === 0
          ? "received"
          : index % 3 === 1
            ? "failed"
            : "parsed";
      const createdAt = isoFromEpoch(Date.UTC(2002, 0, 1) + index * 1000);
      await insertReplayRaw({
        id: crypto.randomUUID(),
        userId: index === 50 ? userB.id : userA.id,
        source: "replay:batch",
        externalId: `batch:${index}`,
        rawEmail: bcaEmail({ reference: `REPLAY-BATCH-${index}` }),
        status,
        parserVersion: status === "received" ? null : "bca-html-v2",
        errorReason: status === "failed" ? "stale_replay" : null,
        processedAt: status === "parsed" ? createdAt : null,
        createdAt,
      });
    }
    const replayedRawCount = async (): Promise<number> => {
      const row = await queryOne<CountRow>(
        env.DB,
        "SELECT COUNT(*) AS count FROM raw_events WHERE source = 'replay:batch' AND status = 'parsed' AND parser_version = 'bca-html-v3'",
      );
      assert(row, "missing replay raw count");
      return row.count;
    };
    const replayedTransactionCount = async (): Promise<number> => {
      const row = await queryOne<CountRow>(
        env.DB,
        "SELECT COUNT(*) AS count FROM transactions WHERE external_ref LIKE 'REPLAY-BATCH-%'",
      );
      assert(row, "missing replay transaction count");
      return row.count;
    };

    const firstReplaySummary = await fetchService.fetchAll(env);
    expectEqual(firstReplaySummary.messages, 0, "first replay message count");
    expectEqual(await replayedRawCount(), 50, "first replay raw batch size");
    expectEqual(
      await replayedTransactionCount(),
      50,
      "first replay transaction batch size",
    );
    const activeAfterFirst = await getReplayRaw(activeReplayId);
    assert(activeAfterFirst, "active replay raw event missing");
    expectEqual(activeAfterFirst.status, "failed", "active retry status");
    expectEqual(
      activeAfterFirst.parser_version,
      "bca-html-v3",
      "account retry erased the current parser marker",
    );

    await execute(
      env.DB,
      "UPDATE raw_events SET raw_email = ? WHERE id = ?",
      await encryptSecret(
        bcaEmail({
          reference: "BCA-REF-REPLAY-ACTIVE",
          amount: "IDR 4,000.00",
        }),
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-raw-event:${activeReplayId}`,
      ),
      activeReplayId,
    );
    const secondReplaySummary = await fetchService.fetchAll(env);
    expectEqual(secondReplaySummary.messages, 1, "active account retry count");
    expectEqual(await replayedRawCount(), 51, "second replay raw batch size");
    expectEqual(
      await replayedTransactionCount(),
      51,
      "second replay transaction batch size",
    );
    const activeAfterSecond = await getReplayRaw(activeReplayId);
    assert(activeAfterSecond, "active retry raw event disappeared");
    expectEqual(activeAfterSecond.status, "parsed", "current failure was not retried");
    expectEqual(
      await queryOne<CountRow>(
        env.DB,
        "SELECT COUNT(*) AS count FROM transactions WHERE external_ref = 'BCA-REF-REPLAY-ACTIVE'",
      ).then((row) => row?.count),
      1,
      "active account retry did not insert its transaction",
    );
    const crossUserReplay = await queryOne<{ user_id: string }>(
      env.DB,
      "SELECT user_id FROM transactions WHERE external_ref = 'REPLAY-BATCH-50'",
    );
    expectEqual(crossUserReplay?.user_id, userB.id, "global replay skipped another user");

    const thirdReplaySummary = await fetchService.fetchAll(env);
    expectEqual(thirdReplaySummary.messages, 0, "third replay message count");
    expectEqual(await replayedRawCount(), 51, "third replay attempted more rows");
    expectEqual(
      await replayedTransactionCount(),
      51,
      "third replay inserted more transactions",
    );
    for (const summary of [
      firstReplaySummary,
      secondReplaySummary,
      thirdReplaySummary,
    ]) {
      expectJsonEqual(
        Object.keys(summary).sort(),
        ["accounts", "failed", "lockSkipped", "messages"],
        "replay changed fetch summary shape",
      );
    }
    const currentFailureCount = await queryOne<CountRow>(
      env.DB,
      "SELECT COUNT(*) AS count FROM raw_events WHERE source = 'replay:current' AND status = 'failed' AND parser_version = 'bca-html-v3'",
    );
    expectEqual(currentFailureCount?.count, 50, "current failures consumed replay slots");
    expectEqual(
      await queryOne<CountRow>(
        env.DB,
        "SELECT COUNT(*) AS count FROM transactions WHERE external_ref LIKE 'REPLAY-CURRENT-%'",
      ).then((row) => row?.count),
      0,
      "global replay retried current-version failures",
    );

    stage = "global replay local mutation preservation";
    const replayCategoryId = crypto.randomUUID();
    const replayCategoryCreatedAt = "2024-01-10T00:00:00.000Z";
    await execute(
      env.DB,
      "INSERT INTO categories (id, user_id, name, kind, created_at, updated_at, deleted_at) VALUES (?, ?, ?, 'expense', ?, ?, NULL)",
      replayCategoryId,
      userA.id,
      "Synthetic Replay Category",
      replayCategoryCreatedAt,
      replayCategoryCreatedAt,
    );

    const mutationRawId = crypto.randomUUID();
    const mutationRef = "BCA-REF-REPLAY-MUTATION";
    const mutationCreatedAt = "1998-01-01T00:00:00.000Z";
    await insertReplayRaw({
      id: mutationRawId,
      source: "replay:mutation",
      externalId: "mutation:1",
      rawEmail: bcaEmail({
        reference: mutationRef,
        merchant: "Gopay",
        amount: "IDR 101,000.00",
        transferType: "Transfer to BCA Virtual Account",
        payAmount: "IDR 100,000.00",
        adminFee: "IDR 1,000.00",
      }),
      status: "parsed",
      parserVersion: "bca-html-v2",
      processedAt: mutationCreatedAt,
      createdAt: mutationCreatedAt,
    });
    const mutatedRowAt = "2024-04-01T00:00:00.000Z";
    await insertReplayExpense({
      rawEventId: mutationRawId,
      amount: 999_000,
      externalRef: mutationRef,
      merchant: "Locally Edited Merchant",
      createdAt: mutationCreatedAt,
      localModifiedAt: mutatedRowAt,
    });
    await insertReplayExpense({
      rawEventId: mutationRawId,
      amount: 999,
      externalRef: `${mutationRef}:admin-fee`,
      merchant: "Admin Fee",
      createdAt: mutationCreatedAt,
    });
    await insertReplayExpense({
      rawEventId: mutationRawId,
      amount: 500,
      externalRef: `${mutationRef}:orphan`,
      createdAt: mutationCreatedAt,
    });
    const deletedRowAt = "2024-04-02T00:00:00.000Z";
    await insertReplayExpense({
      rawEventId: mutationRawId,
      amount: 750,
      externalRef: `${mutationRef}:deleted`,
      createdAt: mutationCreatedAt,
      deletedAt: deletedRowAt,
      localModifiedAt: deletedRowAt,
    });
    const mutationBefore = await getReplayTransactions(mutationRawId);
    const preservedPrincipalBefore = mutationBefore.find(
      (row) => row.external_ref === mutationRef,
    );
    const preservedDeletedBefore = mutationBefore.find(
      (row) => row.external_ref === `${mutationRef}:deleted`,
    );
    assert(preservedPrincipalBefore, "mutation principal fixture missing");
    assert(preservedDeletedBefore, "mutation deleted fixture missing");

    const categoryRawId = crypto.randomUUID();
    const categoryRef = "BCA-REF-REPLAY-CATEGORY";
    const categoryCreatedAt = "1998-02-01T00:00:00.000Z";
    await insertReplayRaw({
      id: categoryRawId,
      source: "replay:category",
      externalId: "category:1",
      rawEmail: bcaEmail({ reference: categoryRef }),
      status: "parsed",
      parserVersion: "bca-html-v2",
      processedAt: categoryCreatedAt,
      createdAt: categoryCreatedAt,
    });
    await insertReplayExpense({
      rawEventId: categoryRawId,
      amount: 100_000,
      externalRef: categoryRef,
      categoryId: replayCategoryId,
      createdAt: categoryCreatedAt,
    });

    const convertRawId = crypto.randomUUID();
    const convertRef = "BCA-REF-REPLAY-CONVERT";
    const convertCreatedAt = "1998-03-01T00:00:00.000Z";
    await insertReplayRaw({
      id: convertRawId,
      source: "replay:convert",
      externalId: "convert:1",
      rawEmail: bcaEmail({
        reference: convertRef,
        merchant: "Gopay",
        amount: "IDR 101,000.00",
        transferType: "Transfer to BCA Virtual Account",
        payAmount: "IDR 100,000.00",
        adminFee: "IDR 1,000.00",
      }),
      status: "parsed",
      parserVersion: "bca-html-v2",
      processedAt: convertCreatedAt,
      createdAt: convertCreatedAt,
    });
    await insertReplayExpense({
      rawEventId: convertRawId,
      amount: 101_000,
      externalRef: convertRef,
      categoryId: replayCategoryId,
      createdAt: convertCreatedAt,
    });

    await fetchService.fetchAll(env);

    const mutationAfter = await getReplayTransactions(mutationRawId);
    expectEqual(mutationAfter.length, 3, "mutation replay row count");
    const preservedPrincipalAfter = mutationAfter.find(
      (row) => row.external_ref === mutationRef,
    );
    const preservedDeletedAfter = mutationAfter.find(
      (row) => row.external_ref === `${mutationRef}:deleted`,
    );
    assert(preservedPrincipalAfter, "mutation principal disappeared");
    assert(preservedDeletedAfter, "mutation deleted row disappeared");
    expectJsonEqual(
      preservedPrincipalAfter,
      preservedPrincipalBefore,
      "replay changed the locally edited row",
    );
    expectJsonEqual(
      preservedDeletedAfter,
      preservedDeletedBefore,
      "replay changed the soft-deleted row",
    );
    expectEqual(
      preservedPrincipalAfter.local_modified_at,
      mutatedRowAt,
      "replay rewrote the edited row marker",
    );
    expectEqual(
      preservedDeletedAfter.local_modified_at,
      deletedRowAt,
      "replay rewrote the deleted row marker",
    );
    const reconciledFee = mutationAfter.find(
      (row) => row.external_ref === `${mutationRef}:admin-fee`,
    );
    assert(reconciledFee, "unmarked admin-fee sibling disappeared");
    expectEqual(reconciledFee.amount, 1_000, "admin-fee sibling did not reconcile");
    expectEqual(reconciledFee.kind, "expense", "admin-fee sibling kind");
    expectEqual(
      reconciledFee.local_modified_at,
      null,
      "admin-fee sibling gained a local marker",
    );
    expectEqual(
      await queryOne<CountRow>(
        env.DB,
        "SELECT COUNT(*) AS count FROM transactions WHERE raw_event_id = ? AND external_ref = ?",
        mutationRawId,
        `${mutationRef}:orphan`,
      ).then((row) => row?.count),
      0,
      "unmarked orphan sibling was not hard-deleted",
    );
    const mutationRawAfter = await getReplayRaw(mutationRawId);
    assert(mutationRawAfter, "mutation raw event missing");
    expectEqual(mutationRawAfter.status, "parsed", "mutation raw status");
    expectEqual(
      mutationRawAfter.parser_version,
      "bca-html-v3",
      "mutation parser version",
    );
    expectEqual(mutationRawAfter.error_reason, null, "mutation raw error reason");
    assert(mutationRawAfter.processed_at, "mutation raw processedAt missing");

    const categoryRows = await getReplayTransactions(categoryRawId);
    expectEqual(categoryRows.length, 1, "category replay row count");
    const categoryRow = categoryRows[0];
    assert(categoryRow, "category replay row missing");
    expectEqual(categoryRow.amount, 125_000, "category replay amount");
    expectEqual(
      categoryRow.category_id,
      replayCategoryId,
      "unmarked income/expense replay cleared the user category",
    );
    expectEqual(
      categoryRow.local_modified_at,
      null,
      "unmarked income/expense replay set a local marker",
    );
    const categoryRawAfter = await getReplayRaw(categoryRawId);
    assert(categoryRawAfter, "category raw event missing");
    expectEqual(categoryRawAfter.status, "parsed", "category raw status");
    expectEqual(
      categoryRawAfter.parser_version,
      "bca-html-v3",
      "category parser version",
    );

    const convertRows = await getReplayTransactions(convertRawId);
    expectEqual(convertRows.length, 2, "transfer conversion row count");
    const convertedPrincipal = convertRows.find(
      (row) => row.external_ref === convertRef,
    );
    const convertedFee = convertRows.find(
      (row) => row.external_ref === `${convertRef}:admin-fee`,
    );
    assert(convertedPrincipal, "converted principal missing");
    assert(convertedFee, "converted admin fee missing");
    expectEqual(convertedPrincipal.kind, "transfer", "converted principal kind");
    expectEqual(convertedPrincipal.amount, 100_000, "converted principal amount");
    expectEqual(
      convertedPrincipal.category_id,
      null,
      "parser-driven transfer conversion kept the category",
    );
    expectEqual(
      convertedPrincipal.local_modified_at,
      null,
      "converted principal gained a local marker",
    );
    expectEqual(convertedFee.kind, "expense", "converted fee kind");
    expectEqual(convertedFee.amount, 1_000, "converted fee amount");
    expectEqual(
      convertedFee.local_modified_at,
      null,
      "new ref inserted with a local marker",
    );
    const convertRawAfter = await getReplayRaw(convertRawId);
    assert(convertRawAfter, "conversion raw event missing");
    expectEqual(convertRawAfter.status, "parsed", "conversion raw status");
    expectEqual(
      convertRawAfter.parser_version,
      "bca-html-v3",
      "conversion parser version",
    );

    stage = "global replay mutation race";
    const transactionsService = new TransactionsService(createDatabase);
    let batchGate: BatchGate | null = null;
    const createGatedDb: typeof createDatabase = (d1) => {
      const db = createDatabase(d1);
      const gatedBatch = async <
        U extends BatchItem<"sqlite">,
        T extends Readonly<[U, ...U[]]>,
      >(
        items: T,
      ): Promise<BatchResponse<T>> => {
        const gate = batchGate;
        if (gate !== null) {
          batchGate = null;
          gate.reached.resolve();
          await gate.release.promise;
        }
        return await db.batch(items);
      };
      return new Proxy(db, {
        get(target, property, receiver) {
          if (property === "batch") {
            return gatedBatch;
          }
          return Reflect.get(target, property, receiver);
        },
      });
    };
    const gatedFetchService = new GmailService(
      createGatedDb,
      fakeImap,
      new GmailFetchLockService(createDatabase),
      new EmailParserRegistry([new BcaEmailParser()]),
    );

    const raceEditCreatedAt = "1999-01-01T00:00:00.000Z";
    const raceEditRawId = crypto.randomUUID();
    const raceEditRef = "BCA-REF-RACE-EDIT";
    await insertReplayRaw({
      id: raceEditRawId,
      source: "replay:race-edit",
      externalId: "race-edit:1",
      rawEmail: bcaEmail({ reference: raceEditRef }),
      status: "parsed",
      parserVersion: "bca-html-v2",
      processedAt: raceEditCreatedAt,
      createdAt: raceEditCreatedAt,
    });
    const raceEditRowId = await insertReplayExpense({
      rawEventId: raceEditRawId,
      amount: 100_000,
      externalRef: raceEditRef,
      createdAt: raceEditCreatedAt,
    });
    const raceEditGate: BatchGate = {
      reached: Promise.withResolvers<void>(),
      release: Promise.withResolvers<void>(),
    };
    batchGate = raceEditGate;
    const raceEditFetch = gatedFetchService.fetchAll(env);
    await Promise.race([
      raceEditGate.reached.promise,
      raceEditFetch.then(() => {
        throw new Error("race edit replay finished before its write batch");
      }),
    ]);
    await transactionsService.update(env, userA.id, raceEditRowId, {
      amount: 130_000,
    });
    raceEditGate.release.resolve();
    const raceEditSummary = await raceEditFetch;
    expectEqual(raceEditSummary.lockSkipped, false, "race edit fetch lock");
    const raceEditRows = await getReplayTransactions(raceEditRawId);
    expectEqual(raceEditRows.length, 1, "race edit row count");
    const raceEditRow = raceEditRows[0];
    assert(raceEditRow, "race edit row missing");
    expectEqual(raceEditRow.amount, 130_000, "replay overwrote the raced edit");
    assert(raceEditRow.local_modified_at, "raced edit lost its local marker");
    expectEqual(
      raceEditRow.updated_at,
      raceEditRow.local_modified_at,
      "raced edit marker timestamp mismatch",
    );
    const raceEditRaw = await getReplayRaw(raceEditRawId);
    assert(raceEditRaw, "race edit raw event missing");
    expectEqual(raceEditRaw.status, "parsed", "race edit raw status");
    expectEqual(
      raceEditRaw.parser_version,
      "bca-html-v3",
      "race edit parser version",
    );
    assert(raceEditRaw.processed_at, "race edit raw processedAt missing");

    const raceDeleteCreatedAt = "1999-01-02T00:00:00.000Z";
    const raceDeleteRawId = crypto.randomUUID();
    const raceDeleteNewRef = "BCA-REF-RACE-NEW";
    const raceDeleteStaleRef = "BCA-REF-RACE-STALE";
    await insertReplayRaw({
      id: raceDeleteRawId,
      source: "replay:race-delete",
      externalId: "race-delete:1",
      rawEmail: bcaEmail({ reference: raceDeleteNewRef }),
      status: "parsed",
      parserVersion: "bca-html-v2",
      processedAt: raceDeleteCreatedAt,
      createdAt: raceDeleteCreatedAt,
    });
    const raceStaleRowId = await insertReplayExpense({
      rawEventId: raceDeleteRawId,
      amount: 111_000,
      externalRef: raceDeleteStaleRef,
      merchant: "Stale Sibling",
      createdAt: raceDeleteCreatedAt,
    });
    const raceDeleteGate: BatchGate = {
      reached: Promise.withResolvers<void>(),
      release: Promise.withResolvers<void>(),
    };
    batchGate = raceDeleteGate;
    const raceDeleteFetch = gatedFetchService.fetchAll(env);
    await Promise.race([
      raceDeleteGate.reached.promise,
      raceDeleteFetch.then(() => {
        throw new Error("race delete replay finished before its write batch");
      }),
    ]);
    await transactionsService.remove(env, userA.id, raceStaleRowId);
    raceDeleteGate.release.resolve();
    const raceDeleteSummary = await raceDeleteFetch;
    expectEqual(raceDeleteSummary.lockSkipped, false, "race delete fetch lock");
    const raceDeleteRows = await getReplayTransactions(raceDeleteRawId);
    expectEqual(raceDeleteRows.length, 2, "race delete row count");
    const racedStaleRow = raceDeleteRows.find(
      (row) => row.external_ref === raceDeleteStaleRef,
    );
    const racedNewRow = raceDeleteRows.find(
      (row) => row.external_ref === raceDeleteNewRef,
    );
    assert(
      racedStaleRow,
      "guarded stale-ref delete removed the raced soft-deleted row",
    );
    assert(racedNewRow, "race delete replay did not insert the new ref");
    expectEqual(racedStaleRow.amount, 111_000, "raced stale row amount");
    expectEqual(racedStaleRow.merchant, "Stale Sibling", "raced stale row merchant");
    assert(racedStaleRow.deleted_at, "raced soft delete was lost");
    assert(racedStaleRow.local_modified_at, "raced delete lost its local marker");
    expectEqual(
      racedStaleRow.updated_at,
      racedStaleRow.local_modified_at,
      "raced delete marker timestamp mismatch",
    );
    expectEqual(racedNewRow.amount, 125_000, "raced new ref amount");
    expectEqual(
      racedNewRow.local_modified_at,
      null,
      "raced new ref gained a local marker",
    );
    expectEqual(racedNewRow.deleted_at, null, "raced new ref is deleted");
    const raceDeleteRaw = await getReplayRaw(raceDeleteRawId);
    assert(raceDeleteRaw, "race delete raw event missing");
    expectEqual(raceDeleteRaw.status, "parsed", "race delete raw status");
    expectEqual(
      raceDeleteRaw.parser_version,
      "bca-html-v3",
      "race delete parser version",
    );
    assert(raceDeleteRaw.processed_at, "race delete raw processedAt missing");

    stage = "account import counts";
    const insertFailedRaw = async (options: {
      userId: string;
      source: string;
      externalId: string;
      createdAt: string;
    }): Promise<string> => {
      const id = crypto.randomUUID();
      await execute(
        env.DB,
        "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, raw_email_purged_at, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?, 'failed', 'bca-html', NULL, ?, NULL, ?)",
        id,
        options.userId,
        options.source,
        options.externalId,
        options.createdAt,
        options.createdAt,
        "Synthetic parse failure",
        options.createdAt,
      );
      return id;
    };
    const insertCountExpense = async (options: {
      userId: string;
      rawEventId: string;
      externalRef: string;
      amount: number;
      deletedAt?: string | null;
    }): Promise<string> =>
      insertReplayExpense({
        userId: options.userId,
        rawEventId: options.rawEventId,
        externalRef: options.externalRef,
        amount: options.amount,
        createdAt: "2026-03-01T00:00:00.000Z",
        deletedAt: options.deletedAt ?? null,
      });

    const countUser = {
      id: crypto.randomUUID(),
      googleSub: "gmail-integration-user-counts",
      email: "gmail-user-counts@example.test",
    };
    const countUserToken = "gmail-integration-token-counts";
    await execute(
      env.DB,
      "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      countUser.id,
      countUser.googleSub,
      countUser.email,
      nowAt,
      nowAt,
    );
    await execute(
      env.DB,
      "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
      await sha256Hex(countUserToken),
      countUser.id,
      isoFromEpoch(now + 3_600_000),
      nowAt,
    );

    const zeroAccountList = await request<GmailAccountListData>(
      "GET",
      "/gmail/accounts",
      countUserToken,
    );
    expectEqual(zeroAccountList.response.status, 200, "zero account list status");
    expectJsonEqual(
      zeroAccountList.body.data?.accounts,
      [],
      "zero account list body",
    );

    const freshSource = "gmail:fresh-count@example.test";
    const freshRawId = crypto.randomUUID();
    await insertReplayRaw({
      id: freshRawId,
      userId: countUser.id,
      source: freshSource,
      externalId: "fresh-count:parsed",
      rawEmail: bcaEmail({ reference: "COUNT-FRESH-1" }),
      status: "parsed",
      parserVersion: "bca-html-v3",
      processedAt: "2026-03-01T00:00:00.000Z",
      createdAt: "2026-03-01T00:00:00.000Z",
    });
    await insertCountExpense({
      userId: countUser.id,
      rawEventId: freshRawId,
      externalRef: "COUNT-FRESH-1",
      amount: 21_000,
    });
    await insertCountExpense({
      userId: countUser.id,
      rawEventId: freshRawId,
      externalRef: "COUNT-FRESH-2",
      amount: 22_000,
      deletedAt: "2026-03-02T00:00:00.000Z",
    });
    await insertFailedRaw({
      userId: countUser.id,
      source: freshSource,
      externalId: "fresh-count:failed",
      createdAt: "2026-03-03T00:00:00.000Z",
    });
    await insertFailedRaw({
      userId: countUser.id,
      source: freshSource,
      externalId: "fresh-count:failed-two",
      createdAt: "2026-03-03T01:00:00.000Z",
    });
    const bcaRawId = crypto.randomUUID();
    await insertReplayRaw({
      id: bcaRawId,
      userId: countUser.id,
      source: "bca",
      externalId: "fresh-count:bca",
      rawEmail: bcaEmail({ reference: "COUNT-FRESH-BCA" }),
      status: "parsed",
      parserVersion: "bca-html-v3",
      processedAt: "2026-03-01T00:00:00.000Z",
      createdAt: "2026-03-01T00:00:00.000Z",
    });
    await insertCountExpense({
      userId: countUser.id,
      rawEventId: bcaRawId,
      externalRef: "COUNT-FRESH-BCA",
      amount: 23_000,
    });

    const connectedCounts = await connectAccount(
      countUserToken,
      "Fresh-Count@Example.Test",
      "synthetic-counts-password",
    );
    assertAccount(
      connectedCounts,
      "fresh-count@example.test",
      "connected counts account",
      1,
      2,
    );

    const reconnectCounts = await request<GmailAccountData>(
      "POST",
      `/gmail/accounts/${connectedCounts.id}/reconnect`,
      countUserToken,
      {
        email: "Fresh-Count-Two@Example.Test",
        appPassword: "synthetic-counts-password-2",
      },
    );
    expectEqual(reconnectCounts.response.status, 200, "counts reconnect status");
    assert(reconnectCounts.body.data?.account, "counts reconnect missing account");
    assertAccount(
      reconnectCounts.body.data.account,
      "fresh-count-two@example.test",
      "reconnected counts account",
      0,
      0,
    );

    const secondSource = "gmail:fresh-count-two@example.test";
    const secondRawId = crypto.randomUUID();
    await insertReplayRaw({
      id: secondRawId,
      userId: countUser.id,
      source: secondSource,
      externalId: "fresh-count-two:parsed",
      rawEmail: bcaEmail({ reference: "COUNT-TWO-1" }),
      status: "parsed",
      parserVersion: "bca-html-v3",
      processedAt: "2026-03-04T00:00:00.000Z",
      createdAt: "2026-03-04T00:00:00.000Z",
    });
    await insertCountExpense({
      userId: countUser.id,
      rawEventId: secondRawId,
      externalRef: "COUNT-TWO-1",
      amount: 31_000,
    });
    await insertCountExpense({
      userId: countUser.id,
      rawEventId: secondRawId,
      externalRef: "COUNT-TWO-2",
      amount: 32_000,
      deletedAt: "2026-03-05T00:00:00.000Z",
    });
    await insertFailedRaw({
      userId: countUser.id,
      source: secondSource,
      externalId: "fresh-count-two:failed",
      createdAt: "2026-03-05T00:00:00.000Z",
    });

    const countedGet = await request<GmailAccountData>(
      "GET",
      `/gmail/accounts/${connectedCounts.id}`,
      countUserToken,
    );
    expectEqual(countedGet.response.status, 200, "counts get status");
    assert(countedGet.body.data?.account, "counts get missing account");
    assertAccount(
      countedGet.body.data.account,
      "fresh-count-two@example.test",
      "fetched counts account",
      1,
      1,
    );
    const countedList = await request<GmailAccountListData>(
      "GET",
      "/gmail/accounts",
      countUserToken,
    );
    expectEqual(countedList.response.status, 200, "counts list status");
    expectEqual(countedList.body.data?.accounts.length, 1, "counts list size");
    const countedListAccount = countedList.body.data?.accounts[0];
    assert(countedListAccount, "counts list missing account");
    assertAccount(
      countedListAccount,
      "fresh-count-two@example.test",
      "listed counts account",
      1,
      1,
    );

    const isolationSource = "gmail:user-b@example.test";
    const isolationRawId = crypto.randomUUID();
    await insertReplayRaw({
      id: isolationRawId,
      userId: userB.id,
      source: isolationSource,
      externalId: "isolation:user-b:parsed",
      rawEmail: bcaEmail({ reference: "COUNT-B-ACTIVE" }),
      status: "parsed",
      parserVersion: "bca-html-v3",
      processedAt: "2026-03-06T00:00:00.000Z",
      createdAt: "2026-03-06T00:00:00.000Z",
    });
    await insertCountExpense({
      userId: userB.id,
      rawEventId: isolationRawId,
      externalRef: "COUNT-B-ACTIVE",
      amount: 41_000,
    });
    await insertCountExpense({
      userId: userB.id,
      rawEventId: isolationRawId,
      externalRef: "COUNT-B-DELETED",
      amount: 42_000,
      deletedAt: "2026-03-07T00:00:00.000Z",
    });
    await insertFailedRaw({
      userId: userB.id,
      source: isolationSource,
      externalId: "isolation:user-b:failed",
      createdAt: "2026-03-07T00:00:00.000Z",
    });

    const foreignRawId = crypto.randomUUID();
    await insertReplayRaw({
      id: foreignRawId,
      userId: userA.id,
      source: isolationSource,
      externalId: "isolation:user-a:parsed",
      rawEmail: bcaEmail({ reference: "COUNT-A-FOREIGN" }),
      status: "parsed",
      parserVersion: "bca-html-v3",
      processedAt: "2026-03-08T00:00:00.000Z",
      createdAt: "2026-03-08T00:00:00.000Z",
    });
    await insertCountExpense({
      userId: userA.id,
      rawEventId: foreignRawId,
      externalRef: "COUNT-A-FOREIGN",
      amount: 51_000,
    });
    await insertFailedRaw({
      userId: userA.id,
      source: isolationSource,
      externalId: "isolation:user-a:failed",
      createdAt: "2026-03-08T00:00:00.000Z",
    });

    const uppercaseRawId = crypto.randomUUID();
    await insertReplayRaw({
      id: uppercaseRawId,
      userId: userB.id,
      source: "gmail:USER-B@Example.Test",
      externalId: "isolation:uppercase:parsed",
      rawEmail: bcaEmail({ reference: "COUNT-B-UPPER" }),
      status: "parsed",
      parserVersion: "bca-html-v3",
      processedAt: "2026-03-09T00:00:00.000Z",
      createdAt: "2026-03-09T00:00:00.000Z",
    });
    await insertCountExpense({
      userId: userB.id,
      rawEventId: uppercaseRawId,
      externalRef: "COUNT-B-UPPER",
      amount: 52_000,
    });

    const nonGmailRawId = crypto.randomUUID();
    await insertReplayRaw({
      id: nonGmailRawId,
      userId: userB.id,
      source: "bca",
      externalId: "isolation:bca:parsed",
      rawEmail: bcaEmail({ reference: "COUNT-B-BCA" }),
      status: "parsed",
      parserVersion: "bca-html-v3",
      processedAt: "2026-03-10T00:00:00.000Z",
      createdAt: "2026-03-10T00:00:00.000Z",
    });
    await insertCountExpense({
      userId: userB.id,
      rawEventId: nonGmailRawId,
      externalRef: "COUNT-B-BCA",
      amount: 53_000,
    });

    const userBListCounts = await request<GmailAccountListData>(
      "GET",
      "/gmail/accounts",
      tokenB,
    );
    expectEqual(userBListCounts.response.status, 200, "isolation list status");
    expectEqual(userBListCounts.body.data?.accounts.length, 1, "isolation list size");
    const userBListAccount = userBListCounts.body.data?.accounts[0];
    assert(userBListAccount, "isolation list missing account");
    assertAccount(
      userBListAccount,
      "user-b@example.test",
      "isolated user B account",
      1,
      1,
    );

    const userAListBefore = await request<GmailAccountListData>(
      "GET",
      "/gmail/accounts",
      tokenA,
    );
    expectEqual(userAListBefore.response.status, 200, "old address list status");
    const currentBefore = userAListBefore.body.data?.accounts.find(
      (account) => account.gmailAddress === "fetch-a@example.test",
    );
    assert(currentBefore, "old address list missing current account");
    const oldAddressRawId = crypto.randomUUID();
    await insertReplayRaw({
      id: oldAddressRawId,
      userId: userA.id,
      source: "gmail:primary@example.test",
      externalId: "old-address:parsed",
      rawEmail: bcaEmail({ reference: "COUNT-OLD-ADDRESS" }),
      status: "parsed",
      parserVersion: "bca-html-v3",
      processedAt: "2026-03-11T00:00:00.000Z",
      createdAt: "2026-03-11T00:00:00.000Z",
    });
    await insertCountExpense({
      userId: userA.id,
      rawEventId: oldAddressRawId,
      externalRef: "COUNT-OLD-ADDRESS",
      amount: 61_000,
    });
    await insertFailedRaw({
      userId: userA.id,
      source: "gmail:primary@example.test",
      externalId: "old-address:failed",
      createdAt: "2026-03-11T00:00:00.000Z",
    });
    const userAListAfter = await request<GmailAccountListData>(
      "GET",
      "/gmail/accounts",
      tokenA,
    );
    expectEqual(userAListAfter.response.status, 200, "old address list after status");
    const currentAfter = userAListAfter.body.data?.accounts.find(
      (account) => account.gmailAddress === "fetch-a@example.test",
    );
    assert(currentAfter, "old address list missing current account after");
    expectEqual(
      currentAfter.activeImportedTransactionCount,
      currentBefore.activeImportedTransactionCount,
      "old address transactions were inherited",
    );
    expectEqual(
      currentAfter.failedMessageCount,
      currentBefore.failedMessageCount,
      "old address failures were inherited",
    );

    stage = "response redaction";
    const storedCiphertexts = await queryAll<{ app_password_enc: string | null }>(
      env.DB,
      "SELECT app_password_enc FROM gmail_credentials WHERE app_password_enc IS NOT NULL",
    );
    const rawCiphertexts = await queryAll<{ raw_email: string | null }>(
      env.DB,
      "SELECT raw_email FROM raw_events WHERE raw_email IS NOT NULL",
    );
    const forbidden = [
      PRIMARY_PASSWORD,
      ROTATED_PASSWORD,
      FINAL_PASSWORD,
      USER_B_PASSWORD,
      FETCH_PASSWORD_A,
      FETCH_PASSWORD_MIXED,
      FETCH_PASSWORD_DEDUPE,
      FETCH_PASSWORD_FAIL,
      FETCH_PASSWORD_OK,
      FETCH_PASSWORD_CORRUPT,
      "legacy-refresh-token-cipher",
      ...storedCiphertexts.flatMap((row) =>
        row.app_password_enc ? [row.app_password_enc] : [],
      ),
      ...rawCiphertexts.flatMap((row) =>
        row.raw_email ? [row.raw_email] : [],
      ),
    ];
    for (const text of responseTexts) {
      for (const secret of forbidden) {
        assert(
          !text.includes(secret),
          `response leaked a credential or ciphertext: ${secret.slice(0, 12)}`,
        );
      }
    }

    console.log("gmail accounts integration passed");
  } finally {
    await proxy.dispose();
  }
}

main().catch((error: unknown) => {
  console.error(`gmail accounts integration failed during ${stage}`);
  console.error(error);
  process.exit(1);
});
