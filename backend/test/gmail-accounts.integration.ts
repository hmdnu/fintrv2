import { readFileSync } from "node:fs";
import type { Server } from "bun";
import type { Hono } from "hono";
import { getPlatformProxy } from "wrangler";
import { createDatabase } from "../database/client";
import { rawEvents } from "../database/schema/raw-events.schema";
import { sessions } from "../database/schema/sessions.schema";
import { transactions } from "../database/schema/transactions.schema";
import { users } from "../database/schema/users.schema";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME } from "../src/constants/auth.constants";
import {
  GMAIL_OAUTH_BROWSER_COOKIE_NAME,
  GMAIL_SCOPE,
  type GmailEndpoints,
} from "../src/constants/gmail.constants";
import type { AppEnv } from "../src/libs/app-env";
import { base64UrlEncode, sha256Hex } from "../src/libs/auth.lib";
import { decryptSecret, EncryptionError } from "../src/libs/encryption.lib";

const GMAIL_CLIENT_ID = "test-gmail-client-id";
const GMAIL_CLIENT_SECRET = "test-gmail-client-secret";
const GMAIL_REDIRECT_URI = "http://localhost/gmail/oauth/callback";
const GMAIL_TOKEN_ENCRYPTION_KEY =
  "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
const GOOGLE_CLIENT_ID = "test-client-id";
const GOOGLE_CLIENT_SECRET = "test-client-secret";
const GOOGLE_REDIRECT_URI = "http://localhost/auth/google/callback";

type GmailAccountJson = {
  id: string;
  gmailAddress: string;
  createdAt: string;
  updatedAt: string;
};

type GmailAccountData = { account: GmailAccountJson };
type GmailAccountListData = { accounts: GmailAccountJson[] };
type AuthorizationData = { authorizationUrl: string };
type ErrorData = { issues?: unknown[]; reason?: string } | null;

type ApiEnvelope<T> = {
  code: number;
  message: string;
  data: T;
};

type ApiResult<T> = {
  response: Response;
  body: ApiEnvelope<T>;
  text: string;
};

type CredentialRow = {
  id: string;
  user_id: string;
  google_sub: string;
  gmail_address: string;
  refresh_token_enc: string;
  created_at: number;
  updated_at: number;
};

type FlowRow = {
  id: string;
  state_hash: string;
  browser_hash: string;
  nonce: string;
  code_verifier: string;
  user_id: string;
  gmail_account_id: string | null;
  purpose: string;
  expires_at: number;
  created_at: number;
};

type SyncRow = {
  user_id: string;
  source: string;
  cursor: string | null;
  updated_at: number;
};

type Schema = {
  type?: string | string[];
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  format?: string;
  enum?: string[];
  minLength?: number;
  description?: string;
};

