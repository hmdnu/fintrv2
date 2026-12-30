import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { createDatabase } from "../database/client";
import { sessions } from "../database/schema/sessions.schema";
import { users } from "../database/schema/users.schema";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME } from "../src/constants/auth.constants";
import type { AppEnv } from "../src/types/app-env.types";
import { sha256Hex } from "../src/libs/auth.lib";
import { isoFromEpoch } from "../src/libs/time.lib";
import { formatMoney } from "../src/libs/money.lib";
import { unusedImapClient } from "./imap-client.stub";

type StarterBalanceJson = {
  currency: string;
  starterBalance: number;
  starterBalanceFormatted?: string;
};

type BalanceJson = StarterBalanceJson & {
  currentBalance: number;
  currentBalanceFormatted?: string;
};

type BalanceListData = { balances: BalanceJson[] };
type BalanceData = { balance: StarterBalanceJson };
type TransactionData = {
  transaction: { id: string };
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

type StarterBalanceRow = {
  currency: string;
  starter_balance: number;
  created_at: string;
  updated_at: string;
};

type Schema = {
  type?: string | string[];
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  pattern?: string;
  enum?: string[];
  minimum?: number;
  maximum?: number;
};

type OperationDetail = {
  operationId?: string;
  security?: unknown;
  requestBody?: {
    content?: Record<string, { schema?: Schema }>;
  };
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

const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const SAFE_INTEGER_MIN = -9_007_199_254_740_991;
const SAFE_INTEGER_MAX = 9_007_199_254_740_991;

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

function expectStarterBalanceJson(
  balance: StarterBalanceJson,
  label: string,
): void {
  expectJsonEqual(
    Object.keys(balance).sort(),
    ["currency", "starterBalance", "starterBalanceFormatted"],
    `${label} starter balance keys mismatch`,
  );
  assert(
    CURRENCY_PATTERN.test(balance.currency),
    `${label} starter balance currency mismatch`,
  );
  assert(
    Number.isSafeInteger(balance.starterBalance),
    `${label} starter balance is not a safe integer`,
  );
  expectEqual(
    balance.starterBalanceFormatted,
    formatMoney(balance.starterBalance, balance.currency),
    `${label} formatted starter balance mismatch`,
  );
}

function expectBalanceList(
  balances: BalanceJson[],
  expected: BalanceJson[],
  label: string,
): void {
  for (const balance of balances) {
    expectJsonEqual(
      Object.keys(balance).sort(),
      [
        "currency",
        "currentBalance",
        "currentBalanceFormatted",
        "starterBalance",
        "starterBalanceFormatted",
      ],
      `${label} balance keys mismatch`,
    );
    assert(
      CURRENCY_PATTERN.test(balance.currency),
      `${label} balance currency mismatch`,
    );
    assert(
      Number.isSafeInteger(balance.starterBalance) &&
        Number.isSafeInteger(balance.currentBalance),
      `${label} balance is not a safe integer`,
    );
    expectEqual(
      balance.starterBalanceFormatted,
      formatMoney(balance.starterBalance, balance.currency),
      `${label} formatted starter balance mismatch`,
    );
    expectEqual(
      balance.currentBalanceFormatted,
      formatMoney(balance.currentBalance, balance.currency),
      `${label} formatted current balance mismatch`,
    );
  }
  expectJsonEqual(
    balances.map((balance) => balance.currency),
    [...balances.map((balance) => balance.currency)].sort(),
    `${label} balances are not sorted`,
  );
  const integerView = (balance: BalanceJson) => ({
    currency: balance.currency,
    starterBalance: balance.starterBalance,
    currentBalance: balance.currentBalance,
  });
  expectJsonEqual(
    balances.map(integerView),
    expected.map(integerView),
    `${label} balances mismatch`,
  );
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
    const app = createApp({ imapClient: unusedImapClient });
    const now = Date.now();
    const nowAt = isoFromEpoch(now);
    const userA = {
      id: crypto.randomUUID(),
      googleSub: "balance-integration-user-a",
      email: "balance-a@example.com",
      createdAt: nowAt,
      updatedAt: nowAt,
    };
    const userB = {
      id: crypto.randomUUID(),
      googleSub: "balance-integration-user-b",
      email: "balance-b@example.com",
      createdAt: nowAt,
      updatedAt: nowAt,
    };
    await db.insert(users).values([userA, userB]);

    const tokenA = "balance-integration-token-a";
    const tokenB = "balance-integration-token-b";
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

    const countStarterRows = async (
      userId: string,
      currency?: string,
    ): Promise<number> => {
      const row =
        currency === undefined
          ? await env.DB.prepare(
              "SELECT COUNT(*) AS count FROM starter_balances WHERE user_id = ?",
            )
              .bind(userId)
              .first<{ count: number }>()
          : await env.DB.prepare(
              "SELECT COUNT(*) AS count FROM starter_balances WHERE user_id = ? AND currency = ?",
            )
              .bind(userId, currency)
              .first<{ count: number }>();
      assert(row, "Missing starter balance count");
      return row.count;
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

    const starterRow = async (
      userId: string,
      currency: string,
    ): Promise<StarterBalanceRow> => {
      const row = await env.DB.prepare(
        "SELECT currency, starter_balance, created_at, updated_at FROM starter_balances WHERE user_id = ? AND currency = ?",
      )
        .bind(userId, currency)
        .first<StarterBalanceRow>();
      assert(row, `Missing starter balance ${currency}`);
      return row;
    };

    const getBalances = async (
      token: string,
      label: string,
    ): Promise<BalanceJson[]> => {
      const { response, body } = await request<BalanceListData>(
        "GET",
        "/balances",
        token,
      );
      expectEqual(response.status, 200, `${label} status mismatch`);
      expectEqual(body.message, "Balances", `${label} message mismatch`);
      assert(body.data?.balances, `${label} missing balances`);
      return body.data.balances;
    };

    const setStarter = async (
      token: string,
      currency: string,
      starterBalance: number,
    ): Promise<StarterBalanceJson> => {
      const { response, body } = await request<BalanceData>(
        "PUT",
        "/balances/starter",
        token,
        { currency, starterBalance },
      );
      expectEqual(response.status, 200, `${stage} status mismatch`);
      expectEqual(
        body.message,
        "Starter balance updated",
        `${stage} message mismatch`,
      );
      assert(body.data?.balance, `${stage} missing starter balance`);
      expectStarterBalanceJson(body.data.balance, stage);
      expectEqual(
        body.data.balance.currency,
        currency,
        `${stage} currency mismatch`,
      );
      expectEqual(
        body.data.balance.starterBalance,
        starterBalance,
        `${stage} starter balance mismatch`,
      );
      return body.data.balance;
    };

    const createTransaction = async (
      token: string,
      input: Record<string, unknown>,
    ): Promise<string> => {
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
      assert(body.data?.transaction?.id, `${stage} missing transaction`);
      return body.data.transaction.id;
    };

    const updateTransaction = async (
      token: string,
      id: string,
      input: Record<string, unknown>,
    ): Promise<void> => {
      const { response, body } = await request<TransactionData>(
        "PATCH",
        `/transactions/${id}`,
        token,
        input,
      );
      expectEqual(response.status, 200, `${stage} status mismatch`);
      expectEqual(
        body.message,
        "Transaction updated",
        `${stage} message mismatch`,
      );
      assert(body.data?.transaction?.id, `${stage} missing transaction`);
    };

    const deleteTransaction = async (
      token: string,
      id: string,
    ): Promise<void> => {
      const { response, body } = await request<null>(
        "DELETE",
        `/transactions/${id}`,
        token,
      );
      expectEqual(response.status, 200, `${stage} status mismatch`);
      expectEqual(
        body.message,
        "Transaction deleted",
        `${stage} message mismatch`,
      );
      expectEqual(body.data, null, `${stage} data mismatch`);
    };

    const expectValidation = async (
      method: string,
      path: string,
      requestBody?: unknown,
    ): Promise<void> => {
      const { response, body } = await request<{ issues?: unknown[] }>(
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
    };

    stage = "unauthorized routes";
    for (const route of [
      { method: "GET", path: "/balances" },
      {
        method: "PUT",
        path: "/balances/starter",
        body: { currency: "IDR", starterBalance: 1_000 },
      },
    ] as const) {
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
    expectEqual(
      await countStarterRows(userA.id),
      0,
      "Unauthorized requests wrote starters",
    );
    expectEqual(
      await countTransactions(userA.id),
      0,
      "Unauthorized requests wrote transactions",
    );

    stage = "validation matrix";
    await expectValidation("PUT", "/balances/starter", {
      currency: "idr",
      starterBalance: 1_000,
    });
    await expectValidation("PUT", "/balances/starter", {
      currency: "ID",
      starterBalance: 1_000,
    });
    await expectValidation("PUT", "/balances/starter", {});
    await expectValidation("PUT", "/balances/starter", {
      starterBalance: 1_000,
    });
    await expectValidation("PUT", "/balances/starter", {
      currency: "IDR",
    });
    await expectValidation("PUT", "/balances/starter", {
      currency: "IDR",
      starterBalance: "1000",
    });
    await expectValidation("PUT", "/balances/starter", {
      currency: "IDR",
      starterBalance: 10.5,
    });
    await expectValidation("PUT", "/balances/starter", {
      currency: "IDR",
      starterBalance: Number.MAX_SAFE_INTEGER + 1,
    });
    expectEqual(
      await countStarterRows(userA.id),
      0,
      "Invalid requests wrote starters",
    );
    expectEqual(
      await countTransactions(userA.id),
      0,
      "Invalid requests wrote transactions",
    );

    stage = "removed parameterized route";
    const removedRoute = await request<null>(
      "PUT",
      "/balances/IDR/starter",
      tokenA,
      { currency: "IDR", starterBalance: 1_000 },
    );
    expectEqual(removedRoute.response.status, 404, `${stage} status mismatch`);
    expectEqual(
      removedRoute.body.message,
      "Route not found",
      `${stage} message mismatch`,
    );
    expectEqual(removedRoute.body.data, null, `${stage} data mismatch`);
    expectEqual(
      await countStarterRows(userA.id),
      0,
      "Removed route wrote a starter",
    );

    stage = "empty ledger";
    expectBalanceList(
      await getBalances(tokenA, "empty ledger"),
      [],
      "empty ledger",
    );

    stage = "initial starter";
    const initialStarter = await setStarter(tokenA, "IDR", 100_000);
    expectJsonEqual(
      initialStarter,
      {
        currency: "IDR",
        starterBalance: 100_000,
        starterBalanceFormatted: "Rp 100.000",
      },
      "initial starter response",
    );
    expectEqual(
      await countTransactions(userA.id),
      0,
      "Starter upsert wrote a transaction",
    );
    expectBalanceList(
      await getBalances(tokenA, "initial starter"),
      [{ currency: "IDR", starterBalance: 100_000, currentBalance: 100_000 }],
      "initial starter",
    );
    const firstStarterRow = await starterRow(userA.id, "IDR");
    expectEqual(firstStarterRow.starter_balance, 100_000, "starter persisted");

    stage = "starter upsert timestamps";
    await Bun.sleep(5);
    await setStarter(tokenA, "IDR", 100_000);
    const repeatedStarterRow = await starterRow(userA.id, "IDR");
    expectEqual(
      await countStarterRows(userA.id, "IDR"),
      1,
      "Repeated starter PUT inserted a second row",
    );
    expectEqual(
      repeatedStarterRow.created_at,
      firstStarterRow.created_at,
      "Starter upsert changed createdAt",
    );
    assert(
      Date.parse(repeatedStarterRow.updated_at) >
        Date.parse(firstStarterRow.updated_at),
      "Starter upsert did not advance updatedAt",
    );

    stage = "future income";
    const incomeId = await createTransaction(tokenA, {
      kind: "income",
      amount: 50_000,
      postedAt: "2099-12-31T23:59:59Z",
    });
    expectBalanceList(
      await getBalances(tokenA, "future income"),
      [{ currency: "IDR", starterBalance: 100_000, currentBalance: 150_000 }],
      "future income",
    );

    stage = "expense";
    const expenseId = await createTransaction(tokenA, {
      kind: "expense",
      amount: 30_000,
      postedAt: "2026-12-26T00:00:00Z",
    });
    expectBalanceList(
      await getBalances(tokenA, "expense"),
      [{ currency: "IDR", starterBalance: 100_000, currentBalance: 120_000 }],
      "expense",
    );

    stage = "starter edits";
    await setStarter(tokenA, "IDR", 0);
    expectBalanceList(
      await getBalances(tokenA, "zero starter"),
      [{ currency: "IDR", starterBalance: 0, currentBalance: 20_000 }],
      "zero starter",
    );
    await setStarter(tokenA, "IDR", 100_000);
    expectBalanceList(
      await getBalances(tokenA, "restored starter"),
      [{ currency: "IDR", starterBalance: 100_000, currentBalance: 120_000 }],
      "restored starter",
    );

    stage = "transaction-only currency";
    await createTransaction(tokenA, {
      kind: "income",
      amount: 700,
      currency: "USD",
      postedAt: "2026-12-25T00:00:00Z",
    });
    expectBalanceList(
      await getBalances(tokenA, "transaction-only currency"),
      [
        { currency: "IDR", starterBalance: 100_000, currentBalance: 120_000 },
        { currency: "USD", starterBalance: 0, currentBalance: 700 },
      ],
      "transaction-only currency",
    );

    stage = "negative USD starter";
    await setStarter(tokenA, "USD", -100);
    expectBalanceList(
      await getBalances(tokenA, "negative USD starter"),
      [
        { currency: "IDR", starterBalance: 100_000, currentBalance: 120_000 },
        { currency: "USD", starterBalance: -100, currentBalance: 600 },
      ],
      "negative USD starter",
    );

    stage = "kind and amount edit";
    await updateTransaction(tokenA, incomeId, {
      kind: "expense",
      amount: 20_000,
    });
    expectBalanceList(
      await getBalances(tokenA, "kind and amount edit"),
      [
        { currency: "IDR", starterBalance: 100_000, currentBalance: 50_000 },
        { currency: "USD", starterBalance: -100, currentBalance: 600 },
      ],
      "kind and amount edit",
    );

    stage = "currency edit";
    await updateTransaction(tokenA, incomeId, { currency: "USD" });
    expectBalanceList(
      await getBalances(tokenA, "currency edit"),
      [
        { currency: "IDR", starterBalance: 100_000, currentBalance: 70_000 },
        { currency: "USD", starterBalance: -100, currentBalance: -19_400 },
      ],
      "currency edit",
    );

    stage = "delete original expense";
    await deleteTransaction(tokenA, expenseId);
    expectBalanceList(
      await getBalances(tokenA, "delete original expense"),
      [
        { currency: "IDR", starterBalance: 100_000, currentBalance: 100_000 },
        { currency: "USD", starterBalance: -100, currentBalance: -19_400 },
      ],
      "delete original expense",
    );

    stage = "delete moved expense";
    await deleteTransaction(tokenA, incomeId);
    expectBalanceList(
      await getBalances(tokenA, "delete moved expense"),
      [
        { currency: "IDR", starterBalance: 100_000, currentBalance: 100_000 },
        { currency: "USD", starterBalance: -100, currentBalance: 600 },
      ],
      "delete moved expense",
    );

    stage = "negative current balance";
    await setStarter(tokenA, "USD", -1_000);
    expectBalanceList(
      await getBalances(tokenA, "negative current balance"),
      [
        { currency: "IDR", starterBalance: 100_000, currentBalance: 100_000 },
        { currency: "USD", starterBalance: -1_000, currentBalance: -300 },
      ],
      "negative current balance",
    );
    await setStarter(tokenA, "USD", -100);
    expectBalanceList(
      await getBalances(tokenA, "restored negative starter"),
      [
        { currency: "IDR", starterBalance: 100_000, currentBalance: 100_000 },
        { currency: "USD", starterBalance: -100, currentBalance: 600 },
      ],
      "restored negative starter",
    );
    expectEqual(
      (await starterRow(userA.id, "USD")).starter_balance,
      -100,
      "Negative starter was not persisted",
    );

    stage = "deleted-only currency";
    const eurIncomeId = await createTransaction(tokenA, {
      kind: "income",
      amount: 1_234,
      currency: "EUR",
      postedAt: "2026-12-25T00:00:00Z",
    });
    expectBalanceList(
      await getBalances(tokenA, "EUR present"),
      [
        { currency: "EUR", starterBalance: 0, currentBalance: 1_234 },
        { currency: "IDR", starterBalance: 100_000, currentBalance: 100_000 },
        { currency: "USD", starterBalance: -100, currentBalance: 600 },
      ],
      "EUR present",
    );
    await deleteTransaction(tokenA, eurIncomeId);
    const balancesAfterA = await getBalances(tokenA, "EUR deleted");
    expectBalanceList(
      balancesAfterA,
      [
        { currency: "IDR", starterBalance: 100_000, currentBalance: 100_000 },
        { currency: "USD", starterBalance: -100, currentBalance: 600 },
      ],
      "EUR deleted",
    );

    stage = "tenant isolation";
    expectBalanceList(await getBalances(tokenB, "tenant B empty"), [], "tenant B empty");
    await setStarter(tokenB, "IDR", 5_000);
    await createTransaction(tokenB, {
      kind: "expense",
      amount: 2_000,
      postedAt: "2026-12-25T00:00:00Z",
    });
    expectBalanceList(
      await getBalances(tokenB, "tenant B balances"),
      [{ currency: "IDR", starterBalance: 5_000, currentBalance: 3_000 }],
      "tenant B balances",
    );
    expectBalanceList(
      await getBalances(tokenA, "tenant A unchanged"),
      balancesAfterA,
      "tenant A unchanged",
    );

    stage = "gmail wallet transfers";
    const insertWalletRawEvent = async (id: string): Promise<void> => {
      await env.DB.prepare(
        "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, 'bca', ?, ?, 'synthetic wallet transfer', 'parsed', 'bca', 'bca-html-v3', NULL, ?, ?)",
      )
        .bind(id, userA.id, `wallet-${id}`, nowAt, nowAt, nowAt)
        .run();
    };
    const insertWalletTransaction = async (
      rawEventId: string,
      kind: "expense" | "transfer",
      amount: number,
      currency: string,
      externalRef: string,
    ): Promise<void> => {
      await env.DB.prepare(
        "INSERT INTO transactions (id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, parser_id, external_ref, scheduled_for, created_at, updated_at, deleted_at) VALUES (?, ?, NULL, ?, NULL, ?, ?, ?, NULL, ?, 'gmail', 'bca', ?, NULL, ?, ?, NULL)",
      )
        .bind(
          crypto.randomUUID(),
          userA.id,
          rawEventId,
          kind,
          amount,
          currency,
          nowAt,
          externalRef,
          nowAt,
          nowAt,
        )
        .run();
    };
    const walletRawEventId = crypto.randomUUID();
    await insertWalletRawEvent(walletRawEventId);
    await insertWalletTransaction(
      walletRawEventId,
      "transfer",
      100_000,
      "IDR",
      "wallet-transfer",
    );
    await insertWalletTransaction(
      walletRawEventId,
      "expense",
      1_000,
      "IDR",
      "wallet-transfer:admin-fee",
    );
    expectBalanceList(
      await getBalances(tokenA, "wallet principal and admin fee"),
      [
        { currency: "IDR", starterBalance: 100_000, currentBalance: 99_000 },
        { currency: "USD", starterBalance: -100, currentBalance: 600 },
      ],
      "wallet principal and admin fee",
    );

    const transferOnlyRawEventId = crypto.randomUUID();
    await insertWalletRawEvent(transferOnlyRawEventId);
    await insertWalletTransaction(
      transferOnlyRawEventId,
      "transfer",
      500,
      "GBP",
      "wallet-transfer-gbp",
    );
    expectBalanceList(
      await getBalances(tokenA, "transfer-only currency"),
      [
        { currency: "IDR", starterBalance: 100_000, currentBalance: 99_000 },
        { currency: "USD", starterBalance: -100, currentBalance: 600 },
      ],
      "transfer-only currency",
    );

    stage = "out of range";
    const seedTransaction = async (amount: number): Promise<void> => {
      const timestamp = isoFromEpoch(Date.now());
      await env.DB.prepare(
        "INSERT INTO transactions (id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, parser_id, external_ref, scheduled_for, created_at, updated_at, deleted_at) VALUES (?, ?, NULL, NULL, NULL, 'income', ?, 'IDR', NULL, ?, 'manual', NULL, NULL, NULL, ?, ?, NULL)",
      )
        .bind(
          crypto.randomUUID(),
          userB.id,
          amount,
          "2026-12-25T00:00:00.000Z",
          timestamp,
          timestamp,
        )
        .run();
    };
    await seedTransaction(Number.MAX_SAFE_INTEGER);
    await seedTransaction(1);
    const transactionsBeforeOverflowRead = await countTransactions(userB.id);
    const starterRowsBeforeOverflowRead = await countStarterRows(userB.id);
    const overflow = await request<ErrorData>("GET", "/balances", tokenB);
    expectEqual(overflow.response.status, 409, `${stage} status mismatch`);
    expectEqual(
      overflow.body.message,
      "Balance is outside the supported integer range",
      `${stage} message mismatch`,
    );
    expectEqual(
      overflow.body.data?.reason,
      "balance_out_of_range",
      `${stage} reason mismatch`,
    );
    expectEqual(
      await countTransactions(userB.id),
      transactionsBeforeOverflowRead,
      "Overflow read wrote transactions",
    );
    expectEqual(
      await countStarterRows(userB.id),
      starterRowsBeforeOverflowRead,
      "Overflow read wrote starters",
    );

    stage = "docs";
    const docsResponse = await app.fetch(
      new Request("http://localhost/docs/openapi.json"),
      env,
      proxy.ctx,
    );
    expectEqual(docsResponse.status, 200, "Docs status mismatch");
    const document = (await docsResponse.json()) as OpenApiDocument;
    const listOperation = document.paths?.["/balances"]?.get;
    const setOperation = document.paths?.["/balances/starter"]?.put;
    assert(listOperation, "List balances operation missing");
    assert(setOperation, "Set starter balance operation missing");
    expectEqual(
      document.paths?.["/balances/{currency}/starter"],
      undefined,
      "Parameterized starter route remains in docs",
    );

    const operations = [
      {
        operation: listOperation,
        id: "listBalances",
        statuses: ["200", "401", "409", "500"],
      },
      {
        operation: setOperation,
        id: "setStarterBalance",
        statuses: ["200", "400", "401", "500"],
      },
    ] as const;
    for (const item of operations) {
      expectEqual(
        item.operation.operationId,
        item.id,
        `${item.id} operation ID mismatch`,
      );
      expectJsonEqual(
        item.operation.security,
        [{ cookieAuth: [] }],
        `${item.id} security mismatch`,
      );
      expectJsonEqual(
        Object.keys(item.operation.responses ?? {}).sort(),
        [...item.statuses].sort(),
        `${item.id} response statuses mismatch`,
      );
      for (const status of item.statuses) {
        const schema =
          item.operation.responses?.[status]?.content?.["application/json"]
            ?.schema;
        assert(schema, `${item.id} missing schema for ${status}`);
        expectJsonEqual(
          [...(schema.required ?? [])].sort(),
          ["code", "data", "message"],
          `${item.id} ${status} envelope keys mismatch`,
        );
      }
    }

    const listSuccessData =
      listOperation.responses?.["200"]?.content?.["application/json"]?.schema
        ?.properties?.data;
    assert(listSuccessData, "List balances success data missing");
    expectJsonEqual(
      [...(listSuccessData.required ?? [])].sort(),
      ["balances"],
      "List balances data keys mismatch",
    );
    const balanceSchema = listSuccessData.properties?.balances?.items;
    assert(balanceSchema, "List balances item schema missing");
    expectJsonEqual(
      [...(balanceSchema.required ?? [])].sort(),
      [
        "currency",
        "currentBalance",
        "currentBalanceFormatted",
        "starterBalance",
        "starterBalanceFormatted",
      ],
      "Balance schema keys mismatch",
    );
    expectJsonEqual(
      Object.keys(balanceSchema.properties ?? {}).sort(),
      [
        "currency",
        "currentBalance",
        "currentBalanceFormatted",
        "starterBalance",
        "starterBalanceFormatted",
      ],
      "Balance schema properties mismatch",
    );
    expectEqual(
      balanceSchema.properties?.currency?.pattern,
      "^[A-Z]{3}$",
      "Balance currency pattern mismatch",
    );
    for (const field of ["starterBalance", "currentBalance"] as const) {
      const schema = balanceSchema.properties?.[field];
      expectEqual(schema?.type, "integer", `${field} type mismatch`);
      expectEqual(
        schema?.minimum,
        SAFE_INTEGER_MIN,
        `${field} minimum mismatch`,
      );
      expectEqual(
        schema?.maximum,
        SAFE_INTEGER_MAX,
        `${field} maximum mismatch`,
      );
    }
    for (const field of [
      "starterBalanceFormatted",
      "currentBalanceFormatted",
    ] as const) {
      expectEqual(
        balanceSchema.properties?.[field]?.type,
        "string",
        `${field} type mismatch`,
      );
    }
    const listErrorData =
      listOperation.responses?.["409"]?.content?.["application/json"]?.schema
        ?.properties?.data;
    assert(listErrorData, "List balances error data missing");
    assert(
      schemaIncludesType(listErrorData, "object"),
      "List balances error data excludes objects",
    );
    expectJsonEqual(
      listErrorData.properties?.reason?.enum,
      ["balance_out_of_range"],
      "Balance error reason mismatch",
    );

    const setRequestSchema =
      setOperation.requestBody?.content?.["application/json"]?.schema;
    assert(setRequestSchema, "Set starter request schema missing");
    expectJsonEqual(
      [...(setRequestSchema.required ?? [])].sort(),
      ["currency", "starterBalance"],
      "Set starter request keys mismatch",
    );
    expectJsonEqual(
      Object.keys(setRequestSchema.properties ?? {}).sort(),
      ["currency", "starterBalance"],
      "Set starter request properties mismatch",
    );
    expectEqual(
      setRequestSchema.properties?.currency?.type,
      "string",
      "Set starter currency type mismatch",
    );
    expectEqual(
      setRequestSchema.properties?.currency?.pattern,
      "^[A-Z]{3}$",
      "Set starter currency pattern mismatch",
    );
    expectEqual(
      setRequestSchema.properties?.starterBalance?.type,
      "integer",
      "Set starter amount type mismatch",
    );
    expectEqual(
      setRequestSchema.properties?.starterBalance?.minimum,
      SAFE_INTEGER_MIN,
      "Set starter minimum mismatch",
    );
    expectEqual(
      setRequestSchema.properties?.starterBalance?.maximum,
      SAFE_INTEGER_MAX,
      "Set starter maximum mismatch",
    );
    const setSuccessData =
      setOperation.responses?.["200"]?.content?.["application/json"]?.schema
        ?.properties?.data;
    assert(setSuccessData, "Set starter success data missing");
    expectJsonEqual(
      [...(setSuccessData.required ?? [])].sort(),
      ["balance"],
      "Set starter data keys mismatch",
    );
    expectJsonEqual(
      [...(setSuccessData.properties?.balance?.required ?? [])].sort(),
      ["currency", "starterBalance", "starterBalanceFormatted"],
      "Starter balance response keys mismatch",
    );
    expectJsonEqual(
      Object.keys(setSuccessData.properties?.balance?.properties ?? {}).sort(),
      ["currency", "starterBalance", "starterBalanceFormatted"],
      "Starter balance response properties mismatch",
    );
    expectEqual(
      setSuccessData.properties?.balance?.properties?.starterBalanceFormatted
        ?.type,
      "string",
      "Starter balance formatted type mismatch",
    );
    assert(
      document.tags?.some((tag) => tag.name === "balances"),
      "Balances tag missing",
    );

    console.log("balances integration passed");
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
