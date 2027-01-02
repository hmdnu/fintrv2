import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { getPlatformProxy } from "wrangler";
import { createDatabase } from "../database/client";
import { categories } from "../database/schema/categories.schema";
import { incomeSchedules } from "../database/schema/income-schedules.schema";
import { rawEvents } from "../database/schema/raw-events.schema";
import { sessions } from "../database/schema/sessions.schema";
import { transactions } from "../database/schema/transactions.schema";
import { users } from "../database/schema/users.schema";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME } from "../src/constants";
import type { AppEnv } from "../src/types/app-env.types";
import { sha256Hex } from "../src/libs/auth.lib";
import { isoFromEpoch } from "../src/libs/time.lib";
import { formatMoney } from "../src/libs/money.lib";
import { unusedImapClient } from "./imap-client.stub";
import type { CategoryKind } from "../src/modules/categories/categories.dto";
import { TransactionsController } from "../src/modules/transactions/transactions.controller";
import { TransactionsService } from "../src/modules/transactions/transactions.service";
import type { TransactionKind } from "../src/modules/transactions/transactions.dto";

type TransactionJson = {
  id: string;
  categoryId: string | null;
  kind: TransactionKind;
  amount: number;
  amountFormatted: string;
  currency: string;
  merchant: string | null;
  postedAt: string;
  origin: "manual" | "gmail" | "scheduled";
  createdAt: string;
  updatedAt: string;
};

type TransactionData = { transaction: TransactionJson };
type TransactionListData = {
  transactions: TransactionJson[];
  limit: number;
  offset: number;
};
type ErrorData = { issues?: unknown[]; reason?: string } | null;

type ApiEnvelope<T> = {
  code: number;
  message: string;
  data: T;
};

type ApiResult<T> = {
  response: Response;
  body: ApiEnvelope<T>;
};

type TransactionRow = {
  id: string;
  user_id: string;
  category_id: string | null;
  kind: string;
  amount: number;
  currency: string;
  merchant: string | null;
  posted_at: string;
  origin: string;
  parser_id: string | null;
  raw_event_id: string | null;
  income_schedule_id: string | null;
  external_ref: string | null;
  scheduled_for: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  local_modified_at: string | null;
};

type Schema = {
  type?: string | string[];
  required?: string[];
  description?: string;
  properties?: Record<string, Schema>;
  items?: Schema;
  format?: string;
  pattern?: string;
  enum?: string[];
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  default?: unknown;
  minProperties?: number;
  additionalProperties?: unknown;
};

type ParameterDetail = {
  in?: string;
  name?: string;
  required?: boolean;
  description?: string;
  schema?: Schema;
};

type OperationDetail = {
  operationId?: string;
  summary?: string;
  security?: unknown;
  parameters?: ParameterDetail[];
  requestBody?: {
    content?: Record<string, { schema?: Schema }>;
  };
  responses?: Record<
    string,
    { description?: string; content?: Record<string, { schema?: Schema }> }
  >;
};

type OpenApiDocument = {
  tags?: { name?: string; description?: string }[];
  paths?: Record<
    string,
    Record<string, OperationDetail | undefined> | undefined
  >;
  components?: {
    securitySchemes?: Record<
      string,
      { type?: string; in?: string; name?: string }
    >;
  };
};

const TRANSACTION_KEYS = [
  "amount",
  "amountFormatted",
  "categoryId",
  "createdAt",
  "currency",
  "id",
  "kind",
  "merchant",
  "origin",
  "postedAt",
  "updatedAt",
];

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function schemaIncludesType(schema: Schema | undefined, type: string): boolean {
  const schemaType = schema?.type;
  return (
    schemaType === type ||
    (Array.isArray(schemaType) && schemaType.includes(type))
  );
}

async function parseApiEnvelope<T>(
  response: Response,
  label: string,
): Promise<ApiEnvelope<T>> {
  const parsed: unknown = await response.json();
  assert(
    typeof parsed === "object" && parsed !== null && !Array.isArray(parsed),
    `${label} returned a non-object JSON body`,
  );
  const body = parsed as ApiEnvelope<T>;
  expectEqual(
    Object.keys(body).sort().join(","),
    "code,data,message",
    `${label} envelope keys mismatch`,
  );
  expectEqual(typeof body.code, "number", `${label} envelope code type`);
  expectEqual(typeof body.message, "string", `${label} envelope message type`);
  expectEqual(body.code, response.status, `${label} envelope status mismatch`);
  return body;
}

function expectTransactionJson(
  transaction: TransactionJson,
  label: string,
): void {
  expectJsonEqual(
    Object.keys(transaction).sort(),
    [...TRANSACTION_KEYS].sort(),
    `${label} runtime transaction keys mismatch`,
  );
  assert(
    UUID_PATTERN.test(transaction.id),
    `${label} transaction ID is not a UUID`,
  );
  assert(
    transaction.origin === "manual" ||
      transaction.origin === "gmail" ||
      transaction.origin === "scheduled",
    `${label} origin mismatch`,
  );
  assert(
    transaction.kind === "income" ||
      transaction.kind === "expense" ||
      transaction.kind === "transfer",
    `${label} kind mismatch`,
  );
  expectEqual(typeof transaction.amount, "number", `${label} amount type`);
  assert(
    Number.isInteger(transaction.amount) && transaction.amount > 0,
    `${label} amount is not a positive integer`,
  );
  expectEqual(
    transaction.amountFormatted,
    formatMoney(transaction.amount, transaction.currency),
    `${label} formatted amount mismatch`,
  );
  for (const field of ["postedAt", "createdAt", "updatedAt"] as const) {
    expectEqual(
      new Date(transaction[field]).toISOString(),
      transaction[field],
      `${label} ${field} is not ISO 8601`,
    );
  }
  assert(
    transaction.categoryId === null ||
      typeof transaction.categoryId === "string",
    `${label} categoryId type`,
  );
  assert(
    transaction.merchant === null || typeof transaction.merchant === "string",
    `${label} merchant type`,
  );
}

