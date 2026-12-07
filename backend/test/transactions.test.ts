import { env } from "cloudflare:workers";
import {
  applyD1Migrations,
  createExecutionContext,
  reset,
  waitOnExecutionContext,
} from "cloudflare:test";
import type { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { ApiResponse } from "../src/lib/response";
import type { AppEnv } from "../src/module";

const ORIGIN = "http://localhost";

const USER_ID = "user-1";
const OTHER_USER_ID = "user-2";
const TOKEN = "transactions-token-user-1";
const OTHER_TOKEN = "transactions-token-user-2";

const ACCOUNT_ID = "acct-1";
const ACCOUNT_2_ID = "acct-2";
const OTHER_ACCOUNT_ID = "acct-other";
const EXPENSE_CATEGORY_ID = "cat-exp";
const INCOME_CATEGORY_ID = "cat-inc";
const EXPENSE_CATEGORY_2_ID = "cat-exp-2";
const OTHER_CATEGORY_ID = "cat-other";

type TestApp = Hono<AppEnv>;

interface TransactionBody {
  readonly id: string;
  readonly accountId: string;
  readonly amountIdr: number;
  readonly kind: string;
  readonly currency: string;
  readonly description: string;
  readonly categoryId: string;
  readonly origin: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface ErrorBody {
  readonly code: string;
  readonly message: string;
  readonly data: {
    readonly issues?: unknown[];
    readonly reason?: string;
  } | null;
}

const TRANSACTION_KEYS = [
  "accountId",
  "amountIdr",
  "categoryId",
  "createdAt",
  "currency",
  "description",
  "id",
  "kind",
  "origin",
  "updatedAt",
];

async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  );
  let hex = "";
  for (const byte of digest) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

function authHeaders(token = TOKEN): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

function jsonHeaders(token = TOKEN): Record<string, string> {
  return { ...authHeaders(token), "Content-Type": "application/json" };
}

async function fetchApp(
  app: TestApp,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await app.fetch(
    new Request(`${ORIGIN}${path}`, init),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

async function seedUser(id: string): Promise<void> {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO users
       (id, google_sub, email, auth_provider, name, picture_url, status, created_at, last_login_at)
     VALUES (?, ?, ?, 'google', NULL, NULL, 'active', ?, ?)`,
  )
    .bind(id, `${id}-sub`, `${id}@example.com`, now, now)
    .run();
}

async function seedSession(
  userId: string,
  token: string,
  expiresAt = Date.now() + 60 * 60 * 1000,
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
     VALUES (?, ?, ?, ?)`,
  )
    .bind(await sha256Hex(token), userId, Date.now(), expiresAt)
    .run();
}

async function seedAccount(
  id: string,
  userId: string,
  name: string,
  kind: "bank" | "wallet" | "cash",
): Promise<void> {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO accounts
       (id, user_id, name, kind, currency, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'IDR', ?, ?)`,
  )
    .bind(id, userId, name, kind, now, now)
    .run();
}

async function seedCategory(
  id: string,
  userId: string,
  name: string,
  kind: "income" | "expense",
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO categories (id, user_id, name, kind, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(id, userId, name, kind, Date.now())
    .run();
}

interface SeedTransactionInput {
  readonly id: string;
  readonly userId: string;
  readonly accountId: string;
  readonly categoryId: string | null;
  readonly postedAt: number;
  readonly amountIdr: number;
  readonly description?: string;
  readonly origin?: "auto" | "manual" | "imported";
  readonly status?: "parsed" | "needs_review" | "confirmed" | "quarantined";
}

async function seedTransaction(input: SeedTransactionInput): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO transactions
       (id, user_id, account_id, posted_at, amount_idr, currency, description,
        merchant, category_id, transfer_group_id, raw_event_id, external_ref,
        parser_version, origin, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'IDR', ?, NULL, ?, NULL, NULL, NULL, NULL, ?, ?, ?, ?)`,
  )
    .bind(
      input.id,
      input.userId,
      input.accountId,
      input.postedAt,
      input.amountIdr,
      input.description ?? input.id,
      input.categoryId,
      input.origin ?? "manual",
      input.status ?? "confirmed",
      input.postedAt,
      input.postedAt,
    )
    .run();
}

function validBody(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    accountId: ACCOUNT_ID,
    categoryId: EXPENSE_CATEGORY_ID,
    amountIdr: 15000,
    kind: "expense",
    description: "Lunch",
    ...overrides,
  });
}

