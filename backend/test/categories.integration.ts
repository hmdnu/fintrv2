import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { getPlatformProxy } from "wrangler";
import { createDatabase } from "../database/client";
import { incomeSchedules } from "../database/schema/income-schedules.schema";
import { rawEvents } from "../database/schema/raw-events.schema";
import { sessions } from "../database/schema/sessions.schema";
import { transactions } from "../database/schema/transactions.schema";
import { users } from "../database/schema/users.schema";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME } from "../src/constants/auth.constants";
import type { AppEnv } from "../src/types/app-env.types";
import { sha256Hex } from "../src/libs/auth.lib";
import { isoFromEpoch, nowIso } from "../src/libs/time.lib";
import { unusedImapClient } from "./imap-client.stub";
import type { CategoryKind } from "../src/modules/categories/categories.dto";
import { CategoriesController } from "../src/modules/categories/categories.controller";
import { CategoriesService } from "../src/modules/categories/categories.service";

type CategoryJson = {
  id: string;
  name: string;
  kind: CategoryKind;
  createdAt: string;
  updatedAt: string;
};

type CategoryData = { category: CategoryJson };
type CategoryListData = { categories: CategoryJson[] };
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

type CategoryRow = {
  id: string;
  user_id: string;
  name: string;
  kind: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

type Schema = {
  type?: string | string[];
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  format?: string;
  enum?: string[];
  minLength?: number;
  maxLength?: number;
  minProperties?: number;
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
  components?: {
    securitySchemes?: Record<
      string,
      { type?: string; in?: string; name?: string }
    >;
  };
};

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
    throw new Error(`Assertion: ${message}`);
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

function expectCategorySchema(
  schema: Schema | undefined,
  label: string,
): void {
  assert(schema, `${label} missing category schema`);
  for (const key of ["id", "name", "kind", "createdAt", "updatedAt"]) {
    assert(schema.required?.includes(key), `${label} missing ${key}`);
  }
  expectEqual(schema.properties?.id?.format, "uuid", `${label} ID format`);
  expectEqual(schema.properties?.name?.minLength, 1, `${label} name minLength`);
  expectEqual(
    schema.properties?.name?.maxLength,
    128,
    `${label} name maxLength`,
  );
  expectJsonEqual(
    schema.properties?.kind?.enum,
    ["income", "expense"],
    `${label} kind enum mismatch`,
  );
  expectEqual(
    schema.properties?.createdAt?.format,
    "date-time",
    `${label} createdAt format`,
  );
  expectEqual(
    schema.properties?.updatedAt?.format,
    "date-time",
    `${label} updatedAt format`,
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
    await applyMigration(env.DB, "database/migrations/0005_handy_guardian.sql");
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

    stage = "fixtures";
    const db = createDatabase(env.DB);
    const app = createApp({ imapClient: unusedImapClient });
    const now = Date.now();
    const nowIsoValue = isoFromEpoch(now);
    const userA = {
      id: crypto.randomUUID(),
      googleSub: "category-integration-user-a",
      email: "category-a@example.com",
      createdAt: nowIsoValue,
      updatedAt: nowIsoValue,
    };
    const userB = {
      id: crypto.randomUUID(),
      googleSub: "category-integration-user-b",
      email: "category-b@example.com",
      createdAt: nowIsoValue,
      updatedAt: nowIsoValue,
    };
    await db.insert(users).values([userA, userB]);

    const tokenA = "category-integration-token-a";
    const tokenB = "category-integration-token-b";
    await db.insert(sessions).values([
      {
        tokenHash: await sha256Hex(tokenA),
        userId: userA.id,
        expiresAt: isoFromEpoch(now + 3_600_000),
        createdAt: nowIsoValue,
      },
      {
        tokenHash: await sha256Hex(tokenB),
        userId: userB.id,
        expiresAt: isoFromEpoch(now + 3_600_000),
        createdAt: nowIsoValue,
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

    const categoryRow = async (id: string): Promise<CategoryRow> => {
      const row = await env.DB.prepare(
        "SELECT id, user_id, name, kind, created_at, updated_at, deleted_at FROM categories WHERE id = ?",
      )
        .bind(id)
        .first<CategoryRow>();
      assert(row, `Missing persisted category ${id}`);
      return row;
    };

    const categoryCount = async (): Promise<number> => {
      const row = await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM categories",
      ).first<{ count: number }>();
      assert(row, "Missing category count");
      return row.count;
    };

    const createCategory = async (
      token: string,
      name: string,
      kind: CategoryKind,
    ): Promise<CategoryJson> => {
      const { response, body } = await request<CategoryData>(
        "POST",
        "/categories",
        token,
        { name, kind },
      );
      expectEqual(response.status, 201, `${stage} status mismatch`);
      expectEqual(body.message, "Category created", `${stage} message mismatch`);
      assert(body.data?.category, `${stage} missing category`);
      return body.data.category;
    };

    const expectCategoryError = async (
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
    ): Promise<void> => {
      const { response, body } = await request<{ issues: unknown[] }>(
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
    const unauthorizedRoutes: {
      method: string;
      path: string;
      body?: unknown;
    }[] = [
      {
        method: "POST",
        path: "/categories",
        body: { name: "Unauthorized", kind: "expense" },
      },
      { method: "GET", path: "/categories" },
      { method: "GET", path: "/categories/missing" },
      {
        method: "PATCH",
        path: "/categories/missing",
        body: { name: "Unauthorized" },
      },
      { method: "DELETE", path: "/categories/missing" },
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
    expectEqual(await categoryCount(), 0, "Unauthorized requests wrote rows");

    stage = "create and get";
    const beforeCreate = nowIso();
    const foodA = await createCategory(tokenA, "  Food  ", "expense");
    expectEqual(foodA.name, "Food", "Create did not trim name");
    expectEqual(foodA.kind, "expense", "Create kind mismatch");
    assert(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        foodA.id,
      ),
      "Create ID is not a UUID",
    );
    expectEqual(
      new Date(foodA.createdAt).toISOString(),
      foodA.createdAt,
      "createdAt is not ISO 8601",
    );
    expectEqual(
      new Date(foodA.updatedAt).toISOString(),
      foodA.updatedAt,
      "updatedAt is not ISO 8601",
    );
    const persistedFood = await categoryRow(foodA.id);
    expectEqual(persistedFood.user_id, userA.id, "Persisted user_id mismatch");
    expectEqual(persistedFood.name, "Food", "Persisted name mismatch");
    expectEqual(persistedFood.kind, "expense", "Persisted kind mismatch");
    expectEqual(
      new Date(persistedFood.created_at).toISOString(),
      persistedFood.created_at,
      "created_at is not ISO 8601",
    );
    expectEqual(
      new Date(persistedFood.updated_at).toISOString(),
      persistedFood.updated_at,
      "updated_at is not ISO 8601",
    );
    assert(
      persistedFood.created_at >= beforeCreate &&
        persistedFood.created_at <= nowIso(),
      "created_at is outside the request interval",
    );
    expectEqual(
      persistedFood.updated_at,
      persistedFood.created_at,
      "Create timestamps differ",
    );
    expectEqual(persistedFood.deleted_at, null, "New category is deleted");

    const getResult = await request<CategoryData>(
      "GET",
      `/categories/${foodA.id}`,
      tokenA,
    );
    expectEqual(getResult.response.status, 200, "Get status mismatch");
    expectEqual(getResult.body.message, "Category", "Get message mismatch");
    expectEqual(getResult.body.data.category.id, foodA.id, "Get ID mismatch");

    stage = "validation";
    const countBeforeValidation = await categoryCount();
    const foodBeforeValidation = await categoryRow(foodA.id);
    await expectValidation("POST", "/categories", {
      name: "   ",
      kind: "expense",
    });
    await expectValidation("POST", "/categories", {
      name: "x".repeat(129),
      kind: "expense",
    });
    await expectValidation("POST", "/categories", {
      name: "Invalid kind",
      kind: "other",
    });
    await expectValidation("POST", "/categories", "{");
    await expectValidation("PATCH", `/categories/${foodA.id}`, {});

    stage = "invalid category params";
    const validationApp = new Hono<AppEnv>();
    const categoriesController = new CategoriesController(
      new CategoriesService(createDatabase),
    );
    validationApp.get("/invalid-category", (c) =>
      categoriesController.findOne(c),
    );
    validationApp.patch("/invalid-category", (c) =>
      categoriesController.update(c),
    );
    validationApp.delete("/invalid-category", (c) =>
      categoriesController.remove(c),
    );
    for (const method of ["GET", "PATCH", "DELETE"]) {
      stage = `invalid params ${method}`;
      const response = await validationApp.fetch(
        new Request("http://localhost/invalid-category", { method }),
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
      await categoryCount(),
      countBeforeValidation,
      "Validation failures wrote rows",
    );
    expectJsonEqual(
      await categoryRow(foodA.id),
      foodBeforeValidation,
      "Validation failures changed a row",
    );

    stage = "duplicates and list";
    await expectCategoryError(
      "POST",
      "/categories",
      tokenA,
      { name: "Food", kind: "expense" },
      409,
      "Category name already exists",
      "category_name_taken",
    );
    await expectCategoryError(
      "POST",
      "/categories",
      tokenA,
      { name: "Food", kind: "income" },
      409,
      "Category name already exists",
      "category_name_taken",
    );
    const foodB = await createCategory(tokenB, "Food", "expense");
    const lowercaseFoodA = await createCategory(tokenA, "food", "expense");
    assert(foodB.id !== foodA.id, "Another user received the same category ID");

    const listA = await request<CategoryListData>(
      "GET",
      "/categories",
      tokenA,
    );
    expectEqual(listA.response.status, 200, "List A status mismatch");
    expectEqual(listA.body.message, "Categories", "List message mismatch");
    expectJsonEqual(
      listA.body.data.categories.map((category) => category.name),
      ["Food", "food"],
      "List A ordering mismatch",
    );
    expectJsonEqual(
      listA.body.data.categories.map((category) => category.id),
      [foodA.id, lowercaseFoodA.id],
      "List A tenant scope mismatch",
    );
    const listB = await request<CategoryListData>(
      "GET",
      "/categories",
      tokenB,
    );
    expectEqual(listB.response.status, 200, "List B status mismatch");
    expectJsonEqual(
      listB.body.data.categories.map((category) => category.id),
      [foodB.id],
      "List B tenant scope mismatch",
    );

    stage = "cross-tenant isolation";
    const beforeCrossTenant = await categoryRow(foodA.id);
    await expectCategoryError(
      "GET",
      `/categories/${foodA.id}`,
      tokenB,
      undefined,
      404,
      "Category not found",
      "category_not_found",
    );
    await expectCategoryError(
      "PATCH",
      `/categories/${foodA.id}`,
      tokenB,
      { name: "Stolen" },
      404,
      "Category not found",
      "category_not_found",
    );
    await expectCategoryError(
      "DELETE",
      `/categories/${foodA.id}`,
      tokenB,
      undefined,
      404,
      "Category not found",
      "category_not_found",
    );
    expectJsonEqual(
      await categoryRow(foodA.id),
      beforeCrossTenant,
      "Cross-tenant requests changed User A row",
    );

    stage = "updates";
    const beforeDuplicateUpdate = await categoryRow(lowercaseFoodA.id);
    await expectCategoryError(
      "PATCH",
      `/categories/${lowercaseFoodA.id}`,
      tokenA,
      { name: "Food" },
      409,
      "Category name already exists",
      "category_name_taken",
    );
    expectJsonEqual(
      await categoryRow(lowercaseFoodA.id),
      beforeDuplicateUpdate,
      "Duplicate update changed a row",
    );
    await expectCategoryError(
      "PATCH",
      `/categories/${crypto.randomUUID()}`,
      tokenA,
      { name: "Missing" },
      404,
      "Category not found",
      "category_not_found",
    );

    const beforeUpdate = await categoryRow(lowercaseFoodA.id);
    await Bun.sleep(5);
    const updateResult = await request<CategoryData>(
      "PATCH",
      `/categories/${lowercaseFoodA.id}`,
      tokenA,
      { name: "  Groceries  ", kind: "income" },
    );
    expectEqual(updateResult.response.status, 200, "Update status mismatch");
    expectEqual(
      updateResult.body.message,
      "Category updated",
      "Update message mismatch",
    );
    expectEqual(
      updateResult.body.data.category.name,
      "Groceries",
      "Update did not trim name",
    );
    expectEqual(
      updateResult.body.data.category.kind,
      "income",
      "Unreferenced kind change failed",
    );
    const afterUpdate = await categoryRow(lowercaseFoodA.id);
    assert(
      afterUpdate.updated_at > beforeUpdate.updated_at,
      "Update did not change updated_at",
    );
    expectEqual(
      afterUpdate.created_at,
      beforeUpdate.created_at,
      "Update changed created_at",
    );
    expectEqual(afterUpdate.kind, "income", "Persisted update kind mismatch");
    expectEqual(
      updateResult.body.data.category.updatedAt,
      afterUpdate.updated_at,
      "Updated timestamp JSON mismatch",
    );

    stage = "reference guard";
    const manualCategory = await createCategory(
      tokenA,
      "Manual expense",
      "expense",
    );
    const salaryCategory = await createCategory(tokenA, "Salary", "income");
    const transactionId = crypto.randomUUID();
    const incomeScheduleId = crypto.randomUUID();
    const referenceNow = nowIso();
    await db.insert(transactions).values({
      id: transactionId,
      userId: userA.id,
      categoryId: manualCategory.id,
      kind: "expense",
      amount: 1_000,
      currency: "IDR",
      postedAt: referenceNow,
      origin: "manual",
      createdAt: referenceNow,
      updatedAt: referenceNow,
    });
    await db.insert(incomeSchedules).values({
      id: incomeScheduleId,
      userId: userA.id,
      categoryId: salaryCategory.id,
      amount: 5_000,
      currency: "IDR",
      description: "Schedule category reference",
      dayOfMonth: 1,
      timeOfDay: "00:00",
      createdAt: referenceNow,
      updatedAt: referenceNow,
    });

    const manualBeforeGuard = await categoryRow(manualCategory.id);
    await expectCategoryError(
      "PATCH",
      `/categories/${manualCategory.id}`,
      tokenA,
      { kind: "income" },
      409,
      "Category is in use",
      "category_in_use",
    );
    expectJsonEqual(
      await categoryRow(manualCategory.id),
      manualBeforeGuard,
      "Transaction reference guard changed category",
    );
    const salaryBeforeGuard = await categoryRow(salaryCategory.id);
    await expectCategoryError(
      "PATCH",
      `/categories/${salaryCategory.id}`,
      tokenA,
      { kind: "expense" },
      409,
      "Category is in use",
      "category_in_use",
    );
    expectJsonEqual(
      await categoryRow(salaryCategory.id),
      salaryBeforeGuard,
      "Schedule reference guard changed category",
    );

    await Bun.sleep(5);
    const referencedRename = await request<CategoryData>(
      "PATCH",
      `/categories/${manualCategory.id}`,
      tokenA,
      { name: "Manual renamed" },
    );
    expectEqual(
      referencedRename.response.status,
      200,
      "Referenced name change status mismatch",
    );
    expectEqual(
      referencedRename.body.data.category.kind,
      "expense",
      "Name-only update changed kind",
    );

    stage = "soft delete";
    const beforeDelete = await categoryRow(manualCategory.id);
    await Bun.sleep(5);
    const deleteResult = await request<null>(
      "DELETE",
      `/categories/${manualCategory.id}`,
      tokenA,
    );
    expectEqual(deleteResult.response.status, 200, "Delete status mismatch");
    expectEqual(
      deleteResult.body.message,
      "Category deleted",
      "Delete message mismatch",
    );
    expectEqual(deleteResult.body.data, null, "Delete data mismatch");
    const deletedRow = await categoryRow(manualCategory.id);
    assert(deletedRow.deleted_at !== null, "Delete was not soft");
    expectEqual(
      new Date(deletedRow.deleted_at).toISOString(),
      deletedRow.deleted_at,
      "deleted_at is not ISO 8601",
    );
    assert(
      deletedRow.updated_at > beforeDelete.updated_at,
      "Delete did not change updated_at",
    );
    expectEqual(
      deletedRow.deleted_at,
      deletedRow.updated_at,
      "Delete timestamps differ",
    );
    await expectCategoryError(
      "GET",
      `/categories/${manualCategory.id}`,
      tokenA,
      undefined,
      404,
      "Category not found",
      "category_not_found",
    );
    const listAfterDelete = await request<CategoryListData>(
      "GET",
      "/categories",
      tokenA,
    );
    assert(
      !listAfterDelete.body.data.categories.some(
        (category) => category.id === manualCategory.id,
      ),
      "Deleted category remains in list",
    );
    const transactionReference = await env.DB.prepare(
      "SELECT category_id FROM transactions WHERE id = ?",
    )
      .bind(transactionId)
      .first<{ category_id: string | null }>();
    assert(transactionReference, "Manual transaction disappeared");
    expectEqual(
      transactionReference.category_id,
      manualCategory.id,
      "Soft delete changed transaction reference",
    );

    const recreated = await createCategory(
      tokenA,
      "Manual renamed",
      "expense",
    );
    assert(recreated.id !== manualCategory.id, "Recreation reused category ID");
    expectEqual(
      (await categoryRow(recreated.id)).deleted_at,
      null,
      "Recreated category is deleted",
    );
    expectEqual(
      (await categoryRow(manualCategory.id)).deleted_at,
      deletedRow.deleted_at,
      "Recreation changed soft-deleted row",
    );

    stage = "transaction origin reference guards";
    const manualOriginCategory = await createCategory(
      tokenA,
      "Manual origin guard",
      "expense",
    );
    const gmailOriginCategory = await createCategory(
      tokenA,
      "Gmail origin guard",
      "expense",
    );
    const scheduledOriginCategory = await createCategory(
      tokenA,
      "Scheduled origin guard",
      "income",
    );
    const manualOriginTransactionId = crypto.randomUUID();
    const gmailOriginTransactionId = crypto.randomUUID();
    const scheduledOriginTransactionId = crypto.randomUUID();
    const gmailRawEventId = crypto.randomUUID();
    const scheduledIncomeScheduleId = crypto.randomUUID();
    const originGuardEpoch = Date.now();
    const originGuardNow = isoFromEpoch(originGuardEpoch);
    const originGuardAfter = isoFromEpoch(originGuardEpoch + 1);

    await db.insert(rawEvents).values({
      id: gmailRawEventId,
      userId: userA.id,
      source: "bca",
      externalId: "category-origin-gmail",
      receivedAt: originGuardNow,
      rawEmail: "synthetic-test-email",
      status: "received",
      parserId: "bca",
      createdAt: originGuardNow,
    });
    await db.insert(incomeSchedules).values({
      id: scheduledIncomeScheduleId,
      userId: userA.id,
      categoryId: null,
      amount: 5_000,
      currency: "IDR",
      description: "Uncategorized schedule",
      dayOfMonth: 1,
      timeOfDay: "00:00",
      createdAt: originGuardNow,
      updatedAt: originGuardNow,
    });
    await db.insert(transactions).values([
      {
        id: manualOriginTransactionId,
        userId: userA.id,
        categoryId: manualOriginCategory.id,
        kind: "expense",
        amount: 1_000,
        currency: "IDR",
        merchant: null,
        postedAt: originGuardNow,
        origin: "manual",
        rawEventId: null,
        incomeScheduleId: null,
        externalRef: null,
        scheduledFor: null,
        createdAt: originGuardNow,
        updatedAt: originGuardNow,
        deletedAt: null,
      },
      {
        id: gmailOriginTransactionId,
        userId: userA.id,
        categoryId: gmailOriginCategory.id,
        kind: "expense",
        amount: 1_000,
        currency: "IDR",
        merchant: null,
        postedAt: originGuardNow,
        origin: "gmail",
        parserId: "bca",
        rawEventId: gmailRawEventId,
        incomeScheduleId: null,
        externalRef: null,
        scheduledFor: null,
        createdAt: originGuardNow,
        updatedAt: originGuardNow,
        deletedAt: null,
      },
      {
        id: scheduledOriginTransactionId,
        userId: userA.id,
        categoryId: scheduledOriginCategory.id,
        kind: "income",
        amount: 1_000,
        currency: "IDR",
        merchant: null,
        postedAt: originGuardNow,
        origin: "scheduled",
        rawEventId: null,
        incomeScheduleId: scheduledIncomeScheduleId,
        externalRef: null,
        scheduledFor: "2026-12-25",
        createdAt: originGuardNow,
        updatedAt: originGuardNow,
        deletedAt: null,
      },
    ]);

    const originCases = [
      {
        category: manualOriginCategory,
        transactionId: manualOriginTransactionId,
        nextKind: "income",
      },
      {
        category: gmailOriginCategory,
        transactionId: gmailOriginTransactionId,
        nextKind: "income",
      },
      {
        category: scheduledOriginCategory,
        transactionId: scheduledOriginTransactionId,
        nextKind: "expense",
      },
    ] as const;

    for (const item of originCases) {
      await expectCategoryError(
        "PATCH",
        `/categories/${item.category.id}`,
        tokenA,
        { kind: item.nextKind },
        409,
        "Category is in use",
        "category_in_use",
      );
    }

    for (const item of originCases) {
      const deleted = await db
        .update(transactions)
        .set({
          deletedAt: originGuardAfter,
          updatedAt: originGuardAfter,
        })
        .where(eq(transactions.id, item.transactionId))
        .returning({ id: transactions.id });
      expectEqual(deleted.length, 1, "Origin guard fixture was not deleted");
    }

    for (const item of originCases) {
      const updated = await request<CategoryData>(
        "PATCH",
        `/categories/${item.category.id}`,
        tokenA,
        { kind: item.nextKind },
      );
      expectEqual(
        updated.response.status,
        200,
        "Deleted transaction still blocks category kind change",
      );
      expectEqual(
        updated.body.message,
        "Category updated",
        "Origin guard update message mismatch",
      );
      expectEqual(
        updated.body.data.category.kind,
        item.nextKind,
        "Origin guard category kind mismatch",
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
        id: "createCategory",
        path: "/categories",
        method: "post",
        success: "201",
        statuses: ["201", "400", "401", "409", "500"],
      },
      {
        id: "listCategories",
        path: "/categories",
        method: "get",
        success: "200",
        statuses: ["200", "401", "500"],
      },
      {
        id: "getCategory",
        path: "/categories/{id}",
        method: "get",
        success: "200",
        statuses: ["200", "400", "401", "404", "500"],
      },
      {
        id: "updateCategory",
        path: "/categories/{id}",
        method: "patch",
        success: "200",
        statuses: ["200", "400", "401", "404", "409", "500"],
      },
      {
        id: "deleteCategory",
        path: "/categories/{id}",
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
          assert(
            dataSchema?.properties?.reason,
            `${item.id} ${status} missing reason schema`,
          );
        }
      }

      const successSchema =
        operation.responses?.[item.success]?.content?.["application/json"]
          ?.schema;
      const successData = successSchema?.properties?.data;
      if (item.id === "listCategories") {
        assert(
          successData?.required?.includes("categories"),
          "List docs missing categories data",
        );
        expectCategorySchema(
          successData?.properties?.categories?.items,
          "List docs",
        );
      } else if (item.id === "deleteCategory") {
        assert(
          schemaIncludesType(successData, "null"),
          "Delete docs data is not nullable",
        );
      } else {
        assert(
          successData?.required?.includes("category"),
          `${item.id} docs missing category data`,
        );
        expectCategorySchema(successData?.properties?.category, item.id);
      }
    }

    const createRequestSchema =
      document.paths?.["/categories"]?.post?.requestBody?.content?.[
        "application/json"
      ]?.schema;
    assert(
      createRequestSchema?.required?.includes("name") &&
        createRequestSchema.required.includes("kind"),
      "Create docs request schema mismatch",
    );
    const updateRequestSchema =
      document.paths?.["/categories/{id}"]?.patch?.requestBody?.content?.[
        "application/json"
      ]?.schema;
    expectEqual(
      updateRequestSchema?.minProperties,
      1,
      "Update docs must require one field",
    );
    assert(
      document.tags?.some(
        (tag) =>
          tag.name === "categories" &&
          tag.description === "Income and expense categories.",
      ),
      "Categories tag missing",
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

  console.log("categories integration passed");
}

main().catch((error: unknown) => {
  console.error(
    `${stage}: ${error instanceof Error ? error.message : "UnknownError"}`,
  );
  process.exit(1);
});
