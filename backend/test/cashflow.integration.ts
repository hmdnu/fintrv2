import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { createDatabase } from "../database/client";
import { sessions } from "../database/schema/sessions.schema";
import { users } from "../database/schema/users.schema";
import { createApp } from "../src/app";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
} from "../src/constants/auth.constants";
import { DEFAULT_USER_TIMEZONE } from "../src/constants/user.constants";
import type { AppEnv } from "../src/types/app-env.types";
import { sha256Hex } from "../src/libs/auth.lib";
import { isoFromEpoch } from "../src/libs/time.lib";
import { formatMoney } from "../src/libs/money.lib";
import { cashflowSummaryQuerySchema } from "../src/modules/cashflow/cashflow.dto";
import { getCashflowPeriodRange } from "../src/modules/cashflow/cashflow-period";
import type { CashflowPeriodFilter } from "../src/modules/cashflow/cashflow-period";
import { unusedImapClient } from "./imap-client.stub";

type CashflowSummaryJson = {
  currency: string;
  income: number;
  incomeFormatted: string;
  spending: number;
  spendingFormatted: string;
};

type CashflowData = { summary: CashflowSummaryJson };
type Totals = { income: number; spending: number };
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

type Schema = {
  type?: string | string[];
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  pattern?: string;
  enum?: string[];
  default?: unknown;
  minimum?: number;
  maximum?: number;
};

type OperationDetail = {
  operationId?: string;
  security?: unknown;
  requestBody?: unknown;
  parameters?: {
    in?: string;
    name?: string;
    required?: boolean;
    schema?: Schema;
  }[];
  responses?: Record<
    string,
    { content?: Record<string, { schema?: Schema }> }
  >;
};

type OpenApiDocument = {
  tags?: { name?: string; description?: string }[];
  paths?: Record<
    string,
    Record<string, OperationDetail | undefined> | undefined
  >;
};

const MIGRATIONS = [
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
  "database/migrations/0017_old_sentinels.sql",
  "database/migrations/0018_furry_guardian.sql",
  "database/migrations/0020_workable_speedball.sql",
] as const;

const PERIODS = ["today", "week", "month"] as const;
const PERIOD_FILTERS = ["all", ...PERIODS] as const;
const FIXED_NOW = Date.parse("2026-12-26T12:00:00+07:00");
const FIXED_NOW_ISO = isoFromEpoch(FIXED_NOW);
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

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