async function createTransaction(
  app: TestApp,
  overrides: Record<string, unknown> = {},
): Promise<TransactionBody> {
  const response = await fetchApp(app, "/transactions", {
    method: "POST",
    headers: jsonHeaders(),
    body: validBody(overrides),
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as ApiResponse<{
    transaction: TransactionBody;
  }>;
  return body.data.transaction;
}

beforeEach(async () => {
  await reset();
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM transactions"),
    env.DB.prepare("DELETE FROM transfer_groups"),
    env.DB.prepare("DELETE FROM categories"),
    env.DB.prepare("DELETE FROM accounts"),
    env.DB.prepare("DELETE FROM sessions"),
    env.DB.prepare("DELETE FROM users"),
  ]);

  await seedUser(USER_ID);
  await seedUser(OTHER_USER_ID);
  await seedSession(USER_ID, TOKEN);
  await seedSession(OTHER_USER_ID, OTHER_TOKEN);
  await seedAccount(ACCOUNT_ID, USER_ID, "Cash", "cash");
  await seedAccount(ACCOUNT_2_ID, USER_ID, "BCA", "bank");
  await seedAccount(OTHER_ACCOUNT_ID, OTHER_USER_ID, "Other cash", "cash");
  await seedCategory(EXPENSE_CATEGORY_ID, USER_ID, "Food", "expense");
  await seedCategory(INCOME_CATEGORY_ID, USER_ID, "Salary", "income");
  await seedCategory(EXPENSE_CATEGORY_2_ID, USER_ID, "Transport", "expense");
  await seedCategory(OTHER_CATEGORY_ID, OTHER_USER_ID, "Other food", "expense");
});

