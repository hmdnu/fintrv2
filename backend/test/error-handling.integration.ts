import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { StatusCodes } from "http-status-codes";
import { createDatabase } from "../database/client";
import { sessions } from "../database/schema/sessions.schema";
import { users } from "../database/schema/users.schema";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME } from "../src/constants/auth.constants";
import { sha256Hex } from "../src/libs/auth.lib";
import { isoFromEpoch } from "../src/libs/time.lib";
import { apiResponse } from "../src/libs/response.lib";
import type { AppEnv } from "../src/types/app-env.types";
import { unusedImapClient } from "./imap-client.stub";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNEXPECTED_MESSAGE = "Something went wrong while processing this request";
const RAW_EMAIL_MUST_NOT_LEAK = "RAW_EMAIL_MUST_NOT_LEAK";
const NON_ERROR_MUST_NOT_LEAK = "NON_ERROR_MUST_NOT_LEAK";
const RESPONSE_BODY_MUST_NOT_LEAK = "RESPONSE_BODY_MUST_NOT_LEAK";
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

type CapturedLog = {
  level: "log" | "error";
  text: string;
};

type LogEntry = {
  type?: string;
  requestId?: string;
  method?: string;
  path?: string;
  status?: number;
  response?: unknown;
  error?: {
    name?: string;
    message?: string;
    stack?: string;
  };
};

type ParsedLog = CapturedLog & { entry: LogEntry };

type RequestResult = {
  response: Response;
  logs: ParsedLog[];
  raw: CapturedLog[];
};

type ApiBody = {
  code: number;
  message: string;
  data: {
    requestId?: string;
    reason?: string;
    issues?: unknown[];
  } | null;
};

type Schema = {
  type?: string | string[];
  required?: string[];
  properties?: Record<string, Schema>;
  anyOf?: Schema[];
  format?: string;
};

type Operation = {
  responses?: Record<
    string,
    { content?: Record<string, { schema?: Schema }> }
  >;
};

