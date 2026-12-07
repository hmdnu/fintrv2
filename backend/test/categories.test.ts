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
const TOKEN = "categories-token-user-1";
const OTHER_TOKEN = "categories-token-user-2";

const CATEGORY_KEYS = ["createdAt", "id", "kind", "name"];

type TestApp = Hono<AppEnv>;

interface CategoryBody {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly createdAt: string;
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

interface SeedCategoryInput {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly kind: "income" | "expense";
  readonly deletedAt?: number;
}

async function seedCategory(input: SeedCategoryInput): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO categories
       (id, user_id, name, kind, created_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      input.id,
      input.userId,
      input.name,
      input.kind,
      Date.now(),
      input.deletedAt ?? null,
    )
    .run();
}

interface SeedTransactionOptions {
  readonly deletedAt?: number;
}

async function seedTransaction(
  id: string,
  userId: string,
  accountId: string,
  categoryId: string,
  options: SeedTransactionOptions = {},
): Promise<void> {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO transactions
       (id, user_id, account_id, posted_at, amount_idr, currency, description,
        merchant, category_id, transfer_group_id, raw_event_id, external_ref,
        parser_version, origin, status, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, -1000, 'IDR', 'Seed', NULL, ?, NULL, NULL, NULL,
             NULL, 'manual', 'confirmed', ?, ?, ?)`,
  )
    .bind(
      id,
      userId,
      accountId,
      now,
      categoryId,
      now,
      now,
      options.deletedAt ?? null,
    )
    .run();
}

async function createCategory(
  app: TestApp,
  overrides: Record<string, unknown> = {},
): Promise<CategoryBody> {
  const response = await fetchApp(app, "/categories", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify({
      name: "Food",
      kind: "expense",
      ...overrides,
    }),
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as ApiResponse<{
    category: CategoryBody;
  }>;
  return body.data.category;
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

describe("POST /categories", () => {
  it("creates expense and income categories and persists ownership", async () => {
    const app = createApp();
    const cases = [
      { name: "  Food  ", kind: "expense", expectedName: "Food" },
      { name: "Salary", kind: "income", expectedName: "Salary" },
    ] as const;

    for (const input of cases) {
      const response = await fetchApp(app, "/categories", {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ name: input.name, kind: input.kind }),
      });

      expect(response.status).toBe(201);
      const body = (await response.json()) as ApiResponse<{
        category: CategoryBody;
      }>;
      expect(body.code).toBe("Created");
      expect(body.message).toBe("Category created");
      expect(body.data.category.name).toBe(input.expectedName);
      expect(body.data.category.kind).toBe(input.kind);
      expect(Object.keys(body.data.category).sort()).toEqual(CATEGORY_KEYS);
      expect(Number.isNaN(Date.parse(body.data.category.createdAt))).toBe(
        false,
      );

      const row = await env.DB.prepare(
        `SELECT user_id, name, kind, deleted_at
         FROM categories WHERE id = ?`,
      )
        .bind(body.data.category.id)
        .first<{
          user_id: string;
          name: string;
          kind: string;
          deleted_at: number | null;
        }>();

      expect(row).toEqual({
        user_id: USER_ID,
        name: input.expectedName,
        kind: input.kind,
        deleted_at: null,
      });
    }
  });

  it("requires a valid session", async () => {
    const app = createApp();

    const missing = await fetchApp(app, "/categories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Food", kind: "expense" }),
    });
    expect(missing.status).toBe(401);
    expect(await missing.json()).toEqual({
      code: "Unauthorized",
      message: "Authentication required",
      data: null,
    });

    const invalid = await fetchApp(app, "/categories", {
      method: "POST",
      headers: jsonHeaders("not-a-token"),
      body: JSON.stringify({ name: "Food", kind: "expense" }),
    });
    expect(invalid.status).toBe(401);

    await seedSession(USER_ID, "expired-token", Date.now() - 1000);
    const expired = await fetchApp(app, "/categories", {
      method: "POST",
      headers: jsonHeaders("expired-token"),
      body: JSON.stringify({ name: "Food", kind: "expense" }),
    });
    expect(expired.status).toBe(401);

    const cookie = await fetchApp(app, "/categories", {
      headers: { Cookie: `fin_session=${TOKEN}` },
    });
    expect(cookie.status).toBe(200);
  });

  it("rejects invalid bodies", async () => {
    const app = createApp();
    const bodies = [
      {},
      { kind: "expense" },
      { name: "   ", kind: "expense" },
      { name: "Food" },
      { name: "Food", kind: "transfer" },
    ];

    for (const body of bodies) {
      const response = await fetchApp(app, "/categories", {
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
    await createCategory(app);

    const duplicate = await fetchApp(app, "/categories", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Food", kind: "income" }),
    });
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({
      code: "Conflict",
      message: "Category name already exists",
      data: { reason: "category_name_taken" },
    });

    const otherUser = await fetchApp(app, "/categories", {
      method: "POST",
      headers: jsonHeaders(OTHER_TOKEN),
      body: JSON.stringify({ name: "Food", kind: "expense" }),
    });
    expect(otherUser.status).toBe(201);
  });
});

describe("GET /categories", () => {
  it("lists only the caller's active categories ordered by name", async () => {
    await seedCategory({
      id: "cat-b",
      userId: USER_ID,
      name: "b",
      kind: "expense",
    });
    await seedCategory({
      id: "cat-a",
      userId: USER_ID,
      name: "a",
      kind: "expense",
    });
    await seedCategory({
      id: "cat-c",
      userId: USER_ID,
      name: "c",
      kind: "expense",
    });
    await seedCategory({
      id: "cat-other-a",
      userId: OTHER_USER_ID,
      name: "a",
      kind: "expense",
    });

    const app = createApp();
    const response = await fetchApp(app, "/categories", {
      headers: authHeaders(),
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as ApiResponse<{
      categories: CategoryBody[];
    }>;
    expect(body.message).toBe("Categories");
    expect(body.data.categories.map((category) => category.id)).toEqual([
      "cat-a",
      "cat-b",
      "cat-c",
    ]);
    expect(Object.keys(body.data.categories[0]).sort()).toEqual(CATEGORY_KEYS);
  });
});

describe("GET /categories/:id", () => {
  it("returns an owned category and hides foreign, unknown, or deleted rows", async () => {
    const app = createApp();
    const category = await createCategory(app);

    const own = await fetchApp(app, `/categories/${category.id}`, {
      headers: authHeaders(),
    });
    expect(own.status).toBe(200);
    const ownBody = (await own.json()) as ApiResponse<{
      category: CategoryBody;
    }>;
    expect(ownBody.message).toBe("Category");
    expect(ownBody.data.category.id).toBe(category.id);

    const foreign = await fetchApp(app, `/categories/${category.id}`, {
      headers: authHeaders(OTHER_TOKEN),
    });
    expect(foreign.status).toBe(404);
    expect(await foreign.json()).toEqual({
      code: "Not Found",
      message: "Category not found",
      data: { reason: "category_not_found" },
    });

    const unknown = await fetchApp(app, "/categories/unknown-id", {
      headers: authHeaders(),
    });
    expect(unknown.status).toBe(404);

    await seedCategory({
      id: "cat-deleted",
      userId: USER_ID,
      name: "Deleted",
      kind: "expense",
      deletedAt: Date.now(),
    });
    const deleted = await fetchApp(app, "/categories/cat-deleted", {
      headers: authHeaders(),
    });
    expect(deleted.status).toBe(404);
  });
});

describe("PATCH /categories/:id", () => {
  it("updates fields, rejects empty bodies and duplicate names, and hides foreign rows", async () => {
    const app = createApp();
    const category = await createCategory(app);
    await seedCategory({
      id: "cat-snacks",
      userId: USER_ID,
      name: "Snacks",
      kind: "expense",
    });

    const updated = await fetchApp(app, `/categories/${category.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Meals", kind: "income" }),
    });
    expect(updated.status).toBe(200);
    const updatedBody = (await updated.json()) as ApiResponse<{
      category: CategoryBody;
    }>;
    expect(updatedBody.message).toBe("Category updated");
    expect(updatedBody.data.category).toMatchObject({
      id: category.id,
      name: "Meals",
      kind: "income",
      createdAt: category.createdAt,
    });
    expect(Object.keys(updatedBody.data.category).sort()).toEqual(
      CATEGORY_KEYS,
    );

    const empty = await fetchApp(app, `/categories/${category.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({}),
    });
    expect(empty.status).toBe(400);

    const unknownOnly = await fetchApp(app, `/categories/${category.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ merchant: "Ignored" }),
    });
    expect(unknownOnly.status).toBe(400);

    const duplicate = await fetchApp(app, `/categories/${category.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Snacks" }),
    });
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({
      code: "Conflict",
      message: "Category name already exists",
      data: { reason: "category_name_taken" },
    });

    await seedCategory({
      id: "cat-foreign",
      userId: OTHER_USER_ID,
      name: "Foreign",
      kind: "expense",
    });
    const foreign = await fetchApp(app, "/categories/cat-foreign", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Nope" }),
    });
    expect(foreign.status).toBe(404);

    const unknown = await fetchApp(app, "/categories/unknown-id", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Nope" }),
    });
    expect(unknown.status).toBe(404);
  });

  it("guards kind changes while active transactions reference the category", async () => {
    const app = createApp();
    const category = await createCategory(app);
    await seedAccount({
      id: "acct-kind",
      userId: USER_ID,
      name: "Kind Account",
    });
    await seedTransaction(
      "tx-kind",
      USER_ID,
      "acct-kind",
      category.id,
    );

    const sameKind = await fetchApp(app, `/categories/${category.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ kind: "expense" }),
    });
    expect(sameKind.status).toBe(200);

    const blocked = await fetchApp(app, `/categories/${category.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ kind: "income" }),
    });
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toEqual({
      code: "Conflict",
      message: "Category is in use",
      data: { reason: "category_in_use" },
    });

    const now = Date.now();
    await env.DB.prepare(
      "UPDATE transactions SET deleted_at = ?, updated_at = ? WHERE id = ?",
    )
      .bind(now, now, "tx-kind")
      .run();

    const allowed = await fetchApp(app, `/categories/${category.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ kind: "income" }),
    });
    expect(allowed.status).toBe(200);
    const allowedBody = (await allowed.json()) as ApiResponse<{
      category: CategoryBody;
    }>;
    expect(allowedBody.data.category.kind).toBe("income");
  });
});