async function applyMigration(db: D1Database, path: string): Promise<void> {
  const sql = readFileSync(path, "utf8");
  for (const part of sql.split("--> statement-breakpoint")) {
    const statement = part.trim();
    if (statement) {
      await db.prepare(statement).run();
    }
  }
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

function expectSummary(
  actual: CashflowSummaryJson,
  expected: CashflowSummaryJson,
  label: string,
): void {
  expectJsonEqual(
    Object.keys(actual).sort(),
    ["currency", "income", "incomeFormatted", "spending", "spendingFormatted"],
    `${label} summary keys mismatch`,
  );
  assert(CURRENCY_PATTERN.test(actual.currency), `${label} currency mismatch`);
  assert(
    Number.isSafeInteger(actual.income) &&
      actual.income >= 0 &&
      Number.isSafeInteger(actual.spending) &&
      actual.spending >= 0,
    `${label} totals are not non-negative safe integers`,
  );
  expectEqual(
    actual.incomeFormatted,
    formatMoney(actual.income, actual.currency),
    `${label} formatted income mismatch`,
  );
  expectEqual(
    actual.spendingFormatted,
    formatMoney(actual.spending, actual.currency),
    `${label} formatted spending mismatch`,
  );
  expectJsonEqual(actual, expected, `${label} summary mismatch`);
}

let stage = "setup";

async function main(): Promise<void> {
  const proxy = await getPlatformProxy<AppEnv["Bindings"]>({
    configPath: "test/wrangler.jsonc",
    persist: false,
    remoteBindings: false,
    envFiles: ["empty.env"],
  });
  const env = proxy.env;

  try {
    stage = "money formatting";
    expectEqual(formatMoney(0, "IDR"), "Rp 0", "Zero format mismatch");
    expectEqual(
      formatMoney(125_000, "IDR"),
      "Rp 125.000",
      "IDR format mismatch",
    );
    expectEqual(formatMoney(125_000, "USD"), "$125.000", "USD symbol mismatch");
    expectEqual(formatMoney(125_000, "EUR"), "€125.000", "EUR symbol mismatch");
    expectEqual(formatMoney(125_000, "GBP"), "£125.000", "GBP symbol mismatch");
    expectEqual(formatMoney(125_000, "JPY"), "¥125.000", "JPY symbol mismatch");
    expectEqual(formatMoney(-100, "USD"), "-$100", "Negative format mismatch");
    expectEqual(
      formatMoney(Number.MAX_SAFE_INTEGER, "IDR"),
      "Rp 9.007.199.254.740.991",
      "Safe integer format mismatch",
    );

    stage = "migrations";
    Object.assign(env, {
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
      GOOGLE_REDIRECT_URI: "http://localhost/auth/google/callback",
    });
    for (const path of MIGRATIONS) {
      await applyMigration(env.DB, path);
    }

    stage = "fixtures";
    const db = createDatabase(env.DB);
    const app = createApp({
      imapClient: unusedImapClient,
      now: () => FIXED_NOW,
    });
    const realNow = Date.now();
    const realNowAt = isoFromEpoch(realNow);
    const userA = {
      id: crypto.randomUUID(),
      googleSub: "cashflow-integration-user-a",
      email: "cashflow-a@example.com",
      createdAt: realNowAt,
      updatedAt: realNowAt,
    };
    const userB = {
      id: crypto.randomUUID(),
      googleSub: "cashflow-integration-user-b",
      email: "cashflow-b@example.com",
      createdAt: realNowAt,
      updatedAt: realNowAt,
    };
    await db.insert(users).values([userA, userB]);

    const tokenA = "cashflow-integration-token-a";
    const tokenB = "cashflow-integration-token-b";
    await db.insert(sessions).values([
      {
        tokenHash: await sha256Hex(tokenA),
        userId: userA.id,
        expiresAt: isoFromEpoch(realNow + SESSION_TTL_MS),
        createdAt: realNowAt,
      },
      {
        tokenHash: await sha256Hex(tokenB),
        userId: userB.id,
        expiresAt: isoFromEpoch(realNow + SESSION_TTL_MS),
        createdAt: realNowAt,
      },
    ]);

    const request = async <T = unknown>(
      path: string,
      token?: string,
    ): Promise<ApiResult<T>> => {
      stage = `GET ${path}`;
      const headers: Record<string, string> = {};
      if (token !== undefined) {
        headers.Cookie = `${SESSION_COOKIE_NAME}=${token}`;
      }
      const response = await app.fetch(
        new Request(`http://localhost${path}`, { headers }),
        env,
        proxy.ctx,
      );
      return { response, body: await parseApiEnvelope<T>(response, stage) };
    };

    const countTransactions = async (userId: string): Promise<number> => {
      const row = await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM transactions WHERE user_id = ?",
      )
        .bind(userId)
        .first<{ count: number }>();
      assert(row, "Missing transaction count");
      return row.count;
    };

    const getSummary = async (
      token: string,
      period: CashflowPeriodFilter,
      currency: string | null,
      expected: Totals,
      label: string,
    ): Promise<CashflowSummaryJson> => {
      const currencyQuery =
        currency === null ? "" : `&currency=${encodeURIComponent(currency)}`;
      const { response, body } = await request<CashflowData>(
        `/cashflow?period=${period}${currencyQuery}`,
        token,
      );
      expectEqual(response.status, 200, `${label} status mismatch`);
      expectEqual(
        body.message,
        "Cashflow summary",
        `${label} message mismatch`,
      );
      const summary = body.data?.summary;
      assert(summary, `${label} missing summary`);
      const expectedCurrency = currency?.toUpperCase() ?? "IDR";
      expectSummary(
        summary,
        {
          currency: expectedCurrency,
          income: expected.income,
          spending: expected.spending,
          incomeFormatted: formatMoney(expected.income, expectedCurrency),
          spendingFormatted: formatMoney(expected.spending, expectedCurrency),
        },
        label,
      );
      return summary;
    };

    const expectValidation = async (path: string): Promise<void> => {
      const { response, body } = await request<ErrorData>(path, tokenA);
      expectEqual(response.status, 400, `${stage} status mismatch`);
      expectEqual(body.message, "Invalid request", `${stage} message mismatch`);
      assert(
        Array.isArray(body.data?.issues) && body.data.issues.length > 0,
        `${stage} missing validation issues`,
      );
    };

    stage = "period ranges";
    const expectedRanges = {
      today: [
        "2026-12-25T17:00:00.000Z",
        "2026-12-26T17:00:00.000Z",
      ],
      week: [
        "2026-12-20T17:00:00.000Z",
        "2026-12-27T17:00:00.000Z",
      ],
      month: [
        "2026-11-30T17:00:00.000Z",
        "2026-12-31T17:00:00.000Z",
      ],
    } as const;
    for (const period of PERIODS) {
      const range = getCashflowPeriodRange(period, FIXED_NOW, DEFAULT_USER_TIMEZONE);
      expectEqual(
        isoFromEpoch(range.startEpochMs),
        expectedRanges[period][0],
        `${period} start mismatch`,
      );
      expectEqual(
        isoFromEpoch(range.endEpochMs),
        expectedRanges[period][1],
        `${period} end mismatch`,
      );
    }

    stage = "unauthorized routes";
    for (const period of PERIOD_FILTERS) {
      for (const token of [undefined, "invalid-session"]) {
        const { response, body } = await request<null>(
          `/cashflow?period=${period}&currency=IDR`,
          token,
        );
        expectEqual(response.status, 401, `${stage} status mismatch`);
        expectEqual(body.message, "Unauthorized", `${stage} message mismatch`);
        expectEqual(body.data, null, `${stage} data mismatch`);
      }
    }
    expectEqual(
      await countTransactions(userA.id),
      0,
      "Unauthorized requests wrote user A transactions",
    );
    expectEqual(
      await countTransactions(userB.id),
      0,
      "Unauthorized requests wrote user B transactions",
    );

    stage = "empty ledger";
    for (const period of PERIOD_FILTERS) {
      await getSummary(
        tokenA,
        period,
        "IDR",
        { income: 0, spending: 0 },
        `${period} empty ledger`,
      );
    }

    stage = "validation matrix";
    await expectValidation("/cashflow?currency=IDR");
    await expectValidation("/cashflow?period=&currency=IDR");
    await expectValidation("/cashflow?period=day&currency=IDR");
    await expectValidation("/cashflow?period=weekly&currency=IDR");
    await expectValidation("/cashflow?period=today&currency=");
    await expectValidation("/cashflow?period=today&currency=ID");
    await expectValidation("/cashflow?period=today&currency=IDRR");
    await expectValidation("/cashflow?period=today&currency=12A");
    const nullCurrency = cashflowSummaryQuerySchema.safeParse({
      period: "today",
      currency: null,
    });
    assert(nullCurrency.success, "Null currency rejected");
    expectEqual(
      nullCurrency.data.currency,
      "IDR",
      "Null currency default mismatch",
    );
    expectEqual(
      await countTransactions(userA.id),
      0,
      "Invalid requests wrote transactions",
    );

    stage = "removed period routes";
    for (const period of PERIOD_FILTERS) {
      const { response, body } = await request<null>(
        `/cashflow/${period}?currency=IDR`,
        tokenA,
      );
      expectEqual(response.status, 404, `${stage} status mismatch`);
      expectEqual(body.message, "Route not found", `${stage} message mismatch`);
      expectEqual(body.data, null, `${stage} data mismatch`);
    }

    const seedTransaction = async (
      kind: "income" | "expense",
      amount: number,
      currency: string,
      postedAt: string,
      options: { userId?: string; deletedAt?: string | null } = {},
    ): Promise<string> => {
      const id = crypto.randomUUID();
      await env.DB.prepare(
        "INSERT INTO transactions (id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, parser_id, external_ref, scheduled_for, created_at, updated_at, deleted_at) VALUES (?, ?, NULL, NULL, NULL, ?, ?, ?, NULL, ?, 'manual', NULL, NULL, NULL, ?, ?, ?)",
      )
        .bind(
          id,
          options.userId ?? userA.id,
          kind,
          amount,
          currency,
          postedAt,
          realNowAt,
          realNowAt,
          options.deletedAt ?? null,
        )
        .run();
      return id;
    };

    stage = "period fixtures";
    await seedTransaction(
      "expense",
      1,
      "IDR",
      "2026-12-25T16:59:59.999Z",
    );
    await seedTransaction(
      "expense",
      10,
      "IDR",
      "2026-12-25T17:00:00.000Z",
    );
    await seedTransaction(
      "income",
      100,
      "IDR",
      "2026-12-25T17:00:00.000Z",
    );
    const idrNowExpenseId = await seedTransaction(
      "expense",
      20,
      "IDR",
      FIXED_NOW_ISO,
    );
    await seedTransaction("income", 200, "IDR", FIXED_NOW_ISO);
    await seedTransaction(
      "expense",
      40,
      "IDR",
      "2026-12-26T05:00:00.001Z",
    );
    await seedTransaction(
      "income",
      400,
      "IDR",
      "2026-12-26T05:00:00.001Z",
    );
    await seedTransaction(
      "expense",
      80,
      "IDR",
      "2026-12-26T16:59:59.999Z",
    );
    await seedTransaction(
      "expense",
      160,
      "IDR",
      "2026-12-26T17:00:00.000Z",
    );
    await seedTransaction(
      "expense",
      1000,
      "IDR",
      "2026-12-25T17:00:00.000Z",
      { deletedAt: FIXED_NOW_ISO },
    );

    await seedTransaction(
      "expense",
      1,
      "USD",
      "2026-12-20T16:59:59.999Z",
    );
    await seedTransaction(
      "expense",
      10,
      "USD",
      "2026-12-20T17:00:00.000Z",
    );
    await seedTransaction(
      "income",
      100,
      "USD",
      "2026-12-20T17:00:00.000Z",
    );
    await seedTransaction(
      "expense",
      20,
      "USD",
      "2026-12-25T16:59:59.999Z",
    );
    await seedTransaction("income", 200, "USD", FIXED_NOW_ISO);
    await seedTransaction(
      "expense",
      40,
      "USD",
      "2026-12-26T05:00:00.001Z",
    );
    await seedTransaction(
      "income",
      400,
      "USD",
      "2026-12-27T16:59:59.999Z",
    );
    await seedTransaction(
      "expense",
      80,
      "USD",
      "2026-12-27T17:00:00.000Z",
    );
    await seedTransaction(
      "expense",
      1000,
      "USD",
      "2026-12-20T17:00:00.000Z",
      { deletedAt: FIXED_NOW_ISO },
    );

    await seedTransaction(
      "expense",
      1,
      "EUR",
      "2026-11-30T16:59:59.999Z",
    );
    await seedTransaction(
      "expense",
      10,
      "EUR",
      "2026-11-30T17:00:00.000Z",
    );
    await seedTransaction(
      "income",
      100,
      "EUR",
      "2026-11-30T17:00:00.000Z",
    );
    await seedTransaction(
      "expense",
      20,
      "EUR",
      "2026-12-20T17:00:00.000Z",
    );
    await seedTransaction(
      "income",
      200,
      "EUR",
      "2026-12-25T17:00:00.000Z",
    );
    await seedTransaction("expense", 40, "EUR", FIXED_NOW_ISO);
    await seedTransaction(
      "income",
      400,
      "EUR",
      "2026-12-26T05:00:00.001Z",
    );
    await seedTransaction(
      "expense",
      80,
      "EUR",
      "2026-12-31T16:59:59.999Z",
    );
    await seedTransaction(
      "income",
      1000,
      "EUR",
      "2026-12-31T17:00:00.000Z",
    );
    await seedTransaction(
      "expense",
      1000,
      "EUR",
      "2026-11-30T17:00:00.000Z",
      { deletedAt: FIXED_NOW_ISO },
    );

    await getSummary(
      tokenA,
      "today",
      "IDR",
      { income: 300, spending: 30 },
      "today boundaries",
    );
    await getSummary(
      tokenA,
      "week",
      "USD",
      { income: 300, spending: 30 },
      "week boundaries",
    );
    await getSummary(
      tokenA,
      "month",
      "EUR",
      { income: 300, spending: 70 },
      "month boundaries",
    );
    await getSummary(
      tokenA,
      "today",
      "GBP",
      { income: 0, spending: 0 },
      "unused currency",
    );
    await getSummary(
      tokenA,
      "today",
      "idr",
      { income: 300, spending: 30 },
      "lowercase currency",
    );
    await getSummary(
      tokenA,
      "today",
      "IdR",
      { income: 300, spending: 30 },
      "mixed-case currency",
    );
    await getSummary(
      tokenA,
      "today",
      null,
      { income: 300, spending: 30 },
      "default currency",
    );
    await getSummary(
      tokenA,
      "all",
      "IDR",
      { income: 300, spending: 31 },
      "all IDR boundaries",
    );
    await getSummary(
      tokenA,
      "all",
      "USD",
      { income: 300, spending: 31 },
      "all USD boundaries",
    );
    await getSummary(
      tokenA,
      "all",
      "EUR",
      { income: 300, spending: 71 },
      "all EUR boundaries",
    );

    stage = "soft deletion";
    await env.DB.prepare(
      "UPDATE transactions SET deleted_at = ? WHERE id = ?",
    )
      .bind(FIXED_NOW_ISO, idrNowExpenseId)
      .run();
    await getSummary(
      tokenA,
      "today",
      "IDR",
      { income: 300, spending: 10 },
      "soft-deleted expense",
    );
    await getSummary(
      tokenA,
      "all",
      "IDR",
      { income: 300, spending: 11 },
      "all IDR after soft deletion",
    );

    stage = "tenant isolation";
    await seedTransaction("expense", 99_999, "IDR", FIXED_NOW_ISO, {
      userId: userB.id,
    });
    await getSummary(
      tokenA,
      "today",
      "IDR",
      { income: 300, spending: 10 },
      "tenant A unchanged",
    );
    await getSummary(
      tokenB,
      "today",
      "IDR",
      { income: 0, spending: 99_999 },
      "tenant B totals",
    );
    await getSummary(
      tokenA,
      "all",
      "IDR",
      { income: 300, spending: 11 },
      "all tenant A unchanged",
    );
    await getSummary(
      tokenB,
      "all",
      "IDR",
      { income: 0, spending: 99_999 },
      "all tenant B totals",
    );

    stage = "out of range";
    await seedTransaction(
      "income",
      Number.MAX_SAFE_INTEGER,
      "XTS",
      FIXED_NOW_ISO,
      { userId: userB.id },
    );
    await seedTransaction("income", 1, "XTS", FIXED_NOW_ISO, {
      userId: userB.id,
    });
    const transactionsBeforeOverflowRead = await countTransactions(userB.id);
    for (const period of ["today", "all"] as const) {
      const overflow = await request<ErrorData>(
        `/cashflow?period=${period}&currency=XTS`,
        tokenB,
      );
      expectEqual(
        overflow.response.status,
        409,
        `${period} overflow status mismatch`,
      );
      expectEqual(
        overflow.body.message,
        "Cashflow total is outside the supported integer range",
        `${period} overflow message mismatch`,
      );
      expectEqual(
        overflow.body.data?.reason,
        "cashflow_out_of_range",
        `${period} overflow reason mismatch`,
      );
    }
    expectEqual(
      await countTransactions(userB.id),
      transactionsBeforeOverflowRead,
      "Overflow read wrote transactions",
    );

    stage = "gmail wallet transfers";
    const walletRawEventId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, 'bca', ?, ?, 'synthetic wallet transfer', 'parsed', 'bca', 'bca-html-v3', NULL, ?, ?)",
    )
      .bind(
        walletRawEventId,
        userA.id,
        `wallet-${walletRawEventId}`,
        FIXED_NOW_ISO,
        realNowAt,
        realNowAt,
      )
      .run();
    const insertWalletTransaction = async (
      kind: "expense" | "transfer",
      amount: number,
      externalRef: string,
    ): Promise<void> => {
      await env.DB.prepare(
        "INSERT INTO transactions (id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, parser_id, external_ref, scheduled_for, created_at, updated_at, deleted_at) VALUES (?, ?, NULL, ?, NULL, ?, ?, 'IDR', NULL, ?, 'gmail', 'bca', ?, NULL, ?, ?, NULL)",
      )
        .bind(
          crypto.randomUUID(),
          userA.id,
          walletRawEventId,
          kind,
          amount,
          FIXED_NOW_ISO,
          externalRef,
          realNowAt,
          realNowAt,
        )
        .run();
    };
    await insertWalletTransaction("transfer", 100_000, "wallet-transfer");
    await insertWalletTransaction(
      "expense",
      1_000,
      "wallet-transfer:admin-fee",
    );
    await getSummary(
      tokenA,
      "today",
      "IDR",
      { income: 300, spending: 1_010 },
      "wallet principal and admin fee",
    );
    await getSummary(
      tokenA,
      "all",
      "IDR",
      { income: 300, spending: 1_011 },
      "all wallet principal and admin fee",
    );

    stage = "docs";
    const docsResponse = await app.fetch(
      new Request("http://localhost/docs/openapi.json"),
      env,
      proxy.ctx,
    );
    expectEqual(docsResponse.status, 200, "Docs status mismatch");
    const document = (await docsResponse.json()) as OpenApiDocument;
    const operations = [
      { path: "/cashflow", id: "getCashflow" },
    ] as const;
    const statuses = ["200", "400", "401", "409", "500"] as const;
    for (const path of [
      "/cashflow/today",
      "/cashflow/week",
      "/cashflow/month",
      "/cashflow/all",
    ]) {
      expectEqual(document.paths?.[path], undefined, `${path} remains in docs`);
    }

    for (const item of operations) {
      const operation = document.paths?.[item.path]?.get;
      assert(operation, `${item.id} operation missing`);
      expectEqual(
        operation.operationId,
        item.id,
        `${item.id} operation ID mismatch`,
      );
      expectJsonEqual(
        operation.security,
        [{ cookieAuth: [] }],
        `${item.id} security mismatch`,
      );
      expectEqual(
        operation.requestBody,
        undefined,
        `${item.id} unexpected request body`,
      );
      expectJsonEqual(
        Object.keys(operation.responses ?? {}).sort(),
        [...statuses].sort(),
        `${item.id} response statuses mismatch`,
      );
      expectEqual(
        operation.parameters?.length,
        2,
        `${item.id} parameter count mismatch`,
      );
      expectJsonEqual(
        operation.parameters?.map((parameter) => parameter.name).sort(),
        ["currency", "period"],
        `${item.id} parameter names mismatch`,
      );
      const periodParameter = operation.parameters?.find(
        (parameter) => parameter.name === "period",
      );
      const currencyParameter = operation.parameters?.find(
        (parameter) => parameter.name === "currency",
      );
      for (const parameter of [periodParameter, currencyParameter]) {
        expectEqual(parameter?.in, "query", `${item.id} parameter location`);
        expectEqual(
          parameter?.schema?.type,
          "string",
          `${item.id} parameter type mismatch`,
        );
      }
      expectEqual(
        periodParameter?.required,
        true,
        `${item.id} period required mismatch`,
      );
      expectEqual(
        currencyParameter?.required,
        false,
        `${item.id} currency required mismatch`,
      );
      expectJsonEqual(
        periodParameter?.schema?.enum,
        ["all", "today", "week", "month"],
        `${item.id} period enum mismatch`,
      );
      expectEqual(
        currencyParameter?.schema?.pattern,
        "^[A-Za-z]{3}$",
        `${item.id} currency pattern mismatch`,
      );
      expectEqual(
        currencyParameter?.schema?.default,
        "IDR",
        `${item.id} currency default mismatch`,
      );

      for (const status of statuses) {
        const schema =
          operation.responses?.[status]?.content?.["application/json"]?.schema;
        assert(schema, `${item.id} missing schema for ${status}`);
        expectJsonEqual(
          [...(schema.required ?? [])].sort(),
          ["code", "data", "message"],
          `${item.id} ${status} envelope keys mismatch`,
        );
      }

      const successData =
        operation.responses?.["200"]?.content?.["application/json"]?.schema
          ?.properties?.data;
      assert(successData, `${item.id} success data missing`);
      expectJsonEqual(
        successData.required,
        ["summary"],
        `${item.id} success data keys mismatch`,
      );
      const summarySchema = successData.properties?.summary;
      assert(summarySchema, `${item.id} summary schema missing`);
      expectJsonEqual(
        [...(summarySchema.required ?? [])].sort(),
        ["currency", "income", "incomeFormatted", "spending", "spendingFormatted"],
        `${item.id} summary required keys mismatch`,
      );
      expectJsonEqual(
        Object.keys(summarySchema.properties ?? {}).sort(),
        ["currency", "income", "incomeFormatted", "spending", "spendingFormatted"],
        `${item.id} summary properties mismatch`,
      );
      expectEqual(
        summarySchema.properties?.currency?.pattern,
        "^[A-Z]{3}$",
        `${item.id} summary currency pattern mismatch`,
      );
      for (const field of ["income", "spending"] as const) {
        const schema = summarySchema.properties?.[field];
        expectEqual(schema?.type, "integer", `${item.id} ${field} type`);
        expectEqual(schema?.minimum, 0, `${item.id} ${field} minimum`);
        expectEqual(
          schema?.maximum,
          Number.MAX_SAFE_INTEGER,
          `${item.id} ${field} maximum`,
        );
      }

      for (const field of ["incomeFormatted", "spendingFormatted"] as const) {
        expectEqual(
          summarySchema.properties?.[field]?.type,
          "string",
          `${item.id} ${field} type mismatch`,
        );
      }

      const validationErrorData =
        operation.responses?.["400"]?.content?.["application/json"]?.schema
          ?.properties?.data;
      assert(validationErrorData, `${item.id} validation error data missing`);
      expectEqual(
        validationErrorData.properties?.issues?.type,
        "array",
        `${item.id} validation issues schema mismatch`,
      );
      const conflictErrorData =
        operation.responses?.["409"]?.content?.["application/json"]?.schema
          ?.properties?.data;
      assert(conflictErrorData, `${item.id} conflict error data missing`);
      assert(
        schemaIncludesType(conflictErrorData, "object"),
        `${item.id} conflict error data excludes objects`,
      );
      expectJsonEqual(
        conflictErrorData.properties?.reason?.enum,
        ["cashflow_out_of_range"],
        `${item.id} error reason mismatch`,
      );
    }
    assert(
      document.tags?.some((tag) => tag.name === "cashflow"),
      "Cashflow tag missing",
    );

    console.log("cashflow integration passed");
  } finally {
    await proxy.dispose();
  }
}

main().catch((error: unknown) => {
  console.error(
    `${stage}: ${error instanceof Error ? error.message : "UnknownError"}`,
  );
  process.exit(1);
});