type OpenApiDocument = {
  paths?: Record<
    string,
    Record<string, Operation | undefined> | undefined
  >;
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

function parseLogs(raw: CapturedLog[]): ParsedLog[] {
  const parsed: ParsedLog[] = [];
  for (const log of raw) {
    try {
      const entry = JSON.parse(log.text) as LogEntry;
      if (entry.type === "request" || entry.type === "error") {
        parsed.push({ ...log, entry });
      }
    } catch {
      continue;
    }
  }
  return parsed;
}

function expectSingleSummary(
  result: RequestResult,
  status: number,
  path: string,
  method = "GET",
): string {
  const summaries = result.logs.filter(
    (log) => log.entry.type === "request",
  );
  expectEqual(summaries.length, 1, `${path} request summary count`);
  const summary = summaries[0];
  assert(summary, `${path} request summary missing`);
  expectEqual(
    "response" in summary.entry,
    false,
    `${path} summary logged a response body`,
  );
  expectEqual(summary.entry.status, status, `${path} logged status`);
  expectEqual(summary.entry.method, method, `${path} logged method`);
  expectEqual(summary.entry.path, path, `${path} logged path`);
  expectEqual(
    summary.level,
    status >= 400 ? "error" : "log",
    `${path} summary log level`,
  );
  const requestId = summary.entry.requestId;
  assert(
    requestId && UUID_PATTERN.test(requestId),
    `${path} request ID is not a UUID`,
  );
  return requestId;
}

async function expectUnexpected(
  result: RequestResult,
  path: string,
  sensitiveMarker: string,
): Promise<string> {
  expectEqual(result.response.status, 500, `${path} response status`);
  const body = (await result.response.json()) as ApiBody;
  expectJsonEqual(
    Object.keys(body).sort(),
    ["code", "data", "message"],
    `${path} envelope keys`,
  );
  expectEqual(body.code, 500, `${path} envelope code`);
  expectEqual(body.message, UNEXPECTED_MESSAGE, `${path} client message`);
  const serialized = JSON.stringify(body);
  assert(
    !serialized.includes(sensitiveMarker),
    `${path} client body leaked the raw error`,
  );
  assert(body.data, `${path} missing error data`);
  expectJsonEqual(
    Object.keys(body.data),
    ["requestId"],
    `${path} error data keys`,
  );
  assert(
    body.data.requestId && UUID_PATTERN.test(body.data.requestId),
    `${path} client request ID is not a UUID`,
  );
  const requestId = expectSingleSummary(result, 500, path);
  expectEqual(body.data.requestId, requestId, `${path} client/log request ID`);
  return requestId;
}

function expectMetadataError(
  result: RequestResult,
  requestId: string,
  name: string,
): void {
  const errors = result.logs.filter((log) => log.entry.type === "error");
  expectEqual(errors.length, 1, `${name} metadata log count`);
  const log = errors[0];
  assert(log, `${name} metadata log missing`);
  expectEqual(log.level, "error", `${name} metadata log level`);
  expectEqual(log.entry.requestId, requestId, `${name} log request ID`);
  const detail = log.entry.error;
  assert(detail, `${name} error detail missing`);
  expectEqual(detail.name, name, `${name} log error name`);
  expectEqual("message" in detail, false, `${name} logged an error message`);
  expectEqual("stack" in detail, false, `${name} logged a stack`);
}

function schemaIncludesType(schema: Schema | undefined, type: string): boolean {
  const schemaType = schema?.type;
  return (
    schemaType === type ||
    (Array.isArray(schemaType) && schemaType.includes(type))
  );
}

function expectEnvelope(schema: Schema | undefined, label: string): void {
  assert(schema, `${label} schema missing`);
  expectJsonEqual(
    [...(schema.required ?? [])].sort(),
    ["code", "data", "message"],
    `${label} envelope keys`,
  );
}

function expectUnexpectedSchema(schema: Schema | undefined, label: string): void {
  assert(schema, `${label} schema missing`);
  expectEnvelope(schema, label);
  const data = schema.properties?.data;
  assert(data, `${label} data missing`);
  expectEqual(data.type, "object", `${label} data type`);
  expectJsonEqual(data.required, ["requestId"], `${label} required data`);
  expectEqual(
    data.properties?.requestId?.format,
    "uuid",
    `${label} request ID format`,
  );
}

async function main(): Promise<void> {
  const proxy = await getPlatformProxy<AppEnv["Bindings"]>({
    configPath: "test/wrangler.jsonc",
    persist: false,
    remoteBindings: false,
    envFiles: ["empty.env"],
  });
  const originalLog = console.log;
  const originalError = console.error;
  const rawLogs: CapturedLog[] = [];
  console.log = (...args: unknown[]): void => {
    rawLogs.push({ level: "log", text: args.map(String).join(" ") });
  };
  console.error = (...args: unknown[]): void => {
    rawLogs.push({ level: "error", text: args.map(String).join(" ") });
  };

  try {
    for (const path of MIGRATIONS) {
      await applyMigration(proxy.env.DB, path);
    }
    Object.assign(proxy.env, {
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
      GOOGLE_REDIRECT_URI: "http://localhost/auth/google/callback",
    });
    const db = createDatabase(proxy.env.DB);
    const now = Date.now();
    const nowAt = isoFromEpoch(now);
    const user = {
      id: crypto.randomUUID(),
      googleSub: "error-handling-user",
      email: "error-handling@example.test",
      createdAt: nowAt,
      updatedAt: nowAt,
    };
    await db.insert(users).values(user);
    const token = "error-handling-token";
    await db.insert(sessions).values({
      tokenHash: await sha256Hex(token),
      userId: user.id,
      expiresAt: isoFromEpoch(now + 3_600_000),
      createdAt: nowAt,
    });

    const app = createApp({ imapClient: unusedImapClient });
    app.get("/__test/ok", (c) =>
      apiResponse(c, StatusCodes.OK, "OK", null),
    );
    app.get("/__test/unexpected", () => {
      throw new Error(RAW_EMAIL_MUST_NOT_LEAK);
    });
    app.get("/__test/non-error", () => {
      throw NON_ERROR_MUST_NOT_LEAK;
    });

    const request = async (
      path: string,
      init?: RequestInit,
    ): Promise<RequestResult> => {
      const before = rawLogs.length;
      const response = await app.fetch(
        new Request(`http://localhost${path}`, init),
        proxy.env,
        proxy.ctx,
      );
      const raw = rawLogs.slice(before);
      return { response, logs: parseLogs(raw), raw };
    };

    const success = await request("/__test/ok");
    expectEqual(success.response.status, 200, "Success status");
    const successId = expectSingleSummary(success, 200, "/__test/ok");
    expectEqual(
      success.logs.filter((log) => log.entry.type === "error").length,
      0,
      "Success wrote an error entry",
    );

    const unexpected = await request("/__test/unexpected");
    const unexpectedId = await expectUnexpected(
      unexpected,
      "/__test/unexpected",
      RAW_EMAIL_MUST_NOT_LEAK,
    );
    const unexpectedErrors = unexpected.logs.filter(
      (log) => log.entry.type === "error",
    );
    expectEqual(unexpectedErrors.length, 1, "Unexpected error log count");
    const unexpectedError = unexpectedErrors[0];
    assert(unexpectedError, "Unexpected error log missing");
    expectEqual(unexpectedError.level, "error", "Unexpected error log level");
    expectEqual(
      unexpectedError.entry.requestId,
      unexpectedId,
      "Unexpected error log request ID",
    );
    const unexpectedDetail = unexpectedError.entry.error;
    assert(unexpectedDetail, "Unexpected error detail missing");
    expectEqual(unexpectedDetail.name, "Error", "Unexpected error name");
    expectEqual(
      "message" in unexpectedDetail,
      false,
      "Unexpected error logged a message",
    );
    expectEqual(
      "stack" in unexpectedDetail,
      false,
      "Unexpected error logged a stack",
    );
    assert(
      !unexpected.raw.some((log) => log.text.includes(RAW_EMAIL_MUST_NOT_LEAK)),
      "Raw email marker appeared in logs",
    );

    const nonError = await request("/__test/non-error");
    const nonErrorId = await expectUnexpected(
      nonError,
      "/__test/non-error",
      NON_ERROR_MUST_NOT_LEAK,
    );
    const nonErrorErrors = nonError.logs.filter(
      (log) => log.entry.type === "error",
    );
    expectEqual(nonErrorErrors.length, 1, "Non-Error log count");
    const nonErrorLog = nonErrorErrors[0];
    assert(nonErrorLog, "Non-Error log missing");
    expectEqual(nonErrorLog.entry.requestId, nonErrorId, "Non-Error request ID");
    const nonErrorDetail = nonErrorLog.entry.error;
    assert(nonErrorDetail, "Non-Error detail missing");
    expectEqual(nonErrorDetail.name, "NonError", "Non-Error name");
    expectEqual(
      "message" in nonErrorDetail,
      false,
      "Non-Error logged a message",
    );
    expectEqual(
      "stack" in nonErrorDetail,
      false,
      "Non-Error fabricated a stack",
    );
    assert(
      !nonError.raw.some((log) => log.text.includes(NON_ERROR_MUST_NOT_LEAK)),
      "Non-error marker appeared in logs",
    );

    const requestIds = new Set([successId, unexpectedId, nonErrorId]);
    const headerSecret = "header-do-not-log";
    const sessionHeaders = {
      Cookie: `${SESSION_COOKIE_NAME}=${token}`,
      "Content-Type": "application/json",
      "X-Error-Test-Secret": headerSecret,
    };

    const missingPath = `/transactions/${crypto.randomUUID()}`;
    const missing = await request(missingPath, {
      method: "PATCH",
      headers: sessionHeaders,
      body: JSON.stringify({ amount: 1_000 }),
    });
    expectEqual(missing.response.status, 404, "Known transaction status");
    const missingBody = (await missing.response.json()) as ApiBody;
    expectEqual(
      missingBody.message,
      "Transaction not found",
      "Known transaction message",
    );
    expectJsonEqual(
      missingBody.data,
      { reason: "transaction_not_found" },
      "Known transaction data",
    );
    const missingId = expectSingleSummary(missing, 404, missingPath, "PATCH");
    expectMetadataError(
      missing,
      missingId,
      "TransactionError",
    );
    requestIds.add(missingId);

    const invalid = await request("/transactions", {
      method: "POST",
      headers: sessionHeaders,
      body: JSON.stringify({ amount: RESPONSE_BODY_MUST_NOT_LEAK }),
    });
    expectEqual(invalid.response.status, 400, "Validation status");
    const invalidBody = (await invalid.response.json()) as ApiBody;
    expectEqual(invalidBody.message, "Invalid request", "Validation message");
    assert(
      Array.isArray(invalidBody.data?.issues) &&
        invalidBody.data.issues.length > 0,
      "Validation issues missing",
    );
    expectEqual(
      invalidBody.data?.requestId,
      undefined,
      "Validation gained a request ID",
    );
    const invalidId = expectSingleSummary(invalid, 400, "/transactions", "POST");
    expectEqual(
      invalid.logs.filter((log) => log.entry.type === "error").length,
      0,
      "Validation fabricated an exception log",
    );
    assert(
      !invalid.raw.some((log) =>
        log.text.includes(RESPONSE_BODY_MUST_NOT_LEAK),
      ),
      "Response body marker appeared in logs",
    );
    requestIds.add(invalidId);
    for (const result of [missing, invalid]) {
      for (const secret of [token, headerSecret]) {
        assert(
          !result.raw.some((log) => log.text.includes(secret)),
          "Cookie or header value appeared in logs",
        );
      }
    }

    const previousClientId = proxy.env.GOOGLE_CLIENT_ID;
    try {
      proxy.env.GOOGLE_CLIENT_ID = "";
      const oauth = await request("/auth/google");
      expectEqual(oauth.response.status, 500, "Known OAuth status");
      const oauthBody = (await oauth.response.json()) as ApiBody;
      expectEqual(
        oauthBody.message,
        "OAuth is not configured",
        "Known OAuth message",
      );
      expectEqual(oauthBody.data, null, "Known OAuth data");
      const oauthId = expectSingleSummary(oauth, 500, "/auth/google");
      expectMetadataError(
        oauth,
        oauthId,
        "AuthError",
      );
      requestIds.add(oauthId);
    } finally {
      proxy.env.GOOGLE_CLIENT_ID = previousClientId;
    }

    const query = await request("/__test/ok?secret=do-not-log");
    expectEqual(query.response.status, 200, "Query request status");
    const queryId = expectSingleSummary(query, 200, "/__test/ok");
    assert(
      !query.raw.some((log) => log.text.includes("do-not-log")),
      "Query secret appeared in logs",
    );
    requestIds.add(queryId);

    const notFound = await request("/__test/missing");
    expectEqual(notFound.response.status, 404, "Not-found status");
    const notFoundBody = (await notFound.response.json()) as ApiBody;
    expectEqual(notFoundBody.message, "Route not found", "Not-found message");
    expectEqual(notFoundBody.data, null, "Not-found data");
    const notFoundId = expectSingleSummary(notFound, 404, "/__test/missing");
    expectEqual(
      notFound.logs.filter((log) => log.entry.type === "error").length,
      0,
      "Not-found fabricated an exception log",
    );
    requestIds.add(notFoundId);

    const docs = await request("/docs/openapi.json");
    expectEqual(docs.response.status, 200, "OpenAPI status");
    const docsId = expectSingleSummary(docs, 200, "/docs/openapi.json");
    requestIds.add(docsId);
    const document = (await docs.response.json()) as OpenApiDocument;
    const cases = [
      ["/auth/google", "get", true],
      ["/auth/google/callback", "get", true],
      ["/auth/me", "get", false],
      ["/auth/me", "patch", false],
      ["/auth/logout", "post", false],
      ["/balances", "get", false],
      ["/balances/starter", "put", false],
      ["/cashflow", "get", false],
      ["/reports/spending", "get", false],
      ["/reports/income", "get", false],
      ["/timezones", "get", false],
      ["/categories", "post", false],
      ["/categories", "get", false],
      ["/categories/{id}", "get", false],
      ["/categories/{id}", "patch", false],
      ["/categories/{id}", "delete", false],
      ["/income-schedules", "post", false],
      ["/income-schedules", "get", false],
      ["/income-schedules/{id}", "get", false],
      ["/income-schedules/{id}", "patch", false],
      ["/income-schedules/{id}", "delete", false],
      ["/gmail/accounts", "get", false],
      ["/gmail/accounts/connect", "post", true],
      ["/gmail/accounts/{id}", "get", false],
      ["/gmail/accounts/{id}", "delete", false],
      ["/gmail/accounts/{id}/reconnect", "post", true],
      ["/transactions", "post", false],
      ["/transactions", "get", false],
      ["/transactions/{id}", "get", false],
      ["/transactions/{id}", "patch", false],
      ["/transactions/{id}", "delete", false],
    ] as const;
    expectEqual(cases.length, 31, "OpenAPI 500 case count");
    for (const [path, method, mixed] of cases) {
      const label = `${method.toUpperCase()} ${path} 500`;
      const schema =
        document.paths?.[path]?.[method]?.responses?.["500"]?.content?.[
          "application/json"
        ]?.schema;
      if (mixed) {
        const variants = schema?.anyOf;
        expectEqual(variants?.length, 2, `${label} variant count`);
        const known = variants?.[0];
        const unexpected = variants?.[1];
        assert(known && unexpected, `${label} variants missing`);
        expectEnvelope(known, `${label} known`);
        if (path.startsWith("/auth")) {
          assert(
            schemaIncludesType(known.properties?.data, "null"),
            `${label} known null data missing`,
          );
        } else {
          assert(
            known.properties?.data?.properties?.issues,
            `${label} known issues missing`,
          );
          assert(
            known.properties?.data?.properties?.reason,
            `${label} known reason missing`,
          );
        }
        expectUnexpectedSchema(unexpected, `${label} unexpected`);
      } else {
        expectEqual(schema?.anyOf, undefined, `${label} unexpected anyOf`);
        expectUnexpectedSchema(schema, label);
      }
    }

    expectEqual(requestIds.size, 9, "Request IDs are not unique");
  } finally {
    console.log = originalLog;
    console.error = originalError;
    await proxy.dispose();
  }

  console.log("error handling integration passed");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
