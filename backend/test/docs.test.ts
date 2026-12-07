import { env } from "cloudflare:workers";
import {
  createExecutionContext,
  waitOnExecutionContext,
} from "cloudflare:test";
import { StatusCodes } from "http-status-codes";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app";

const securityRequirementsSchema = z.array(
  z.record(z.string(), z.array(z.string())),
);

const getOperationSchema = z.object({
  get: z
    .object({
      responses: z.record(z.string(), z.unknown()),
      security: securityRequirementsSchema.optional(),
    })
    .passthrough(),
});

const postOperationSchema = z.object({
  post: z
    .object({
      responses: z.record(z.string(), z.unknown()),
      security: securityRequirementsSchema.optional(),
    })
    .passthrough(),
});

const patchOperationSchema = z.object({
  patch: z
    .object({
      responses: z.record(z.string(), z.unknown()),
      security: securityRequirementsSchema.optional(),
    })
    .passthrough(),
});

const deleteOperationSchema = z.object({
  delete: z
    .object({
      responses: z.record(z.string(), z.unknown()),
      security: securityRequirementsSchema.optional(),
    })
    .passthrough(),
});

const openApiDocumentSchema = z.object({
  openapi: z.string(),
  info: z
    .object({
      title: z.string(),
      version: z.string(),
      description: z.string(),
    })
    .strict(),
  paths: z.record(z.string(), z.unknown()),
  components: z.object({
    securitySchemes: z.object({
      bearerAuth: z.object({
        type: z.literal("http"),
        scheme: z.literal("bearer"),
        bearerFormat: z.string(),
      }),
      sessionCookie: z.object({ name: z.literal("fin_session") }),
    }),
    schemas: z.record(z.string(), z.unknown()),
  }),
});