describe("POST /transactions", () => {
  it("creates an expense with a positive wire amount and a signed stored amount", async () => {
    const app = createApp();

    const transaction = await createTransaction(app, {
      description: "  Lunch  ",
    });

    expect(transaction.amountIdr).toBe(15000);
    expect(transaction.kind).toBe("expense");
    expect(transaction.accountId).toBe(ACCOUNT_ID);
    expect(transaction.categoryId).toBe(EXPENSE_CATEGORY_ID);
    expect(transaction.currency).toBe("IDR");
    expect(transaction.origin).toBe("manual");
    expect(transaction.description).toBe("Lunch");
    expect(Object.keys(transaction).sort()).toEqual(TRANSACTION_KEYS);

    const row = await env.DB.prepare(
      `SELECT amount_idr, status, merchant, posted_at, created_at
       FROM transactions WHERE id = ?`,
    )
      .bind(transaction.id)
      .first<{
        amount_idr: number;
        status: string;
        merchant: string | null;
        posted_at: number;
        created_at: number;
      }>();

    expect(row?.amount_idr).toBe(-15000);
    expect(row?.status).toBe("confirmed");
    expect(row?.merchant).toBeNull();
    expect(row?.posted_at).toBe(row?.created_at);
  });

  it("creates income with a positive stored amount", async () => {
    const app = createApp();

    const transaction = await createTransaction(app, {
      categoryId: INCOME_CATEGORY_ID,
      amountIdr: 5000000,
      kind: "income",
      description: "Monthly salary",
    });

    expect(transaction.amountIdr).toBe(5000000);
    expect(transaction.kind).toBe("income");

    const row = await env.DB.prepare(
      "SELECT amount_idr FROM transactions WHERE id = ?",
    )
      .bind(transaction.id)
      .first<{ amount_idr: number }>();
    expect(row?.amount_idr).toBe(5000000);
  });

  it("requires a valid session", async () => {
    const app = createApp();

    const missing = await fetchApp(app, "/transactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: validBody(),
    });
    expect(missing.status).toBe(401);
    expect(await missing.json()).toEqual({
      code: "Unauthorized",
      message: "Authentication required",
      data: null,
    });

    const invalid = await fetchApp(app, "/transactions", {
      method: "POST",
      headers: jsonHeaders("not-a-token"),
      body: validBody(),
    });
    expect(invalid.status).toBe(401);

    await seedSession(USER_ID, "expired-token", Date.now() - 1000);
    const expired = await fetchApp(app, "/transactions", {
      method: "POST",
      headers: jsonHeaders("expired-token"),
      body: validBody(),
    });
    expect(expired.status).toBe(401);

    const cookie = await fetchApp(app, "/transactions", {
      method: "GET",
      headers: { Cookie: `fin_session=${TOKEN}` },
    });
    expect(cookie.status).toBe(200);
  });

  it("rejects invalid bodies", async () => {
    const app = createApp();
    const bodies = [
      validBody({ amountIdr: 0 }),
      validBody({ amountIdr: -1 }),
      validBody({ amountIdr: 1.5 }),
      validBody({ amountIdr: "15000" }),
      validBody({ accountId: undefined }),
      validBody({ categoryId: undefined }),
      validBody({ kind: undefined }),
      validBody({ kind: "transfer" }),
      validBody({ description: "   " }),
    ];

    for (const body of bodies) {
      const response = await fetchApp(app, "/transactions", {
        method: "POST",
        headers: jsonHeaders(),
        body,
      });
      expect(response.status).toBe(400);
      const parsed = (await response.json()) as ErrorBody;
      expect(parsed.code).toBe("Bad Request");
      expect(parsed.message).toBe("Invalid request");
      expect(Array.isArray(parsed.data?.issues)).toBe(true);
      expect(parsed.data?.issues?.length).toBeGreaterThan(0);
    }
  });

  it("rejects accounts and categories outside the caller's tenant", async () => {
    const app = createApp();

    const foreignAccount = await fetchApp(app, "/transactions", {
      method: "POST",
      headers: jsonHeaders(),
      body: validBody({ accountId: OTHER_ACCOUNT_ID }),
    });
    expect(foreignAccount.status).toBe(400);
    expect(await foreignAccount.json()).toEqual({
      code: "Bad Request",
      message: "Invalid account",
      data: { reason: "invalid_account" },
    });

    const foreignCategory = await fetchApp(app, "/transactions", {
      method: "POST",
      headers: jsonHeaders(),
      body: validBody({ categoryId: OTHER_CATEGORY_ID }),
    });
    expect(foreignCategory.status).toBe(400);
    expect(await foreignCategory.json()).toEqual({
      code: "Bad Request",
      message: "Invalid category",
      data: { reason: "invalid_category" },
    });

    const missingAccount = await fetchApp(app, "/transactions", {
      method: "POST",
      headers: jsonHeaders(),
      body: validBody({ accountId: "missing-account" }),
    });
    expect(missingAccount.status).toBe(400);

    const missingCategory = await fetchApp(app, "/transactions", {
      method: "POST",
      headers: jsonHeaders(),
      body: validBody({ categoryId: "missing-category" }),
    });
    expect(missingCategory.status).toBe(400);
  });

  it("rejects a category whose kind does not match", async () => {
    const app = createApp();

    const expenseAgainstIncome = await fetchApp(app, "/transactions", {
      method: "POST",
      headers: jsonHeaders(),
      body: validBody({ categoryId: INCOME_CATEGORY_ID, kind: "expense" }),
    });
    expect(expenseAgainstIncome.status).toBe(400);
    expect(await expenseAgainstIncome.json()).toEqual({
      code: "Bad Request",
      message: "Category kind does not match transaction kind",
      data: { reason: "category_kind_mismatch" },
    });

    const incomeAgainstExpense = await fetchApp(app, "/transactions", {
      method: "POST",
      headers: jsonHeaders(),
      body: validBody({
        categoryId: EXPENSE_CATEGORY_ID,
        kind: "income",
      }),
    });
    expect(incomeAgainstExpense.status).toBe(400);
  });
});