describe("DELETE /categories/:id", () => {
  it("soft-deletes owned categories even when referenced and frees their names", async () => {
    const app = createApp();
    const category = await createCategory(app);
    await seedAccount({
      id: "acct-delete",
      userId: USER_ID,
      name: "Delete Account",
    });
    await seedTransaction(
      "tx-delete",
      USER_ID,
      "acct-delete",
      category.id,
    );

    const deleted = await fetchApp(app, `/categories/${category.id}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({
      code: "OK",
      message: "Category deleted",
      data: null,
    });

    const categoryRow = await env.DB.prepare(
      "SELECT deleted_at FROM categories WHERE id = ?",
    )
      .bind(category.id)
      .first<{ deleted_at: number | null }>();
    expect(categoryRow?.deleted_at).not.toBeNull();

    const transactionRow = await env.DB.prepare(
      "SELECT category_id, deleted_at FROM transactions WHERE id = ?",
    )
      .bind("tx-delete")
      .first<{
        category_id: string | null;
        deleted_at: number | null;
      }>();
    expect(transactionRow).toEqual({
      category_id: category.id,
      deleted_at: null,
    });

    const gone = await fetchApp(app, `/categories/${category.id}`, {
      headers: authHeaders(),
    });
    expect(gone.status).toBe(404);

    const list = await fetchApp(app, "/categories", {
      headers: authHeaders(),
    });
    const listBody = (await list.json()) as ApiResponse<{
      categories: CategoryBody[];
    }>;
    expect(listBody.data.categories.map((item) => item.id)).not.toContain(
      category.id,
    );

    const recreated = await fetchApp(app, "/categories", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Food", kind: "expense" }),
    });
    expect(recreated.status).toBe(201);

    const secondDelete = await fetchApp(app, `/categories/${category.id}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(secondDelete.status).toBe(404);

    await seedCategory({
      id: "cat-foreign",
      userId: OTHER_USER_ID,
      name: "Foreign",
      kind: "expense",
    });
    const foreign = await fetchApp(app, "/categories/cat-foreign", {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(foreign.status).toBe(404);
  });
});