async function fetchPath(
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const app = createApp();
  const ctx = createExecutionContext();
  const response = await app.fetch(
    new Request(`http://localhost${path}`, init),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

describe("API documentation", () => {
  it("serves the Scalar reference", async () => {
    const response = await fetchPath("/docs");

    expect(response.status).toBe(StatusCodes.OK);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain("fintrv2 API");
  });

  it("serves the OpenAPI document", async () => {
    const response = await fetchPath("/docs/openapi.json");

    expect(response.status).toBe(StatusCodes.OK);
    expect(response.headers.get("content-type")).toContain("application/json");

    const document = openApiDocumentSchema.parse(await response.json());

    expect(document.openapi).toBe("3.1.0");
    expect(document.info.title).toBe("fintrv2 API");
    expect(document.info.description).toContain("GET /auth/google");
    expect(document.info.description).toContain("Authorization: Bearer");
    expect(document.paths).toHaveProperty("/");
    expect(document.paths).toHaveProperty("/auth/google");
    expect(document.paths).toHaveProperty("/auth/google/callback");
    expect(document.paths).toHaveProperty("/auth/me");
    expect(document.paths).toHaveProperty("/auth/logout");

    const startOperation = getOperationSchema.parse(
      document.paths["/auth/google"],
    );
    const callbackOperation = getOperationSchema.parse(
      document.paths["/auth/google/callback"],
    );
    const meOperation = getOperationSchema.parse(document.paths["/auth/me"]);
    const logoutOperation = postOperationSchema.parse(
      document.paths["/auth/logout"],
    );
    expect(startOperation.get.responses).toHaveProperty("200");
    expect(startOperation.get.responses).not.toHaveProperty("302");
    expect(startOperation.get).not.toHaveProperty("x-internal");
    expect(callbackOperation.get.responses).toHaveProperty("200");
    expect(callbackOperation.get.responses).toHaveProperty("400");
    expect(callbackOperation.get.responses).not.toHaveProperty("302");
    expect(callbackOperation.get).not.toHaveProperty("x-internal");
    expect(meOperation.get.security).toEqual([
      { bearerAuth: [] },
      { sessionCookie: [] },
    ]);
    expect(logoutOperation.post.security).toEqual([
      { bearerAuth: [] },
      { sessionCookie: [] },
    ]);
    expect(document.components.securitySchemes.bearerAuth.scheme).toBe(
      "bearer",
    );
    expect(document.components.securitySchemes.sessionCookie.name).toBe(
      "fin_session",
    );

    expect(Object.keys(document.paths).sort()).toEqual([
      "/",
      "/accounts",
      "/accounts/{id}",
      "/auth/google",
      "/auth/google/callback",
      "/auth/logout",
      "/auth/me",
      "/categories",
      "/categories/{id}",
      "/transactions",
      "/transactions/{id}",
    ]);
    expect(Object.keys(document.components.schemas).sort()).toEqual([
      "Account",
      "AccountCreateRequest",
      "AccountData",
      "AccountKind",
      "AccountListData",
      "AccountListResponse",
      "AccountResponse",
      "AccountUpdateRequest",
      "ApiResponse",
      "AuthorizationUrlData",
      "AuthorizationUrlResponse",
      "Category",
      "CategoryCreateRequest",
      "CategoryData",
      "CategoryKind",
      "CategoryListData",
      "CategoryListResponse",
      "CategoryResponse",
      "CategoryUpdateRequest",
      "CurrentUserData",
      "CurrentUserResponse",
      "HealthData",
      "HealthResponse",
      "TokenData",
      "TokenResponse",
      "Transaction",
      "TransactionCreateRequest",
      "TransactionData",
      "TransactionKind",
      "TransactionListData",
      "TransactionListResponse",
      "TransactionResponse",
      "TransactionUpdateRequest",
      "User",
      "ValidationErrorData",
      "ValidationErrorResponse",
      "ValidationIssue",
    ]);

    expect(document.paths).toHaveProperty("/transactions");
    expect(document.paths).toHaveProperty("/transactions/{id}");

    const createTransactionOperation = postOperationSchema.parse(
      document.paths["/transactions"],
    );
    const listTransactionsOperation = getOperationSchema.parse(
      document.paths["/transactions"],
    );
    const getTransactionOperation = getOperationSchema.parse(
      document.paths["/transactions/{id}"],
    );
    const updateTransactionOperation = patchOperationSchema.parse(
      document.paths["/transactions/{id}"],
    );
    const deleteTransactionOperation = deleteOperationSchema.parse(
      document.paths["/transactions/{id}"],
    );

    const transactionSecurity = [
      { bearerAuth: [] },
      { sessionCookie: [] },
    ];
    expect(createTransactionOperation.post.responses).toHaveProperty("201");
    expect(listTransactionsOperation.get.responses).toHaveProperty("200");
    expect(getTransactionOperation.get.responses).toHaveProperty("200");
    expect(updateTransactionOperation.patch.responses).toHaveProperty("200");
    expect(deleteTransactionOperation.delete.responses).toHaveProperty("200");
    expect(createTransactionOperation.post.security).toEqual(
      transactionSecurity,
    );
    expect(listTransactionsOperation.get.security).toEqual(
      transactionSecurity,
    );
    expect(getTransactionOperation.get.security).toEqual(transactionSecurity);
    expect(updateTransactionOperation.patch.security).toEqual(
      transactionSecurity,
    );
    expect(deleteTransactionOperation.delete.security).toEqual(
      transactionSecurity,
    );

    expect(document.paths).toHaveProperty("/accounts");
    expect(document.paths).toHaveProperty("/accounts/{id}");

    const createAccountOperation = postOperationSchema.parse(
      document.paths["/accounts"],
    );
    const listAccountsOperation = getOperationSchema.parse(
      document.paths["/accounts"],
    );
    const getAccountOperation = getOperationSchema.parse(
      document.paths["/accounts/{id}"],
    );
    const updateAccountOperation = patchOperationSchema.parse(
      document.paths["/accounts/{id}"],
    );
    const deleteAccountOperation = deleteOperationSchema.parse(
      document.paths["/accounts/{id}"],
    );

    const accountSecurity = [
      { bearerAuth: [] },
      { sessionCookie: [] },
    ];
    expect(createAccountOperation.post.responses).toHaveProperty("201");
    expect(createAccountOperation.post.responses).toHaveProperty("409");
    expect(listAccountsOperation.get.responses).toHaveProperty("200");
    expect(getAccountOperation.get.responses).toHaveProperty("200");
    expect(updateAccountOperation.patch.responses).toHaveProperty("200");
    expect(deleteAccountOperation.delete.responses).toHaveProperty("200");
    expect(createAccountOperation.post.security).toEqual(accountSecurity);
    expect(listAccountsOperation.get.security).toEqual(accountSecurity);
    expect(getAccountOperation.get.security).toEqual(accountSecurity);
    expect(updateAccountOperation.patch.security).toEqual(accountSecurity);
    expect(deleteAccountOperation.delete.security).toEqual(accountSecurity);

    expect(document.paths).toHaveProperty("/categories");
    expect(document.paths).toHaveProperty("/categories/{id}");

    const createCategoryOperation = postOperationSchema.parse(
      document.paths["/categories"],
    );
    const listCategoriesOperation = getOperationSchema.parse(
      document.paths["/categories"],
    );
    const getCategoryOperation = getOperationSchema.parse(
      document.paths["/categories/{id}"],
    );
    const updateCategoryOperation = patchOperationSchema.parse(
      document.paths["/categories/{id}"],
    );
    const deleteCategoryOperation = deleteOperationSchema.parse(
      document.paths["/categories/{id}"],
    );

    const categorySecurity = [
      { bearerAuth: [] },
      { sessionCookie: [] },
    ];
    expect(createCategoryOperation.post.responses).toHaveProperty("201");
    expect(createCategoryOperation.post.responses).toHaveProperty("409");
    expect(listCategoriesOperation.get.responses).toHaveProperty("200");
    expect(getCategoryOperation.get.responses).toHaveProperty("200");
    expect(updateCategoryOperation.patch.responses).toHaveProperty("200");
    expect(updateCategoryOperation.patch.responses).toHaveProperty("409");
    expect(deleteCategoryOperation.delete.responses).toHaveProperty("200");
    expect(deleteCategoryOperation.delete.responses).not.toHaveProperty(
      "409",
    );
    expect(createCategoryOperation.post.security).toEqual(categorySecurity);
    expect(listCategoriesOperation.get.security).toEqual(categorySecurity);
    expect(getCategoryOperation.get.security).toEqual(categorySecurity);
    expect(updateCategoryOperation.patch.security).toEqual(categorySecurity);
    expect(deleteCategoryOperation.delete.security).toEqual(categorySecurity);
  });

  it("allows a cross-origin Scalar client to import the document", async () => {
    const response = await fetchPath("/docs/openapi.json", {
      headers: { Origin: "https://client.scalar.com" },
    });

    expect(response.status).toBe(StatusCodes.OK);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("answers docs preflight requests", async () => {
    const response = await fetchPath("/docs/openapi.json", {
      method: "OPTIONS",
      headers: {
        Origin: "https://client.scalar.com",
        "Access-Control-Request-Method": "GET",
      },
    });

    expect(response.status).toBe(StatusCodes.NO_CONTENT);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toContain("GET");
  });
});