describe("GET /transactions", () => {
  it("lists the caller's rows newest first with pagination and filters", async () => {
    await seedTransaction({
      id: "tx-1",
      userId: USER_ID,
      accountId: ACCOUNT_ID,
      categoryId: EXPENSE_CATEGORY_ID,
      postedAt: 1000,
      amountIdr: -1000,
    });
    await seedTransaction({
      id: "tx-2",
      userId: USER_ID,
      accountId: ACCOUNT_ID,
      categoryId: EXPENSE_CATEGORY_ID,
      postedAt: 2000,
      amountIdr: -2000,
    });
    await seedTransaction({
      id: "tx-3",
      userId: USER_ID,
      accountId: ACCOUNT_2_ID,
      categoryId: EXPENSE_CATEGORY_2_ID,
      postedAt: 3000,
      amountIdr: -3000,
    });
    await seedTransaction({
      id: "tx-4",
      userId: USER_ID,
      accountId: ACCOUNT_ID,
      categoryId: EXPENSE_CATEGORY_ID,
      postedAt: 4000,
      amountIdr: -4000,
      origin: "auto",
      status: "parsed",
    });
    await seedTransaction({
      id: "tx-other",
      userId: OTHER_USER_ID,
      accountId: OTHER_ACCOUNT_ID,
      categoryId: OTHER_CATEGORY_ID,
      postedAt: 5000,
      amountIdr: -5000,
    });

    const app = createApp();

    const all = await fetchApp(app, "/transactions", {
      headers: authHeaders(),
    });
    expect(all.status).toBe(200);
    const allBody = (await all.json()) as ApiResponse<{
      transactions: TransactionBody[];
      limit: number;
      offset: number;
    }>;
    expect(allBody.message).toBe("Transactions");
    expect(allBody.data.transactions.map((row) => row.id)).toEqual([
      "tx-4",
      "tx-3",
      "tx-2",
      "tx-1",
    ]);
    expect(allBody.data.limit).toBe(50);
    expect(allBody.data.offset).toBe(0);
    expect(Object.keys(allBody.data.transactions[0]).sort()).toEqual(
      TRANSACTION_KEYS,
    );

    const page = await fetchApp(app, "/transactions?limit=2&offset=1", {
      headers: authHeaders(),
    });
    const pageBody = (await page.json()) as ApiResponse<{
      transactions: TransactionBody[];
      limit: number;
      offset: number;
    }>;
    expect(pageBody.data.transactions.map((row) => row.id)).toEqual([
      "tx-3",
      "tx-2",
    ]);
    expect(pageBody.data.limit).toBe(2);
    expect(pageBody.data.offset).toBe(1);

    const byAccount = await fetchApp(
      app,
      `/transactions?accountId=${ACCOUNT_ID}`,
      { headers: authHeaders() },
    );
    const byAccountBody = (await byAccount.json()) as ApiResponse<{
      transactions: TransactionBody[];
    }>;
    expect(byAccountBody.data.transactions.map((row) => row.id)).toEqual([
      "tx-4",
      "tx-2",
      "tx-1",
    ]);

    const byCategory = await fetchApp(
      app,
      `/transactions?categoryId=${EXPENSE_CATEGORY_ID}`,
      { headers: authHeaders() },
    );
    const byCategoryBody = (await byCategory.json()) as ApiResponse<{
      transactions: TransactionBody[];
    }>;
    expect(byCategoryBody.data.transactions.map((row) => row.id)).toEqual([
      "tx-4",
      "tx-2",
      "tx-1",
    ]);

    const invalid = await fetchApp(app, "/transactions?limit=0", {
      headers: authHeaders(),
    });
    expect(invalid.status).toBe(400);
  });

  it("requires a valid session", async () => {
    const app = createApp();
    const response = await fetchApp(app, "/transactions");
    expect(response.status).toBe(401);
  });
});