function expectTransactionSchema(
  schema: Schema | undefined,
  label: string,
): void {
  assert(schema, `${label} missing transaction schema`);
  const expectedKeys = [...TRANSACTION_KEYS].sort();
  assert(schema.required, `${label} missing required list`);
  expectJsonEqual(
    [...schema.required].sort(),
    expectedKeys,
    `${label} required keys mismatch`,
  );
  assert(schema.properties, `${label} missing properties`);
  expectJsonEqual(
    Object.keys(schema.properties).sort(),
    expectedKeys,
    `${label} property keys mismatch`,
  );
  expectEqual(schema.properties.id?.format, "uuid", `${label} ID format`);
  assert(
    schemaIncludesType(schema.properties.categoryId, "null"),
    `${label} categoryId is not nullable`,
  );
  expectEqual(
    schema.properties.categoryId?.maxLength,
    128,
    `${label} categoryId maxLength`,
  );
  expectEqual(
    schema.properties.categoryId?.minLength,
    1,
    `${label} categoryId minLength`,
  );
  expectJsonEqual(
    schema.properties.kind?.enum,
    ["income", "expense", "transfer"],
    `${label} kind enum mismatch`,
  );
  expectEqual(
    schema.properties.amount?.type,
    "integer",
    `${label} amount type`,
  );
  expectEqual(schema.properties.amount?.minimum, 1, `${label} amount minimum`);
  expectEqual(
    schema.properties.amountFormatted?.type,
    "string",
    `${label} formatted amount type`,
  );
  expectEqual(
    schema.properties.currency?.pattern,
    "^[A-Z]{3}$",
    `${label} currency pattern`,
  );
  assert(
    schemaIncludesType(schema.properties.merchant, "null"),
    `${label} merchant is not nullable`,
  );
  expectEqual(
    schema.properties.merchant?.minLength,
    1,
    `${label} merchant minLength`,
  );
  expectEqual(
    schema.properties.merchant?.maxLength,
    500,
    `${label} merchant maxLength`,
  );
  for (const field of ["postedAt", "createdAt", "updatedAt"] as const) {
    expectEqual(
      schema.properties[field]?.format,
      "date-time",
      `${label} ${field} format`,
    );
  }
  expectJsonEqual(
    schema.properties.origin?.enum,
    ["manual", "gmail", "scheduled"],
    `${label} origin enum mismatch`,
  );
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

type SeedTransaction = {
  id: string;
  userId: string;
  kind: TransactionKind;
  postedAt: string;
  origin: "manual" | "gmail" | "scheduled";
  amount?: number;
  currency?: string;
  merchant?: string | null;
  categoryId?: string | null;
  rawEventId?: string | null;
  incomeScheduleId?: string | null;
  externalRef?: string | null;
  scheduledFor?: string | null;
  deletedAt?: string | null;
  localModifiedAt?: string | null;
};

async function main(): Promise<void> {
  const proxy = await getPlatformProxy<AppEnv["Bindings"]>({
    configPath: "test/wrangler.jsonc",
    persist: false,
    remoteBindings: false,
    envFiles: ["empty.env"],
  });
  const env = proxy.env;

  try {
    stage = "migrations";
    Object.assign(env, {
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
      GOOGLE_REDIRECT_URI: "http://localhost/auth/google/callback",
    });
    await applyMigration(env.DB, "database/migrations/0000_initial_schema.sql");
    await applyMigration(env.DB, "database/migrations/0001_google_oauth.sql");
    await applyMigration(
      env.DB,
      "database/migrations/0002_openid_client_nonce.sql",
    );
    await applyMigration(
      env.DB,
      "database/migrations/0003_special_iron_patriot.sql",
    );
    await applyMigration(
      env.DB,
      "database/migrations/0004_early_nightcrawler.sql",
    );
    await applyMigration(
      env.DB,
      "database/migrations/0005_handy_guardian.sql",
    );
    await applyMigration(
      env.DB,
      "database/migrations/0006_iso_timestamp_data.sql",
    );
    await applyMigration(env.DB, "database/migrations/0007_lucky_fixer.sql");
    await applyMigration(
      env.DB,
      "database/migrations/0008_gmail_imap_data.sql",
    );
    await applyMigration(
      env.DB,
      "database/migrations/0009_worthless_shatterstar.sql",
    );
    await applyMigration(env.DB, "database/migrations/0010_round_leo.sql");
    await applyMigration(
      env.DB,
      "database/migrations/0011_careless_valkyrie.sql",
    );
    await applyMigration(
      env.DB,
      "database/migrations/0012_smiling_tattoo.sql",
    );
    await applyMigration(
      env.DB,
      "database/migrations/0013_confused_stephen_strange.sql",
    );
    await applyMigration(
      env.DB,
      "database/migrations/0014_luxuriant_katie_power.sql",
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
      "database/migrations/0017_old_sentinels.sql",
    );
    await applyMigration(
      env.DB,
      "database/migrations/0018_furry_guardian.sql",
    );
    await applyMigration(
      env.DB,
      "database/migrations/0019_dear_marvel_zombies.sql",
    );
    await applyMigration(
      env.DB,
      "database/migrations/0020_workable_speedball.sql",
    );

    stage = "fixtures";
    const db = createDatabase(env.DB);
    const app = createApp({ imapClient: unusedImapClient });
    const now = Date.now();
    const nowAt = isoFromEpoch(now);
    const userA = {
      id: crypto.randomUUID(),
      googleSub: "transaction-integration-user-a",
      email: "transaction-a@example.com",
      createdAt: nowAt,
      updatedAt: nowAt,
    };
    const userB = {
      id: crypto.randomUUID(),
      googleSub: "transaction-integration-user-b",
      email: "transaction-b@example.com",
      createdAt: nowAt,
      updatedAt: nowAt,
    };
    await db.insert(users).values([userA, userB]);

    const tokenA = "transaction-integration-token-a";
    const tokenB = "transaction-integration-token-b";
    await db.insert(sessions).values([
      {
        tokenHash: await sha256Hex(tokenA),
        userId: userA.id,
        expiresAt: isoFromEpoch(now + 3_600_000),
        createdAt: nowAt,
      },
      {
        tokenHash: await sha256Hex(tokenB),
        userId: userB.id,
        expiresAt: isoFromEpoch(now + 3_600_000),
        createdAt: nowAt,
      },
    ]);

    const request = async <T = unknown>(
      method: string,
      path: string,
      token?: string,
      requestBody?: unknown,
    ): Promise<ApiResult<T>> => {
      stage = `${method} ${path}`;
      const headers: Record<string, string> = {};
      if (token !== undefined) {
        headers.Cookie = `${SESSION_COOKIE_NAME}=${token}`;
      }
      let body: string | undefined;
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
      return { response, body: await parseApiEnvelope<T>(response, stage) };
    };

    const transactionRow = async (id: string): Promise<TransactionRow> => {
      const row = await env.DB.prepare(
        "SELECT id, user_id, category_id, kind, amount, currency, merchant, posted_at, origin, parser_id, raw_event_id, income_schedule_id, external_ref, scheduled_for, created_at, updated_at, deleted_at, local_modified_at FROM transactions WHERE id = ?",
      )
        .bind(id)
        .first<TransactionRow>();
      assert(row, `Missing persisted transaction ${id}`);
      return row;
    };

    const transactionCount = async (): Promise<number> => {
      const row = await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM transactions",
      ).first<{ count: number }>();
      assert(row, "Missing transaction count");
      return row.count;
    };

    const createCategory = async (
      token: string,
      name: string,
      kind: CategoryKind,
    ): Promise<string> => {
      const { response, body } = await request<{ category: { id: string } }>(
        "POST",
        "/categories",
        token,
        { name, kind },
      );
      expectEqual(response.status, 201, `${stage} status mismatch`);
      assert(body.data?.category?.id, `${stage} missing category id`);
      return body.data.category.id;
    };

    const createTransaction = async (
      token: string,
      input: Record<string, unknown>,
    ): Promise<TransactionJson> => {
      const { response, body } = await request<TransactionData>(
        "POST",
        "/transactions",
        token,
        input,
      );
      expectEqual(response.status, 201, `${stage} status mismatch`);
      expectEqual(
        body.message,
        "Transaction created",
        `${stage} message mismatch`,
      );
      assert(body.data?.transaction, `${stage} missing transaction`);
      expectTransactionJson(body.data.transaction, stage);
      expectEqual(
        body.data.transaction.origin,
        "manual",
        `${stage} create origin mismatch`,
      );
      return body.data.transaction;
    };

    const expectTransactionError = async (
      method: string,
      path: string,
      token: string,
      requestBody: unknown,
      status: number,
      message: string,
      reason: string,
    ): Promise<void> => {
      const { response, body } = await request<ErrorData>(
        method,
        path,
        token,
        requestBody,
      );
      expectEqual(response.status, status, `${stage} status mismatch`);
      expectEqual(body.message, message, `${stage} message mismatch`);
      expectEqual(body.data?.reason, reason, `${stage} reason mismatch`);
    };

    const expectValidation = async (
      method: string,
      path: string,
      requestBody?: unknown,
      expectedIssue?: string,
    ): Promise<void> => {
      const { response, body } = await request<{ issues: { message?: string }[] }>(
        method,
        path,
        tokenA,
        requestBody,
      );
      expectEqual(response.status, 400, `${stage} status mismatch`);
      expectEqual(body.message, "Invalid request", `${stage} message mismatch`);
      assert(
        Array.isArray(body.data?.issues) && body.data.issues.length > 0,
        `${stage} missing validation issues`,
      );
      if (expectedIssue !== undefined) {
        assert(
          body.data.issues.some((issue) => issue.message === expectedIssue),
          `${stage} missing issue message ${expectedIssue}`,
        );
      }
    };

    const seedTransactions = async (rows: SeedTransaction[]): Promise<void> => {
      const values = rows.map((row) => ({
        id: row.id,
        userId: row.userId,
        categoryId: row.categoryId ?? null,
        rawEventId: row.rawEventId ?? null,
        incomeScheduleId: row.incomeScheduleId ?? null,
        kind: row.kind,
        amount: row.amount ?? 1_000,
        currency: row.currency ?? "IDR",
        merchant: row.merchant ?? null,
        postedAt: row.postedAt,
        origin: row.origin,
        parserId: row.origin === "gmail" ? "bca" : null,
        externalRef: row.externalRef ?? null,
        scheduledFor: row.scheduledFor ?? null,
        createdAt: nowAt,
        updatedAt: nowAt,
        deletedAt: row.deletedAt ?? null,
        localModifiedAt: row.localModifiedAt ?? null,
      }));
      for (let index = 0; index < values.length; index += 3) {
        await db.insert(transactions).values(values.slice(index, index + 3));
      }
    };

    stage = "unauthorized routes";
    const unauthorizedRoutes: { method: string; path: string; body?: unknown }[] =
      [
        {
          method: "POST",
          path: "/transactions",
          body: {
            kind: "expense",
            amount: 1_000,
            postedAt: "2026-12-25T10:30:00+07:00",
          },
        },
        { method: "GET", path: "/transactions" },
        { method: "GET", path: "/transactions/missing" },
        {
          method: "PATCH",
          path: "/transactions/missing",
          body: { amount: 1_000 },
        },
        { method: "DELETE", path: "/transactions/missing" },
      ];
    for (const route of unauthorizedRoutes) {
      for (const token of [undefined, "invalid-session"]) {
        const { response, body } = await request<null>(
          route.method,
          route.path,
          token,
          route.body,
        );
        expectEqual(response.status, 401, `${stage} status mismatch`);
        expectEqual(body.message, "Unauthorized", `${stage} message mismatch`);
        expectEqual(body.data, null, `${stage} data mismatch`);
      }
    }
    expectEqual(await transactionCount(), 0, "Unauthorized requests wrote rows");

    stage = "create minimal";
    const beforeCreate = Date.now();
    const minimal = await createTransaction(tokenA, {
      kind: "expense",
      amount: 15000,
      postedAt: "2026-12-25T10:30:00+07:00",
    });
    expectEqual(minimal.merchant, null, "Default merchant mismatch");
    expectEqual(minimal.categoryId, null, "Default categoryId mismatch");
    expectEqual(minimal.currency, "IDR", "Default currency mismatch");
    expectEqual(
      minimal.postedAt,
      "2026-12-25T03:30:00.000Z",
      "Create did not normalize postedAt",
    );
    expectEqual(minimal.kind, "expense", "Create kind mismatch");
    expectEqual(minimal.amount, 15000, "Create amount mismatch");
    expectEqual(minimal.amountFormatted, "Rp 15.000", "Create formatted amount mismatch");
    expectEqual(minimal.createdAt, minimal.updatedAt, "Create timestamps differ");
    const persistedMinimal = await transactionRow(minimal.id);
    expectEqual(persistedMinimal.user_id, userA.id, "Persisted tenant mismatch");
    expectEqual(persistedMinimal.category_id, null, "Persisted categoryId");
    expectEqual(persistedMinimal.merchant, null, "Persisted merchant");
    expectEqual(persistedMinimal.amount, 15000, "Persisted amount mismatch");
    expectEqual(persistedMinimal.currency, "IDR", "Persisted currency mismatch");
    expectEqual(persistedMinimal.origin, "manual", "Persisted origin mismatch");
    expectEqual(
      persistedMinimal.posted_at,
      "2026-12-25T03:30:00.000Z",
      "Persisted posted_at mismatch",
    );
    expectEqual(
      new Date(persistedMinimal.created_at).toISOString(),
      persistedMinimal.created_at,
      "created_at is not canonical ISO",
    );
    expectEqual(
      new Date(persistedMinimal.updated_at).toISOString(),
      persistedMinimal.updated_at,
      "updated_at is not canonical ISO",
    );
    assert(
      Date.parse(persistedMinimal.created_at) >= beforeCreate &&
        Date.parse(persistedMinimal.created_at) <= Date.now(),
      "created_at is outside the request interval",
    );
    expectEqual(
      persistedMinimal.updated_at,
      persistedMinimal.created_at,
      "Create timestamps differ in D1",
    );
    expectEqual(persistedMinimal.raw_event_id, null, "raw_event_id not null");
    expectEqual(
      persistedMinimal.income_schedule_id,
      null,
      "income_schedule_id not null",
    );
    expectEqual(persistedMinimal.external_ref, null, "external_ref not null");
    expectEqual(persistedMinimal.scheduled_for, null, "scheduled_for not null");
    expectEqual(persistedMinimal.deleted_at, null, "New transaction is deleted");

    stage = "category fixtures";
    const expenseCategory = await createCategory(tokenA, "Expense A", "expense");
    const incomeCategory = await createCategory(tokenA, "Income A", "income");
    const otherUserCategory = await createCategory(
      tokenB,
      "Expense B",
      "expense",
    );

    stage = "create with category";
    const detailed = await createTransaction(tokenA, {
      categoryId: expenseCategory,
      kind: "expense",
      amount: 25000,
      currency: "USD",
      merchant: "  Warung  ",
      postedAt: "2026-12-24T20:15:00Z",
    });
    expectEqual(detailed.merchant, "Warung", "Detailed merchant trim");
    expectEqual(detailed.currency, "USD", "Detailed currency mismatch");
    expectEqual(detailed.categoryId, expenseCategory, "Detailed categoryId");
    expectEqual(
      detailed.postedAt,
      "2026-12-24T20:15:00.000Z",
      "Detailed postedAt mismatch",
    );
    const persistedDetailed = await transactionRow(detailed.id);
    expectEqual(
      persistedDetailed.merchant,
      "Warung",
      "Persisted detailed merchant",
    );
    expectEqual(
      persistedDetailed.currency,
      "USD",
      "Persisted detailed currency",
    );
    expectEqual(
      persistedDetailed.category_id,
      expenseCategory,
      "Persisted detailed category",
    );
    expectEqual(
      persistedDetailed.user_id,
      userA.id,
      "Persisted detailed tenant",
    );

    stage = "forbidden create keys";
    const forgedParams = {
      id: crypto.randomUUID(),
      userId: userB.id,
      origin: "gmail",
      amountFormatted: "forged",
      deletedAt: 1_234,
      rawEventId: crypto.randomUUID(),
      createdAt: 1,
      updatedAt: 2,
    };
    const stripped = await createTransaction(tokenA, {
      ...forgedParams,
      kind: "expense",
      amount: 5_000,
      postedAt: "2026-12-20T00:00:00Z",
    });
    assert(stripped.id !== forgedParams.id, "Client supplied ID was persisted");
    expectEqual(stripped.origin, "manual", "Client supplied origin survived");
    expectEqual(
      stripped.amountFormatted,
      "Rp 5.000",
      "Client supplied formatted amount survived",
    );
    expectJsonEqual(
      Object.keys(stripped).sort(),
      [...TRANSACTION_KEYS].sort(),
      "Forged create runtime keys mismatch",
    );
    const persistedStripped = await transactionRow(stripped.id);
    expectEqual(persistedStripped.user_id, userA.id, "Forged userId accepted");
    expectEqual(persistedStripped.origin, "manual", "Forged origin accepted");
    expectEqual(persistedStripped.deleted_at, null, "Forged deletedAt accepted");
    expectEqual(
      persistedStripped.raw_event_id,
      null,
      "Forged rawEventId accepted",
    );
    assert(
      Date.parse(persistedStripped.created_at) > 2,
      "Forged createdAt accepted",
    );

    stage = "validation";
    const countBeforeValidation = await transactionCount();
    const minimalBeforeValidation = await transactionRow(minimal.id);
    const validCreate = {
      kind: "expense",
      amount: 1_000,
      postedAt: "2026-12-25T10:30:00+07:00",
    };
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      merchant: "   ",
    });
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      merchant: "",
    });
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      merchant: "x".repeat(501),
    });
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      kind: "transfer",
    });
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      amount: 0,
    });
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      amount: -100,
    });
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      amount: 1.5,
    });
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      amount: "1000",
    });
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      currency: "idr",
    });
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      currency: "ID",
    });
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      currency: "IDRX",
    });
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      postedAt: "not-a-date",
    });
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      postedAt: "2026-12-25",
    });
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      postedAt: "2026-12-25T10:30:00",
    });
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      categoryId: "",
    });
    await expectValidation("POST", "/transactions", {
      ...validCreate,
      categoryId: "c".repeat(129),
    });
    await expectValidation("POST", "/transactions", {});
    await expectValidation("POST", "/transactions", "{");
    await expectValidation(
      "PATCH",
      `/transactions/${minimal.id}`,
      {},
      "At least one field is required",
    );
    await expectValidation(
      "PATCH",
      `/transactions/${minimal.id}`,
      { origin: "gmail" },
      "At least one field is required",
    );
    await expectValidation(
      "PATCH",
      `/transactions/${minimal.id}`,
      {
        id: crypto.randomUUID(),
        userId: userB.id,
        origin: "gmail",
        createdAt: 1,
        updatedAt: 2,
        deletedAt: 3,
        rawEventId: crypto.randomUUID(),
        incomeScheduleId: crypto.randomUUID(),
        externalRef: "forbidden",
        scheduledFor: "2026-01-01",
      },
      "At least one field is required",
    );
    await expectValidation("PATCH", `/transactions/${minimal.id}`, {
      currency: "idr",
    });
    await expectValidation("PATCH", `/transactions/${minimal.id}`, {
      merchant: "   ",
    });
    await expectValidation("PATCH", `/transactions/${minimal.id}`, {
      postedAt: "bogus",
    });
    await expectValidation("PATCH", `/transactions/${minimal.id}`, {
      amount: 0,
    });
    await expectValidation("PATCH", `/transactions/${minimal.id}`, "{");
    for (const query of [
      "limit=0",
      "limit=101",
      "limit=abc",
      "limit=1.5",
      "offset=-1",
      "offset=abc",
      "month=2026-1",
      "month=2026-13",
      "month=2026-02-01",
      "month=",
      "date=2026-02-30",
      "date=2026-1-01",
      "date=bogus",
      "date=",
      "order=ascending",
      "order=",
      "order=DESC",
    ]) {
      await expectValidation("GET", `/transactions?${query}`);
    }

    stage = "invalid transaction params";
    const validationApp = new Hono<AppEnv>();
    const transactionsController = new TransactionsController(
      new TransactionsService(createDatabase),
    );
    validationApp.get("/invalid-transaction", (c) =>
      transactionsController.findOne(c),
    );
    validationApp.patch("/invalid-transaction", (c) =>
      transactionsController.update(c),
    );
    validationApp.delete("/invalid-transaction", (c) =>
      transactionsController.remove(c),
    );
    for (const method of ["GET", "PATCH", "DELETE"]) {
      stage = `invalid params ${method}`;
      const headers: Record<string, string> = {
        Cookie: `${SESSION_COOKIE_NAME}=${tokenA}`,
      };
      if (method === "PATCH") {
        headers["Content-Type"] = "application/json";
      }
      const response = await validationApp.fetch(
        new Request("http://localhost/invalid-transaction", {
          method,
          headers,
          body: method === "PATCH" ? JSON.stringify({ amount: 1 }) : undefined,
        }),
        env,
        proxy.ctx,
      );
      const body = await parseApiEnvelope<{ issues: unknown[] }>(
        response,
        stage,
      );
      expectEqual(response.status, 400, `${stage} status mismatch`);
      expectEqual(body.message, "Invalid request", `${stage} message mismatch`);
      assert(body.data.issues.length > 0, `${stage} missing issues`);
    }
    expectEqual(
      await transactionCount(),
      countBeforeValidation,
      "Validation failures wrote rows",
    );
    expectJsonEqual(
      await transactionRow(minimal.id),
      minimalBeforeValidation,
      "Validation failures changed a row",
    );

    stage = "category rules";
    const deletedCategory = await createCategory(tokenA, "Deleted A", "expense");
    const deleteCategoryResult = await request<null>(
      "DELETE",
      `/categories/${deletedCategory}`,
      tokenA,
    );
    expectEqual(
      deleteCategoryResult.response.status,
      200,
      `${stage} category delete failed`,
    );
    await expectTransactionError(
      "POST",
      "/transactions",
      tokenA,
      {
        categoryId: crypto.randomUUID(),
        kind: "expense",
        amount: 1_000,
        postedAt: "2026-12-25T10:30:00Z",
      },
      400,
      "Invalid category",
      "invalid_category",
    );
    await expectTransactionError(
      "POST",
      "/transactions",
      tokenA,
      {
        categoryId: otherUserCategory,
        kind: "expense",
        amount: 1_000,
        postedAt: "2026-12-25T10:30:00Z",
      },
      400,
      "Invalid category",
      "invalid_category",
    );
    await expectTransactionError(
      "POST",
      "/transactions",
      tokenA,
      {
        categoryId: deletedCategory,
        kind: "expense",
        amount: 1_000,
        postedAt: "2026-12-25T10:30:00Z",
      },
      400,
      "Invalid category",
      "invalid_category",
    );
    await expectTransactionError(
      "POST",
      "/transactions",
      tokenA,
      {
        categoryId: incomeCategory,
        kind: "expense",
        amount: 1_000,
        postedAt: "2026-12-25T10:30:00Z",
      },
      400,
      "Category kind does not match transaction kind",
      "category_kind_mismatch",
    );
    const incomeTransaction = await createTransaction(tokenA, {
      categoryId: incomeCategory,
      kind: "income",
      amount: 100_000,
      postedAt: "2026-12-23T09:00:00+07:00",
    });
    expectEqual(
      incomeTransaction.categoryId,
      incomeCategory,
      "Matching category was not persisted",
    );

    stage = "automatic fixtures";
    const activeRawEventId = crypto.randomUUID();
    const deletedRawEventId = crypto.randomUUID();
    const activeScheduleId = crypto.randomUUID();
    const deletedScheduleId = crypto.randomUUID();
    await db.insert(rawEvents).values([
      {
        id: activeRawEventId,
        userId: userA.id,
        source: "bca",
        externalId: "gmail-active",
        receivedAt: nowAt,
        rawEmail: "raw gmail active",
        parserId: "bca",
        createdAt: nowAt,
      },
      {
        id: deletedRawEventId,
        userId: userA.id,
        source: "bca",
        externalId: "gmail-deleted",
        receivedAt: nowAt,
        rawEmail: "raw gmail deleted",
        parserId: "bca",
        createdAt: nowAt,
      },
    ]);
    await db.insert(incomeSchedules).values([
      {
        id: activeScheduleId,
        userId: userA.id,
        amount: 100_000,
        currency: "IDR",
        description: "Active schedule",
        dayOfMonth: 1,
        timeOfDay: "00:00",
        createdAt: nowAt,
        updatedAt: nowAt,
      },
      {
        id: deletedScheduleId,
        userId: userA.id,
        amount: 100_000,
        currency: "IDR",
        description: "Deleted schedule",
        dayOfMonth: 2,
        timeOfDay: "00:00",
        createdAt: nowAt,
        updatedAt: nowAt,
      },
    ]);
    const gmailActiveId = crypto.randomUUID();
    const gmailDeletedId = crypto.randomUUID();
    const scheduledActiveId = crypto.randomUUID();
    const scheduledDeletedId = crypto.randomUUID();
    await seedTransactions([
      {
        id: gmailActiveId,
        userId: userA.id,
        kind: "expense",
        postedAt: isoFromEpoch(now - 10),
        origin: "gmail",
        rawEventId: activeRawEventId,
      },
      {
        id: gmailDeletedId,
        userId: userA.id,
        kind: "expense",
        postedAt: isoFromEpoch(now - 20),
        origin: "gmail",
        rawEventId: deletedRawEventId,
        deletedAt: nowAt,
      },
      {
        id: scheduledActiveId,
        userId: userA.id,
        kind: "income",
        postedAt: isoFromEpoch(now - 30),
        origin: "scheduled",
        incomeScheduleId: activeScheduleId,
        scheduledFor: "2026-12-01",
      },
      {
        id: scheduledDeletedId,
        userId: userA.id,
        kind: "income",
        postedAt: isoFromEpoch(now - 40),
        origin: "scheduled",
        incomeScheduleId: deletedScheduleId,
        scheduledFor: "2026-12-02",
        deletedAt: nowAt,
      },
    ]);

    stage = "get";
    const getResult = await request<TransactionData>(
      "GET",
      `/transactions/${minimal.id}`,
      tokenA,
    );
    expectEqual(getResult.response.status, 200, "Get status mismatch");
    expectEqual(getResult.body.message, "Transaction", "Get message mismatch");
    expectJsonEqual(
      getResult.body.data.transaction,
      minimal,
      "Get returned a different transaction",
    );
    await expectTransactionError(
      "GET",
      `/transactions/${minimal.id}`,
      tokenB,
      undefined,
      404,
      "Transaction not found",
      "transaction_not_found",
    );
    await expectTransactionError(
      "GET",
      `/transactions/${crypto.randomUUID()}`,
      tokenA,
      undefined,
      404,
      "Transaction not found",
      "transaction_not_found",
    );
    const automaticOrigins = new Map<string, TransactionJson["origin"]>([
      [gmailActiveId, "gmail"],
      [scheduledActiveId, "scheduled"],
    ]);
    for (const [automaticId, automaticOrigin] of automaticOrigins) {
      const { response, body } = await request<TransactionData>(
        "GET",
        `/transactions/${automaticId}`,
        tokenA,
      );
      expectEqual(response.status, 200, `${stage} status mismatch`);
      expectEqual(body.message, "Transaction", `${stage} message`);
      const transaction = body.data?.transaction;
      assert(transaction, `${stage} missing transaction`);
      expectEqual(transaction.id, automaticId, `${stage} ID mismatch`);
      expectEqual(transaction.origin, automaticOrigin, `${stage} origin`);
      expectTransactionJson(transaction, stage);
    }
    for (const deletedAutomaticId of [gmailDeletedId, scheduledDeletedId]) {
      const { response, body } = await request<ErrorData>(
        "GET",
        `/transactions/${deletedAutomaticId}`,
        tokenA,
      );
      expectEqual(response.status, 404, `${stage} status mismatch`);
      expectEqual(body.message, "Transaction not found", `${stage} message`);
      expectJsonEqual(
        body.data,
        { reason: "transaction_not_found" },
        `${stage} data mismatch`,
      );
    }

    stage = "get soft-deleted manual";
    const temporaryTransaction = await createTransaction(tokenA, {
      kind: "expense",
      amount: 3_000,
      postedAt: "2026-12-22T00:00:00Z",
    });
    const temporaryDelete = await request<null>(
      "DELETE",
      `/transactions/${temporaryTransaction.id}`,
      tokenA,
    );
    expectEqual(
      temporaryDelete.response.status,
      200,
      `${stage} delete status mismatch`,
    );
    await expectTransactionError(
      "GET",
      `/transactions/${temporaryTransaction.id}`,
      tokenA,
      undefined,
      404,
      "Transaction not found",
      "transaction_not_found",
    );

    stage = "list fixtures";
    const listBase = now - 1_000_000;
    const seededListIds: string[] = [];
    const seededManualRows: SeedTransaction[] = [];
    for (let index = 0; index < 49; index += 1) {
      const id = crypto.randomUUID();
      seededListIds.push(id);
      seededManualRows.push({
        id,
        userId: userB.id,
        kind: "expense",
        postedAt: isoFromEpoch(listBase - index * 1_000),
        origin: "manual",
        amount: 1_000 + index,
      });
    }
    const tieHigherId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    const tieLowerId = "00000000-0000-4000-8000-000000000001";
    seededListIds.push(tieHigherId, tieLowerId);
    seededManualRows.push(
      {
        id: tieHigherId,
        userId: userB.id,
        kind: "expense",
        postedAt: isoFromEpoch(listBase - 49 * 1_000),
        origin: "manual",
      },
      {
        id: tieLowerId,
        userId: userB.id,
        kind: "expense",
        postedAt: isoFromEpoch(listBase - 49 * 1_000),
        origin: "manual",
      },
    );
    await seedTransactions(seededManualRows);

    const listRawEventId = crypto.randomUUID();
    const listDeletedRawEventId = crypto.randomUUID();
    const listScheduleId = crypto.randomUUID();
    const listDeletedScheduleId = crypto.randomUUID();
    await db.insert(rawEvents).values([
      {
        id: listRawEventId,
        userId: userB.id,
        source: "bca",
        externalId: "list-gmail",
        receivedAt: nowAt,
        rawEmail: "raw list gmail",
        parserId: "bca",
        createdAt: nowAt,
      },
      {
        id: listDeletedRawEventId,
        userId: userB.id,
        source: "bca",
        externalId: "list-gmail-deleted",
        receivedAt: nowAt,
        rawEmail: "raw list gmail deleted",
        parserId: "bca",
        createdAt: nowAt,
      },
    ]);
    await db.insert(incomeSchedules).values([
      {
        id: listScheduleId,
        userId: userB.id,
        amount: 100_000,
        currency: "IDR",
        description: "List schedule",
        dayOfMonth: 3,
        timeOfDay: "00:00",
        createdAt: nowAt,
        updatedAt: nowAt,
      },
      {
        id: listDeletedScheduleId,
        userId: userB.id,
        amount: 100_000,
        currency: "IDR",
        description: "List deleted schedule",
        dayOfMonth: 4,
        timeOfDay: "00:00",
        createdAt: nowAt,
        updatedAt: nowAt,
      },
    ]);
    const listAutomatic = {
      gmailActive: crypto.randomUUID(),
      gmailActivePostedAt: isoFromEpoch(now + 500_000),
      scheduledActive: crypto.randomUUID(),
      scheduledActivePostedAt: isoFromEpoch(now + 300_000),
    };
    const excludedIds = {
      gmailDeleted: crypto.randomUUID(),
      scheduledDeleted: crypto.randomUUID(),
      manualDeleted: crypto.randomUUID(),
      otherUser: crypto.randomUUID(),
    };
    await seedTransactions([
      {
        id: listAutomatic.gmailActive,
        userId: userB.id,
        kind: "expense",
        postedAt: listAutomatic.gmailActivePostedAt,
        origin: "gmail",
        rawEventId: listRawEventId,
      },
      {
        id: excludedIds.gmailDeleted,
        userId: userB.id,
        kind: "expense",
        postedAt: isoFromEpoch(now + 400_000),
        origin: "gmail",
        rawEventId: listDeletedRawEventId,
        deletedAt: nowAt,
      },
      {
        id: listAutomatic.scheduledActive,
        userId: userB.id,
        kind: "income",
        postedAt: listAutomatic.scheduledActivePostedAt,
        origin: "scheduled",
        incomeScheduleId: listScheduleId,
        scheduledFor: "2026-12-03",
      },
      {
        id: excludedIds.scheduledDeleted,
        userId: userB.id,
        kind: "income",
        postedAt: isoFromEpoch(now + 200_000),
        origin: "scheduled",
        incomeScheduleId: listDeletedScheduleId,
        scheduledFor: "2026-12-04",
        deletedAt: nowAt,
      },
      {
        id: excludedIds.manualDeleted,
        userId: userB.id,
        kind: "expense",
        postedAt: isoFromEpoch(now + 100_000),
        origin: "manual",
        deletedAt: nowAt,
      },
      {
        id: excludedIds.otherUser,
        userId: userA.id,
        kind: "expense",
        postedAt: isoFromEpoch(now + 600_000),
        origin: "manual",
      },
    ]);

    stage = "list";
    const expectedOrder = [
      ...seededManualRows,
      {
        id: listAutomatic.gmailActive,
        postedAt: listAutomatic.gmailActivePostedAt,
      },
      {
        id: listAutomatic.scheduledActive,
        postedAt: listAutomatic.scheduledActivePostedAt,
      },
    ]
      .sort((left, right) => {
        if (left.postedAt !== right.postedAt) {
          return left.postedAt < right.postedAt ? 1 : -1;
        }
        if (left.id === right.id) {
          return 0;
        }
        return left.id < right.id ? 1 : -1;
      })
      .map((row) => row.id);
    expectEqual(expectedOrder.length, 53, "Seed count mismatch");

    const defaultList = await request<TransactionListData>(
      "GET",
      "/transactions",
      tokenB,
    );
    expectEqual(defaultList.response.status, 200, `${stage} status mismatch`);
    expectEqual(defaultList.body.message, "Transactions", `${stage} message`);
    expectEqual(defaultList.body.data.limit, 50, `${stage} default limit`);
    expectEqual(defaultList.body.data.offset, 0, `${stage} default offset`);
    expectEqual(
      defaultList.body.data.transactions.length,
      50,
      `${stage} default page size`,
    );
    expectJsonEqual(
      defaultList.body.data.transactions.map((transaction) => transaction.id),
      expectedOrder.slice(0, 50),
      `${stage} ordering mismatch`,
    );
    for (const transaction of defaultList.body.data.transactions) {
      expectTransactionJson(transaction, `${stage} item`);
    }
    const returnedIds = defaultList.body.data.transactions.map(
      (transaction) => transaction.id,
    );
    expectEqual(
      defaultList.body.data.transactions[0]?.origin,
      "gmail",
      `${stage} leading origin mismatch`,
    );
    expectEqual(
      defaultList.body.data.transactions[1]?.origin,
      "scheduled",
      `${stage} second origin mismatch`,
    );
    for (const excludedId of Object.values(excludedIds)) {
      assert(
        !returnedIds.includes(excludedId),
        `${stage} leaked transaction ${excludedId}`,
      );
    }
    assert(
      returnedIds.includes(listAutomatic.gmailActive),
      `${stage} missing gmail transaction`,
    );
    assert(
      returnedIds.includes(listAutomatic.scheduledActive),
      `${stage} missing scheduled transaction`,
    );

    const fullList = await request<TransactionListData>(
      "GET",
      "/transactions?limit=100",
      tokenB,
    );
    expectEqual(fullList.response.status, 200, `${stage} full status`);
    expectJsonEqual(
      fullList.body.data.transactions.map((transaction) => transaction.id),
      expectedOrder,
      `${stage} full ordering mismatch`,
    );
    assert(
      expectedOrder.indexOf(tieHigherId) <
        expectedOrder.indexOf(tieLowerId),
      `${stage} tie-break did not prefer the larger ID`,
    );

    const secondPage = await request<TransactionListData>(
      "GET",
      "/transactions?limit=1&offset=1",
      tokenB,
    );
    expectEqual(secondPage.response.status, 200, `${stage} page status`);
    expectEqual(secondPage.body.data.limit, 1, `${stage} page limit metadata`);
    expectEqual(secondPage.body.data.offset, 1, `${stage} page offset metadata`);
    expectEqual(
      secondPage.body.data.transactions.length,
      1,
      `${stage} page size mismatch`,
    );
    expectEqual(
      secondPage.body.data.transactions[0]?.id,
      expectedOrder[1],
      `${stage} second page ordering mismatch`,
    );

    const tailPage = await request<TransactionListData>(
      "GET",
      "/transactions?limit=100&offset=50",
      tokenB,
    );
    expectEqual(tailPage.response.status, 200, `${stage} tail status`);
    expectEqual(tailPage.body.data.limit, 100, `${stage} tail limit metadata`);
    expectEqual(tailPage.body.data.offset, 50, `${stage} tail offset metadata`);
    expectJsonEqual(
      tailPage.body.data.transactions.map((transaction) => transaction.id),
      expectedOrder.slice(50),
      `${stage} tail ordering mismatch`,
    );

    stage = "gmail transfer reads";
    const transferRawEventId = crypto.randomUUID();
    const gmailTransferId = crypto.randomUUID();
    await db.insert(rawEvents).values({
      id: transferRawEventId,
      userId: userA.id,
      source: "bca",
      externalId: "gmail-wallet-transfer",
      receivedAt: nowAt,
      rawEmail: "raw gmail wallet transfer",
      status: "parsed",
      parserId: "bca",
      parserVersion: "bca-html-v3",
      errorReason: null,
      processedAt: nowAt,
      createdAt: nowAt,
    });
    await seedTransactions([
      {
        id: gmailTransferId,
        userId: userA.id,
        kind: "transfer",
        amount: 100_000,
        postedAt: "2099-12-31T00:00:00.000Z",
        origin: "gmail",
        rawEventId: transferRawEventId,
        externalRef: "WALLET-TRANSFER",
      },
    ]);
    const transferFind = await request<TransactionData>(
      "GET",
      `/transactions/${gmailTransferId}`,
      tokenA,
    );
    expectEqual(transferFind.response.status, 200, "Transfer find status");
    const foundTransfer = transferFind.body.data?.transaction;
    assert(foundTransfer, "Transfer find response missing");
    expectTransactionJson(foundTransfer, "Transfer find");
    expectEqual(foundTransfer.kind, "transfer", "Transfer find kind");
    expectEqual(foundTransfer.origin, "gmail", "Transfer find origin");
    expectEqual(foundTransfer.amount, 100_000, "Transfer find amount");
    expectEqual(
      foundTransfer.amountFormatted,
      "Rp 100.000",
      "Transfer find formatted amount",
    );

    const transferList = await request<TransactionListData>(
      "GET",
      "/transactions?limit=100",
      tokenA,
    );
    expectEqual(transferList.response.status, 200, "Transfer list status");
    const listedTransfer = transferList.body.data?.transactions.find(
      (transaction) => transaction.id === gmailTransferId,
    );
    assert(listedTransfer, "Transfer missing from list");
    expectEqual(
      transferList.body.data.transactions[0]?.id,
      gmailTransferId,
      "Transfer list ordering",
    );
    expectTransactionJson(listedTransfer, "Transfer list");
    expectJsonEqual(listedTransfer, foundTransfer, "Transfer list/find mismatch");

    stage = "gmail mutation fixtures";
    const gmailExpenseId = crypto.randomUUID();
    const gmailIncomeId = crypto.randomUUID();
    await seedTransactions([
      {
        id: gmailExpenseId,
        userId: userA.id,
        kind: "expense",
        amount: 30_000,
        categoryId: expenseCategory,
        postedAt: "2026-12-10T02:30:45.000Z",
        origin: "gmail",
        rawEventId: activeRawEventId,
        externalRef: "GMAIL-EXPENSE-MUTABLE",
      },
      {
        id: gmailIncomeId,
        userId: userA.id,
        kind: "income",
        amount: 90_000,
        categoryId: incomeCategory,
        postedAt: "2026-12-09T08:15:30.000Z",
        origin: "gmail",
        rawEventId: activeRawEventId,
        externalRef: "GMAIL-INCOME-MUTABLE",
      },
    ]);

    stage = "update";
    const detailedBeforeUpdate = await transactionRow(detailed.id);
    await Bun.sleep(5);
    const updateResult = await request<TransactionData>(
      "PATCH",
      `/transactions/${detailed.id}`,
      tokenA,
      {
        amount: 20_000,
        currency: "SGD",
        postedAt: "2026-11-01T08:00:00+07:00",
      },
    );
    expectEqual(updateResult.response.status, 200, "Update status mismatch");
    expectEqual(
      updateResult.body.message,
      "Transaction updated",
      "Update message mismatch",
    );
    const updated = updateResult.body.data.transaction;
    expectTransactionJson(updated, "Update");
    expectEqual(updated.amount, 20_000, "Update amount mismatch");
    expectEqual(updated.currency, "SGD", "Update currency mismatch");
    expectEqual(
      updated.postedAt,
      "2026-11-01T01:00:00.000Z",
      "Update postedAt normalization",
    );
    expectEqual(updated.merchant, "Warung", "Update dropped merchant");
    expectEqual(updated.categoryId, expenseCategory, "Update dropped category");
    expectEqual(updated.kind, "expense", "Update changed kind");
    expectEqual(
      updated.createdAt,
      detailed.createdAt,
      "Update changed createdAt",
    );
    assert(
      Date.parse(updated.updatedAt) > Date.parse(detailed.updatedAt),
      "Update did not change updatedAt",
    );
    const persistedUpdated = await transactionRow(detailed.id);
    expectEqual(
      persistedUpdated.created_at,
      detailedBeforeUpdate.created_at,
      "Update changed created_at in D1",
    );
    assert(
      Date.parse(persistedUpdated.updated_at) >
        Date.parse(detailedBeforeUpdate.updated_at),
      "Update did not change updated_at in D1",
    );
    expectEqual(
      persistedUpdated.updated_at,
      updated.updatedAt,
      "Update timestamp JSON mismatch",
    );
    expectEqual(
      persistedUpdated.origin,
      "manual",
      "Update changed origin",
    );
    expectEqual(
      persistedUpdated.local_modified_at,
      null,
      "Manual update stamped the local mutation marker",
    );

    stage = "update clearing";
    const clearResult = await request<TransactionData>(
      "PATCH",
      `/transactions/${detailed.id}`,
      tokenA,
      { merchant: null, categoryId: null },
    );
    expectEqual(clearResult.response.status, 200, "Clear status mismatch");
    expectEqual(
      clearResult.body.data.transaction.merchant,
      null,
      "Merchant was not cleared",
    );
    expectEqual(
      clearResult.body.data.transaction.categoryId,
      null,
      "Category was not cleared",
    );
    const persistedCleared = await transactionRow(detailed.id);
    expectEqual(persistedCleared.merchant, null, "D1 merchant not cleared");
    expectEqual(persistedCleared.category_id, null, "D1 category not cleared");

    stage = "update category rules";
    await expectTransactionError(
      "PATCH",
      `/transactions/${incomeTransaction.id}`,
      tokenA,
      { categoryId: expenseCategory },
      400,
      "Category kind does not match transaction kind",
      "category_kind_mismatch",
    );
    const kindSwap = await request<TransactionData>(
      "PATCH",
      `/transactions/${incomeTransaction.id}`,
      tokenA,
      { kind: "expense", categoryId: expenseCategory },
    );
    expectEqual(kindSwap.response.status, 200, "Kind swap status mismatch");
    expectEqual(kindSwap.body.data.transaction.kind, "expense", "Kind swap kind");
    expectEqual(
      kindSwap.body.data.transaction.categoryId,
      expenseCategory,
      "Kind swap category",
    );
    await expectTransactionError(
      "PATCH",
      `/transactions/${incomeTransaction.id}`,
      tokenA,
      { kind: "income" },
      400,
      "Category kind does not match transaction kind",
      "category_kind_mismatch",
    );
    const unrelatedAmount = await request<TransactionData>(
      "PATCH",
      `/transactions/${incomeTransaction.id}`,
      tokenA,
      { amount: 55_000 },
    );
    expectEqual(
      unrelatedAmount.response.status,
      200,
      "Unrelated update status mismatch",
    );
    expectEqual(
      unrelatedAmount.body.data.transaction.categoryId,
      expenseCategory,
      "Unrelated update changed category",
    );

    stage = "update stale category";
    const staleCategory = await createCategory(tokenA, "Stale A", "expense");
    const staleTransaction = await createTransaction(tokenA, {
      categoryId: staleCategory,
      kind: "expense",
      amount: 4_000,
      postedAt: "2026-12-21T00:00:00Z",
    });
    const staleDelete = await request<null>(
      "DELETE",
      `/categories/${staleCategory}`,
      tokenA,
    );
    expectEqual(staleDelete.response.status, 200, "Stale category delete");
    const staleAmount = await request<TransactionData>(
      "PATCH",
      `/transactions/${staleTransaction.id}`,
      tokenA,
      { amount: 4_500 },
    );
    expectEqual(
      staleAmount.response.status,
      200,
      "Unrelated update revalidated the category",
    );
    expectEqual(
      staleAmount.body.data.transaction.categoryId,
      staleCategory,
      "Stale update changed category",
    );
    await expectTransactionError(
      "PATCH",
      `/transactions/${staleTransaction.id}`,
      tokenA,
      { kind: "income" },
      400,
      "Invalid category",
      "invalid_category",
    );

    stage = "update without category";
    const uncategorizedKind = await request<TransactionData>(
      "PATCH",
      `/transactions/${minimal.id}`,
      tokenA,
      { kind: "income" },
    );
    expectEqual(
      uncategorizedKind.response.status,
      200,
      "Kind change without a category failed",
    );
    expectEqual(
      uncategorizedKind.body.data.transaction.kind,
      "income",
      "Kind change without a category did not apply",
    );
    expectEqual(
      uncategorizedKind.body.data.transaction.categoryId,
      null,
      "Kind change without a category added one",
    );

    stage = "update manual transfer";
    const minimalBeforeManualTransfer = await transactionRow(minimal.id);
    await expectTransactionError(
      "PATCH",
      `/transactions/${minimal.id}`,
      tokenA,
      { kind: "transfer" },
      400,
      "Invalid transaction kind",
      "invalid_transaction_kind",
    );
    const detailedBeforeManualTransfer = await transactionRow(detailed.id);
    await expectTransactionError(
      "PATCH",
      `/transactions/${detailed.id}`,
      tokenA,
      { kind: "transfer", categoryId: null },
      400,
      "Invalid transaction kind",
      "invalid_transaction_kind",
    );
    expectJsonEqual(
      await transactionRow(minimal.id),
      minimalBeforeManualTransfer,
      "Manual income transfer rejection wrote a row",
    );
    expectJsonEqual(
      await transactionRow(detailed.id),
      detailedBeforeManualTransfer,
      "Manual expense transfer rejection wrote a row",
    );
    expectEqual(
      (await transactionRow(minimal.id)).local_modified_at,
      null,
      "Manual transfer rejection stamped the local mutation marker",
    );

    stage = "gmail update";
    await expectTransactionError(
      "PATCH",
      `/transactions/${gmailIncomeId}`,
      tokenB,
      { amount: 1 },
      404,
      "Transaction not found",
      "transaction_not_found",
    );
    await expectTransactionError(
      "PATCH",
      `/transactions/${crypto.randomUUID()}`,
      tokenA,
      { amount: 1 },
      404,
      "Transaction not found",
      "transaction_not_found",
    );
    const gmailIncomeBeforeKindChange = await transactionRow(gmailIncomeId);
    await expectTransactionError(
      "PATCH",
      `/transactions/${gmailIncomeId}`,
      tokenA,
      { kind: "expense" },
      400,
      "Category kind does not match transaction kind",
      "category_kind_mismatch",
    );
    expectJsonEqual(
      await transactionRow(gmailIncomeId),
      gmailIncomeBeforeKindChange,
      "Gmail kind change kept a mismatched category",
    );
    const gmailExpenseBeforeUpdate = await transactionRow(gmailExpenseId);
    await Bun.sleep(5);
    const gmailExpenseUpdate = await request<TransactionData>(
      "PATCH",
      `/transactions/${gmailExpenseId}`,
      tokenA,
      { amount: 31_000 },
    );
    expectEqual(
      gmailExpenseUpdate.response.status,
      200,
      `${stage} amount status mismatch`,
    );
    expectEqual(
      gmailExpenseUpdate.body.message,
      "Transaction updated",
      `${stage} amount message mismatch`,
    );
    const updatedGmailExpense = gmailExpenseUpdate.body.data.transaction;
    expectTransactionJson(updatedGmailExpense, `${stage} amount`);
    expectEqual(updatedGmailExpense.amount, 31_000, `${stage} amount mismatch`);
    expectEqual(updatedGmailExpense.kind, "expense", `${stage} kind changed`);
    expectEqual(
      updatedGmailExpense.categoryId,
      expenseCategory,
      `${stage} category changed`,
    );
    expectEqual(updatedGmailExpense.currency, "IDR", `${stage} currency changed`);
    expectEqual(updatedGmailExpense.origin, "gmail", `${stage} origin changed`);
    expectEqual(
      updatedGmailExpense.postedAt,
      "2026-12-10T02:30:45.000Z",
      `${stage} amount-only update lost posted seconds`,
    );
    const persistedGmailExpense = await transactionRow(gmailExpenseId);
    expectEqual(
      persistedGmailExpense.local_modified_at,
      persistedGmailExpense.updated_at,
      `${stage} marker and updated_at mismatch`,
    );
    expectEqual(
      persistedGmailExpense.updated_at,
      updatedGmailExpense.updatedAt,
      `${stage} updatedAt JSON mismatch`,
    );
    assert(
      Date.parse(persistedGmailExpense.updated_at) >
        Date.parse(gmailExpenseBeforeUpdate.updated_at),
      `${stage} amount update did not change updated_at`,
    );
    expectEqual(
      persistedGmailExpense.origin,
      gmailExpenseBeforeUpdate.origin,
      `${stage} update changed origin`,
    );
    expectEqual(
      persistedGmailExpense.parser_id,
      gmailExpenseBeforeUpdate.parser_id,
      `${stage} update changed parser_id`,
    );
    expectEqual(
      persistedGmailExpense.raw_event_id,
      activeRawEventId,
      `${stage} update changed raw_event_id`,
    );
    expectEqual(
      persistedGmailExpense.external_ref,
      "GMAIL-EXPENSE-MUTABLE",
      `${stage} update changed external_ref`,
    );
    expectEqual(
      persistedGmailExpense.deleted_at,
      null,
      `${stage} update deleted the row`,
    );

    const gmailExpenseAfterAmount = await transactionRow(gmailExpenseId);
    const gmailExpenseTransfer = await request<TransactionData>(
      "PATCH",
      `/transactions/${gmailExpenseId}`,
      tokenA,
      { kind: "transfer" },
    );
    expectEqual(
      gmailExpenseTransfer.response.status,
      200,
      `${stage} automatic transfer category normalization status`,
    );
    expectEqual(
      gmailExpenseTransfer.body.data.transaction.kind,
      "transfer",
      `${stage} automatic transfer kind`,
    );
    expectEqual(
      gmailExpenseTransfer.body.data.transaction.categoryId,
      null,
      `${stage} automatic transfer category`,
    );
    expectEqual(
      (await transactionRow(gmailExpenseId)).category_id,
      null,
      `${stage} persisted automatic transfer category`,
    );

    const gmailTransitions = [
      {
        input: { kind: "income", categoryId: incomeCategory },
        kind: "income",
        categoryId: incomeCategory,
      },
      {
        input: { kind: "transfer", categoryId: null },
        kind: "transfer",
        categoryId: null,
      },
      { input: { kind: "expense" }, kind: "expense", categoryId: null },
      { input: { kind: "transfer" }, kind: "transfer", categoryId: null },
      { input: { kind: "income" }, kind: "income", categoryId: null },
      { input: { kind: "expense" }, kind: "expense", categoryId: null },
    ] as const;
    let transitionUpdatedAt = Date.parse(gmailExpenseAfterAmount.updated_at);
    for (const transition of gmailTransitions) {
      await Bun.sleep(2);
      const transitionResult = await request<TransactionData>(
        "PATCH",
        `/transactions/${gmailExpenseId}`,
        tokenA,
        transition.input,
      );
      expectEqual(
        transitionResult.response.status,
        200,
        `${stage} transition to ${transition.kind} status mismatch`,
      );
      const transitionTransaction = transitionResult.body.data.transaction;
      expectTransactionJson(
        transitionTransaction,
        `${stage} transition to ${transition.kind}`,
      );
      expectEqual(
        transitionTransaction.kind,
        transition.kind,
        `${stage} transition kind mismatch`,
      );
      expectEqual(
        transitionTransaction.categoryId,
        transition.categoryId,
        `${stage} transition category mismatch`,
      );
      expectEqual(
        transitionTransaction.origin,
        "gmail",
        `${stage} transition changed origin`,
      );
      const transitionRow = await transactionRow(gmailExpenseId);
      expectEqual(
        transitionRow.kind,
        transition.kind,
        `${stage} persisted transition kind mismatch`,
      );
      expectEqual(
        transitionRow.category_id,
        transition.categoryId,
        `${stage} persisted transition category mismatch`,
      );
      expectEqual(
        transitionRow.local_modified_at,
        transitionRow.updated_at,
        `${stage} transition marker and updated_at mismatch`,
      );
      expectEqual(
        transitionRow.updated_at,
        transitionTransaction.updatedAt,
        `${stage} transition updatedAt JSON mismatch`,
      );
      assert(
        Date.parse(transitionRow.updated_at) >= transitionUpdatedAt,
        `${stage} transition moved updated_at backwards`,
      );
      transitionUpdatedAt = Date.parse(transitionRow.updated_at);
      expectEqual(
        transitionRow.parser_id,
        "bca",
        `${stage} transition changed parser_id`,
      );
      expectEqual(
        transitionRow.raw_event_id,
        activeRawEventId,
        `${stage} transition changed raw_event_id`,
      );
      expectEqual(
        transitionRow.external_ref,
        "GMAIL-EXPENSE-MUTABLE",
        `${stage} transition changed external_ref`,
      );
      expectEqual(
        transitionRow.deleted_at,
        null,
        `${stage} transition deleted the row`,
      );
    }

    await env.DB.prepare(
      "UPDATE transactions SET category_id = ? WHERE id = ?",
    )
      .bind(expenseCategory, gmailTransferId)
      .run();
    const legacyTransferRead = await request<TransactionData>(
      "GET",
      `/transactions/${gmailTransferId}`,
      tokenA,
    );
    expectEqual(
      legacyTransferRead.response.status,
      200,
      `${stage} legacy transfer read status`,
    );
    expectEqual(
      legacyTransferRead.body.data.transaction.categoryId,
      null,
      `${stage} legacy transfer read category normalization`,
    );

    const legacyTransferList = await request<TransactionListData>(
      "GET",
      "/transactions?limit=100",
      tokenA,
    );
    expectEqual(
      legacyTransferList.response.status,
      200,
      `${stage} legacy transfer list status`,
    );
    const legacyListedTransfer =
      legacyTransferList.body.data.transactions.find(
        (transaction) => transaction.id === gmailTransferId,
      );
    assert(legacyListedTransfer, `${stage} legacy transfer missing from list`);
    expectEqual(
      legacyListedTransfer.categoryId,
      null,
      `${stage} legacy transfer list category normalization`,
    );

    const legacyTransferSearch = async (
      search: string,
    ): Promise<string[]> => {
      const { response, body } = await request<TransactionListData>(
        "GET",
        `/transactions?limit=100&search=${encodeURIComponent(search)}`,
        tokenA,
      );
      expectEqual(
        response.status,
        200,
        `${stage} legacy transfer search status`,
      );
      return body.data.transactions.map((transaction) => transaction.id);
    };
    assert(
      (await legacyTransferSearch("Uncategorized")).includes(gmailTransferId),
      `${stage} legacy transfer not presented as Uncategorized`,
    );
    assert(
      !(await legacyTransferSearch("Expense A")).includes(gmailTransferId),
      `${stage} legacy transfer stale category leaked into search`,
    );

    const gmailTransferBeforeUpdate = await transactionRow(gmailTransferId);
    const gmailTransferCategoryUpdate = await request<TransactionData>(
      "PATCH",
      `/transactions/${gmailTransferId}`,
      tokenA,
      { categoryId: expenseCategory },
    );
    expectEqual(
      gmailTransferCategoryUpdate.response.status,
      200,
      `${stage} explicit transfer category normalization status`,
    );
    expectEqual(
      gmailTransferCategoryUpdate.body.data.transaction.categoryId,
      null,
      `${stage} explicit transfer category normalization`,
    );
    expectEqual(
      gmailTransferCategoryUpdate.body.data.transaction.kind,
      "transfer",
      `${stage} explicit transfer category changed kind`,
    );
    expectEqual(
      gmailTransferCategoryUpdate.body.data.transaction.amount,
      gmailTransferBeforeUpdate.amount,
      `${stage} explicit transfer category changed amount`,
    );
    expectEqual(
      (await transactionRow(gmailTransferId)).category_id,
      null,
      `${stage} persisted explicit transfer category normalization`,
    );

    await Bun.sleep(5);
    const gmailIncomeUpdate = await request<TransactionData>(
      "PATCH",
      `/transactions/${gmailIncomeId}`,
      tokenA,
      { amount: 95_000 },
    );
    expectEqual(
      gmailIncomeUpdate.response.status,
      200,
      `${stage} income status mismatch`,
    );
    expectEqual(
      gmailIncomeUpdate.body.data.transaction.kind,
      "income",
      `${stage} income kind changed`,
    );
    expectEqual(
      gmailIncomeUpdate.body.data.transaction.categoryId,
      incomeCategory,
      `${stage} income category changed`,
    );
    const persistedGmailIncome = await transactionRow(gmailIncomeId);
    expectEqual(
      persistedGmailIncome.amount,
      95_000,
      `${stage} income amount mismatch`,
    );
    expectEqual(
      persistedGmailIncome.local_modified_at,
      persistedGmailIncome.updated_at,
      `${stage} income marker mismatch`,
    );

    const gmailTransferUpdate = await request<TransactionData>(
      "PATCH",
      `/transactions/${gmailTransferId}`,
      tokenA,
      { amount: 120_000 },
    );
    expectEqual(
      gmailTransferUpdate.response.status,
      200,
      `${stage} transfer status mismatch`,
    );
    expectEqual(
      gmailTransferUpdate.body.data.transaction.kind,
      "transfer",
      `${stage} transfer kind changed`,
    );
    expectEqual(
      gmailTransferUpdate.body.data.transaction.categoryId,
      null,
      `${stage} transfer category mismatch`,
    );
    const persistedGmailTransfer = await transactionRow(gmailTransferId);
    expectEqual(
      persistedGmailTransfer.amount,
      120_000,
      `${stage} transfer amount mismatch`,
    );
    expectEqual(
      persistedGmailTransfer.local_modified_at,
      persistedGmailTransfer.updated_at,
      `${stage} transfer marker mismatch`,
    );
    expectEqual(
      persistedGmailTransfer.raw_event_id,
      transferRawEventId,
      `${stage} transfer raw_event_id changed`,
    );
    expectEqual(
      persistedGmailTransfer.external_ref,
      "WALLET-TRANSFER",
      `${stage} transfer external_ref changed`,
    );

    stage = "update isolation";
    const minimalBeforeIsolation = await transactionRow(minimal.id);
    await expectTransactionError(
      "PATCH",
      `/transactions/${minimal.id}`,
      tokenB,
      { amount: 1 },
      404,
      "Transaction not found",
      "transaction_not_found",
    );
    expectJsonEqual(
      await transactionRow(minimal.id),
      minimalBeforeIsolation,
      "Cross-tenant update changed a row",
    );
    await expectTransactionError(
      "PATCH",
      `/transactions/${crypto.randomUUID()}`,
      tokenA,
      { amount: 1_000 },
      404,
      "Transaction not found",
      "transaction_not_found",
    );
    const readOnlyDeleteAutomaticIds = [scheduledActiveId];
    const deletedAutomaticIds = [gmailDeletedId, scheduledDeletedId];
    const automaticSnapshots = new Map<string, TransactionRow>();
    for (const automaticId of [
      ...readOnlyDeleteAutomaticIds,
      ...deletedAutomaticIds,
    ]) {
      automaticSnapshots.set(automaticId, await transactionRow(automaticId));
    }
    for (const automaticId of deletedAutomaticIds) {
      await expectTransactionError(
        "PATCH",
        `/transactions/${automaticId}`,
        tokenA,
        { amount: 2_000 },
        404,
        "Transaction not found",
        "transaction_not_found",
      );
      expectJsonEqual(
        await transactionRow(automaticId),
        automaticSnapshots.get(automaticId),
        `Update changed deleted automatic transaction ${automaticId}`,
      );
    }

    stage = "delete";
    const guardedCategory = await createCategory(tokenA, "Guarded A", "expense");
    const guardedTransaction = await createTransaction(tokenA, {
      categoryId: guardedCategory,
      kind: "expense",
      amount: 6_000,
      postedAt: "2026-12-19T00:00:00Z",
    });
    const beforeDelete = await transactionRow(guardedTransaction.id);
    await Bun.sleep(5);
    const deleteResult = await request<null>(
      "DELETE",
      `/transactions/${guardedTransaction.id}`,
      tokenA,
    );
    expectEqual(deleteResult.response.status, 200, "Delete status mismatch");
    expectEqual(
      deleteResult.body.message,
      "Transaction deleted",
      "Delete message mismatch",
    );
    expectEqual(deleteResult.body.data, null, "Delete data mismatch");
    const deletedRow = await transactionRow(guardedTransaction.id);
    expectEqual(typeof deletedRow.deleted_at, "string", "Delete was not soft");
    assert(
      deletedRow.deleted_at !== null &&
        Date.parse(deletedRow.deleted_at) > Date.parse(beforeDelete.updated_at),
      "Delete did not change deleted_at",
    );
    expectEqual(
      deletedRow.deleted_at,
      deletedRow.updated_at,
      "Delete timestamps differ",
    );
    expectEqual(
      deletedRow.category_id,
      guardedCategory,
      "Delete dropped the category reference",
    );
    expectEqual(deletedRow.origin, "manual", "Delete changed origin");
    expectEqual(
      deletedRow.local_modified_at,
      null,
      "Manual delete stamped the local mutation marker",
    );
    await expectTransactionError(
      "GET",
      `/transactions/${guardedTransaction.id}`,
      tokenA,
      undefined,
      404,
      "Transaction not found",
      "transaction_not_found",
    );
    const listAfterDelete = await request<TransactionListData>(
      "GET",
      "/transactions?limit=100",
      tokenA,
    );
    expectEqual(listAfterDelete.response.status, 200, "Post-delete list status");
    assert(
      !listAfterDelete.body.data.transactions.some(
        (transaction) => transaction.id === guardedTransaction.id,
      ),
      "Deleted transaction remains in list",
    );
    await expectTransactionError(
      "DELETE",
      `/transactions/${guardedTransaction.id}`,
      tokenA,
      undefined,
      404,
      "Transaction not found",
      "transaction_not_found",
    );

    stage = "category guard release";
    const categoryKindChange = await request<{
      category: { id: string; kind: string };
    }>("PATCH", `/categories/${guardedCategory}`, tokenA, { kind: "income" });
    expectEqual(
      categoryKindChange.response.status,
      200,
      "Soft-deleted transaction still blocks category kind change",
    );
    expectEqual(
      categoryKindChange.body.data.category.kind,
      "income",
      "Category kind did not change",
    );

    stage = "delete isolation";
    const minimalBeforeDelete = await transactionRow(minimal.id);
    await expectTransactionError(
      "DELETE",
      `/transactions/${minimal.id}`,
      tokenB,
      undefined,
      404,
      "Transaction not found",
      "transaction_not_found",
    );
    expectJsonEqual(
      await transactionRow(minimal.id),
      minimalBeforeDelete,
      "Cross-tenant delete changed a row",
    );
    await expectTransactionError(
      "DELETE",
      `/transactions/${crypto.randomUUID()}`,
      tokenA,
      undefined,
      404,
      "Transaction not found",
      "transaction_not_found",
    );
    for (const automaticId of readOnlyDeleteAutomaticIds) {
      await expectTransactionError(
        "DELETE",
        `/transactions/${automaticId}`,
        tokenA,
        undefined,
        409,
        "Transaction is read-only",
        "transaction_read_only",
      );
      expectJsonEqual(
        await transactionRow(automaticId),
        automaticSnapshots.get(automaticId),
        `Delete changed automatic transaction ${automaticId}`,
      );
    }
    for (const automaticId of deletedAutomaticIds) {
      await expectTransactionError(
        "DELETE",
        `/transactions/${automaticId}`,
        tokenA,
        undefined,
        404,
        "Transaction not found",
        "transaction_not_found",
      );
      expectJsonEqual(
        await transactionRow(automaticId),
        automaticSnapshots.get(automaticId),
        `Delete changed deleted automatic transaction ${automaticId}`,
      );
    }

    stage = "gmail delete";
    await expectTransactionError(
      "DELETE",
      `/transactions/${gmailTransferId}`,
      tokenB,
      undefined,
      404,
      "Transaction not found",
      "transaction_not_found",
    );
    expectEqual(
      (await transactionRow(gmailTransferId)).deleted_at,
      null,
      "Cross-tenant Gmail delete soft-deleted the row",
    );
    const gmailIncomeBeforeDelete = await transactionRow(gmailIncomeId);
    const gmailExpenseBeforeDelete = await transactionRow(gmailExpenseId);
    await Bun.sleep(5);
    const gmailExpenseDelete = await request<null>(
      "DELETE",
      `/transactions/${gmailExpenseId}`,
      tokenA,
    );
    expectEqual(
      gmailExpenseDelete.response.status,
      200,
      `${stage} expense delete status mismatch`,
    );
    expectEqual(
      gmailExpenseDelete.body.message,
      "Transaction deleted",
      `${stage} expense delete message mismatch`,
    );
    expectEqual(gmailExpenseDelete.body.data, null, `${stage} delete data`);
    const deletedGmailExpense = await transactionRow(gmailExpenseId);
    expectEqual(
      typeof deletedGmailExpense.deleted_at,
      "string",
      `${stage} Gmail delete was not soft`,
    );
    expectEqual(
      deletedGmailExpense.updated_at,
      deletedGmailExpense.deleted_at,
      `${stage} delete timestamps differ`,
    );
    expectEqual(
      deletedGmailExpense.local_modified_at,
      deletedGmailExpense.deleted_at,
      `${stage} delete marker mismatch`,
    );
    assert(
      deletedGmailExpense.deleted_at !== null &&
        Date.parse(deletedGmailExpense.deleted_at) >
          Date.parse(gmailExpenseBeforeDelete.updated_at),
      `${stage} delete did not advance timestamps`,
    );
    expectEqual(deletedGmailExpense.kind, "expense", `${stage} delete changed kind`);
    expectEqual(
      deletedGmailExpense.category_id,
      null,
      `${stage} delete changed category`,
    );
    expectEqual(
      deletedGmailExpense.raw_event_id,
      activeRawEventId,
      `${stage} delete changed raw_event_id`,
    );
    expectEqual(
      deletedGmailExpense.parser_id,
      "bca",
      `${stage} delete changed parser_id`,
    );
    expectEqual(
      deletedGmailExpense.external_ref,
      "GMAIL-EXPENSE-MUTABLE",
      `${stage} delete changed external_ref`,
    );
    expectJsonEqual(
      await transactionRow(gmailIncomeId),
      gmailIncomeBeforeDelete,
      "Gmail expense delete changed its sibling",
    );
    await expectTransactionError(
      "GET",
      `/transactions/${gmailExpenseId}`,
      tokenA,
      undefined,
      404,
      "Transaction not found",
      "transaction_not_found",
    );
    await expectTransactionError(
      "DELETE",
      `/transactions/${gmailExpenseId}`,
      tokenA,
      undefined,
      404,
      "Transaction not found",
      "transaction_not_found",
    );

    const gmailTransferBeforeDelete = await transactionRow(gmailTransferId);
    await Bun.sleep(5);
    const gmailIncomeDelete = await request<null>(
      "DELETE",
      `/transactions/${gmailIncomeId}`,
      tokenA,
    );
    expectEqual(
      gmailIncomeDelete.response.status,
      200,
      `${stage} income delete status mismatch`,
    );
    const deletedGmailIncome = await transactionRow(gmailIncomeId);
    expectEqual(
      deletedGmailIncome.updated_at,
      deletedGmailIncome.deleted_at,
      `${stage} income delete timestamps differ`,
    );
    expectEqual(
      deletedGmailIncome.local_modified_at,
      deletedGmailIncome.deleted_at,
      `${stage} income delete marker mismatch`,
    );
    expectEqual(
      deletedGmailIncome.kind,
      "income",
      `${stage} income delete changed kind`,
    );
    expectJsonEqual(
      await transactionRow(gmailTransferId),
      gmailTransferBeforeDelete,
      "Gmail income delete changed its sibling",
    );

    await Bun.sleep(5);
    const gmailTransferDelete = await request<null>(
      "DELETE",
      `/transactions/${gmailTransferId}`,
      tokenA,
    );
    expectEqual(
      gmailTransferDelete.response.status,
      200,
      `${stage} transfer delete status mismatch`,
    );
    const deletedGmailTransfer = await transactionRow(gmailTransferId);
    expectEqual(
      deletedGmailTransfer.updated_at,
      deletedGmailTransfer.deleted_at,
      `${stage} transfer delete timestamps differ`,
    );
    expectEqual(
      deletedGmailTransfer.local_modified_at,
      deletedGmailTransfer.deleted_at,
      `${stage} transfer delete marker mismatch`,
    );
    expectEqual(
      deletedGmailTransfer.kind,
      "transfer",
      `${stage} transfer delete changed kind`,
    );
    expectEqual(
      deletedGmailTransfer.external_ref,
      "WALLET-TRANSFER",
      `${stage} transfer delete changed external_ref`,
    );
    const listAfterGmailDelete = await request<TransactionListData>(
      "GET",
      "/transactions?limit=100",
      tokenA,
    );
    expectEqual(
      listAfterGmailDelete.response.status,
      200,
      `${stage} post-delete list status`,
    );
    for (const deletedGmailId of [
      gmailExpenseId,
      gmailIncomeId,
      gmailTransferId,
    ]) {
      assert(
        !listAfterGmailDelete.body.data.transactions.some(
          (transaction) => transaction.id === deletedGmailId,
        ),
        `${stage} deleted Gmail transaction ${deletedGmailId} remains listed`,
      );
    }

    stage = "list date filters";
    const dateUser = {
      id: crypto.randomUUID(),
      googleSub: "transaction-integration-user-date",
      email: "transaction-date@example.com",
      createdAt: nowAt,
      updatedAt: nowAt,
    };
    const dateToken = "transaction-integration-token-date";
    await db.insert(users).values(dateUser);
    await db.insert(sessions).values({
      tokenHash: await sha256Hex(dateToken),
      userId: dateUser.id,
      expiresAt: isoFromEpoch(now + 3_600_000),
      createdAt: nowAt,
    });
    await seedTransactions([
      {
        id: "date-dec",
        userId: dateUser.id,
        kind: "expense",
        postedAt: "2025-12-31T16:59:59.999Z",
        origin: "manual",
      },
      {
        id: "date-jan-start",
        userId: dateUser.id,
        kind: "expense",
        postedAt: "2025-12-31T17:00:00.000Z",
        origin: "manual",
      },
      {
        id: "date-jan-end",
        userId: dateUser.id,
        kind: "expense",
        postedAt: "2026-01-31T16:59:59.999Z",
        origin: "manual",
      },
      {
        id: "date-feb-start",
        userId: dateUser.id,
        kind: "expense",
        postedAt: "2026-01-31T17:00:00.000Z",
        origin: "manual",
      },
      {
        id: "date-future",
        userId: dateUser.id,
        kind: "expense",
        postedAt: "2027-01-15T05:00:00.000Z",
        origin: "manual",
      },
    ]);
    const dateTransferRawEventId = crypto.randomUUID();
    await db.insert(rawEvents).values({
      id: dateTransferRawEventId,
      userId: dateUser.id,
      source: "bca",
      externalId: "date-filter-transfer",
      receivedAt: "2026-01-15T05:00:00.000Z",
      rawEmail: "synthetic date filter transfer",
      status: "parsed",
      parserId: "bca",
      parserVersion: "bca-html-v3",
      errorReason: null,
      processedAt: nowAt,
      createdAt: nowAt,
    });
    await seedTransactions([
      {
        id: "date-jan-transfer",
        userId: dateUser.id,
        kind: "transfer",
        postedAt: "2026-01-15T05:00:00.000Z",
        origin: "gmail",
        rawEventId: dateTransferRawEventId,
        externalRef: "date-jan-transfer",
      },
    ]);

    const expectDateList = async (
      path: string,
      expectedIds: string[],
      expectedLimit = 100,
      expectedOffset = 0,
    ): Promise<void> => {
      const { response, body } = await request<TransactionListData>(
        "GET",
        path,
        dateToken,
      );
      expectEqual(response.status, 200, `${stage} status mismatch`);
      expectEqual(body.message, "Transactions", `${stage} message mismatch`);
      expectEqual(body.data.limit, expectedLimit, `${stage} limit mismatch`);
      expectEqual(body.data.offset, expectedOffset, `${stage} offset mismatch`);
      expectJsonEqual(
        body.data.transactions.map((transaction) => transaction.id),
        expectedIds,
        `${stage} transaction IDs mismatch`,
      );
    };

    await expectDateList("/transactions?month=2026-01&limit=100", [
      "date-jan-end",
      "date-jan-transfer",
      "date-jan-start",
    ]);
    await expectDateList("/transactions?month=2026-01&limit=100&order=asc", [
      "date-jan-start",
      "date-jan-transfer",
      "date-jan-end",
    ]);
    await expectDateList(
      "/transactions?month=2026-01&limit=1&offset=1&order=asc",
      ["date-jan-transfer"],
      1,
      1,
    );
    await expectDateList("/transactions?month=2026-01&limit=100&order=desc", [
      "date-jan-end",
      "date-jan-transfer",
      "date-jan-start",
    ]);
    await expectDateList("/transactions?date=2026-01-01&limit=100", [
      "date-jan-start",
    ]);
    await expectDateList(
      "/transactions?month=2026-01&date=2026-01-01&limit=100",
      ["date-jan-start"],
    );
    await expectDateList(
      "/transactions?date=2026-02-01&month=2026-01&limit=100",
      [],
    );
    await expectDateList(
      "/transactions?month=2026-01&limit=1&offset=1",
      ["date-jan-transfer"],
      1,
      1,
    );
    await expectDateList("/transactions?month=2027-01&limit=100", [
      "date-future",
    ]);

    stage = "search fixtures";
    const searchUser = {
      id: crypto.randomUUID(),
      googleSub: "transaction-integration-user-search",
      email: "transaction-search@example.com",
      createdAt: nowAt,
      updatedAt: nowAt,
    };
    const searchToken = "transaction-integration-token-search";
    await db.insert(users).values(searchUser);
    await db.insert(sessions).values({
      tokenHash: await sha256Hex(searchToken),
      userId: searchUser.id,
      expiresAt: isoFromEpoch(now + 3_600_000),
      createdAt: nowAt,
    });
    const groceriesCategory = await createCategory(
      searchToken,
      "Groceries",
      "expense",
    );
    const salaryCategory = await createCategory(searchToken, "Salary", "income");
    const staleCategoryId = crypto.randomUUID();
    const foreignCategoryId = crypto.randomUUID();
    await db.insert(categories).values([
      {
        id: staleCategoryId,
        userId: searchUser.id,
        name: "Stale Category",
        kind: "expense",
        createdAt: nowAt,
        updatedAt: nowAt,
        deletedAt: nowAt,
      },
      {
        id: foreignCategoryId,
        userId: userB.id,
        name: "Secret Category",
        kind: "expense",
        createdAt: nowAt,
        updatedAt: nowAt,
        deletedAt: null,
      },
    ]);
    const searchRawEventId = crypto.randomUUID();
    await db.insert(rawEvents).values({
      id: searchRawEventId,
      userId: searchUser.id,
      source: "bca",
      externalId: "search-gmail",
      receivedAt: nowAt,
      rawEmail: "raw search gmail",
      parserId: "bca",
      createdAt: nowAt,
    });
    const searchScheduleId = crypto.randomUUID();
    await db.insert(incomeSchedules).values({
      id: searchScheduleId,
      userId: searchUser.id,
      amount: 500_000,
      currency: "IDR",
      description: "Search schedule",
      dayOfMonth: 15,
      timeOfDay: "00:00",
      createdAt: nowAt,
      updatedAt: nowAt,
    });

    const searchInstant = "2026-06-15T05:30:00.000Z";
    const searchInstantMs = Date.parse(searchInstant);
    const searchMinutesAgo = (minutes: number): string =>
      new Date(searchInstantMs - minutes * 60_000).toISOString();
    const fixtureIds = {
      starbucks: crypto.randomUUID(),
      blue: crypto.randomUUID(),
      noMerchant: crypto.randomUUID(),
      transfer: crypto.randomUUID(),
      gmail: crypto.randomUUID(),
      scheduled: crypto.randomUUID(),
      percent: crypto.randomUUID(),
      underscore: crypto.randomUUID(),
      rentJune: crypto.randomUUID(),
      deleted: crypto.randomUUID(),
      otherUser: crypto.randomUUID(),
      foreignCategory: crypto.randomUUID(),
      staleCategory: crypto.randomUUID(),
      income: crypto.randomUUID(),
      rentJuly: crypto.randomUUID(),
    };
    await seedTransactions([
      {
        id: fixtureIds.starbucks,
        userId: searchUser.id,
        kind: "expense",
        amount: 250_000,
        merchant: "STARBUCKS",
        categoryId: groceriesCategory,
        postedAt: searchInstant,
        origin: "manual",
      },
      {
        id: fixtureIds.blue,
        userId: searchUser.id,
        kind: "expense",
        amount: 45_000,
        merchant: "blue bottle",
        categoryId: groceriesCategory,
        postedAt: searchMinutesAgo(1),
        origin: "manual",
      },
      {
        id: fixtureIds.noMerchant,
        userId: searchUser.id,
        kind: "expense",
        amount: 10_000,
        merchant: null,
        categoryId: null,
        postedAt: searchMinutesAgo(2),
        origin: "manual",
      },
      {
        id: fixtureIds.transfer,
        userId: searchUser.id,
        kind: "transfer",
        amount: 90_000,
        merchant: null,
        categoryId: null,
        postedAt: searchMinutesAgo(3),
        origin: "gmail",
        rawEventId: searchRawEventId,
      },
      {
        id: fixtureIds.gmail,
        userId: searchUser.id,
        kind: "expense",
        amount: 12_000,
        merchant: "Gmail Vendor",
        categoryId: null,
        postedAt: searchMinutesAgo(4),
        origin: "gmail",
        rawEventId: searchRawEventId,
      },
      {
        id: fixtureIds.scheduled,
        userId: searchUser.id,
        kind: "income",
        amount: 500_000,
        merchant: "Scheduled Client",
        categoryId: null,
        postedAt: searchMinutesAgo(5),
        origin: "scheduled",
        incomeScheduleId: searchScheduleId,
        scheduledFor: "2026-06-15",
      },
      {
        id: fixtureIds.percent,
        userId: searchUser.id,
        kind: "expense",
        amount: 20_000,
        merchant: "Diskon 50% SALE",
        categoryId: null,
        postedAt: searchMinutesAgo(6),
        origin: "manual",
      },
      {
        id: fixtureIds.underscore,
        userId: searchUser.id,
        kind: "expense",
        amount: 21_000,
        merchant: "promo_2026",
        categoryId: null,
        postedAt: searchMinutesAgo(7),
        origin: "manual",
      },
      {
        id: fixtureIds.rentJune,
        userId: searchUser.id,
        kind: "expense",
        amount: 3_000_000,
        merchant: "Monthly Rent",
        categoryId: null,
        postedAt: searchMinutesAgo(8),
        origin: "manual",
      },
      {
        id: fixtureIds.deleted,
        userId: searchUser.id,
        kind: "expense",
        amount: 5_000,
        merchant: "Phantom Merchant",
        categoryId: null,
        postedAt: searchMinutesAgo(9),
        origin: "manual",
        deletedAt: nowAt,
      },
      {
        id: fixtureIds.otherUser,
        userId: userB.id,
        kind: "expense",
        amount: 6_000,
        merchant: "Phantom Cross",
        categoryId: null,
        postedAt: searchMinutesAgo(10),
        origin: "manual",
      },
      {
        id: fixtureIds.foreignCategory,
        userId: searchUser.id,
        kind: "expense",
        amount: 30_000,
        merchant: "Foreign Category",
        categoryId: foreignCategoryId,
        postedAt: searchMinutesAgo(11),
        origin: "manual",
      },
      {
        id: fixtureIds.staleCategory,
        userId: searchUser.id,
        kind: "expense",
        amount: 31_000,
        merchant: "Stale Owner",
        categoryId: staleCategoryId,
        postedAt: searchMinutesAgo(12),
        origin: "manual",
      },
      {
        id: fixtureIds.income,
        userId: searchUser.id,
        kind: "income",
        amount: 1_500_000,
        merchant: "Employer",
        categoryId: salaryCategory,
        postedAt: "2026-06-14T02:00:00.000Z",
        origin: "manual",
      },
      {
        id: fixtureIds.rentJuly,
        userId: searchUser.id,
        kind: "expense",
        amount: 3_000_000,
        merchant: "Monthly Rent",
        categoryId: null,
        postedAt: "2026-07-10T03:00:00.000Z",
        origin: "manual",
      },
    ]);

    stage = "search";
    const requestSearch = async (
      search: string,
      extra = "",
    ): Promise<TransactionListData> => {
      const { response, body } = await request<TransactionListData>(
        "GET",
        `/transactions?search=${encodeURIComponent(search)}${extra}`,
        searchToken,
      );
      expectEqual(response.status, 200, `${stage} status mismatch`);
      expectEqual(body.message, "Transactions", `${stage} message mismatch`);
      return body.data;
    };
    const expectSearchIds = async (
      search: string,
      expectedIds: string[],
      extra = "",
    ): Promise<void> => {
      const data = await requestSearch(search, extra);
      expectJsonEqual(
        data.transactions.map((transaction) => transaction.id),
        expectedIds,
        `${stage} search ${JSON.stringify(search)} IDs mismatch`,
      );
      for (const transaction of data.transactions) {
        expectTransactionJson(transaction, `${stage} search item`);
      }
    };

    const unfiltered = await request<TransactionListData>(
      "GET",
      "/transactions?limit=100",
      searchToken,
    );
    expectEqual(unfiltered.response.status, 200, `${stage} unfiltered status`);
    const unfilteredIds = unfiltered.body.data.transactions.map(
      (transaction) => transaction.id,
    );
    for (const blankSearch of ["", "   "]) {
      const blank = await requestSearch(blankSearch, "&limit=100");
      expectJsonEqual(
        blank.transactions.map((transaction) => transaction.id),
        unfilteredIds,
        `${stage} blank search ${JSON.stringify(blankSearch)} changed results`,
      );
    }

    await expectSearchIds("starbucks", [fixtureIds.starbucks]);
    await expectSearchIds("STARBUCKS", [fixtureIds.starbucks]);
    await expectSearchIds("  starbucks  ", [fixtureIds.starbucks]);
    await expectSearchIds("blue bottle", [fixtureIds.blue]);
    await expectSearchIds("BLUE BOTTLE", [fixtureIds.blue]);
    await expectSearchIds("groceries", [
      fixtureIds.starbucks,
      fixtureIds.blue,
    ]);
    await expectSearchIds("GROCERIES", [
      fixtureIds.starbucks,
      fixtureIds.blue,
    ]);
    await expectSearchIds("salary", [fixtureIds.income]);
    await expectSearchIds("Stale Category", []);
    await expectSearchIds("Secret Category", []);
    await expectSearchIds("No merchant", [
      fixtureIds.noMerchant,
      fixtureIds.transfer,
    ]);
    await expectSearchIds("Uncategorized", [
      fixtureIds.rentJuly,
      fixtureIds.noMerchant,
      fixtureIds.transfer,
      fixtureIds.gmail,
      fixtureIds.scheduled,
      fixtureIds.percent,
      fixtureIds.underscore,
      fixtureIds.rentJune,
      fixtureIds.foreignCategory,
      fixtureIds.staleCategory,
    ]);
    await expectSearchIds("Income", [
      fixtureIds.scheduled,
      fixtureIds.income,
    ]);
    await expectSearchIds("Expense", [
      fixtureIds.rentJuly,
      fixtureIds.starbucks,
      fixtureIds.blue,
      fixtureIds.noMerchant,
      fixtureIds.gmail,
      fixtureIds.percent,
      fixtureIds.underscore,
      fixtureIds.rentJune,
      fixtureIds.foreignCategory,
      fixtureIds.staleCategory,
    ]);
    await expectSearchIds("Transfer", [fixtureIds.transfer]);
    await expectSearchIds("Gmail", [fixtureIds.transfer, fixtureIds.gmail]);
    await expectSearchIds("Scheduled", [fixtureIds.scheduled]);
    await expectSearchIds("Manual", [
      fixtureIds.rentJuly,
      fixtureIds.starbucks,
      fixtureIds.blue,
      fixtureIds.noMerchant,
      fixtureIds.percent,
      fixtureIds.underscore,
      fixtureIds.rentJune,
      fixtureIds.foreignCategory,
      fixtureIds.staleCategory,
      fixtureIds.income,
    ]);
    await expectSearchIds("Rp 250.000", [fixtureIds.starbucks]);
    await expectSearchIds("+Rp 1.500.000", [fixtureIds.income]);
    await expectSearchIds("\u2212Rp 250.000", [fixtureIds.starbucks]);
    await expectSearchIds("+Rp 250.000", []);
    await expectSearchIds("\u2212Rp 1.500.000", []);
    await expectSearchIds("Rp 90.000", [fixtureIds.transfer]);
    await expectSearchIds("+Rp 90.000", []);
    await expectSearchIds("\u2212Rp 90.000", []);
    await expectSearchIds("14 Jun 2026", [fixtureIds.income]);
    await expectSearchIds("12:30", [fixtureIds.starbucks]);
    await expectSearchIds("09:00", [fixtureIds.income]);
    await expectSearchIds("05:30", []);
    await expectSearchIds("2026-06-15", []);
    await expectSearchIds("2026-06-15T05:30", []);
    await expectSearchIds("2026-06-14", []);
    await expectSearchIds("2026-07-10", []);
    await expectSearchIds("05:30:00", []);
    const june15Ids = (
      await requestSearch("15 Jun 2026")
    ).transactions.map((transaction) => transaction.id);
    assert(
      june15Ids.includes(fixtureIds.starbucks),
      "Display date search omitted the matching June transaction",
    );
    assert(
      !june15Ids.includes(fixtureIds.income),
      "Display date search matched a different visible day",
    );
    await expectSearchIds("%", [fixtureIds.percent]);
    await expectSearchIds("_", [fixtureIds.underscore]);
    await expectSearchIds("50%", [fixtureIds.percent]);
    await expectSearchIds("promo_2026", [fixtureIds.underscore]);
    await expectSearchIds("phantom", []);
    await expectSearchIds("Phantom Merchant", []);
    await expectSearchIds("Phantom Cross", []);
    await expectSearchIds("monthly rent", [
      fixtureIds.rentJuly,
      fixtureIds.rentJune,
    ]);
    await expectSearchIds(
      "monthly rent",
      [fixtureIds.rentJune, fixtureIds.rentJuly],
      "&order=asc",
    );
    await expectSearchIds("monthly rent", [fixtureIds.rentJune], "&month=2026-06");
    await expectSearchIds("monthly rent", [fixtureIds.rentJuly], "&month=2026-07");
    await expectSearchIds("monthly rent", [], "&month=2026-05");
    await expectSearchIds("monthly rent", [fixtureIds.rentJune], "&date=2026-06-15");
    await expectSearchIds("monthly rent", [], "&date=2026-06-16");
    await expectSearchIds(
      "monthly rent",
      [fixtureIds.rentJune],
      "&month=2026-06&date=2026-06-15",
    );
    await expectSearchIds("250000", []);
    await expectSearchIds("1500000", []);
    await expectSearchIds("IDR", []);
    await expectSearchIds("USD", []);
    await expectSearchIds("x".repeat(100), []);
    await expectValidation(
      "GET",
      `/transactions?search=${"x".repeat(101)}`,
    );
    const filteredAscendingPage = await requestSearch(
      "monthly rent",
      "&limit=1&offset=1&order=asc",
    );
    expectJsonEqual(
      filteredAscendingPage.transactions.map((transaction) => transaction.id),
      [fixtureIds.rentJuly],
      `${stage} ascending filtered offset mismatch`,
    );
    const filteredPage = await requestSearch("monthly rent", "&limit=1&offset=1");
    expectEqual(filteredPage.limit, 1, `${stage} filtered limit metadata`);
    expectEqual(filteredPage.offset, 1, `${stage} filtered offset metadata`);
    expectJsonEqual(
      filteredPage.transactions.map((transaction) => transaction.id),
      [fixtureIds.rentJune],
      `${stage} filtered offset mismatch`,
    );
    expectJsonEqual(
      (
        await requestSearch("monthly rent", "&limit=5&offset=2")
      ).transactions.map((transaction) => transaction.id),
      [],
      `${stage} filtered offset past end mismatch`,
    );

    stage = "search keyset fixtures";
    const keysetUser = {
      id: crypto.randomUUID(),
      googleSub: "transaction-integration-user-keyset",
      email: "transaction-keyset@example.com",
      createdAt: nowAt,
      updatedAt: nowAt,
    };
    const keysetToken = "transaction-integration-token-keyset";
    await db.insert(users).values(keysetUser);
    await db.insert(sessions).values({
      tokenHash: await sha256Hex(keysetToken),
      userId: keysetUser.id,
      expiresAt: isoFromEpoch(now + 3_600_000),
      createdAt: nowAt,
    });
    const keysetPostedAt = "2025-08-01T00:00:00.000Z";
    const keysetExpectedIds = Array.from(
      { length: 260 },
      (_, index) => `batch-${String(index).padStart(3, "0")}`,
    )
      .sort()
      .reverse();
    const keysetRows = keysetExpectedIds.map((id) => ({
      id,
      userId: keysetUser.id,
      kind: "expense" as const,
      amount: 1_000,
      merchant: "Batch Match",
      postedAt: keysetPostedAt,
      origin: "manual" as const,
    }));
    await seedTransactions(keysetRows);
    const keysetExcludedIds = [
      "batch-newer-1",
      "batch-newer-2",
      "batch-newer-3",
      "batch-other-user",
      "batch-deleted",
      "batch-date-outside",
    ];
    await seedTransactions([
      {
        id: "batch-newer-1",
        userId: keysetUser.id,
        kind: "expense",
        postedAt: "2025-08-01T03:00:00.000Z",
        origin: "manual",
        merchant: "Unrelated Newer",
      },
      {
        id: "batch-newer-2",
        userId: keysetUser.id,
        kind: "expense",
        postedAt: "2025-08-01T02:00:00.000Z",
        origin: "manual",
        merchant: "Unrelated Newer",
      },
      {
        id: "batch-newer-3",
        userId: keysetUser.id,
        kind: "expense",
        postedAt: "2025-08-01T01:00:00.000Z",
        origin: "manual",
        merchant: "Unrelated Newer",
      },
      {
        id: "batch-other-user",
        userId: userB.id,
        kind: "expense",
        postedAt: keysetPostedAt,
        origin: "manual",
        merchant: "Batch Match",
      },
      {
        id: "batch-deleted",
        userId: keysetUser.id,
        kind: "expense",
        postedAt: keysetPostedAt,
        origin: "manual",
        merchant: "Batch Match",
        deletedAt: nowAt,
      },
      {
        id: "batch-date-outside",
        userId: keysetUser.id,
        kind: "expense",
        postedAt: "2025-08-05T00:00:00.000Z",
        origin: "manual",
        merchant: "Batch Match",
      },
    ]);

    stage = "search keyset";
    const keysetSearch = "batch match";
    const requestKeysetPage = async (
      limit: number,
      offset: number,
      order?: "asc" | "desc",
    ): Promise<TransactionJson[]> => {
      const orderQuery = order === undefined ? "" : `&order=${order}`;
      const { response, body } = await request<TransactionListData>(
        "GET",
        `/transactions?search=${encodeURIComponent(keysetSearch)}&date=2025-08-01&limit=${limit}&offset=${offset}${orderQuery}`,
        keysetToken,
      );
      expectEqual(response.status, 200, `${stage} status mismatch`);
      expectEqual(body.message, "Transactions", `${stage} message mismatch`);
      expectEqual(body.data.limit, limit, `${stage} limit metadata`);
      expectEqual(body.data.offset, offset, `${stage} offset metadata`);
      return body.data.transactions;
    };
    const keysetPageIds = async (
      limit: number,
      offset: number,
      order?: "asc" | "desc",
    ): Promise<string[]> =>
      (await requestKeysetPage(limit, offset, order)).map(
        (transaction) => transaction.id,
      );

    const firstKeysetPage = await requestKeysetPage(100, 0);
    expectEqual(firstKeysetPage.length, 100, `${stage} first page size`);
    expectJsonEqual(
      firstKeysetPage.map((transaction) => transaction.id),
      keysetExpectedIds.slice(0, 100),
      `${stage} first page IDs mismatch`,
    );
    const secondKeysetPage = await requestKeysetPage(100, 100);
    expectEqual(secondKeysetPage.length, 100, `${stage} second page size`);
    expectJsonEqual(
      secondKeysetPage.map((transaction) => transaction.id),
      keysetExpectedIds.slice(100, 200),
      `${stage} second page IDs mismatch`,
    );
    const thirdKeysetPage = await requestKeysetPage(100, 200);
    expectEqual(thirdKeysetPage.length, 60, `${stage} third page size`);
    expectJsonEqual(
      thirdKeysetPage.map((transaction) => transaction.id),
      keysetExpectedIds.slice(200),
      `${stage} third page IDs mismatch`,
    );
    const allKeysetIds = [
      ...firstKeysetPage,
      ...secondKeysetPage,
      ...thirdKeysetPage,
    ].map((transaction) => transaction.id);
    expectJsonEqual(
      allKeysetIds,
      keysetExpectedIds,
      `${stage} concatenated pages mismatch`,
    );
    expectEqual(
      new Set(allKeysetIds).size,
      keysetExpectedIds.length,
      `${stage} pages contain duplicate rows`,
    );
    for (const transaction of [
      ...firstKeysetPage,
      ...secondKeysetPage,
      ...thirdKeysetPage,
    ]) {
      expectEqual(
        transaction.merchant,
        "Batch Match",
        `${stage} nonmatching row returned`,
      );
    }
    expectJsonEqual(
      await keysetPageIds(20, 240),
      keysetExpectedIds.slice(240),
      `${stage} boundary page mismatch`,
    );
    expectJsonEqual(
      await keysetPageIds(20, 259),
      [keysetExpectedIds[259]],
      `${stage} final row page mismatch`,
    );
    expectJsonEqual(
      await keysetPageIds(20, 260),
      [],
      `${stage} offset past the cursor did not exhaust results`,
    );
    const ascendingExpectedIds = [...keysetExpectedIds].reverse();
    const ascendingPages = [
      await requestKeysetPage(100, 0, "asc"),
      await requestKeysetPage(100, 100, "asc"),
      await requestKeysetPage(100, 200, "asc"),
    ];
    expectJsonEqual(
      ascendingPages.flat().map((transaction) => transaction.id),
      ascendingExpectedIds,
      `${stage} ascending concatenated pages mismatch`,
    );
    expectJsonEqual(
      await keysetPageIds(20, 240, "asc"),
      ascendingExpectedIds.slice(240),
      `${stage} ascending boundary page mismatch`,
    );
    for (const excludedId of keysetExcludedIds) {
      assert(
        !allKeysetIds.includes(excludedId),
        `${stage} leaked excluded row ${excludedId}`,
      );
    }

    stage = "docs";
    const docsResponse = await app.fetch(
      new Request("http://localhost/docs/openapi.json"),
      env,
      proxy.ctx,
    );
    expectEqual(docsResponse.status, 200, "Docs status mismatch");
    const document = (await docsResponse.json()) as OpenApiDocument;
    const documentOperations = [
      {
        id: "createTransaction",
        path: "/transactions",
        method: "post",
        success: "201",
        statuses: ["201", "400", "401", "500"],
      },
      {
        id: "listTransactions",
        path: "/transactions",
        method: "get",
        success: "200",
        statuses: ["200", "400", "401", "500"],
      },
      {
        id: "getTransaction",
        path: "/transactions/{id}",
        method: "get",
        success: "200",
        statuses: ["200", "400", "401", "404", "500"],
      },
      {
        id: "updateTransaction",
        path: "/transactions/{id}",
        method: "patch",
        success: "200",
        statuses: ["200", "400", "401", "404", "409", "500"],
      },
      {
        id: "deleteTransaction",
        path: "/transactions/{id}",
        method: "delete",
        success: "200",
        statuses: ["200", "400", "401", "404", "409", "500"],
      },
    ] as const;

    for (const item of documentOperations) {
      const operation = document.paths?.[item.path]?.[item.method];
      assert(operation, `${item.id} operation missing`);
      expectEqual(operation.operationId, item.id, `${item.id} ID mismatch`);
      expectJsonEqual(
        operation.security,
        [{ cookieAuth: [] }],
        `${item.id} security mismatch`,
      );
      if (item.id === "updateTransaction") {
        expectEqual(
          operation.summary,
          "Update a manual, Gmail, or scheduled income transaction",
          `${item.id} summary mismatch`,
        );
      } else if (item.id === "deleteTransaction") {
        expectEqual(
          operation.summary,
          "Soft-delete a manual or Gmail transaction",
          `${item.id} summary mismatch`,
        );
      }
      expectJsonEqual(
        Object.keys(operation.responses ?? {}).sort(),
        [...item.statuses].sort(),
        `${item.id} response statuses mismatch`,
      );

      for (const status of item.statuses) {
        const schema =
          operation.responses?.[status]?.content?.["application/json"]?.schema;
        assert(schema, `${item.id} missing schema for ${status}`);
        for (const key of ["code", "message", "data"]) {
          assert(
            schema.required?.includes(key),
            `${item.id} ${status} envelope missing ${key}`,
          );
        }
        if (status === "409" && item.id === "deleteTransaction") {
          const description = operation.responses?.[status]?.description;
          assert(
            typeof description === "string",
            `${item.id} 409 description missing`,
          );
          const normalized = description.toLowerCase();
          assert(
            normalized.includes("scheduled"),
            `${item.id} 409 description omits the scheduled origin`,
          );
          assert(
            !normalized.includes("gmail"),
            `${item.id} 409 description still mentions Gmail`,
          );
        }
        if (status === "409" && item.id === "updateTransaction") {
          const description = operation.responses?.[status]?.description;
          assert(
            typeof description === "string",
            `${item.id} 409 description missing`,
          );
          assert(
            !description.toLowerCase().includes("scheduled"),
            `${item.id} 409 description still marks scheduled rows read-only`,
          );
        }
        if (status === "500") {
          const dataSchema = schema.properties?.data;
          assert(dataSchema, `${item.id} missing unexpected error data`);
          expectEqual(dataSchema.type, "object", `${item.id} 500 data type`);
          expectJsonEqual(
            dataSchema.required,
            ["requestId"],
            `${item.id} 500 required data`,
          );
          expectEqual(
            dataSchema.properties?.requestId?.format,
            "uuid",
            `${item.id} 500 request ID format`,
          );
        } else if (status !== item.success) {
          const dataSchema = schema.properties?.data;
          assert(
            schemaIncludesType(dataSchema, "object"),
            `${item.id} ${status} error data excludes objects`,
          );
          assert(
            schemaIncludesType(dataSchema, "null"),
            `${item.id} ${status} error data excludes null`,
          );
          assert(
            dataSchema?.properties?.issues,
            `${item.id} ${status} missing issues schema`,
          );
          const expectedReasons = [
            "transaction_not_found",
            "transaction_read_only",
            "invalid_category",
            "category_kind_mismatch",
            ...(item.id === "updateTransaction"
              ? ["invalid_transaction_kind"]
              : []),
          ];
          expectJsonEqual(
            [...(dataSchema?.properties?.reason?.enum ?? [])].sort(),
            [...expectedReasons].sort(),
            `${item.id} ${status} reason enum mismatch`,
          );
        }
      }

      const successSchema =
        operation.responses?.[item.success]?.content?.["application/json"]
          ?.schema;
      const successData = successSchema?.properties?.data;
      if (item.id === "listTransactions") {
        assert(
          successData?.required?.includes("transactions") &&
            successData.required.includes("limit") &&
            successData.required.includes("offset"),
          "List docs data shape mismatch",
        );
        expectTransactionSchema(
          successData?.properties?.transactions?.items,
          "List docs",
        );
        expectEqual(
          successData?.properties?.limit?.type,
          "integer",
          "List docs limit type",
        );
        expectEqual(
          successData?.properties?.limit?.minimum,
          1,
          "List docs limit minimum",
        );
        expectEqual(
          successData?.properties?.limit?.maximum,
          100,
          "List docs limit maximum",
        );
        expectEqual(
          successData?.properties?.limit?.default,
          50,
          "List docs limit default",
        );
        expectEqual(
          successData?.properties?.offset?.type,
          "integer",
          "List docs offset type",
        );
        expectEqual(
          successData?.properties?.offset?.minimum,
          0,
          "List docs offset minimum",
        );
        expectEqual(
          successData?.properties?.offset?.default,
          0,
          "List docs offset default",
        );
        const parameters = operation.parameters ?? [];
        const limitParameter = parameters.find(
          (parameter) => parameter.name === "limit",
        );
        const offsetParameter = parameters.find(
          (parameter) => parameter.name === "offset",
        );
        assert(limitParameter, "List docs missing limit parameter");
        assert(offsetParameter, "List docs missing offset parameter");
        expectEqual(limitParameter.in, "query", "Limit parameter location");
        expectEqual(limitParameter.schema?.default, 50, "Limit parameter default");
        expectEqual(limitParameter.schema?.maximum, 100, "Limit parameter max");
        expectEqual(offsetParameter.in, "query", "Offset parameter location");
        expectEqual(offsetParameter.schema?.default, 0, "Offset parameter default");
        expectEqual(offsetParameter.schema?.minimum, 0, "Offset parameter min");
        const monthParameter = parameters.find(
          (parameter) => parameter.name === "month",
        );
        const dateParameter = parameters.find(
          (parameter) => parameter.name === "date",
        );
        assert(monthParameter, "List docs missing month parameter");
        assert(dateParameter, "List docs missing date parameter");
        expectEqual(monthParameter.in, "query", "Month parameter location");
        expectEqual(monthParameter.required, false, "Month parameter required");
        expectEqual(monthParameter.schema?.type, "string", "Month parameter type");
        expectEqual(
          monthParameter.schema?.pattern,
          "^\\d{4}-(0[1-9]|1[0-2])$",
          "Month parameter pattern",
        );
        expectEqual(
          monthParameter.description,
          "Exact calendar month in the authenticated user's IANA timezone, YYYY-MM format. Combines with date when both are provided.",
          "Month parameter description",
        );
        expectEqual(dateParameter.in, "query", "Date parameter location");
        expectEqual(dateParameter.required, false, "Date parameter required");
        expectEqual(dateParameter.schema?.type, "string", "Date parameter type");
        expectEqual(dateParameter.schema?.format, "date", "Date parameter format");
        expectEqual(
          dateParameter.schema?.pattern,
          "^\\d{4}-\\d{2}-\\d{2}$",
          "Date parameter pattern",
        );
        expectEqual(
          dateParameter.description,
          "Single calendar day in the authenticated user's IANA timezone, YYYY-MM-DD format. Combines with month when both are provided.",
          "Date parameter description",
        );
        const orderParameter = parameters.find(
          (parameter) => parameter.name === "order",
        );
        assert(orderParameter, "List docs missing order parameter");
        expectEqual(orderParameter.in, "query", "Order parameter location");
        expectEqual(orderParameter.required, false, "Order parameter required");
        expectEqual(orderParameter.schema?.type, "string", "Order parameter type");
        expectJsonEqual(
          orderParameter.schema?.enum,
          ["asc", "desc"],
          "Order parameter enum",
        );
        expectEqual(orderParameter.schema?.default, "desc", "Order parameter default");
        expectEqual(
          orderParameter.description,
          "Transaction date ordering. asc returns oldest first; desc returns newest first. Ties use transaction ID in the same direction. Defaults to desc.",
          "Order parameter description",
        );
        const searchQueryParameter = parameters.find(
          (parameter) => parameter.name === "search",
        );
        assert(searchQueryParameter, "List docs missing search parameter");
        expectEqual(
          searchQueryParameter.in,
          "query",
          "Search parameter location",
        );
        expectEqual(
          searchQueryParameter.required,
          false,
          "Search parameter required",
        );
        expectEqual(
          searchQueryParameter.schema?.type,
          "string",
          "Search parameter type",
        );
        expectEqual(
          searchQueryParameter.schema?.maxLength,
          100,
          "Search parameter maxLength",
        );
        expectEqual(
          searchQueryParameter.schema?.default,
          "",
          "Search parameter default",
        );
        expectEqual(
          searchQueryParameter.description,
          "Case-insensitive literal substring matched against visible transaction values: merchant, category, kind, origin, formatted amount, and timezone-formatted date/time. Combines with month and date using AND.",
          "Search parameter description",
        );
      } else if (item.id === "deleteTransaction") {
        assert(
          schemaIncludesType(successData, "null"),
          "Delete docs data is not nullable",
        );
      } else {
        assert(
          successData?.required?.includes("transaction"),
          `${item.id} docs missing transaction data`,
        );
        expectTransactionSchema(
          successData?.properties?.transaction,
          item.id,
        );
      }
    }

    const createRequestSchema =
      document.paths?.["/transactions"]?.post?.requestBody?.content?.[
        "application/json"
      ]?.schema;
    assert(createRequestSchema?.required, "Create docs missing required fields");
    expectJsonEqual(
      createRequestSchema.properties?.kind?.enum,
      ["income", "expense"],
      "Create docs kind enum mismatch",
    );
    expectJsonEqual(
      [...createRequestSchema.required].sort(),
      ["amount", "kind", "postedAt"],
      "Create docs required fields mismatch",
    );
    expectEqual(
      createRequestSchema.properties?.currency?.default,
      "IDR",
      "Create docs currency default mismatch",
    );
    for (const forbidden of [
      "id",
      "userId",
      "origin",
      "amountFormatted",
      "createdAt",
      "updatedAt",
      "deletedAt",
      "rawEventId",
      "incomeScheduleId",
      "externalRef",
      "scheduledFor",
    ]) {
      assert(
        !(forbidden in (createRequestSchema.properties ?? {})),
        `Create docs exposed forbidden property ${forbidden}`,
      );
    }
    const updateRequestSchema =
      document.paths?.["/transactions/{id}"]?.patch?.requestBody?.content?.[
        "application/json"
      ]?.schema;
    expectEqual(
      updateRequestSchema?.minProperties,
      1,
      "Update docs must require one field",
    );
    expectJsonEqual(
      updateRequestSchema?.properties?.kind?.enum,
      ["income", "expense", "transfer"],
      "Update docs kind enum mismatch",
    );
    assert(
      updateRequestSchema?.description?.includes("normalized to a null category") &&
        updateRequestSchema.description.includes("Uncategorized"),
      "Update docs must document transfer category normalization and fallback",
    );
    expectJsonEqual(
      Object.keys(updateRequestSchema?.properties ?? {}).sort(),
      [
        "amount",
        "categoryId",
        "currency",
        "kind",
        "merchant",
        "postedAt",
      ],
      "Update docs properties mismatch",
    );
    const transactionIdParameter =
      document.paths?.["/transactions/{id}"]?.get?.parameters?.find(
        (parameter) => parameter.name === "id",
      );
    assert(transactionIdParameter, "Transaction ID parameter missing");
    expectEqual(transactionIdParameter.in, "path", "Transaction ID location");
    expectEqual(
      transactionIdParameter.required,
      true,
      "Transaction ID parameter must be required",
    );

    assert(
      document.tags?.some(
        (tag) =>
          tag.name === "transactions" &&
          tag.description ===
            "Income, expense, and transfer entries, including imported transactions.",
      ),
      "Transactions tag missing",
    );
    const cookieAuth = document.components?.securitySchemes?.cookieAuth;
    assert(cookieAuth, "Cookie auth scheme missing");
    expectEqual(cookieAuth.type, "apiKey", "Cookie auth type mismatch");
    expectEqual(cookieAuth.in, "cookie", "Cookie auth location mismatch");
    expectEqual(
      cookieAuth.name,
      SESSION_COOKIE_NAME,
      "Cookie auth name mismatch",
    );
  } finally {
    await proxy.dispose();
  }

  console.log("transactions integration passed");
}

main().catch((error: unknown) => {
  console.error(
    `${stage}: ${error instanceof Error ? error.message : "UnknownError"}`,
  );
  process.exit(1);
});