type OperationDetail = {
  operationId?: string;
  security?: unknown;
  parameters?: { in?: string; name?: string; required?: boolean }[];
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

type StartFlow = {
  authorizationUrl: string;
  state: string;
  nonce: string;
  codeChallenge: string;
  browserToken: string;
};

type CallbackOptions = {
  sub: string;
  gmailAddress?: string;
  refreshToken?: string;
  accessToken?: string;
  code?: string;
  browserToken?: string;
  profileMode?: "ok" | "fail" | "invalid";
};

const GMAIL_ERROR_CODES = [
  "invalid_gmail_oauth_state",
  "gmail_refresh_token_missing",
  "gmail_account_not_found",
  "gmail_account_already_linked",
  "gmail_oauth_not_configured",
  "gmail_credential_invalid",
  "gmail_oauth_failed",
  "gmail_revocation_failed",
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

function schemaIncludesType(schema: Schema | undefined, type: string): boolean {
  const schemaType = schema?.type;
  return (
    schemaType === type ||
    (Array.isArray(schemaType) && schemaType.includes(type))
  );
}

function cookieValue(cookies: string[], name: string): string {
  const cookie = cookies.find((value) => value.startsWith(`${name}=`));
  assert(cookie, `Missing ${name} cookie`);
  const value = cookie.slice(name.length + 1).split(";", 1)[0];
  assert(value.length > 0, `Empty ${name} cookie`);
  return value;
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function makeIdToken(
  privateKey: CryptoKey,
  claims: Record<string, unknown>,
): Promise<string> {
  const encodedHeader = base64UrlEncode(
    new TextEncoder().encode(
      JSON.stringify({ alg: "RS256", typ: "JWT", kid: "test-key" }),
    ),
  );
  const encodedClaims = base64UrlEncode(
    new TextEncoder().encode(JSON.stringify(claims)),
  );
  const signingInput = `${encodedHeader}.${encodedClaims}`;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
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

async function runMigrationGuard(): Promise<void> {
  stage = "migration guard";
  const proxy = await getPlatformProxy<AppEnv["Bindings"]>({
    configPath: "test/wrangler.jsonc",
    persist: false,
    remoteBindings: false,
    envFiles: ["empty.env"],
  });
  const env = proxy.env;

  try {
    await applyMigration(env.DB, "database/migrations/0000_initial_schema.sql");
    const now = Date.now();
    const userId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(userId, "legacy-guard-user", "guard@example.test", now, now)
      .run();
    await env.DB.prepare(
      "INSERT INTO gmail_credentials (user_id, gmail_address, app_password_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(userId, "legacy@example.test", "legacy-app-password", now, now)
      .run();

    let migrationError: unknown;
    try {
      await applyMigration(
        env.DB,
        "database/migrations/0004_early_nightcrawler.sql",
      );
    } catch (error) {
      migrationError = error;
    }
    assert(migrationError, "Legacy Gmail migration unexpectedly succeeded");
    const message =
      migrationError instanceof Error
        ? migrationError.message
        : String(migrationError);
    assert(
      /unique constraint failed/i.test(message) &&
        /gmail_credentials\.user_id/i.test(message),
      `Legacy migration error was not a user_id uniqueness failure: ${message}`,
    );

    const legacyRow = await env.DB.prepare(
      "SELECT user_id, gmail_address, app_password_enc, created_at, updated_at FROM gmail_credentials",
    ).first<{
      user_id: string;
      gmail_address: string;
      app_password_enc: string;
      created_at: number;
      updated_at: number;
    }>();
    assert(legacyRow, "Legacy Gmail row disappeared after failed migration");
    expectEqual(legacyRow.user_id, userId, "Legacy row owner changed");
    expectEqual(
      legacyRow.app_password_enc,
      "legacy-app-password",
      "Legacy row secret changed",
    );

    const tableNames = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('gmail_credentials','gmail_credentials_new','gmail_oauth_flow_states') ORDER BY name",
    ).all<{ name: string }>();
    expectJsonEqual(
      tableNames.results.map((row) => row.name),
      ["gmail_credentials"],
      "Failed migration created or replaced guard tables",
    );

    const columns = await env.DB.prepare(
      "SELECT name FROM pragma_table_info('gmail_credentials') ORDER BY name",
    ).all<{ name: string }>();
    expectJsonEqual(
      columns.results.map((row) => row.name),
      [
        "app_password_enc",
        "created_at",
        "gmail_address",
        "updated_at",
        "user_id",
      ],
      "Failed migration changed the legacy table shape",
    );
  } finally {
    await proxy.dispose();
  }
}

async function main(): Promise<void> {
  await runMigrationGuard();

  const proxy = await getPlatformProxy<AppEnv["Bindings"]>({
    configPath: "test/wrangler.jsonc",
    persist: false,
    remoteBindings: false,
    envFiles: ["empty.env"],
  });
  const env = proxy.env;
  let server: Server<undefined> | undefined;

  try {
    stage = "migrations";
    Object.assign(env, {
      GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET,
      GOOGLE_REDIRECT_URI,
      GMAIL_CLIENT_ID,
      GMAIL_CLIENT_SECRET,
      GMAIL_REDIRECT_URI,
      GMAIL_TOKEN_ENCRYPTION_KEY,
    });
    for (const [index, file] of [
      "0000_initial_schema.sql",
      "0001_google_oauth.sql",
      "0002_openid_client_nonce.sql",
      "0003_special_iron_patriot.sql",
      "0004_early_nightcrawler.sql",
    ].entries()) {
      await applyMigration(env.DB, `database/migrations/${file}`);
      if (index === 4) {
        const tables = await env.DB.prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('gmail_credentials','gmail_oauth_flow_states') ORDER BY name",
        ).all<{ name: string }>();
        expectJsonEqual(
          tables.results.map((row) => row.name),
          ["gmail_credentials", "gmail_oauth_flow_states"],
          "Fresh database did not apply the Gmail migration",
        );
      }
    }

    stage = "key generation";
    const { publicKey, privateKey } = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    );
    const exportedJwk = await crypto.subtle.exportKey("jwk", publicKey);
    const publicJwk = {
      ...exportedJwk,
      kid: "test-key",
      alg: "RS256",
      use: "sig",
    };

    let currentIdToken = "";
    let nextRefreshToken: string | undefined;
    let nextAccessToken = "gmail-access-token";
    let nextProfileAddress = "profile@example.test";
    let profileMode: "ok" | "fail" | "invalid" = "ok";
    let revocationMode: "success" | "fail" | "invalid_token" = "success";
    let tokenRequestCount = 0;
    let revocationCount = 0;
    let profileRequestCount = 0;
    let lastTokenForm: URLSearchParams | undefined;
    let lastRevocationForm: URLSearchParams | undefined;
    let lastProfileAuthorization: string | null = null;

    server = Bun.serve({
      port: 0,
      fetch: async (request) => {
        const url = new URL(request.url);
        if (url.pathname === "/jwks") {
          return Response.json({ keys: [publicJwk] });
        }
        if (url.pathname === "/token" && request.method === "POST") {
          tokenRequestCount += 1;
          lastTokenForm = new URLSearchParams(await request.text());
          if (!currentIdToken) {
            return Response.json(
              { error: "invalid_grant" },
              { status: 400 },
            );
          }
          const payload: Record<string, unknown> = {
            access_token: nextAccessToken,
            id_token: currentIdToken,
            token_type: "Bearer",
            expires_in: 3600,
          };
          if (nextRefreshToken !== undefined) {
            payload.refresh_token = nextRefreshToken;
          }
          return Response.json(payload);
        }
        if (url.pathname === "/gmail/profile" && request.method === "GET") {
          profileRequestCount += 1;
          lastProfileAuthorization = request.headers.get("authorization");
          if (profileMode === "fail") {
            return new Response("profile unavailable", { status: 500 });
          }
          if (profileMode === "invalid") {
            return Response.json({ emailAddress: "not-an-email" });
          }
          return Response.json({ emailAddress: nextProfileAddress });
        }
        if (url.pathname === "/revoke" && request.method === "POST") {
          revocationCount += 1;
          lastRevocationForm = new URLSearchParams(await request.text());
          if (revocationMode === "fail") {
            return Response.json(
              { error: "server_error" },
              { status: 400 },
            );
          }
          if (revocationMode === "invalid_token") {
            return Response.json(
              { error: "invalid_token" },
              { status: 400 },
            );
          }
          return new Response(null, { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    const mockOrigin = `http://127.0.0.1:${server.port}`;
    const gmailEndpoints: GmailEndpoints = {
      authorizationEndpoint: `${mockOrigin}/authorize`,
      tokenEndpoint: `${mockOrigin}/token`,
      jwksUri: `${mockOrigin}/jwks`,
      issuer: `${mockOrigin}/issuer`,
      revocationEndpoint: `${mockOrigin}/revoke`,
      gmailProfileEndpoint: `${mockOrigin}/gmail/profile`,
    };

    const db = createDatabase(env.DB);
    const app = createApp({
      googleEndpoints: gmailEndpoints,
      gmailEndpoints,
    });

    const sensitiveValues: string[] = [GMAIL_TOKEN_ENCRYPTION_KEY];
    const gmailBodies: { pathname: string; text: string }[] = [];
    const now = Date.now();

    const userA = {
      id: crypto.randomUUID(),
      googleSub: "gmail-integration-user-a",
      email: "gmail-user-a@example.test",
      createdAt: now,
      updatedAt: now,
    };
    const userB = {
      id: crypto.randomUUID(),
      googleSub: "gmail-integration-user-b",
      email: "gmail-user-b@example.test",
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(users).values([userA, userB]);

    const sessionTokenA = "gmail-integration-session-a";
    const sessionTokenB = "gmail-integration-session-b";
    await db.insert(sessions).values([
      {
        tokenHash: await sha256Hex(sessionTokenA),
        userId: userA.id,
        expiresAt: now + 3_600_000,
        createdAt: now,
      },
      {
        tokenHash: await sha256Hex(sessionTokenB),
        userId: userB.id,
        expiresAt: now + 3_600_000,
        createdAt: now,
      },
    ]);
    sensitiveValues.push(sessionTokenA, sessionTokenB);

    const callApp = async <T = unknown>(
      targetApp: Hono<AppEnv>,
      method: string,
      path: string,
      options: { session?: string; cookie?: string; body?: unknown } = {},
    ): Promise<ApiResult<T>> => {
      stage = `${method} ${path.split("?")[0]}`;
      const headers: Record<string, string> = {};
      if (options.cookie !== undefined) {
        headers.Cookie = options.cookie;
      } else if (options.session !== undefined) {
        headers.Cookie = `${SESSION_COOKIE_NAME}=${options.session}`;
      }
      let body: string | undefined;
      if (options.body !== undefined) {
        headers["Content-Type"] = "application/json";
        body =
          typeof options.body === "string"
            ? options.body
            : JSON.stringify(options.body);
      }
      const response = await targetApp.fetch(
        new Request(`http://localhost${path}`, { method, headers, body }),
        env,
        proxy.ctx,
      );
      const text = await response.text();
      if (path.startsWith("/gmail")) {
        expectEqual(
          response.headers.get("cache-control"),
          "no-store",
          `Missing no-store for ${path.split("?")[0]}`,
        );
        gmailBodies.push({ pathname: path.split("?")[0], text });
      }
      const parsed: unknown = JSON.parse(text);
      assert(
        typeof parsed === "object" && parsed !== null && !Array.isArray(parsed),
        `${stage} returned a non-object JSON body`,
      );
      const bodyObject = parsed as ApiEnvelope<T>;
      expectEqual(
        Object.keys(bodyObject).sort().join(","),
        "code,data,message",
        `${stage} envelope keys mismatch`,
      );
      expectEqual(
        bodyObject.code,
        response.status,
        `${stage} envelope status mismatch`,
      );
      return { response, body: bodyObject, text };
    };

    const call = <T = unknown>(
      method: string,
      path: string,
      options: { session?: string; cookie?: string; body?: unknown } = {},
    ): Promise<ApiResult<T>> => callApp<T>(app, method, path, options);

    const countTable = async (
      table:
        | "gmail_credentials"
        | "gmail_oauth_flow_states"
        | "oauth_flow_states",
    ): Promise<number> => {
      const row = await env.DB.prepare(
        `SELECT COUNT(*) AS count FROM ${table}`,
      ).first<{ count: number }>();
      assert(row, `Missing ${table} count`);
      return row.count;
    };

    const credentialRows = async (): Promise<CredentialRow[]> => {
      const result = await env.DB.prepare(
        "SELECT id, user_id, google_sub, gmail_address, refresh_token_enc, created_at, updated_at FROM gmail_credentials ORDER BY created_at, id",
      ).all<CredentialRow>();
      return result.results;
    };

    const credentialRow = async (id: string): Promise<CredentialRow> => {
      const row = await env.DB.prepare(
        "SELECT id, user_id, google_sub, gmail_address, refresh_token_enc, created_at, updated_at FROM gmail_credentials WHERE id = ?",
      )
        .bind(id)
        .first<CredentialRow>();
      assert(row, `Missing Gmail credential ${id}`);
      return row;
    };

    const flowRows = async (): Promise<FlowRow[]> => {
      const result = await env.DB.prepare(
        "SELECT id, state_hash, browser_hash, nonce, code_verifier, user_id, gmail_account_id, purpose, expires_at, created_at FROM gmail_oauth_flow_states ORDER BY created_at",
      ).all<FlowRow>();
      return result.results;
    };

    const flowRowByState = async (
      state: string,
    ): Promise<FlowRow | null> => {
      const row = await env.DB.prepare(
        "SELECT id, state_hash, browser_hash, nonce, code_verifier, user_id, gmail_account_id, purpose, expires_at, created_at FROM gmail_oauth_flow_states WHERE state_hash = ?",
      )
        .bind(await sha256Hex(state))
        .first<FlowRow>();
      return row ?? null;
    };

    const flowsForAccount = async (accountId: string): Promise<FlowRow[]> => {
      const result = await env.DB.prepare(
        "SELECT id, state_hash, browser_hash, nonce, code_verifier, user_id, gmail_account_id, purpose, expires_at, created_at FROM gmail_oauth_flow_states WHERE gmail_account_id = ? ORDER BY created_at",
      )
        .bind(accountId)
        .all<FlowRow>();
      return result.results;
    };

    const syncRows = async (): Promise<SyncRow[]> => {
      const result = await env.DB.prepare(
        "SELECT user_id, source, cursor, updated_at FROM sync_state ORDER BY user_id, source",
      ).all<SyncRow>();
      return result.results;
    };

    const syncRow = async (
      userId: string,
      source: string,
    ): Promise<SyncRow> => {
      const row = await env.DB.prepare(
        "SELECT user_id, source, cursor, updated_at FROM sync_state WHERE user_id = ? AND source = ?",
      )
        .bind(userId, source)
        .first<SyncRow>();
      assert(row, `Missing sync state ${userId}/${source}`);
      return row;
    };

    const seedSync = async (
      userId: string,
      source: string,
      cursor: string,
    ): Promise<void> => {
      await env.DB.prepare(
        "INSERT INTO sync_state (user_id, source, cursor, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, source) DO UPDATE SET cursor = excluded.cursor, updated_at = excluded.updated_at",
      )
        .bind(userId, source, cursor, Date.now())
        .run();
    };

    const setCiphertext = async (
      accountId: string,
      ciphertext: string,
    ): Promise<void> => {
      await env.DB.prepare(
        "UPDATE gmail_credentials SET refresh_token_enc = ? WHERE id = ?",
      )
        .bind(ciphertext, accountId)
        .run();
    };

    const expectBrowserCookie = (
      cookies: string[],
      maxAge: number,
      secure: boolean,
    ): string => {
      const cookie = cookies.find((value) =>
        value.startsWith(`${GMAIL_OAUTH_BROWSER_COOKIE_NAME}=`),
      );
      assert(cookie, "Missing Gmail browser cookie");
      assert(cookie.includes("HttpOnly"), "Browser cookie missing HttpOnly");
      assert(
        cookie.includes("SameSite=Lax"),
        "Browser cookie missing SameSite=Lax",
      );
      assert(
        cookie.includes("; Path=/gmail;"),
        "Browser cookie path mismatch",
      );
      assert(
        cookie.includes(`; Max-Age=${maxAge};`),
        "Browser cookie Max-Age mismatch",
      );
      if (secure) {
        assert(cookie.includes("; Secure"), "Browser cookie missing Secure");
      } else {
        assert(!cookie.includes("; Secure"), "Browser cookie unexpectedly Secure");
      }
      const value = cookie.slice(GMAIL_OAUTH_BROWSER_COOKIE_NAME.length + 1);
      const token = value.split(";", 1)[0];
      assert(token.length > 0, "Empty browser token");
      if (maxAge > 0) {
        sensitiveValues.push(token);
      }
      return token;
    };

    const expectClearedBrowserCookie = (
      cookies: string[],
      label: string,
    ): void => {
      const cookie = cookies.find((value) =>
        value.startsWith(`${GMAIL_OAUTH_BROWSER_COOKIE_NAME}=`),
      );
      assert(cookie, `${label} did not clear the browser cookie`);
      for (const attribute of [
        "HttpOnly",
        "SameSite=Lax",
        "; Path=/gmail;",
        "; Max-Age=0;",
      ]) {
        assert(
          cookie.includes(attribute),
          `${label} browser cookie missing ${attribute}`,
        );
      }
      assert(
        !cookie.includes("; Secure"),
        `${label} browser cookie unexpectedly Secure`,
      );
    };

    const startFlow = async (
      kind: "connect" | "reconnect",
      session: string,
      accountId?: string,
    ): Promise<StartFlow> => {
      const path =
        kind === "connect"
          ? "/gmail/accounts/connect"
          : `/gmail/accounts/${accountId}/reconnect`;
      const { response, body } = await call<AuthorizationData>(
        "POST",
        path,
        { session },
      );
      expectEqual(
        response.status,
        200,
        `${kind} authorization status mismatch`,
      );
      expectEqual(
        body.message,
        "Google authorization URL",
        `${kind} authorization message mismatch`,
      );
      const authorizationUrl = body.data?.authorizationUrl;
      assert(authorizationUrl, `${kind} missing authorization URL`);
      const url = new URL(authorizationUrl);
      expectEqual(
        `${url.origin}${url.pathname}`,
        gmailEndpoints.authorizationEndpoint,
        `${kind} authorization endpoint mismatch`,
      );
      expectEqual(
        url.searchParams.get("client_id"),
        GMAIL_CLIENT_ID,
        `${kind} client ID mismatch`,
      );
      expectEqual(
        url.searchParams.get("redirect_uri"),
        GMAIL_REDIRECT_URI,
        `${kind} redirect URI mismatch`,
      );
      expectEqual(
        url.searchParams.get("response_type"),
        "code",
        `${kind} response type mismatch`,
      );
      expectEqual(
        url.searchParams.get("scope"),
        GMAIL_SCOPE,
        `${kind} scope mismatch`,
      );
      expectEqual(
        url.searchParams.get("access_type"),
        "offline",
        `${kind} access type mismatch`,
      );
      expectEqual(
        url.searchParams.get("prompt"),
        "consent",
        `${kind} prompt mismatch`,
      );
      expectEqual(
        url.searchParams.get("code_challenge_method"),
        "S256",
        `${kind} PKCE method mismatch`,
      );
      const state = url.searchParams.get("state");
      const nonce = url.searchParams.get("nonce");
      const codeChallenge = url.searchParams.get("code_challenge");
      assert(state, `${kind} missing state`);
      assert(nonce, `${kind} missing nonce`);
      assert(codeChallenge, `${kind} missing PKCE challenge`);
      const browserToken = expectBrowserCookie(
        response.headers.getSetCookie(),
        600,
        false,
      );
      const storedFlow = await flowRowByState(state);
      assert(storedFlow, `${kind} start did not store a flow`);
      sensitiveValues.push(storedFlow.code_verifier);
      return {
        authorizationUrl,
        state,
        nonce,
        codeChallenge,
        browserToken,
      };
    };

    const completeCallback = async <T = GmailAccountData>(
      flow: StartFlow,
      options: CallbackOptions,
    ): Promise<ApiResult<T>> => {
      const nowSeconds = Math.floor(Date.now() / 1000);
      currentIdToken = await makeIdToken(privateKey, {
        iss: gmailEndpoints.issuer,
        aud: GMAIL_CLIENT_ID,
        sub: options.sub,
        email: "oidc-email@example.test",
        email_verified: true,
        exp: nowSeconds + 3600,
        iat: nowSeconds,
        nonce: flow.nonce,
      });
      sensitiveValues.push(currentIdToken);
      nextRefreshToken = options.refreshToken;
      nextAccessToken = options.accessToken ?? "gmail-access-token";
      nextProfileAddress = options.gmailAddress ?? "profile@example.test";
      profileMode = options.profileMode ?? "ok";
      if (options.refreshToken !== undefined) {
        sensitiveValues.push(options.refreshToken);
      }
      sensitiveValues.push(nextAccessToken);
      const browserToken = options.browserToken ?? flow.browserToken;
      return call<T>(
        "GET",
        `/gmail/oauth/callback?code=${encodeURIComponent(
          options.code ?? "test-code",
        )}&state=${encodeURIComponent(flow.state)}`,
        { cookie: `${GMAIL_OAUTH_BROWSER_COOKIE_NAME}=${browserToken}` },
      );
    };

    const expectError = <T>(
      result: ApiResult<T>,
      status: number,
      message: string,
      reason: string,
      label: string,
    ): void => {
      expectEqual(result.response.status, status, `${label} status mismatch`);
      expectEqual(result.body.message, message, `${label} message mismatch`);
      const data = result.body.data as ErrorData;
      expectEqual(data?.reason, reason, `${label} reason mismatch`);
    };

    const expectAccountShape = (
      account: GmailAccountJson,
      label: string,
    ): void => {
      expectJsonEqual(
        Object.keys(account).sort(),
        ["createdAt", "gmailAddress", "id", "updatedAt"],
        `${label} account fields mismatch`,
      );
      assert(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          account.id,
        ),
        `${label} account ID is not a UUID`,
      );
      expectEqual(
        new Date(account.createdAt).toISOString(),
        account.createdAt,
        `${label} createdAt is not ISO 8601`,
      );
      expectEqual(
        new Date(account.updatedAt).toISOString(),
        account.updatedAt,
        `${label} updatedAt is not ISO 8601`,
      );
    };

    const createAccount = async (
      session: string,
      label: string,
      options: CallbackOptions,
    ): Promise<{ flow: StartFlow; account: GmailAccountJson }> => {
      const flow = await startFlow("connect", session);
      const result = await completeCallback<GmailAccountData>(flow, options);
      expectEqual(
        result.response.status,
        201,
        `${label} connect status mismatch`,
      );
      expectEqual(
        result.body.message,
        "Gmail account connected",
        `${label} connect message mismatch`,
      );
      const account = result.body.data?.account;
      assert(account, `${label} missing connected account`);
      expectAccountShape(account, label);
      expectClearedBrowserCookie(
        result.response.headers.getSetCookie(),
        `${label} connect`,
      );
      return { flow, account };
    };

    stage = "unauthorized routes";
    const probeAccountId = crypto.randomUUID();
    const unauthorizedRoutes = [
      { method: "GET", path: "/gmail/accounts" },
      { method: "POST", path: "/gmail/accounts/connect" },
      { method: "GET", path: `/gmail/accounts/${probeAccountId}` },
      {
        method: "POST",
        path: `/gmail/accounts/${probeAccountId}/reconnect`,
      },
      { method: "DELETE", path: `/gmail/accounts/${probeAccountId}` },
    ] as const;
    for (const route of unauthorizedRoutes) {
      for (const session of [undefined, "invalid-session"]) {
        const { response, body } = await call<null>(
          route.method,
          route.path,
          { session },
        );
        expectEqual(response.status, 401, `${stage} status mismatch`);
        expectEqual(body.message, "Unauthorized", `${stage} message mismatch`);
        expectEqual(body.data, null, `${stage} data mismatch`);
      }
    }
    expectEqual(
      await countTable("gmail_credentials"),
      0,
      "Unauthorized requests wrote accounts",
    );
    expectEqual(
      await countTable("gmail_oauth_flow_states"),
      0,
      "Unauthorized requests wrote flows",
    );

    stage = "public callback";
    const publicCallback = await call<ErrorData>("GET", "/gmail/oauth/callback");
    expectEqual(publicCallback.response.status, 400, "Missing state status");
    expectEqual(
      publicCallback.body.message,
      "Invalid OAuth callback",
      "Missing state message mismatch",
    );
    expectClearedBrowserCookie(
      publicCallback.response.headers.getSetCookie(),
      "Missing state callback",
    );
    expectEqual(tokenRequestCount, 0, "Missing state reached token endpoint");

    stage = "connect configuration validation";
    for (const [key, value] of [
      ["GMAIL_CLIENT_ID", ""],
      ["GMAIL_CLIENT_SECRET", ""],
      ["GMAIL_REDIRECT_URI", ""],
      ["GMAIL_REDIRECT_URI", "http://localhost/gmail/callback?tenant=1"],
      ["GMAIL_REDIRECT_URI", "http://localhost/gmail/callback#fragment"],
    ] as const) {
      const previous = env[key];
      env[key] = value;
      const result = await call<ErrorData>("POST", "/gmail/accounts/connect", {
        session: sessionTokenA,
      });
      expectError(
        result,
        500,
        "Gmail OAuth is not configured",
        "gmail_oauth_not_configured",
        `connect config ${key}`,
      );
      assert(
        !result.response
          .headers.getSetCookie()
          .some((cookie) =>
            cookie.startsWith(`${GMAIL_OAUTH_BROWSER_COOKIE_NAME}=`),
          ),
        `Rejected ${key} set a browser cookie`,
      );
      env[key] = previous;
    }
    expectEqual(
      await countTable("gmail_oauth_flow_states"),
      0,
      "Rejected configuration wrote flows",
    );

    stage = "loopback endpoint rejection";
    for (const endpoint of [
      "authorizationEndpoint",
      "tokenEndpoint",
      "jwksUri",
      "issuer",
      "revocationEndpoint",
      "gmailProfileEndpoint",
    ] as const) {
      const rejectingApp = createApp({
        gmailEndpoints: {
          ...gmailEndpoints,
          [endpoint]: "http://example.com/rejected",
        },
      });
      const result = await callApp<ErrorData>(
        rejectingApp,
        "POST",
        "/gmail/accounts/connect",
        { session: sessionTokenA },
      );
      expectError(
        result,
        500,
        "Gmail OAuth is not configured",
        "gmail_oauth_not_configured",
        `HTTP ${endpoint}`,
      );
      assert(
        !result.response
          .headers.getSetCookie()
          .some((cookie) =>
            cookie.startsWith(`${GMAIL_OAUTH_BROWSER_COOKIE_NAME}=`),
          ),
        `Rejected ${endpoint} set a browser cookie`,
      );
    }
    expectEqual(
      await countTable("gmail_oauth_flow_states"),
      0,
      "Rejected endpoints wrote flows",
    );

    stage = "secure cookie";
    const secureStartResponse = await app.fetch(
      new Request("https://localhost/gmail/accounts/connect", {
        method: "POST",
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionTokenA}` },
      }),
      env,
      proxy.ctx,
    );
    expectEqual(
      secureStartResponse.headers.get("cache-control"),
      "no-store",
      "Secure start missing no-store",
    );
    expectEqual(secureStartResponse.status, 200, "Secure start status");
    const secureCookie = secureStartResponse.headers
      .getSetCookie()
      .find((cookie) =>
        cookie.startsWith(`${GMAIL_OAUTH_BROWSER_COOKIE_NAME}=`),
      );
    assert(secureCookie, "Secure start missing browser cookie");
    assert(
      secureCookie.includes("; Secure"),
      "HTTPS start did not set Secure",
    );
    await secureStartResponse.text();

    stage = "create Gmail account A";
    const createA = await createAccount(sessionTokenA, "A", {
      sub: "gmail-sub-a",
      gmailAddress: "gmail.a@example.test",
      refreshToken: "refresh-a-1",
      accessToken: "gmail-access-a",
    });
    const accountA = createA.account;
    const rowA = await credentialRow(accountA.id);
    expectEqual(rowA.user_id, userA.id, "Account A owner mismatch");
    expectEqual(rowA.google_sub, "gmail-sub-a", "Account A subject mismatch");
    expectEqual(
      rowA.gmail_address,
      "gmail.a@example.test",
      "Account A address mismatch",
    );
    expectEqual(
      lastProfileAuthorization,
      "Bearer gmail-access-a",
      "Profile request authorization mismatch",
    );
    assert(profileRequestCount >= 1, "Profile endpoint was not called");
    expectEqual(
      lastTokenForm?.get("grant_type"),
      "authorization_code",
      "Token grant type mismatch",
    );
    expectEqual(lastTokenForm?.get("code"), "test-code", "Token code mismatch");
    expectEqual(
      lastTokenForm?.get("client_id"),
      GMAIL_CLIENT_ID,
      "Token client ID mismatch",
    );
    expectEqual(
      lastTokenForm?.get("client_secret"),
      GMAIL_CLIENT_SECRET,
      "Token client secret mismatch",
    );
    expectEqual(
      lastTokenForm?.get("redirect_uri"),
      GMAIL_REDIRECT_URI,
      "Token redirect URI mismatch",
    );
    const flowA = await flowRowByState(createA.flow.state);
    expectEqual(flowA, null, "Create flow was not consumed");
    assert(
      ![rowA.refresh_token_enc].some((value) =>
        value.includes("refresh-a-1"),
      ),
      "Refresh token was stored in plaintext",
    );
    expectEqual(
      await decryptSecret(
        rowA.refresh_token_enc,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${accountA.id}`,
      ),
      "refresh-a-1",
      "Stored ciphertext did not decrypt to the refresh token",
    );

    stage = "callback replay";
    const replay = await completeCallback(createA.flow, {
      sub: "gmail-sub-a",
      refreshToken: "refresh-a-replay",
    });
    expectError(
      replay,
      400,
      "Invalid OAuth state",
      "invalid_gmail_oauth_state",
      "Replay",
    );
    expectEqual(tokenRequestCount, 1, "Replay reached token endpoint");
    expectEqual(
      (await credentialRows()).length,
      1,
      "Replay changed the account count",
    );

    stage = "profile failure";
    const profileFailureFlow = await startFlow("connect", sessionTokenA);
    const rowsBeforeProfileFailure = await credentialRows();
    const countBeforeProfileFailure = tokenRequestCount;
    const profileFailure = await completeCallback<ErrorData>(
      profileFailureFlow,
      {
        sub: "gmail-sub-profile-failure",
        gmailAddress: "profile-failure@example.test",
        refreshToken: "refresh-profile-failure",
        profileMode: "fail",
      },
    );
    expectError(
      profileFailure,
      502,
      "Google authentication failed",
      "gmail_oauth_failed",
      "Profile failure",
    );
    expectClearedBrowserCookie(
      profileFailure.response.headers.getSetCookie(),
      "Profile failure callback",
    );
    expectEqual(
      tokenRequestCount,
      countBeforeProfileFailure + 1,
      "Profile failure did not reach token endpoint",
    );
    expectJsonEqual(
      await credentialRows(),
      rowsBeforeProfileFailure,
      "Profile failure wrote an account",
    );

    stage = "missing refresh token on connect";
    const missingRefreshFlow = await startFlow("connect", sessionTokenA);
    const rowsBeforeMissingRefresh = await credentialRows();
    const missingRefresh = await completeCallback<ErrorData>(
      missingRefreshFlow,
      {
        sub: "gmail-sub-missing-refresh",
        gmailAddress: "missing-refresh@example.test",
      },
    );
    expectError(
      missingRefresh,
      400,
      "Google did not return a refresh token",
      "gmail_refresh_token_missing",
      "Missing refresh token",
    );
    expectJsonEqual(
      await credentialRows(),
      rowsBeforeMissingRefresh,
      "Missing refresh token wrote an account",
    );

    stage = "create Gmail account B";
    await Bun.sleep(5);
    const createB = await createAccount(sessionTokenA, "B", {
      sub: "gmail-sub-b",
      gmailAddress: "gmail.b@example.test",
      refreshToken: "refresh-b-1",
      accessToken: "gmail-access-b",
    });
    const accountB = createB.account;
    assert(accountA.id !== accountB.id, "Accounts reused an ID");
    const rowB = await credentialRow(accountB.id);

    stage = "multiple read";
    const listA = await call<GmailAccountListData>("GET", "/gmail/accounts", {
      session: sessionTokenA,
    });
    expectEqual(listA.response.status, 200, "List A status mismatch");
    expectEqual(listA.body.message, "Gmail accounts", "List A message mismatch");
    expectJsonEqual(
      listA.body.data.accounts.map((account) => account.id),
      [accountA.id, accountB.id],
      "List A ordering mismatch",
    );
    for (const account of listA.body.data.accounts) {
      expectAccountShape(account, "List A");
    }
    const detailA = await call<GmailAccountData>(
      "GET",
      `/gmail/accounts/${accountA.id}`,
      { session: sessionTokenA },
    );
    expectEqual(detailA.response.status, 200, "Detail A status mismatch");
    expectEqual(detailA.body.message, "Gmail account", "Detail A message");
    expectJsonEqual(
      detailA.body.data.account,
      accountA,
      "Detail A returned the wrong account",
    );
    const detailB = await call<GmailAccountData>(
      "GET",
      `/gmail/accounts/${accountB.id}`,
      { session: sessionTokenA },
    );
    expectJsonEqual(
      detailB.body.data.account,
      accountB,
      "Detail B returned the wrong account",
    );
    const listB = await call<GmailAccountListData>("GET", "/gmail/accounts", {
      session: sessionTokenB,
    });
    expectEqual(listB.response.status, 200, "List B status mismatch");
    expectJsonEqual(listB.body.data.accounts, [], "User B saw Gmail accounts");
    const crossDetail = await call<ErrorData>(
      "GET",
      `/gmail/accounts/${accountA.id}`,
      { session: sessionTokenB },
    );
    expectError(
      crossDetail,
      404,
      "Gmail account not found",
      "gmail_account_not_found",
      "Cross-tenant detail",
    );

    stage = "global uniqueness";
    const rowsBeforeDuplicate = await credentialRows();
    const revocationsBeforeDuplicate = revocationCount;
    const duplicateFlow = await startFlow("connect", sessionTokenA);
    const duplicate = await completeCallback<ErrorData>(duplicateFlow, {
      sub: "gmail-sub-a",
      gmailAddress: "duplicate-a@example.test",
      refreshToken: "refresh-duplicate-a",
    });
    expectError(
      duplicate,
      409,
      "Gmail account is already linked",
      "gmail_account_already_linked",
      "Duplicate Gmail account",
    );
    expectJsonEqual(
      await credentialRows(),
      rowsBeforeDuplicate,
      "Duplicate Gmail account changed rows",
    );
    expectEqual(
      revocationCount,
      revocationsBeforeDuplicate,
      "Duplicate Gmail account revoked a token",
    );
    const crossDuplicateFlow = await startFlow("connect", sessionTokenB);
    const crossDuplicate = await completeCallback<ErrorData>(
      crossDuplicateFlow,
      {
        sub: "gmail-sub-a",
        gmailAddress: "duplicate-b@example.test",
        refreshToken: "refresh-duplicate-b",
      },
    );
    expectError(
      crossDuplicate,
      409,
      "Gmail account is already linked",
      "gmail_account_already_linked",
      "Cross-user duplicate Gmail account",
    );
    expectJsonEqual(
      await credentialRows(),
      rowsBeforeDuplicate,
      "Cross-user duplicate changed rows",
    );
    expectEqual(
      revocationCount,
      revocationsBeforeDuplicate,
      "Cross-user duplicate revoked a token",
    );

    stage = "state safety";
    const rowsBeforeStateSafety = await credentialRows();
    const missingCookieFlow = await startFlow("connect", sessionTokenA);
    const tokenCountBeforeStateChecks = tokenRequestCount;
    const missingCookie = await call<ErrorData>(
      "GET",
      `/gmail/oauth/callback?code=test-code&state=${encodeURIComponent(
        missingCookieFlow.state,
      )}`,
    );
    expectError(
      missingCookie,
      400,
      "Invalid OAuth state",
      "invalid_gmail_oauth_state",
      "Missing browser cookie",
    );
    assert(
      await flowRowByState(missingCookieFlow.state),
      "Missing browser cookie consumed the flow",
    );
    expectEqual(
      tokenRequestCount,
      tokenCountBeforeStateChecks,
      "Missing browser cookie reached token endpoint",
    );

    const wrongCookie = await call<ErrorData>(
      "GET",
      `/gmail/oauth/callback?code=test-code&state=${encodeURIComponent(
        missingCookieFlow.state,
      )}`,
      { cookie: `${GMAIL_OAUTH_BROWSER_COOKIE_NAME}=wrong-browser` },
    );
    expectError(
      wrongCookie,
      400,
      "Invalid OAuth state",
      "invalid_gmail_oauth_state",
      "Wrong browser cookie",
    );
    assert(
      await flowRowByState(missingCookieFlow.state),
      "Wrong browser cookie consumed the flow",
    );

    const unknownState = await call<ErrorData>(
      "GET",
      "/gmail/oauth/callback?code=test-code&state=unknown-state",
      {
        cookie: `${GMAIL_OAUTH_BROWSER_COOKIE_NAME}=${missingCookieFlow.browserToken}`,
      },
    );
    expectError(
      unknownState,
      400,
      "Invalid OAuth state",
      "invalid_gmail_oauth_state",
      "Unknown state",
    );
    expectEqual(
      tokenRequestCount,
      tokenCountBeforeStateChecks,
      "Unknown state reached token endpoint",
    );

    const expiredFlow = await startFlow("connect", sessionTokenA);
    await env.DB.prepare(
      "UPDATE gmail_oauth_flow_states SET expires_at = 0 WHERE state_hash = ?",
    )
      .bind(await sha256Hex(expiredFlow.state))
      .run();
    const expired = await completeCallback<ErrorData>(expiredFlow, {
      sub: "gmail-sub-expired",
      refreshToken: "refresh-expired",
    });
    expectError(
      expired,
      400,
      "Invalid OAuth state",
      "invalid_gmail_oauth_state",
      "Expired state",
    );
    expectEqual(
      tokenRequestCount,
      tokenCountBeforeStateChecks,
      "Expired state reached token endpoint",
    );

    const swapGmailFlow = await startFlow("connect", sessionTokenA);
    const ssoStart = await call<AuthorizationData>("GET", "/auth/google");
    expectEqual(ssoStart.response.status, 200, "SSO start status mismatch");
    const ssoAuthorizationUrl = ssoStart.body.data.authorizationUrl;
    const ssoUrl = new URL(ssoAuthorizationUrl);
    const ssoState = ssoUrl.searchParams.get("state");
    assert(ssoState, "SSO start missing state");
    const ssoBrowserToken = cookieValue(
      ssoStart.response.headers.getSetCookie(),
      "fintr_oauth_browser",
    );
    const swappedGmail = await call<ErrorData>(
      "GET",
      `/gmail/oauth/callback?code=test-code&state=${encodeURIComponent(
        ssoState,
      )}`,
      {
        cookie: `${GMAIL_OAUTH_BROWSER_COOKIE_NAME}=${swapGmailFlow.browserToken}`,
      },
    );
    expectError(
      swappedGmail,
      400,
      "Invalid OAuth state",
      "invalid_gmail_oauth_state",
      "SSO state on Gmail callback",
    );
    const swappedSso = await call<ErrorData>(
      "GET",
      `/auth/google/callback?code=test-code&state=${encodeURIComponent(
        swapGmailFlow.state,
      )}`,
      { cookie: `fintr_oauth_browser=${ssoBrowserToken}` },
    );
    expectEqual(swappedSso.response.status, 400, "Gmail state on SSO callback status");
    expectEqual(
      swappedSso.body.message,
      "Invalid OAuth state",
      "Gmail state on SSO callback message",
    );
    expectEqual(
      swappedSso.body.data,
      null,
      "Gmail state on SSO callback data",
    );
    expectEqual(
      tokenRequestCount,
      tokenCountBeforeStateChecks,
      "Swapped states reached token endpoint",
    );
    expectEqual(
      (await credentialRows()).length,
      2,
      "Swapped states changed the account count",
    );
    expectJsonEqual(
      await credentialRows(),
      rowsBeforeStateSafety,
      "State safety checks changed the account rows",
    );
    await env.DB.prepare("DELETE FROM gmail_oauth_flow_states WHERE id = ?")
      .bind((await flowRowByState(swapGmailFlow.state))?.id)
      .run();
    await env.DB.prepare("DELETE FROM oauth_flow_states WHERE state_hash = ?")
      .bind(await sha256Hex(ssoState))
      .run();

    stage = "cursor and history fixtures";
    const sourceA = "gmail:gmail-sub-a";
    const sourceB = "gmail:gmail-sub-b";
    const rawEventA = crypto.randomUUID();
    const rawEventB = crypto.randomUUID();
    const rawEventUserB = crypto.randomUUID();
    const transactionA = crypto.randomUUID();
    const fixtureNow = Date.now();
    await seedSync(userA.id, sourceA, "cursor-a-1");
    await seedSync(userA.id, sourceB, "cursor-b-1");
    await seedSync(userB.id, sourceA, "user-b-cursor-a");
    await seedSync(userB.id, sourceB, "user-b-cursor-b");
    await db.insert(rawEvents).values([
      {
        id: rawEventA,
        userId: userA.id,
        source: sourceA,
        externalId: "gmail-message-a-1",
        receivedAt: fixtureNow,
        rawEmail: "synthetic-gmail-email-a",
        status: "received",
        createdAt: fixtureNow,
      },
      {
        id: rawEventB,
        userId: userA.id,
        source: sourceB,
        externalId: "gmail-message-b-1",
        receivedAt: fixtureNow,
        rawEmail: "synthetic-gmail-email-b",
        status: "received",
        createdAt: fixtureNow,
      },
      {
        id: rawEventUserB,
        userId: userB.id,
        source: sourceA,
        externalId: "gmail-message-a-1",
        receivedAt: fixtureNow,
        rawEmail: "synthetic-user-b-email",
        status: "received",
        createdAt: fixtureNow,
      },
    ]);
    await db.insert(transactions).values({
      id: transactionA,
      userId: userA.id,
      categoryId: null,
      rawEventId: rawEventA,
      incomeScheduleId: null,
      kind: "expense",
      amount: 1_000,
      currency: "IDR",
      description: "Gmail transaction fixture",
      merchant: null,
      postedAt: fixtureNow,
      origin: "gmail",
      externalRef: "gmail:gmail-sub-a:gmail-message-a-1",
      scheduledFor: null,
      createdAt: fixtureNow,
      updatedAt: fixtureNow,
      deletedAt: null,
    });

    stage = "same-subject reconnect";
    const cursorA1 = await syncRow(userA.id, sourceA);
    const rawEventRowA1 = await env.DB.prepare(
      "SELECT id, user_id, source, external_id, raw_email FROM raw_events WHERE id = ?",
    )
      .bind(rawEventA)
      .first();
    const reconnectFlow = await startFlow(
      "reconnect",
      sessionTokenA,
      accountA.id,
    );
    const reconnectRecord = await flowRowByState(reconnectFlow.state);
    assert(reconnectRecord, "Reconnect flow was not stored");
    expectEqual(reconnectRecord.purpose, "reconnect", "Reconnect purpose");
    expectEqual(
      reconnectRecord.gmail_account_id,
      accountA.id,
      "Reconnect account scope mismatch",
    );
    expectEqual(
      reconnectRecord.user_id,
      userA.id,
      "Reconnect owner mismatch",
    );
    expectEqual(
      reconnectRecord.state_hash,
      await sha256Hex(reconnectFlow.state),
      "Reconnect state was stored raw",
    );
    expectEqual(
      reconnectRecord.browser_hash,
      await sha256Hex(reconnectFlow.browserToken),
      "Reconnect browser hash mismatch",
    );
    expectEqual(
      reconnectRecord.code_verifier.length > 0,
      true,
      "Reconnect missing verifier",
    );
    const expectedChallenge = base64UrlEncode(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(reconnectRecord.code_verifier),
        ),
      ),
    );
    expectEqual(
      reconnectFlow.codeChallenge,
      expectedChallenge,
      "Reconnect PKCE challenge mismatch",
    );
    const revocationsBeforeSameSubject = revocationCount;
    await Bun.sleep(5);
    const sameSubject = await completeCallback<GmailAccountData>(
      reconnectFlow,
      {
        sub: "gmail-sub-a",
        gmailAddress: "gmail.a.reconnected@example.test",
        refreshToken: "refresh-a-2",
        accessToken: "gmail-access-a-2",
      },
    );
    expectEqual(sameSubject.response.status, 200, "Same-subject reconnect status");
    expectEqual(
      sameSubject.body.message,
      "Gmail account reconnected",
      "Same-subject reconnect message",
    );
    const sameSubjectAccount = sameSubject.body.data.account;
    const sameSubjectRow = await credentialRow(accountA.id);
    expectEqual(sameSubjectAccount.id, accountA.id, "Reconnect changed the ID");
    expectEqual(
      sameSubjectRow.created_at,
      rowA.created_at,
      "Reconnect changed createdAt",
    );
    assert(
      sameSubjectRow.updated_at > rowA.updated_at,
      "Reconnect did not update updatedAt",
    );
    expectEqual(
      sameSubjectRow.google_sub,
      "gmail-sub-a",
      "Same-subject reconnect changed the subject",
    );
    expectEqual(
      sameSubjectRow.gmail_address,
      "gmail.a.reconnected@example.test",
      "Same-subject reconnect address mismatch",
    );
    expectEqual(
      sameSubjectRow.refresh_token_enc === rowA.refresh_token_enc,
      false,
      "Same-subject reconnect kept the old ciphertext",
    );
    expectEqual(
      await decryptSecret(
        sameSubjectRow.refresh_token_enc,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${accountA.id}`,
      ),
      "refresh-a-2",
      "Same-subject reconnect ciphertext mismatch",
    );
    expectEqual(
      revocationCount,
      revocationsBeforeSameSubject,
      "Same-subject reconnect revoked a token",
    );
    expectJsonEqual(
      await syncRow(userA.id, sourceA),
      cursorA1,
      "Same-subject reconnect changed the cursor",
    );
    expectJsonEqual(
      await env.DB.prepare(
        "SELECT id, user_id, source, external_id, raw_email FROM raw_events WHERE id = ?",
      )
        .bind(rawEventA)
        .first(),
      rawEventRowA1,
      "Same-subject reconnect removed raw events",
    );

    stage = "reconnect missing refresh token";
    const rowsBeforeReconnectMissing = await credentialRows();
    const syncBeforeReconnectMissing = await syncRows();
    const revocationsBeforeReconnectMissing = revocationCount;
    const reconnectMissingFlow = await startFlow(
      "reconnect",
      sessionTokenA,
      accountA.id,
    );
    const reconnectMissing = await completeCallback<ErrorData>(
      reconnectMissingFlow,
      {
        sub: "gmail-sub-a",
        gmailAddress: "gmail.a.missing@example.test",
      },
    );
    expectError(
      reconnectMissing,
      400,
      "Google did not return a refresh token",
      "gmail_refresh_token_missing",
      "Reconnect missing refresh token",
    );
    expectJsonEqual(
      await credentialRows(),
      rowsBeforeReconnectMissing,
      "Reconnect missing refresh token changed rows",
    );
    expectJsonEqual(
      await syncRows(),
      syncBeforeReconnectMissing,
      "Reconnect missing refresh token changed cursors",
    );
    expectEqual(
      revocationCount,
      revocationsBeforeReconnectMissing,
      "Reconnect missing refresh token revoked a token",
    );

    stage = "encryption validation";
    const ciphertextA = (await credentialRow(accountA.id)).refresh_token_enc;
    const ciphertextParts = ciphertextA.split(".");
    expectEqual(ciphertextParts.length, 3, "Ciphertext part count mismatch");
    expectEqual(ciphertextParts[0], "v1", "Ciphertext version mismatch");
    assert(
      /^[A-Za-z0-9_-]+$/.test(ciphertextParts[1]),
      "Ciphertext IV is noncanonical",
    );
    assert(
      /^[A-Za-z0-9_-]+$/.test(ciphertextParts[2]),
      "Ciphertext body is noncanonical",
    );
    expectEqual(
      decodeBase64Url(ciphertextParts[1]).length,
      12,
      "Ciphertext IV length mismatch",
    );
    expectEqual(
      decodeBase64Url(ciphertextParts[2]).length,
      new TextEncoder().encode("refresh-a-2").length + 16,
      "Ciphertext tag length mismatch",
    );
    let wrongAssociatedDataRejected = false;
    try {
      await decryptSecret(
        ciphertextA,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${accountB.id}`,
      );
    } catch (error) {
      assert(error instanceof EncryptionError, "Wrong AD error type mismatch");
      expectEqual(
        error.code,
        "decryption_failed",
        "Wrong AD error code mismatch",
      );
      wrongAssociatedDataRejected = true;
    }
    assert(wrongAssociatedDataRejected, "Wrong associated data decrypted");
    let noncanonicalRejected = false;
    try {
      await decryptSecret(
        `${ciphertextA}=`,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${accountA.id}`,
      );
    } catch (error) {
      assert(
        error instanceof EncryptionError,
        "Noncanonical payload error type mismatch",
      );
      expectEqual(
        error.code,
        "invalid_payload",
        "Noncanonical payload error code mismatch",
      );
      noncanonicalRejected = true;
    }
    assert(noncanonicalRejected, "Noncanonical ciphertext payload was accepted");

    const rowBBeforeEncryption = await credentialRow(accountB.id);
    const revocationsBeforeEncryption = revocationCount;
    const tamperedCiphertext = `${ciphertextParts[0]}.${ciphertextParts[1]}.${
      ciphertextParts[2].slice(0, 3) +
      (ciphertextParts[2][3] === "A" ? "B" : "A") +
      ciphertextParts[2].slice(4)
    }`;

    const encryptionCases: {
      label: string;
      key?: string;
      ciphertext?: string;
      status: number;
      message: string;
      reason: string;
    }[] = [
      {
        label: "Malformed payload",
        ciphertext: "not-a-valid-ciphertext",
        status: 500,
        message: "Gmail credential decryption failed",
        reason: "gmail_credential_invalid",
      },
      {
        label: "Tampered ciphertext",
        ciphertext: tamperedCiphertext,
        status: 500,
        message: "Gmail credential decryption failed",
        reason: "gmail_credential_invalid",
      },
      {
        label: "Noncanonical payload",
        ciphertext: `${rowBBeforeEncryption.refresh_token_enc}=`,
        status: 500,
        message: "Gmail credential decryption failed",
        reason: "gmail_credential_invalid",
      },
      {
        label: "Wrong associated data",
        ciphertext: ciphertextA,
        status: 500,
        message: "Gmail credential decryption failed",
        reason: "gmail_credential_invalid",
      },
      {
        label: "Wrong encryption key",
        key: btoa(
          String.fromCharCode(
            ...Array.from({ length: 32 }, (_, index) => index + 32),
          ),
        ),
        status: 500,
        message: "Gmail credential decryption failed",
        reason: "gmail_credential_invalid",
      },
      {
        label: "Missing encryption key",
        key: "",
        status: 500,
        message: "Gmail OAuth is not configured",
        reason: "gmail_oauth_not_configured",
      },
      {
        label: "Malformed encryption key",
        key: "not-a-base64-key",
        status: 500,
        message: "Gmail OAuth is not configured",
        reason: "gmail_oauth_not_configured",
      },
    ];

    for (const testCase of encryptionCases) {
      env.GMAIL_TOKEN_ENCRYPTION_KEY = testCase.key ?? GMAIL_TOKEN_ENCRYPTION_KEY;
      if (testCase.ciphertext !== undefined) {
        await setCiphertext(accountB.id, testCase.ciphertext);
      }
      const result = await call<ErrorData>(
        "DELETE",
        `/gmail/accounts/${accountB.id}`,
        { session: sessionTokenA },
      );
      expectError(
        result,
        testCase.status,
        testCase.message,
        testCase.reason,
        testCase.label,
      );
      const bodyText = result.text;
      assert(
        !bodyText.includes("refresh-b-1"),
        `${testCase.label} leaked the refresh token`,
      );
      expectJsonEqual(
        await credentialRow(accountB.id),
        testCase.ciphertext === undefined
          ? rowBBeforeEncryption
          : { ...rowBBeforeEncryption, refresh_token_enc: testCase.ciphertext },
        `${testCase.label} changed the account row`,
      );
      expectEqual(
        revocationCount,
        revocationsBeforeEncryption,
        `${testCase.label} revoked a token`,
      );
      env.GMAIL_TOKEN_ENCRYPTION_KEY = GMAIL_TOKEN_ENCRYPTION_KEY;
      await setCiphertext(accountB.id, rowBBeforeEncryption.refresh_token_enc);
    }
    expectJsonEqual(
      await credentialRow(accountB.id),
      rowBBeforeEncryption,
      "Encryption validation did not restore account B",
    );

    stage = "missing encryption key on create";
    for (const [label, key] of [
      ["Missing", ""],
      ["Malformed", "still-not-base64"],
    ] as const) {
      env.GMAIL_TOKEN_ENCRYPTION_KEY = key;
      const rowsBeforeKeyFailure = await credentialRows();
      const flow = await startFlow("connect", sessionTokenA);
      const result = await completeCallback<ErrorData>(flow, {
        sub: `gmail-sub-key-${label}`,
        gmailAddress: `key-${label.toLowerCase()}@example.test`,
        refreshToken: `refresh-key-${label}`,
      });
      expectError(
        result,
        500,
        "Gmail OAuth is not configured",
        "gmail_oauth_not_configured",
        `${label} encryption key on create`,
      );
      expectJsonEqual(
        await credentialRows(),
        rowsBeforeKeyFailure,
        `${label} encryption key wrote an account`,
      );
      env.GMAIL_TOKEN_ENCRYPTION_KEY = GMAIL_TOKEN_ENCRYPTION_KEY;
    }

    stage = "changed-subject reconnect";
    const sourceC = "gmail:gmail-sub-c";
    await seedSync(userA.id, sourceC, "cursor-a-c");
    await seedSync(userB.id, sourceC, "user-b-cursor-c");
    const syncBeforeChange = await syncRows();
    const revocationsBeforeChange = revocationCount;
    const changeFlow = await startFlow(
      "reconnect",
      sessionTokenA,
      accountA.id,
    );
    await Bun.sleep(5);
    const changed = await completeCallback<GmailAccountData>(changeFlow, {
      sub: "gmail-sub-c",
      gmailAddress: "gmail.c@example.test",
      refreshToken: "refresh-a-3",
      accessToken: "gmail-access-a-3",
    });
    expectEqual(changed.response.status, 200, "Changed-subject status");
    expectEqual(
      changed.body.message,
      "Gmail account reconnected",
      "Changed-subject message",
    );
    expectEqual(
      changed.body.data.account.id,
      accountA.id,
      "Changed-subject changed the ID",
    );
    const changedRow = await credentialRow(accountA.id);
    expectEqual(changedRow.google_sub, "gmail-sub-c", "Changed subject mismatch");
    expectEqual(
      changedRow.gmail_address,
      "gmail.c@example.test",
      "Changed address mismatch",
    );
    expectEqual(
      await decryptSecret(
        changedRow.refresh_token_enc,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${accountA.id}`,
      ),
      "refresh-a-3",
      "Changed-subject ciphertext mismatch",
    );
    expectEqual(
      revocationCount,
      revocationsBeforeChange + 1,
      "Changed-subject revocation count mismatch",
    );
    expectEqual(
      lastRevocationForm?.get("token"),
      "refresh-a-2",
      "Changed-subject revoked the wrong token",
    );
    const syncAfterChange = await syncRows();
    assert(
      !syncAfterChange.some(
        (row) =>
          row.user_id === userA.id &&
          (row.source === sourceA || row.source === sourceC),
      ),
      "Changed-subject reconnect kept old or new cursors",
    );
    for (const row of syncBeforeChange.filter(
      (item) => item.user_id === userB.id,
    )) {
      assert(
        syncAfterChange.some((item) => JSON.stringify(item) === JSON.stringify(row)),
        `Changed-subject reconnect changed user B cursor ${row.source}`,
      );
    }
    expectJsonEqual(
      await syncRow(userB.id, sourceA),
      syncBeforeChange.find(
        (row) => row.user_id === userB.id && row.source === sourceA,
      ),
      "Changed-subject reconnect changed cross-tenant old cursor",
    );
    expectJsonEqual(
      await syncRow(userB.id, sourceC),
      syncBeforeChange.find(
        (row) => row.user_id === userB.id && row.source === sourceC,
      ),
      "Changed-subject reconnect changed cross-tenant new cursor",
    );
    expectEqual(
      (
        await env.DB.prepare(
          "SELECT COUNT(*) AS count FROM raw_events WHERE user_id = ?",
        )
          .bind(userA.id)
          .first<{ count: number }>()
      )?.count,
      2,
      "Changed-subject reconnect removed raw events",
    );
    expectEqual(
      (
        await env.DB.prepare(
          "SELECT COUNT(*) AS count FROM transactions WHERE user_id = ?",
        )
          .bind(userA.id)
          .first<{ count: number }>()
      )?.count,
      1,
      "Changed-subject reconnect removed transactions",
    );

    stage = "reconnect unique conflict";
    const rowsBeforeConflict = await credentialRows();
    const syncBeforeConflict = await syncRows();
    const revocationsBeforeConflict = revocationCount;
    const conflictFlow = await startFlow(
      "reconnect",
      sessionTokenA,
      accountA.id,
    );
    const conflict = await completeCallback<ErrorData>(conflictFlow, {
      sub: "gmail-sub-b",
      gmailAddress: "conflict@example.test",
      refreshToken: "refresh-conflict",
    });
    expectError(
      conflict,
      409,
      "Gmail account is already linked",
      "gmail_account_already_linked",
      "Reconnect unique conflict",
    );
    expectJsonEqual(
      await credentialRows(),
      rowsBeforeConflict,
      "Reconnect unique conflict changed rows",
    );
    expectJsonEqual(
      await syncRows(),
      syncBeforeConflict,
      "Reconnect unique conflict changed cursors",
    );
    expectEqual(
      revocationCount,
      revocationsBeforeConflict,
      "Reconnect unique conflict revoked a token",
    );

    stage = "reconnect revocation failure";
    const rowsBeforeRevocationFailure = await credentialRows();
    const syncBeforeRevocationFailure = await syncRows();
    const revocationsBeforeFailure = revocationCount;
    revocationMode = "fail";
    const failureFlow = await startFlow(
      "reconnect",
      sessionTokenA,
      accountA.id,
    );
    const revocationFailure = await completeCallback<ErrorData>(failureFlow, {
      sub: "gmail-sub-d",
      gmailAddress: "gmail.d@example.test",
      refreshToken: "refresh-a-4",
    });
    revocationMode = "success";
    expectError(
      revocationFailure,
      502,
      "Google token revocation failed",
      "gmail_revocation_failed",
      "Reconnect revocation failure",
    );
    expectEqual(
      revocationCount,
      revocationsBeforeFailure + 1,
      "Revocation failure was not attempted",
    );
    expectEqual(
      lastRevocationForm?.get("token"),
      "refresh-a-3",
      "Revocation failure used the wrong token",
    );
    expectJsonEqual(
      await credentialRows(),
      rowsBeforeRevocationFailure,
      "Revocation failure changed rows",
    );
    expectJsonEqual(
      await syncRows(),
      syncBeforeRevocationFailure,
      "Revocation failure changed cursors",
    );

    stage = "forced reconnect unique failure";
    await env.DB.prepare(
      "CREATE TRIGGER force_gmail_unique BEFORE UPDATE ON gmail_credentials WHEN OLD.google_sub <> NEW.google_sub BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: gmail_credentials.google_sub'); END",
    ).run();
    try {
      const rowsBeforeForcedUnique = await credentialRows();
      const syncBeforeForcedUnique = await syncRows();
      const revocationsBeforeForcedUnique = revocationCount;
      const forcedUniqueFlow = await startFlow(
        "reconnect",
        sessionTokenA,
        accountA.id,
      );
      const forcedUnique = await completeCallback<ErrorData>(forcedUniqueFlow, {
        sub: "gmail-sub-e",
        gmailAddress: "gmail.e@example.test",
        refreshToken: "refresh-a-5",
      });
      expectError(
        forcedUnique,
        409,
        "Gmail account is already linked",
        "gmail_account_already_linked",
        "Forced unique reconnect failure",
      );
      expectJsonEqual(
        await credentialRows(),
        rowsBeforeForcedUnique,
        "Forced unique failure did not roll back the account",
      );
      expectJsonEqual(
        await syncRows(),
        syncBeforeForcedUnique,
        "Forced unique failure changed cursors",
      );
      expectEqual(
        revocationCount,
        revocationsBeforeForcedUnique + 1,
        "Forced unique failure did not follow revocation",
      );
      expectEqual(
        lastRevocationForm?.get("token"),
        "refresh-a-3",
        "Forced unique failure revoked the wrong token",
      );
    } finally {
      await env.DB.prepare("DROP TRIGGER force_gmail_unique").run();
    }

    stage = "forced reconnect cursor failure";
    const sourceF = "gmail:gmail-sub-f";
    await seedSync(userA.id, sourceF, "cursor-a-f");
    await env.DB.prepare(
      "CREATE TRIGGER force_gmail_cursor BEFORE DELETE ON sync_state WHEN OLD.source = 'gmail:gmail-sub-f' BEGIN SELECT RAISE(ABORT, 'forced cursor delete failure'); END",
    ).run();
    try {
      const rowsBeforeForcedCursor = await credentialRows();
      const syncBeforeForcedCursor = await syncRows();
      const forcedCursorFlow = await startFlow(
        "reconnect",
        sessionTokenA,
        accountA.id,
      );
      const forcedCursor = await completeCallback<ErrorData>(forcedCursorFlow, {
        sub: "gmail-sub-f",
        gmailAddress: "gmail.f@example.test",
        refreshToken: "refresh-a-6",
      });
      expectEqual(
        forcedCursor.response.status,
        500,
        "Forced cursor failure status",
      );
      expectEqual(
        forcedCursor.body.message,
        "Internal Server Error",
        "Forced cursor failure message",
      );
      expectEqual(
        (forcedCursor.body.data as ErrorData)?.reason,
        undefined,
        "Forced cursor failure returned a Gmail reason",
      );
      expectJsonEqual(
        await credentialRows(),
        rowsBeforeForcedCursor,
        "Forced cursor failure did not roll back the account",
      );
      expectJsonEqual(
        await syncRows(),
        syncBeforeForcedCursor,
        "Forced cursor failure changed cursors",
      );
      expectEqual(
        lastRevocationForm?.get("token"),
        "refresh-a-3",
        "Forced cursor failure revoked the wrong token",
      );
    } finally {
      await env.DB.prepare("DROP TRIGGER force_gmail_cursor").run();
    }
    await env.DB.prepare(
      "DELETE FROM sync_state WHERE user_id = ? AND source = ?",
    )
      .bind(userA.id, sourceF)
      .run();

    stage = "successful changed-subject reconnect";
    const sourceG = "gmail:gmail-sub-g";
    await seedSync(userA.id, sourceC, "cursor-a-c-2");
    await seedSync(userA.id, sourceG, "cursor-a-g");
    await seedSync(userB.id, sourceC, "user-b-cursor-c-2");
    await seedSync(userB.id, sourceG, "user-b-cursor-g");
    const syncBeforeSuccessChange = await syncRows();
    const revocationsBeforeSuccessChange = revocationCount;
    const successChangeFlow = await startFlow(
      "reconnect",
      sessionTokenA,
      accountA.id,
    );
    await Bun.sleep(5);
    const successChange = await completeCallback<GmailAccountData>(
      successChangeFlow,
      {
        sub: "gmail-sub-g",
        gmailAddress: "gmail.g@example.test",
        refreshToken: "refresh-a-7",
        accessToken: "gmail-access-a-7",
      },
    );
    expectEqual(successChange.response.status, 200, "Success change status");
    const rowG = await credentialRow(accountA.id);
    expectEqual(rowG.google_sub, "gmail-sub-g", "Success change subject");
    expectEqual(
      rowG.gmail_address,
      "gmail.g@example.test",
      "Success change address",
    );
    expectEqual(
      await decryptSecret(
        rowG.refresh_token_enc,
        GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${accountA.id}`,
      ),
      "refresh-a-7",
      "Success change ciphertext mismatch",
    );
    expectEqual(
      revocationCount,
      revocationsBeforeSuccessChange + 1,
      "Success change revocation count mismatch",
    );
    expectEqual(
      lastRevocationForm?.get("token"),
      "refresh-a-3",
      "Success change revoked the wrong token",
    );
    const syncAfterSuccessChange = await syncRows();
    for (const source of [sourceC, sourceG]) {
      assert(
        !syncAfterSuccessChange.some(
          (row) => row.user_id === userA.id && row.source === source,
        ),
        `Success change kept user A cursor ${source}`,
      );
      const before = syncBeforeSuccessChange.find(
        (row) => row.user_id === userB.id && row.source === source,
      );
      const after = syncAfterSuccessChange.find(
        (row) => row.user_id === userB.id && row.source === source,
      );
      assert(before && after, `Success change removed user B cursor ${source}`);
      expectJsonEqual(
        after,
        before,
        `Success change changed user B cursor ${source}`,
      );
    }

    stage = "reconnect cross-tenant";
    const crossReconnect = await call<ErrorData>(
      "POST",
      `/gmail/accounts/${accountA.id}/reconnect`,
      { session: sessionTokenB },
    );
    expectError(
      crossReconnect,
      404,
      "Gmail account not found",
      "gmail_account_not_found",
      "Cross-tenant reconnect",
    );
    expectEqual(
      (await flowsForAccount(accountA.id)).length,
      0,
      "Cross-tenant reconnect created a flow",
    );

    stage = "delete cross-tenant";
    const sourceGForDelete = "gmail:gmail-sub-g";
    const deleteSourceB = "gmail:gmail-sub-b";
    await seedSync(userA.id, sourceGForDelete, "cursor-a-g-delete");
    await seedSync(userA.id, deleteSourceB, "cursor-b-delete");
    const pendingAFlow = await startFlow(
      "reconnect",
      sessionTokenA,
      accountA.id,
    );
    const pendingBFlow = await startFlow(
      "reconnect",
      sessionTokenA,
      accountB.id,
    );
    const rowsBeforeCrossDelete = await credentialRows();
    const syncBeforeCrossDelete = await syncRows();
    const flowsABeforeCrossDelete = await flowsForAccount(accountA.id);
    const flowsBBeforeCrossDelete = await flowsForAccount(accountB.id);
    const revocationsBeforeCrossDelete = revocationCount;
    const crossDelete = await call<ErrorData>(
      "DELETE",
      `/gmail/accounts/${accountA.id}`,
      { session: sessionTokenB },
    );
    expectError(
      crossDelete,
      404,
      "Gmail account not found",
      "gmail_account_not_found",
      "Cross-tenant delete",
    );
    expectEqual(
      revocationCount,
      revocationsBeforeCrossDelete,
      "Cross-tenant delete revoked a token",
    );
    expectJsonEqual(
      await credentialRows(),
      rowsBeforeCrossDelete,
      "Cross-tenant delete changed accounts",
    );
    expectJsonEqual(
      await syncRows(),
      syncBeforeCrossDelete,
      "Cross-tenant delete changed cursors",
    );
    expectJsonEqual(
      await flowsForAccount(accountA.id),
      flowsABeforeCrossDelete,
      "Cross-tenant delete changed user A flows",
    );
    expectJsonEqual(
      await flowsForAccount(accountB.id),
      flowsBBeforeCrossDelete,
      "Cross-tenant delete changed user B flows",
    );

    stage = "delete revocation failure";
    const rowsBeforeDeleteFailure = await credentialRows();
    const syncBeforeDeleteFailure = await syncRows();
    revocationMode = "fail";
    const deleteFailure = await call<ErrorData>(
      "DELETE",
      `/gmail/accounts/${accountB.id}`,
      { session: sessionTokenA },
    );
    revocationMode = "success";
    expectError(
      deleteFailure,
      502,
      "Google token revocation failed",
      "gmail_revocation_failed",
      "Delete revocation failure",
    );
    expectJsonEqual(
      await credentialRows(),
      rowsBeforeDeleteFailure,
      "Delete failure changed accounts",
    );
    expectJsonEqual(
      await syncRows(),
      syncBeforeDeleteFailure,
      "Delete failure changed cursors",
    );
    const listAfterDeleteFailure = await call<GmailAccountListData>(
      "GET",
      "/gmail/accounts",
      { session: sessionTokenA },
    );
    assert(
      listAfterDeleteFailure.body.data.accounts.some(
        (account) => account.id === accountB.id,
      ),
      "Delete failure removed the account",
    );

    stage = "delete success with empty revocation";
    const userBCursorB = await syncRow(userB.id, deleteSourceB);
    const deleteSuccess = await call<null>(
      "DELETE",
      `/gmail/accounts/${accountB.id}`,
      { session: sessionTokenA },
    );
    expectEqual(deleteSuccess.response.status, 200, "Delete status mismatch");
    expectEqual(
      deleteSuccess.body.message,
      "Gmail account disconnected",
      "Delete message mismatch",
    );
    expectEqual(deleteSuccess.body.data, null, "Delete data mismatch");
    expectEqual(
      lastRevocationForm?.get("token"),
      "refresh-b-1",
      "Delete revoked the wrong token",
    );
    const rowsAfterDeleteB = await credentialRows();
    assert(
      !rowsAfterDeleteB.some((row) => row.id === accountB.id),
      "Delete kept account B",
    );
    assert(
      !(await syncRows()).some(
        (row) => row.user_id === userA.id && row.source === deleteSourceB,
      ),
      "Delete kept the account cursor",
    );
    expectEqual(
      (await flowsForAccount(accountB.id)).length,
      0,
      "Delete kept pending account flows",
    );
    expectJsonEqual(
      await syncRow(userB.id, deleteSourceB),
      userBCursorB,
      "Delete changed a cross-tenant cursor",
    );
    expectEqual(
      (
        await env.DB.prepare(
          "SELECT COUNT(*) AS count FROM raw_events WHERE user_id = ?",
        )
          .bind(userA.id)
          .first<{ count: number }>()
      )?.count,
      2,
      "Delete removed raw events",
    );
    expectEqual(
      (
        await env.DB.prepare(
          "SELECT COUNT(*) AS count FROM transactions WHERE user_id = ?",
        )
          .bind(userA.id)
          .first<{ count: number }>()
      )?.count,
      1,
      "Delete removed transactions",
    );

    stage = "delete success with invalid_token";
    const newestRefreshToken = "refresh-a-7";
    revocationMode = "invalid_token";
    const deleteInvalidToken = await call<null>(
      "DELETE",
      `/gmail/accounts/${accountA.id}`,
      { session: sessionTokenA },
    );
    revocationMode = "success";
    expectEqual(
      deleteInvalidToken.response.status,
      200,
      "invalid_token delete status mismatch",
    );
    expectEqual(
      deleteInvalidToken.body.message,
      "Gmail account disconnected",
      "invalid_token delete message mismatch",
    );
    expectEqual(deleteInvalidToken.body.data, null, "invalid_token delete data");
    expectEqual(
      lastRevocationForm?.get("token"),
      newestRefreshToken,
      "Delete did not revoke the newest stored token",
    );
    assert(
      !(await credentialRows()).some((row) => row.id === accountA.id),
      "invalid_token delete kept account A",
    );
    assert(
      !(await syncRows()).some(
        (row) => row.user_id === userA.id && row.source === sourceGForDelete,
      ),
      "invalid_token delete kept the account cursor",
    );
    expectEqual(
      (await flowsForAccount(accountA.id)).length,
      0,
      "invalid_token delete kept pending account flows",
    );
    expectEqual(
      (await flowsForAccount(accountB.id)).length,
      0,
      "invalid_token delete resurrected account B flows",
    );
    expectEqual(
      (
        await env.DB.prepare(
          "SELECT COUNT(*) AS count FROM raw_events WHERE user_id = ?",
        )
          .bind(userA.id)
          .first<{ count: number }>()
      )?.count,
      2,
      "Final delete removed raw events",
    );
    expectEqual(
      (
        await env.DB.prepare(
          "SELECT COUNT(*) AS count FROM transactions WHERE user_id = ?",
        )
          .bind(userA.id)
          .first<{ count: number }>()
      )?.count,
      1,
      "Final delete removed transactions",
    );

    stage = "post-delete state";
    const emptyList = await call<GmailAccountListData>(
      "GET",
      "/gmail/accounts",
      { session: sessionTokenA },
    );
    expectEqual(emptyList.response.status, 200, "Empty list status mismatch");
    expectJsonEqual(emptyList.body.data.accounts, [], "List is not empty");
    const meA = await call<{ user: { id: string; email: string } }>(
      "GET",
      "/auth/me",
      { session: sessionTokenA },
    );
    expectEqual(meA.response.status, 200, "Session A was invalidated");
    expectEqual(meA.body.data.user.id, userA.id, "Session A user mismatch");

    stage = "SSO regression";
    const ssoStartRegression = await call<AuthorizationData>(
      "GET",
      "/auth/google",
    );
    expectEqual(
      ssoStartRegression.response.status,
      200,
      "SSO regression start status",
    );
    const ssoUrlRegression = new URL(
      ssoStartRegression.body.data.authorizationUrl,
    );
    expectEqual(
      ssoUrlRegression.searchParams.get("scope"),
      "openid email",
      "SSO regression scope mismatch",
    );
    expectEqual(
      ssoUrlRegression.searchParams.get("client_id"),
      GOOGLE_CLIENT_ID,
      "SSO regression client ID mismatch",
    );
    expectEqual(
      ssoUrlRegression.searchParams.get("redirect_uri"),
      GOOGLE_REDIRECT_URI,
      "SSO regression redirect URI mismatch",
    );
    const ssoStateRegression = ssoUrlRegression.searchParams.get("state");
    const ssoNonceRegression = ssoUrlRegression.searchParams.get("nonce");
    assert(ssoStateRegression, "SSO regression missing state");
    assert(ssoNonceRegression, "SSO regression missing nonce");
    const ssoRegressionBrowserToken = cookieValue(
      ssoStartRegression.response.headers.getSetCookie(),
      "fintr_oauth_browser",
    );
    const ssoNowSeconds = Math.floor(Date.now() / 1000);
    currentIdToken = await makeIdToken(privateKey, {
      iss: gmailEndpoints.issuer,
      aud: GOOGLE_CLIENT_ID,
      sub: "sso-regression-user",
      email: "sso-regression@example.test",
      email_verified: true,
      exp: ssoNowSeconds + 3600,
      iat: ssoNowSeconds,
      nonce: ssoNonceRegression,
    });
    sensitiveValues.push(currentIdToken);
    nextRefreshToken = undefined;
    const ssoCallback = await call<{
      user: { id: string; email: string };
      token: string;
    }>(
      "GET",
      `/auth/google/callback?code=sso-code&state=${encodeURIComponent(
        ssoStateRegression,
      )}`,
      { cookie: `fintr_oauth_browser=${ssoRegressionBrowserToken}` },
    );
    expectEqual(ssoCallback.response.status, 200, "SSO callback status");
    expectEqual(ssoCallback.body.message, "Authenticated", "SSO message");
    expectEqual(
      ssoCallback.body.data.user.email,
      "sso-regression@example.test",
      "SSO user email mismatch",
    );
    const ssoSessionToken =
      ssoCallback.body.data.token;
    sensitiveValues.push(ssoSessionToken);
    const ssoMe = await call<{ user: { id: string; email: string } }>(
      "GET",
      "/auth/me",
      { session: ssoSessionToken },
    );
    expectEqual(ssoMe.response.status, 200, "SSO /auth/me status");
    expectEqual(
      ssoMe.body.data.user.email,
      "sso-regression@example.test",
      "SSO /auth/me email mismatch",
    );
    expectEqual(
      await countTable("gmail_credentials"),
      0,
      "SSO created a Gmail account",
    );

    stage = "OpenAPI";
    const docsResponse = await app.fetch(
      new Request("http://localhost/docs/openapi.json"),
      env,
      proxy.ctx,
    );
    const docsText = await docsResponse.text();
    expectEqual(docsResponse.status, 200, "Docs status mismatch");
    const document = JSON.parse(docsText) as OpenApiDocument;
    assert(
      document.tags?.some(
        (tag) =>
          tag.name === "gmail" &&
          tag.description ===
            "Gmail account connection and reconnection endpoints.",
      ),
      "Gmail docs tag missing",
    );
    const operations = [
      {
        id: "listGmailAccounts",
        path: "/gmail/accounts",
        method: "get",
        statuses: ["200", "401", "500"],
        secured: true,
      },
      {
        id: "startGmailAccountConnection",
        path: "/gmail/accounts/connect",
        method: "post",
        statuses: ["200", "401", "500"],
        secured: true,
      },
      {
        id: "completeGmailAccountOAuth",
        path: "/gmail/oauth/callback",
        method: "get",
        statuses: ["200", "201", "400", "404", "409", "500", "502"],
        secured: false,
      },
      {
        id: "getGmailAccount",
        path: "/gmail/accounts/{id}",
        method: "get",
        statuses: ["200", "401", "404", "500"],
        secured: true,
      },
      {
        id: "startGmailAccountReconnection",
        path: "/gmail/accounts/{id}/reconnect",
        method: "post",
        statuses: ["200", "401", "404", "500"],
        secured: true,
      },
      {
        id: "deleteGmailAccount",
        path: "/gmail/accounts/{id}",
        method: "delete",
        statuses: ["200", "401", "404", "500", "502"],
        secured: true,
      },
    ] as const;

    for (const item of operations) {
      const operation = document.paths?.[item.path]?.[item.method];
      assert(operation, `${item.id} operation missing`);
      expectEqual(operation.operationId, item.id, `${item.id} ID mismatch`);
      if (item.secured) {
        expectJsonEqual(
          operation.security,
          [{ cookieAuth: [] }],
          `${item.id} security mismatch`,
        );
      } else {
        expectEqual(operation.security, undefined, `${item.id} security leak`);
      }
      expectJsonEqual(
        Object.keys(operation.responses ?? {}).sort(),
        [...item.statuses].sort(),
        `${item.id} statuses mismatch`,
      );
      for (const status of item.statuses) {
        const schema =
          operation.responses?.[status]?.content?.["application/json"]?.schema;
        assert(schema, `${item.id} missing schema for ${status}`);
        for (const key of ["code", "message", "data"]) {
          assert(
            schema.required?.includes(key),
            `${item.id} ${status} missing envelope key ${key}`,
          );
        }
        if (status !== "200" && status !== "201") {
          const dataSchema = schema.properties?.data;
          assert(
            schemaIncludesType(dataSchema, "object"),
            `${item.id} ${status} error data excludes objects`,
          );
          assert(
            schemaIncludesType(dataSchema, "null"),
            `${item.id} ${status} error data excludes null`,
          );
          expectJsonEqual(
            dataSchema?.properties?.reason?.enum,
            [...GMAIL_ERROR_CODES],
            `${item.id} ${status} reason enum mismatch`,
          );
        }
      }
    }

    const expectAccountSchema = (schema: Schema | undefined, label: string) => {
      assert(schema, `${label} missing account schema`);
      expectJsonEqual(
        Object.keys(schema.properties ?? {}).sort(),
        ["createdAt", "gmailAddress", "id", "updatedAt"],
        `${label} account properties mismatch`,
      );
      for (const key of ["id", "gmailAddress", "createdAt", "updatedAt"]) {
        assert(schema.required?.includes(key), `${label} missing ${key}`);
      }
      expectEqual(schema.properties?.id?.format, "uuid", `${label} ID format`);
      expectEqual(
        schema.properties?.gmailAddress?.format,
        "email",
        `${label} address format`,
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
    };

    const listSchema =
      document.paths?.["/gmail/accounts"]?.get?.responses?.["200"]?.content?.[
        "application/json"
      ]?.schema;
    assert(
      listSchema?.properties?.data?.required?.includes("accounts"),
      "List docs missing accounts",
    );
    expectAccountSchema(
      listSchema?.properties?.data?.properties?.accounts?.items,
      "List docs",
    );
    const detailSchema =
      document.paths?.["/gmail/accounts/{id}"]?.get?.responses?.["200"]
        ?.content?.["application/json"]?.schema;
    assert(
      detailSchema?.properties?.data?.required?.includes("account"),
      "Detail docs missing account",
    );
    expectAccountSchema(
      detailSchema?.properties?.data?.properties?.account,
      "Detail docs",
    );
    const callbackSchema =
      document.paths?.["/gmail/oauth/callback"]?.get?.responses?.["200"]
        ?.content?.["application/json"]?.schema;
    assert(
      callbackSchema?.properties?.data?.required?.includes("account"),
      "Callback docs missing account",
    );
    expectAccountSchema(
      callbackSchema?.properties?.data?.properties?.account,
      "Callback docs",
    );
    const connectSchema =
      document.paths?.["/gmail/accounts/connect"]?.post?.responses?.["200"]
        ?.content?.["application/json"]?.schema;
    assert(
      connectSchema?.properties?.data?.required?.includes("authorizationUrl"),
      "Connect docs missing authorizationUrl",
    );
    const reconnectSchema =
      document.paths?.["/gmail/accounts/{id}/reconnect"]?.post?.responses?.[
        "200"
      ]?.content?.["application/json"]?.schema;
    assert(
      reconnectSchema?.properties?.data?.required?.includes(
        "authorizationUrl",
      ),
      "Reconnect docs missing authorizationUrl",
    );
    const deleteSchema =
      document.paths?.["/gmail/accounts/{id}"]?.delete?.responses?.["200"]
        ?.content?.["application/json"]?.schema;
    assert(
      schemaIncludesType(deleteSchema?.properties?.data, "null"),
      "Delete docs data is not null",
    );
    const callbackParameters = (
      document.paths?.["/gmail/oauth/callback"]?.get?.parameters ?? []
    ).map((parameter) => parameter.name);
    expectJsonEqual(
      callbackParameters.sort(),
      ["code", "state"],
      "Callback docs parameters mismatch",
    );
    for (const forbidden of [
      "accessToken",
      "refreshToken",
      "idToken",
      "browserToken",
      "codeVerifier",
      "googleSub",
      "refresh_token_enc",
      "app_password_enc",
    ]) {
      assert(
        !docsText.includes(forbidden),
        `OpenAPI leaked forbidden field ${forbidden}`,
      );
    }

    stage = "response safety";
    for (const body of gmailBodies) {
      for (const value of sensitiveValues) {
        assert(value.length > 0, "Empty sensitive value registered");
        assert(
          !body.text.includes(value),
          `Sensitive value leaked in ${body.pathname}`,
        );
      }
      for (const forbidden of [
        "refreshToken",
        "accessToken",
        "idToken",
        "browserToken",
        "codeVerifier",
        "googleSub",
        "refresh_token_enc",
      ]) {
        assert(
          !body.text.includes(forbidden),
          `Forbidden field ${forbidden} leaked in ${body.pathname}`,
        );
      }
    }
  } finally {
    await server?.stop(true);
    await proxy.dispose();
  }

  console.log("gmail accounts integration passed");
}

main().catch((error: unknown) => {
  console.error(
    `${stage}: ${error instanceof Error ? error.message : "UnknownError"}`,
  );
  process.exit(1);
});
