import { readFileSync } from "node:fs";
import { mock } from "bun:test";
import { getPlatformProxy } from "wrangler";
import { createGmailService } from "../src/app.module";
import type { EmailParserPlugin } from "../src/modules/gmail/parsers/email-parser-plugin";
import type { AppEnv } from "../src/types/app-env.types";
import { unusedImapClient } from "./imap-client.stub";

const PRE_0017_MIGRATIONS = [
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
  "database/migrations/0016_mute_celestials.sql",
] as const;

const MIGRATION_0017 = "database/migrations/0017_old_sentinels.sql";
const LATEST_MIGRATIONS = [
  ...PRE_0017_MIGRATIONS,
  MIGRATION_0017,
] as const;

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

async function applyMigration(db: D1Database, path: string): Promise<void> {
  const sql = readFileSync(path, "utf8");
  for (const part of sql.split("--> statement-breakpoint")) {
    const statement = part.trim();
    if (statement) {
      await db.prepare(statement).run();
    }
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

function createProxy() {
  return getPlatformProxy<AppEnv["Bindings"]>({
    configPath: "test/wrangler.jsonc",
    persist: false,
    remoteBindings: false,
    envFiles: ["empty.env"],
  });
}

async function applyLatestMigrations(db: D1Database): Promise<void> {
  for (const path of LATEST_MIGRATIONS) {
    await applyMigration(db, path);
  }
}

async function seedUser(
  db: D1Database,
  userId: string,
  now: string,
): Promise<void> {
  await execute(
    db,
    "INSERT INTO users (id, google_sub, email, timezone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    userId,
    `${userId}-google-sub`,
    `${userId}@example.test`,
    "Asia/Jakarta",
    now,
    now,
  );
}

type RawEventFixture = {
  id: string;
  userId: string;
  externalId: string;
  createdAt: string;
  rawEmail: string | null;
  status: "received" | "parsed" | "failed";
  parserId: string;
  parserVersion: string | null;
  errorReason: string | null;
  processedAt: string | null;
  rawEmailPurgedAt?: string | null;
  source?: string;
  receivedAt?: string;
};

async function insertRawEvent(
  db: D1Database,
  fixture: RawEventFixture,
): Promise<void> {
  await execute(
    db,
    "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, raw_email_purged_at, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    fixture.id,
    fixture.userId,
    fixture.source ?? "gmail:retention@example.test",
    fixture.externalId,
    fixture.receivedAt ?? fixture.createdAt,
    fixture.rawEmail,
    fixture.rawEmailPurgedAt ?? null,
    fixture.status,
    fixture.parserId,
    fixture.parserVersion,
    fixture.errorReason,
    fixture.processedAt,
    fixture.createdAt,
  );
}

async function runUpgradeTest(): Promise<void> {
  const proxy = await createProxy();
  const db = proxy.env.DB;
  const now = "2026-03-01T00:00:00.000Z";
  const userId = "retention-upgrade-user";
  const parsedRawId = "retention-upgrade-parsed";
  const failedRawId = "retention-upgrade-failed";
  const transactionId = "retention-upgrade-transaction";

  try {
    for (const path of PRE_0017_MIGRATIONS) {
      await applyMigration(db, path);
    }

    await execute(
      db,
      "INSERT INTO users (id, google_sub, email, timezone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      userId,
      "retention-upgrade-google-sub",
      "retention-upgrade@example.test",
      "Asia/Jakarta",
      now,
      now,
    );
    await execute(
      db,
      "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      parsedRawId,
      userId,
      "gmail:retention-upgrade@example.test",
      "77:101",
      now,
      "parsed-ciphertext",
      "parsed",
      "bca",
      "bca-html-v3",
      null,
      now,
      now,
    );
    await execute(
      db,
      "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      failedRawId,
      userId,
      "gmail:retention-upgrade@example.test",
      "77:102",
      now,
      null,
      "failed",
      "bca",
      null,
      "legacy_oauth_email_discarded",
      null,
      now,
    );
    await execute(
      db,
      "INSERT INTO transactions (id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, parser_id, external_ref, scheduled_for, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      transactionId,
      userId,
      null,
      parsedRawId,
      null,
      "expense",
      1000,
      "IDR",
      "Synthetic Merchant",
      now,
      "gmail",
      "bca",
      "UPGRADE-REF",
      null,
      now,
      now,
      null,
    );

    await applyMigration(db, MIGRATION_0017);

    const foreignKeyViolations = await queryAll<Record<string, unknown>>(
      db,
      "PRAGMA foreign_key_check",
    );
    expectEqual(
      foreignKeyViolations.length,
      0,
      "0017 foreign key check empty",
    );

    const rawRows = await queryAll<{
      id: string;
      external_id: string;
      raw_email: string | null;
      raw_email_purged_at: string | null;
      status: string;
    }>(
      db,
      "SELECT id, external_id, raw_email, raw_email_purged_at, status FROM raw_events ORDER BY id",
    );
    expectEqual(rawRows.length, 2, "0017 preserves raw row count");
    const parsedRaw = rawRows.find((row) => row.id === parsedRawId);
    const failedRaw = rawRows.find((row) => row.id === failedRawId);
    expectEqual(parsedRaw?.external_id, "77:101", "Parsed external ID");
    expectEqual(parsedRaw?.raw_email, "parsed-ciphertext", "Parsed ciphertext");
    expectEqual(
      parsedRaw?.raw_email_purged_at,
      null,
      "Parsed purge timestamp starts null",
    );
    expectEqual(parsedRaw?.status, "parsed", "Parsed status preserved");
    expectEqual(failedRaw?.raw_email, null, "Legacy failed content stays null");
    expectEqual(
      failedRaw?.raw_email_purged_at,
      null,
      "Legacy failed purge timestamp starts null",
    );
    expectEqual(failedRaw?.status, "failed", "Failed status preserved");

    const transaction = await queryOne<{
      id: string;
      raw_event_id: string;
      external_ref: string;
      origin: string;
      parser_id: string;
    }>(
      db,
      "SELECT id, raw_event_id, external_ref, origin, parser_id FROM transactions WHERE id = ?",
      transactionId,
    );
    expectEqual(transaction?.raw_event_id, parsedRawId, "Transaction raw link");
    expectEqual(transaction?.external_ref, "UPGRADE-REF", "Transaction reference");
    expectEqual(transaction?.origin, "gmail", "Transaction origin preserved");
    expectEqual(transaction?.parser_id, "bca", "Transaction parser preserved");

    const partialIndex = await queryOne<{ sql: string }>(
      db,
      "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'raw_events_raw_email_created_idx'",
    );
    assert(partialIndex, "Retention partial index missing");
    assert(
      partialIndex.sql.includes("created_at") &&
        partialIndex.sql.includes('WHERE "raw_events"."raw_email" is not null'),
      "Retention index is not the required partial index",
    );

    const transactionForeignKeys = await queryAll<{
      table: string;
      from: string;
      to: string;
      on_delete: string;
    }>(
      db,
      "SELECT \"table\", \"from\", \"to\", on_delete FROM pragma_foreign_key_list('transactions')",
    );
    const rawEventForeignKey = transactionForeignKeys.find(
      (row) => row.table === "raw_events" && row.from === "raw_event_id",
    );
    expectEqual(rawEventForeignKey?.to, "id", "Raw-event foreign key target");
    expectEqual(
      rawEventForeignKey?.on_delete,
      "RESTRICT",
      "Raw-event foreign key delete rule",
    );

    let parsedNullRejected = false;
    try {
      await execute(
        db,
        "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, raw_email_purged_at, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        "retention-invalid-parsed",
        userId,
        "gmail:retention-upgrade@example.test",
        "77:103",
        now,
        null,
        null,
        "parsed",
        "bca",
        "bca-html-v3",
        null,
        now,
        now,
      );
    } catch {
      parsedNullRejected = true;
    }
    assert(
      parsedNullRejected,
      "Parsed null content without purge timestamp was accepted",
    );

    let contentWithPurgeRejected = false;
    try {
      await execute(
        db,
        "UPDATE raw_events SET raw_email_purged_at = ? WHERE id = ?",
        now,
        parsedRawId,
      );
    } catch {
      contentWithPurgeRejected = true;
    }
    assert(
      contentWithPurgeRejected,
      "Non-null content with purge timestamp was accepted",
    );

    const unchangedParsed = await queryOne<{
      raw_email: string | null;
      raw_email_purged_at: string | null;
    }>(
      db,
      "SELECT raw_email, raw_email_purged_at FROM raw_events WHERE id = ?",
      parsedRawId,
    );
    expectEqual(
      unchangedParsed?.raw_email,
      "parsed-ciphertext",
      "Rejected update preserved ciphertext",
    );
    expectEqual(
      unchangedParsed?.raw_email_purged_at,
      null,
      "Rejected update preserved null purge timestamp",
    );
  } finally {
    await proxy.dispose();
  }
}

async function runRetentionTest(): Promise<void> {
  const proxy = await createProxy();
  const db = proxy.env.DB;
  const fixedNow = Date.parse("2026-03-31T00:00:00.000Z");
  const fixedNowIso = "2026-03-31T00:00:00.000Z";
  const cutoff = "2026-03-01T00:00:00.000Z";
  const userId = "retention-direct-user";
  const oldIds = ["retention-old-parsed", "retention-old-failed", "retention-old-received"];
  const retainedIds = ["retention-boundary", "retention-recent"];
  const transactionId = "retention-direct-transaction";

  try {
    await applyLatestMigrations(db);
    await seedUser(db, userId, fixedNowIso);
    const fixtures: RawEventFixture[] = [
      {
        id: oldIds[0],
        userId,
        externalId: "90:1",
        createdAt: "2026-02-28T23:59:59.999Z",
        rawEmail: "old-parsed-ciphertext",
        status: "parsed",
        parserId: "bca",
        parserVersion: "bca-html-v3",
        errorReason: null,
        processedAt: "2026-02-28T23:59:59.999Z",
      },
      {
        id: oldIds[1],
        userId,
        externalId: "90:2",
        createdAt: "2026-02-01T00:00:00.000Z",
        rawEmail: "old-failed-ciphertext",
        status: "failed",
        parserId: "bca",
        parserVersion: "bca-html-v3",
        errorReason: "bca_email_parse_failed",
        processedAt: null,
      },
      {
        id: oldIds[2],
        userId,
        externalId: "90:3",
        createdAt: "2026-02-01T00:00:00.000Z",
        rawEmail: "old-received-ciphertext",
        status: "received",
        parserId: "bca",
        parserVersion: null,
        errorReason: null,
        processedAt: null,
      },
      {
        id: retainedIds[0],
        userId,
        externalId: "90:4",
        createdAt: cutoff,
        rawEmail: "boundary-ciphertext",
        status: "parsed",
        parserId: "bca",
        parserVersion: "bca-html-v3",
        errorReason: null,
        processedAt: cutoff,
      },
      {
        id: retainedIds[1],
        userId,
        externalId: "90:5",
        createdAt: "2026-03-15T00:00:00.000Z",
        rawEmail: "recent-ciphertext",
        status: "failed",
        parserId: "bca",
        parserVersion: "bca-html-v3",
        errorReason: "bca_email_parse_failed",
        processedAt: null,
      },
    ];
    for (const fixture of fixtures) {
      await insertRawEvent(db, fixture);
    }
    await execute(
      db,
      "INSERT INTO transactions (id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, parser_id, external_ref, scheduled_for, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      transactionId,
      userId,
      null,
      oldIds[0],
      null,
      "expense",
      1000,
      "IDR",
      "Synthetic Merchant",
      fixtures[0].createdAt,
      "gmail",
      "bca",
      "RETENTION-REF",
      null,
      fixedNowIso,
      fixedNowIso,
      null,
    );

    const beforeRows = await queryAll<Record<string, unknown>>(
      db,
      "SELECT * FROM raw_events ORDER BY id",
    );
    const beforeTransaction = await queryOne<Record<string, unknown>>(
      db,
      "SELECT * FROM transactions WHERE id = ?",
      transactionId,
    );
    const service = createGmailService({ imapClient: unusedImapClient });
    await service.purgeExpiredRawEmails(proxy.env, fixedNow);

    const afterRows = await queryAll<Record<string, unknown>>(
      db,
      "SELECT * FROM raw_events ORDER BY id",
    );
    const afterTransaction = await queryOne<Record<string, unknown>>(
      db,
      "SELECT * FROM transactions WHERE id = ?",
      transactionId,
    );
    const beforeById = new Map(beforeRows.map((row) => [row.id, row]));
    const withoutContent = (row: Record<string, unknown>) => {
      const copy = { ...row };
      delete copy.raw_email;
      delete copy.raw_email_purged_at;
      return copy;
    };

    for (const row of afterRows) {
      const before = beforeById.get(row.id);
      assert(before, `Missing before row ${String(row.id)}`);
      expectJsonEqual(
        withoutContent(row),
        withoutContent(before),
        `Non-content columns changed for ${String(row.id)}`,
      );
      if (oldIds.includes(String(row.id))) {
        expectEqual(row.raw_email, null, `Old content purged for ${String(row.id)}`);
        expectEqual(
          row.raw_email_purged_at,
          fixedNowIso,
          `Purge timestamp for ${String(row.id)}`,
        );
      } else {
        assert(retainedIds.includes(String(row.id)), "Unexpected retention row");
        expectEqual(
          row.raw_email,
          before.raw_email,
          `Retained ciphertext for ${String(row.id)}`,
        );
        expectEqual(
          row.raw_email_purged_at,
          null,
          `Retained purge timestamp for ${String(row.id)}`,
        );
      }
    }
    expectJsonEqual(
      afterTransaction,
      beforeTransaction,
      "Retention changed linked transaction",
    );

    await service.purgeExpiredRawEmails(proxy.env, fixedNow);
    const secondRows = await queryAll<Record<string, unknown>>(
      db,
      "SELECT * FROM raw_events ORDER BY id",
    );
    expectJsonEqual(secondRows, afterRows, "Second purge was not idempotent");
  } finally {
    await proxy.dispose();
  }
}

async function runReplayPreventionTest(): Promise<void> {
  const proxy = await createProxy();
  const db = proxy.env.DB;
  const now = "2026-03-31T00:00:00.000Z";
  const userId = "retention-replay-user";
  const rawId = "retention-replay-row";
  let parseCalls = 0;
  const spyPlugin: EmailParserPlugin = {
    id: "retention-spy",
    version: "v2",
    senderDomains: ["bca.co.id"],
    parse(): never {
      parseCalls += 1;
      throw new Error("Purged row was replayed");
    },
  };

  try {
    await applyLatestMigrations(db);
    await seedUser(db, userId, now);
    await insertRawEvent(db, {
      id: rawId,
      userId,
      externalId: "91:1",
      createdAt: "2026-02-01T00:00:00.000Z",
      rawEmail: null,
      rawEmailPurgedAt: now,
      status: "parsed",
      parserId: "retention-spy",
      parserVersion: "v1",
      errorReason: null,
      processedAt: "2026-02-01T00:00:00.000Z",
    });
    const before = await queryOne<Record<string, unknown>>(
      db,
      "SELECT * FROM raw_events WHERE id = ?",
      rawId,
    );
    const service = createGmailService({
      imapClient: unusedImapClient,
      parserPlugins: [spyPlugin],
    });
    await service.fetchAll(proxy.env);
    const after = await queryOne<Record<string, unknown>>(
      db,
      "SELECT * FROM raw_events WHERE id = ?",
      rawId,
    );
    expectEqual(parseCalls, 0, "Purged row invoked parser");
    expectJsonEqual(after, before, "Replay prevention changed purged row");
  } finally {
    await proxy.dispose();
  }
}

async function runScheduledRetentionTest(): Promise<void> {
  mock.module("cloudflare:sockets", () => ({
    connect(): never {
      throw new Error("Unexpected IMAP socket in scheduled retention test");
    },
  }));
  // Static import loads cloudflare:sockets before Bun can install the platform mock.
  const { default: worker } = await import("../src/index");
  const proxy = await createProxy();
  const db = proxy.env.DB;
  const createdAt = "2000-01-01T00:00:00.000Z";
  const userId = "retention-scheduled-user";
  const rawId = "retention-scheduled-row";

  try {
    await applyLatestMigrations(db);
    await seedUser(db, userId, createdAt);
    await insertRawEvent(db, {
      id: rawId,
      userId,
      externalId: "92:1",
      createdAt,
      rawEmail: "scheduled-ciphertext",
      status: "parsed",
      parserId: "bca",
      parserVersion: "bca-html-v3",
      errorReason: null,
      processedAt: createdAt,
    });
    const before = await queryOne<Record<string, unknown>>(
      db,
      "SELECT * FROM raw_events WHERE id = ?",
      rawId,
    );
    let pending: Promise<unknown> | undefined;
    const ctx = {
      waitUntil(promise: Promise<unknown>): void {
        pending = promise;
      },
      passThroughOnException(): void {},
    } as unknown as ExecutionContext;

    worker.scheduled({} as ScheduledController, proxy.env, ctx);
    assert(pending, "Scheduled handler did not register waitUntil");
    await pending;

    const after = await queryOne<Record<string, unknown>>(
      db,
      "SELECT * FROM raw_events WHERE id = ?",
      rawId,
    );
    assert(before && after, "Scheduled retention row missing");
    expectEqual(after.raw_email, null, "Scheduled retention did not purge content");
    assert(
      typeof after.raw_email_purged_at === "string",
      "Scheduled retention did not write purge timestamp",
    );
    const metadata = (row: Record<string, unknown>) => ({
      id: row.id,
      user_id: row.user_id,
      source: row.source,
      external_id: row.external_id,
      received_at: row.received_at,
      status: row.status,
      parser_id: row.parser_id,
      parser_version: row.parser_version,
      error_reason: row.error_reason,
      processed_at: row.processed_at,
      created_at: row.created_at,
    });
    expectJsonEqual(
      metadata(after),
      metadata(before),
      "Scheduled retention changed metadata",
    );
  } finally {
    await proxy.dispose();
  }
}

async function main(): Promise<void> {
  await runUpgradeTest();
  await runRetentionTest();
  await runReplayPreventionTest();
  await runScheduledRetentionTest();
  console.log("gmail data protection integration passed");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