describe("GET /transactions/:id", () => {
  it("returns an owned row and hides foreign or unknown rows", async () => {
    const app = createApp();
    const transaction = await createTransaction(app);

    const own = await fetchApp(app, `/transactions/${transaction.id}`, {
      headers: authHeaders(),
    });
    expect(own.status).toBe(200);
    const ownBody = (await own.json()) as ApiResponse<{
      transaction: TransactionBody;
    }>;
    expect(ownBody.message).toBe("Transaction");
    expect(ownBody.data.transaction.id).toBe(transaction.id);

    const foreign = await fetchApp(app, `/transactions/${transaction.id}`, {
      headers: authHeaders(OTHER_TOKEN),
    });
    expect(foreign.status).toBe(404);
    expect(await foreign.json()).toEqual({
      code: "Not Found",
      message: "Transaction not found",
      data: { reason: "transaction_not_found" },
    });

    const unknown = await fetchApp(app, "/transactions/unknown-id", {
      headers: authHeaders(),
    });
    expect(unknown.status).toBe(404);
  });
});

describe("PATCH /transactions/:id", () => {
  it("updates fields, magnitude, and direction for a manual row", async () => {
    const app = createApp();
    const transaction = await createTransaction(app);

    const description = await fetchApp(app, `/transactions/${transaction.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ description: "Dinner" }),
    });
    expect(description.status).toBe(200);
    const descriptionBody = (await description.json()) as ApiResponse<{
      transaction: TransactionBody;
    }>;
    expect(descriptionBody.message).toBe("Transaction updated");
    expect(descriptionBody.data.transaction.description).toBe("Dinner");
    expect(descriptionBody.data.transaction.amountIdr).toBe(15000);
    expect(descriptionBody.data.transaction.kind).toBe("expense");
    expect(Object.keys(descriptionBody.data.transaction).sort()).toEqual(
      TRANSACTION_KEYS,
    );

    const amount = await fetchApp(app, `/transactions/${transaction.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ amountIdr: 20000 }),
    });
    expect(amount.status).toBe(200);
    const amountBody = (await amount.json()) as ApiResponse<{
      transaction: TransactionBody;
    }>;
    expect(amountBody.data.transaction.amountIdr).toBe(20000);
    expect(amountBody.data.transaction.kind).toBe("expense");
    const amountRow = await env.DB.prepare(
      "SELECT amount_idr FROM transactions WHERE id = ?",
    )
      .bind(transaction.id)
      .first<{ amount_idr: number }>();
    expect(amountRow?.amount_idr).toBe(-20000);

    const empty = await fetchApp(app, `/transactions/${transaction.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({}),
    });
    expect(empty.status).toBe(400);

    const mismatched = await fetchApp(app, `/transactions/${transaction.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ kind: "income" }),
    });
    expect(mismatched.status).toBe(400);
    expect(await mismatched.json()).toEqual({
      code: "Bad Request",
      message: "Category kind does not match transaction kind",
      data: { reason: "category_kind_mismatch" },
    });

    const direction = await fetchApp(app, `/transactions/${transaction.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({
        kind: "income",
        categoryId: INCOME_CATEGORY_ID,
      }),
    });
    expect(direction.status).toBe(200);
    const directionBody = (await direction.json()) as ApiResponse<{
      transaction: TransactionBody;
    }>;
    expect(directionBody.data.transaction.amountIdr).toBe(20000);
    expect(directionBody.data.transaction.kind).toBe("income");
    expect(directionBody.data.transaction.categoryId).toBe(
      INCOME_CATEGORY_ID,
    );
    const directionRow = await env.DB.prepare(
      "SELECT amount_idr FROM transactions WHERE id = ?",
    )
      .bind(transaction.id)
      .first<{ amount_idr: number }>();
    expect(directionRow?.amount_idr).toBe(20000);
  });

  it("does not update foreign or non-manual rows", async () => {
    const app = createApp();
    const transaction = await createTransaction(app);
    await seedTransaction({
      id: "tx-auto",
      userId: USER_ID,
      accountId: ACCOUNT_ID,
      categoryId: EXPENSE_CATEGORY_ID,
      postedAt: 1000,
      amountIdr: -1000,
      origin: "auto",
      status: "parsed",
    });
    await seedTransaction({
      id: "tx-foreign",
      userId: OTHER_USER_ID,
      accountId: OTHER_ACCOUNT_ID,
      categoryId: OTHER_CATEGORY_ID,
      postedAt: 2000,
      amountIdr: -2000,
    });

    const foreign = await fetchApp(app, "/transactions/tx-foreign", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ description: "Nope" }),
    });
    expect(foreign.status).toBe(404);

    const auto = await fetchApp(app, "/transactions/tx-auto", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ description: "Nope" }),
    });
    expect(auto.status).toBe(404);

    const readableAuto = await fetchApp(app, "/transactions/tx-auto", {
      headers: authHeaders(),
    });
    expect(readableAuto.status).toBe(200);

    const unchanged = await env.DB.prepare(
      "SELECT description FROM transactions WHERE id = ?",
    )
      .bind(transaction.id)
      .first<{ description: string }>();
    expect(unchanged?.description).toBe("Lunch");
  });
});

describe("DELETE /transactions/:id", () => {
  it("soft-deletes an owned manual row and refuses foreign or non-manual rows", async () => {
    const app = createApp();
    const transaction = await createTransaction(app);

    const deleted = await fetchApp(app, `/transactions/${transaction.id}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({
      code: "OK",
      message: "Transaction deleted",
      data: null,
    });

    const gone = await fetchApp(app, `/transactions/${transaction.id}`, {
      headers: authHeaders(),
    });
    expect(gone.status).toBe(404);

    const secondDelete = await fetchApp(
      app,
      `/transactions/${transaction.id}`,
      { method: "DELETE", headers: authHeaders() },
    );
    expect(secondDelete.status).toBe(404);

    const row = await env.DB.prepare(
      "SELECT deleted_at FROM transactions WHERE id = ?",
    )
      .bind(transaction.id)
      .first<{ deleted_at: number | null }>();
    expect(row).not.toBeNull();
    expect(row?.deleted_at).not.toBeNull();

    const list = await fetchApp(app, "/transactions", {
      headers: authHeaders(),
    });
    const listBody = (await list.json()) as ApiResponse<{
      transactions: TransactionBody[];
    }>;
    expect(
      listBody.data.transactions.map((entry) => entry.id),
    ).not.toContain(transaction.id);

    await seedTransaction({
      id: "tx-auto",
      userId: USER_ID,
      accountId: ACCOUNT_ID,
      categoryId: EXPENSE_CATEGORY_ID,
      postedAt: 1000,
      amountIdr: -1000,
      origin: "auto",
      status: "parsed",
    });
    await seedTransaction({
      id: "tx-foreign",
      userId: OTHER_USER_ID,
      accountId: OTHER_ACCOUNT_ID,
      categoryId: OTHER_CATEGORY_ID,
      postedAt: 2000,
      amountIdr: -2000,
    });

    const autoDelete = await fetchApp(app, "/transactions/tx-auto", {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(autoDelete.status).toBe(404);

    const foreignDelete = await fetchApp(app, "/transactions/tx-foreign", {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(foreignDelete.status).toBe(404);

    const remaining = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM transactions WHERE id IN ('tx-auto', 'tx-foreign')",
    ).first<{ count: number }>();
    expect(remaining?.count).toBe(2);
  });
});
