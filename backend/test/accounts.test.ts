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
const TOKEN = "accounts-token-user-1";
const OTHER_TOKEN = "accounts-token-user-2";

const ACCOUNT_KEYS = [
  "createdAt",
  "currency",
  "id",
  "kind",
  "name",
  "updatedAt",
];

type TestApp = Hono<AppEnv>;

interface AccountBody {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly currency: string;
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

interface SeedAccountInput {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly kind?: "bank" | "wallet" | "cash";
  readonly currency?: string;
}

async function seedAccount(input: SeedAccountInput): Promise<void> {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO accounts
       (id, user_id, name, kind, currency, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      input.id,
      input.userId,
      input.name,
      input.kind ?? "cash",
      input.currency ?? "IDR",
      now,
      now,
    )
    .run();
}

async function seedTransaction(
  id: string,
  userId: string,
  accountId: string,
): Promise<void> {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO transactions
       (id, user_id, account_id, posted_at, amount_idr, currency, description,
        merchant, category_id, transfer_group_id, raw_event_id, external_ref,
        parser_version, origin, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, -1000, 'IDR', 'Seed', NULL, NULL, NULL, NULL, NULL,
             NULL, 'manual', 'confirmed', ?, ?)`,
  )
    .bind(id, userId, accountId, now, now, now)
    .run();
}

async function createAccount(
  app: TestApp,
  overrides: Record<string, unknown> = {},
): Promise<AccountBody> {
  const response = await fetchApp(app, "/accounts", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify({
      name: "BCA",
      kind: "bank",
      currency: "IDR",
      ...overrides,
    }),
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as ApiResponse<{
    account: AccountBody;
  }>;
  return body.data.account;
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
});

describe("POST /accounts", () => {
  it("creates an account and normalizes fields", async () => {
    const app = createApp();

    const response = await fetchApp(app, "/accounts", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        name: "  BCA  ",
        kind: "bank",
        currency: "idr",
      }),
    });

    expect(response.status).toBe(201);
    const body = (await response.json()) as ApiResponse<{
      account: AccountBody;
    }>;
    expect(body.code).toBe("Created");
    expect(body.message).toBe("Account created");
    expect(body.data.account.name).toBe("BCA");
    expect(body.data.account.kind).toBe("bank");
    expect(body.data.account.currency).toBe("IDR");
    expect(Object.keys(body.data.account).sort()).toEqual(ACCOUNT_KEYS);

    const row = await env.DB.prepare(
      `SELECT user_id, name, kind, currency
       FROM accounts WHERE id = ?`,
    )
      .bind(body.data.account.id)
      .first<{
        user_id: string;
        name: string;
        kind: string;
        currency: string;
      }>();

    expect(row).toEqual({
      user_id: USER_ID,
      name: "BCA",
      kind: "bank",
      currency: "IDR",
    });
  });

  it("defaults currency to IDR", async () => {
    const app = createApp();

    const response = await fetchApp(app, "/accounts", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Cash", kind: "cash" }),
    });

    expect(response.status).toBe(201);
    const body = (await response.json()) as ApiResponse<{
      account: AccountBody;
    }>;
    expect(body.data.account.currency).toBe("IDR");
  });

  it("requires a valid session", async () => {
    const app = createApp();

    const missing = await fetchApp(app, "/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Cash", kind: "cash" }),
    });
    expect(missing.status).toBe(401);

    const invalid = await fetchApp(app, "/accounts", {
      method: "POST",
      headers: jsonHeaders("not-a-token"),
      body: JSON.stringify({ name: "Cash", kind: "cash" }),
    });
    expect(invalid.status).toBe(401);

    await seedSession(USER_ID, "expired-token", Date.now() - 1000);
    const expired = await fetchApp(app, "/accounts", {
      method: "POST",
      headers: jsonHeaders("expired-token"),
      body: JSON.stringify({ name: "Cash", kind: "cash" }),
    });
    expect(expired.status).toBe(401);

    const cookie = await fetchApp(app, "/accounts", {
      method: "GET",
      headers: { Cookie: `fin_session=${TOKEN}` },
    });
    expect(cookie.status).toBe(200);
  });

  it("rejects invalid bodies", async () => {
    const app = createApp();
    const bodies = [
      { kind: "bank" },
      { name: "   ", kind: "bank" },
      { name: "Cash" },
      { name: "Cash", kind: "ewallet" },
      { name: "Cash", kind: "cash", currency: "US" },
      { name: "Cash", kind: "cash", currency: "USDD" },
      { name: "Cash", kind: "cash", currency: "12A" },
    ];

    for (const body of bodies) {
      const response = await fetchApp(app, "/accounts", {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
      const parsed = (await response.json()) as ErrorBody;
      expect(parsed.code).toBe("Bad Request");
      expect(parsed.message).toBe("Invalid request");
      expect(Array.isArray(parsed.data?.issues)).toBe(true);
      expect(parsed.data?.issues?.length).toBeGreaterThan(0);
    }
  });

  it("rejects duplicate names per user but allows them across users", async () => {
    const app = createApp();
    await seedAccount({
      id: "acct-cash",
      userId: USER_ID,
      name: "Cash",
      kind: "cash",
    });

    const duplicate = await fetchApp(app, "/accounts", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Cash", kind: "cash" }),
    });
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({
      code: "Conflict",
      message: "Account name already exists",
      data: { reason: "account_name_taken" },
    });

    const otherUser = await fetchApp(app, "/accounts", {
      method: "POST",
      headers: jsonHeaders(OTHER_TOKEN),
      body: JSON.stringify({ name: "Cash", kind: "cash" }),
    });
    expect(otherUser.status).toBe(201);
  });
});

describe("GET /accounts", () => {
  it("lists only the caller's accounts ordered by name", async () => {
    await seedAccount({ id: "acct-b", userId: USER_ID, name: "b" });
    await seedAccount({ id: "acct-a", userId: USER_ID, name: "a" });
    await seedAccount({ id: "acct-c", userId: USER_ID, name: "c" });
    await seedAccount({
      id: "acct-other-a",
      userId: OTHER_USER_ID,
      name: "a",
    });

    const app = createApp();
    const response = await fetchApp(app, "/accounts", {
      headers: authHeaders(),
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as ApiResponse<{
      accounts: AccountBody[];
    }>;
    expect(body.message).toBe("Accounts");
    expect(body.data.accounts.map((account) => account.id)).toEqual([
      "acct-a",
      "acct-b",
      "acct-c",
    ]);
    expect(Object.keys(body.data.accounts[0]).sort()).toEqual(ACCOUNT_KEYS);
  });

  it("requires a valid session", async () => {
    const app = createApp();
    const response = await fetchApp(app, "/accounts");
    expect(response.status).toBe(401);
  });
});

describe("GET /accounts/:id", () => {
  it("returns an owned account and hides foreign or unknown rows", async () => {
    const app = createApp();
    const account = await createAccount(app);

    const own = await fetchApp(app, `/accounts/${account.id}`, {
      headers: authHeaders(),
    });
    expect(own.status).toBe(200);
    const ownBody = (await own.json()) as ApiResponse<{
      account: AccountBody;
    }>;
    expect(ownBody.message).toBe("Account");
    expect(ownBody.data.account.id).toBe(account.id);

    const foreign = await fetchApp(app, `/accounts/${account.id}`, {
      headers: authHeaders(OTHER_TOKEN),
    });
    expect(foreign.status).toBe(404);
    expect(await foreign.json()).toEqual({
      code: "Not Found",
      message: "Account not found",
      data: { reason: "account_not_found" },
    });

    const unknown = await fetchApp(app, "/accounts/unknown-id", {
      headers: authHeaders(),
    });
    expect(unknown.status).toBe(404);
  });
});

describe("PATCH /accounts/:id", () => {
  it("updates account fields", async () => {
    const app = createApp();
    const account = await createAccount(app);
    await seedAccount({
      id: "acct-savings",
      userId: USER_ID,
      name: "Savings",
      kind: "bank",
    });

    const updated = await fetchApp(app, `/accounts/${account.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({
        name: "BCA Utama",
        kind: "wallet",
        currency: "usd",
      }),
    });
    expect(updated.status).toBe(200);
    const updatedBody = (await updated.json()) as ApiResponse<{
      account: AccountBody;
    }>;
    expect(updatedBody.message).toBe("Account updated");
    expect(updatedBody.data.account).toMatchObject({
      name: "BCA Utama",
      kind: "wallet",
      currency: "USD",
    });

    const empty = await fetchApp(app, `/accounts/${account.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({}),
    });
    expect(empty.status).toBe(400);

    const duplicate = await fetchApp(app, `/accounts/${account.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Savings" }),
    });
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({
      code: "Conflict",
      message: "Account name already exists",
      data: { reason: "account_name_taken" },
    });

    await seedAccount({
      id: "acct-foreign",
      userId: OTHER_USER_ID,
      name: "Foreign",
    });
    const foreign = await fetchApp(app, "/accounts/acct-foreign", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Nope" }),
    });
    expect(foreign.status).toBe(404);

    const unknown = await fetchApp(app, "/accounts/unknown-id", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Nope" }),
    });
    expect(unknown.status).toBe(404);
  });
});

describe("DELETE /accounts/:id", () => {
  it("soft-deletes owned accounts and frees their names", async () => {
    const app = createApp();
    await seedAccount({
      id: "acct-free",
      userId: USER_ID,
      name: "Free",
    });

    const deleted = await fetchApp(app, "/accounts/acct-free", {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({
      code: "OK",
      message: "Account deleted",
      data: null,
    });

    const row = await env.DB.prepare(
      "SELECT deleted_at FROM accounts WHERE id = ?",
    )
      .bind("acct-free")
      .first<{ deleted_at: number | null }>();
    expect(row?.deleted_at).not.toBeNull();

    const gone = await fetchApp(app, "/accounts/acct-free", {
      headers: authHeaders(),
    });
    expect(gone.status).toBe(404);

    const secondDelete = await fetchApp(app, "/accounts/acct-free", {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(secondDelete.status).toBe(404);

    const list = await fetchApp(app, "/accounts", {
      headers: authHeaders(),
    });
    const listBody = (await list.json()) as ApiResponse<{
      accounts: AccountBody[];
    }>;
    expect(listBody.data.accounts.map((account) => account.id)).not.toContain(
      "acct-free",
    );

    await seedAccount({
      id: "acct-foreign",
      userId: OTHER_USER_ID,
      name: "Foreign",
    });
    const foreign = await fetchApp(app, "/accounts/acct-foreign", {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(foreign.status).toBe(404);

    await seedAccount({
      id: "acct-used",
      userId: USER_ID,
      name: "Used",
    });
    await seedTransaction("tx-used", USER_ID, "acct-used");

    const inUse = await fetchApp(app, "/accounts/acct-used", {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(inUse.status).toBe(200);

    const usedRow = await env.DB.prepare(
      "SELECT deleted_at FROM accounts WHERE id = ?",
    )
      .bind("acct-used")
      .first<{ deleted_at: number | null }>();
    expect(usedRow?.deleted_at).not.toBeNull();

    const transactionRow = await env.DB.prepare(
      "SELECT deleted_at FROM transactions WHERE id = ?",
    )
      .bind("tx-used")
      .first<{ deleted_at: number | null }>();
    expect(transactionRow).not.toBeNull();
    expect(transactionRow?.deleted_at).toBeNull();

    const recreated = await fetchApp(app, "/accounts", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Used", kind: "cash" }),
    });
    expect(recreated.status).toBe(201);
  });
});
