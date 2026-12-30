import { readFileSync } from "node:fs";
import type { Server } from "bun";
import { getPlatformProxy } from "wrangler";
import { createApp } from "../src/app";
import type { AppEnv } from "../src/types/app-env.types";
import {
  GOOGLE_ENDPOINTS,
  OAUTH_BROWSER_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  STAY_LOGGED_IN_TTL_MS,
} from "../src/constants/auth.constants";
import { base64UrlEncode, sha256Hex } from "../src/libs/auth.lib";
import { isoFromEpoch, nowIso } from "../src/libs/time.lib";
import { unusedImapClient } from "./imap-client.stub";

type JsonBody = {
  code?: number;
  message?: string;
  data?: {
    authorizationUrl?: string;
    user?: { id: string; email: string; timezone: string };
    issues?: {
      code: string;
      path: (string | number)[];
      message: string;
    }[];
    name?: string;
    status?: string;
  } | null;
  tags?: { name?: string }[];
  paths?: Record<string, unknown>;
  components?: { securitySchemes?: Record<string, unknown> };
};

type FlowRow = {
  state_hash: string;
  browser_hash: string;
  nonce: string;
  code_verifier: string;
  stay_logged_in: number;
  expires_at: string;
};

type SessionRow = {
  token_hash: string;
  user_id: string;
  stay_logged_in: number;
  expires_at: string;
};

type UserRow = {
  google_sub: string;
  email: string;
  timezone: string;
};

type AuthTable = "oauth_flow_states" | "sessions" | "users";

type ResponseSchema = {
  required?: string[];
  properties?: {
    data?: {
      required?: string[];
      properties?: {
        user?: { required?: string[] };
      };
    };
  };
};

type OperationDetail = {
  security?: unknown;
  parameters?: {
    in?: string;
    name?: string;
    required?: boolean;
    schema?: { type?: string; default?: boolean };
  }[];
  requestBody?: {
    required?: boolean;
    content?: Record<
      string,
      {
        schema?: {
          required?: string[];
          properties?: {
            timezone?: { minLength?: number; maxLength?: number };
          };
        };
      }
    >;
  };
  responses?: Record<
    string,
    {
      content?: Record<string, { schema?: ResponseSchema }>;
      headers?: Record<string, { schema?: { enum?: string[] } }>;
    }
  >;
};

type Operation = {
  get?: OperationDetail;
  post?: OperationDetail;
  patch?: OperationDetail;
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Assertion: ${message}`);
  }
}

function expectEqual(actual: number, expected: number, message: string): void {
  if (actual !== expected) {
    throw new Error(`Assertion: ${message}`);
  }
}

function assertJsonResponses(
  operation: OperationDetail | undefined,
  statuses: string[],
  label: string,
): void {
  assert(operation, `${label} operation missing`);
  for (const status of statuses) {
    assert(
      operation.responses?.[status]?.content?.["application/json"],
      `${label} missing JSON response ${status}`,
    );
  }
}

function assertCallbackRedirect(
  response: Response,
  location: string,
  label: string,
): void {
  assert(response.status === 303, `${label} status mismatch`);
  assert(
    response.headers.get("location") === location,
    `${label} location mismatch`,
  );
}

function cookieValue(cookies: string[], name: string): string {
  const cookie = cookies.find((value) => value.startsWith(`${name}=`));
  assert(cookie, `Missing ${name} cookie`);
  const value = cookie.slice(name.length + 1).split(";", 1)[0];
  assert(value.length > 0, `Empty ${name} cookie`);
  return value;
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
  const data = new TextEncoder().encode(signingInput);
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    data,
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

async function main(): Promise<void> {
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
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
      GOOGLE_REDIRECT_URI: "http://localhost/auth/google/callback",
    });
    await applyMigration(env.DB, "database/migrations/0000_initial_schema.sql");
    await applyMigration(env.DB, "database/migrations/0001_google_oauth.sql");
    await env.DB.prepare(
      "INSERT INTO oauth_flow_states (id, state_hash, browser_hash, nonce_hash, code_verifier, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(
        "legacy-flow",
        "legacy-state-hash",
        "legacy-browser-hash",
        "legacy-nonce-hash",
        "legacy-verifier",
        4102444800000,
        Date.now(),
      )
      .run();
    await applyMigration(
      env.DB,
      "database/migrations/0002_openid_client_nonce.sql",
    );
    const remainingLegacyFlows = await env.DB.prepare(
      "SELECT id FROM oauth_flow_states",
    ).all<{ id: string }>();
    assert(
      remainingLegacyFlows.results.length === 0,
      "Legacy OAuth flows were not invalidated",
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

    const legacyStayUserId = "legacy-stay-user";
    const legacyStayExpiry = "2027-01-01T00:00:00.000Z";
    const legacyStayCreatedAt = "2026-01-01T00:00:00.000Z";
    await env.DB.prepare(
      "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(
        legacyStayUserId,
        "legacy-stay-google-sub",
        "legacy-stay@example.test",
        legacyStayCreatedAt,
        legacyStayCreatedAt,
      )
      .run();
    await env.DB.prepare(
      "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    )
      .bind(
        "legacy-stay-session-hash",
        legacyStayUserId,
        legacyStayExpiry,
        legacyStayCreatedAt,
      )
      .run();
    await env.DB.prepare(
      "INSERT INTO oauth_flow_states (id, state_hash, browser_hash, nonce, code_verifier, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(
        "legacy-stay-flow",
        "legacy-stay-state-hash",
        "legacy-stay-browser-hash",
        "legacy-stay-nonce",
        "legacy-stay-verifier",
        legacyStayExpiry,
        legacyStayCreatedAt,
      )
      .run();

    await applyMigration(
      env.DB,
      "database/migrations/0020_workable_speedball.sql",
    );

    const legacyStaySession = await env.DB.prepare(
      "SELECT stay_logged_in, expires_at FROM sessions WHERE user_id = ?",
    )
      .bind(legacyStayUserId)
      .first<{ stay_logged_in: number; expires_at: string }>();
    const legacyStayFlow = await env.DB.prepare(
      "SELECT stay_logged_in, expires_at FROM oauth_flow_states WHERE id = ?",
    )
      .bind("legacy-stay-flow")
      .first<{ stay_logged_in: number; expires_at: string }>();
    assert(
      legacyStaySession?.stay_logged_in === 0 &&
        legacyStaySession.expires_at === legacyStayExpiry,
      "Legacy session did not default to standard lifetime",
    );
    assert(
      legacyStayFlow?.stay_logged_in === 0 &&
        legacyStayFlow.expires_at === legacyStayExpiry,
      "Legacy OAuth flow did not default to standard lifetime",
    );

    await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?")
      .bind(legacyStayUserId)
      .run();
    await env.DB.prepare("DELETE FROM oauth_flow_states WHERE id = ?")
      .bind("legacy-stay-flow")
      .run();
    await env.DB.prepare("DELETE FROM users WHERE id = ?")
      .bind(legacyStayUserId)
      .run();
    const remainingLegacyStayRows = await env.DB.prepare(
      "SELECT (SELECT COUNT(*) FROM sessions) AS sessions, (SELECT COUNT(*) FROM oauth_flow_states) AS flows, (SELECT COUNT(*) FROM users) AS users",
    ).first<{ sessions: number; flows: number; users: number }>();
    assert(
      remainingLegacyStayRows?.sessions === 0 &&
        remainingLegacyStayRows.flows === 0 &&
        remainingLegacyStayRows.users === 0,
      "Legacy stay fixture cleanup failed",
    );

    stage = "key-generation";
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
    let tokenRequestCount = 0;
    let lastTokenForm: URLSearchParams | undefined;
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
              { message: "Missing test token" },
              { status: 400 },
            );
          }
          if (lastTokenForm.get("code") === "status-201") {
            return Response.json(
              {
                access_token: "test-access-token",
                id_token: currentIdToken,
                token_type: "Bearer",
                expires_in: 3600,
              },
              { status: 201 },
            );
          }
          return Response.json({
            access_token: "test-access-token",
            id_token: currentIdToken,
            token_type: "Bearer",
            expires_in: 3600,
          });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    const mockOrigin = `http://127.0.0.1:${server.port}`;
    const app = createApp({
      imapClient: unusedImapClient,
      googleEndpoints: {
        ...GOOGLE_ENDPOINTS,
        tokenEndpoint: `${mockOrigin}/token`,
        jwksUri: `${mockOrigin}/jwks`,
      },
    });
    const sensitiveValues: string[] = ["test-access-token"];
    const authBodies: {
      pathname: string;
      text: string;
      location: string | null;
    }[] = [];
    const request = async (
      path: string,
      init?: RequestInit,
    ): Promise<Response> => {
      const pathname = path.split("?", 1)[0];
      stage = pathname;
      const response = await app.fetch(
        new Request(`http://localhost${path}`, init),
        env,
        proxy.ctx,
      );
      if (path.startsWith("/auth")) {
        assert(
          response.headers.get("cache-control") === "no-store",
          `Missing no-store header for ${pathname}`,
        );
        const text = await response.clone().text();
        authBodies.push({
          pathname,
          text,
          location: response.headers.get("location"),
        });
      }
      return response;
    };
    const count = async (table: AuthTable): Promise<number> => {
      const row = await env.DB.prepare(
        `SELECT COUNT(*) AS count FROM ${table}`,
      ).first<{ count: number }>();
      assert(row, `Missing count for ${table}`);
      return row.count;
    };

    let response = await request("/");
    assert(response.status === 200, "Root status mismatch");
    const rootBody = (await response.json()) as JsonBody;
    assert(rootBody.data?.name === "kasv2-backend", "Root name mismatch");
    assert(rootBody.data?.status === "ok", "Root status body mismatch");

    response = await request("/auth/me");
    assert(response.status === 401, "Missing session status mismatch");
    const unauthorizedBody = (await response.json()) as JsonBody;
    assert(unauthorizedBody.message === "Unauthorized", "Missing session body mismatch");

    response = await request("/auth/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ timezone: "America/New_York" }),
    });
    assert(response.status === 401, "Missing session PATCH status mismatch");
    const missingPatchBody = (await response.json()) as JsonBody;
    assert(missingPatchBody.message === "Unauthorized", "Missing session PATCH body mismatch");

    response = await request("/auth/me", {
      method: "PATCH",
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=invalid-session`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ timezone: "America/New_York" }),
    });
    assert(response.status === 401, "Invalid session PATCH status mismatch");
    const invalidPatchBody = (await response.json()) as JsonBody;
    assert(invalidPatchBody.message === "Unauthorized", "Invalid session PATCH body mismatch");

    const expectConfigError = async (
      key: "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET" | "GOOGLE_REDIRECT_URI",
      value: string,
    ): Promise<void> => {
      const previous = env[key];
      env[key] = value;
      const errorResponse = await request("/auth/google");
      assert(errorResponse.status === 500, `Rejected ${key} status mismatch`);
      const body = (await errorResponse.json()) as JsonBody;
      assert(body.message === "OAuth is not configured", `Rejected ${key} body mismatch`);
      assert(
        !errorResponse.headers
          .getSetCookie()
          .some((cookie) => cookie.startsWith(`${OAUTH_BROWSER_COOKIE_NAME}=`)),
        `Rejected ${key} set a browser cookie`,
      );
      assert((await count("oauth_flow_states")) === 0, `Rejected ${key} created a flow`);
      env[key] = previous;
    };
    await expectConfigError("GOOGLE_CLIENT_ID", "");
    await expectConfigError("GOOGLE_CLIENT_SECRET", "");
    await expectConfigError("GOOGLE_REDIRECT_URI", "");
    await expectConfigError(
      "GOOGLE_REDIRECT_URI",
      "http://localhost/auth/google/callback?tenant=one",
    );
    await expectConfigError(
      "GOOGLE_REDIRECT_URI",
      "http://localhost/auth/google/callback#fragment",
    );

    response = await request("/auth/google?stayLoggedIn=yes");
    assert(response.status === 400, "Invalid stayLoggedIn status mismatch");
    const invalidStartBody = (await response.json()) as JsonBody;
    assert(
      invalidStartBody.message === "Invalid request",
      "Invalid stayLoggedIn message mismatch",
    );
    assert(
      invalidStartBody.data?.issues?.length === 1 &&
        JSON.stringify(invalidStartBody.data.issues[0]?.path) ===
          JSON.stringify(["stayLoggedIn"]),
      "Invalid stayLoggedIn issues mismatch",
    );
    assert(
      (await count("oauth_flow_states")) === 0,
      "Invalid stayLoggedIn created a flow",
    );
    assert(
      !response.headers
        .getSetCookie()
        .some((cookie) =>
          cookie.startsWith(`${OAUTH_BROWSER_COOKIE_NAME}=`),
        ),
      "Invalid stayLoggedIn set a browser cookie",
    );

    response = await request("/auth/google");
    assert(response.status === 200, "Authorization start status mismatch");
    const startBody = (await response.json()) as JsonBody;
    const authorizationUrl = startBody.data?.authorizationUrl;
    assert(authorizationUrl, "Missing authorization URL");
    const authorization = new URL(authorizationUrl);
    assert(
      authorization.origin + authorization.pathname ===
        GOOGLE_ENDPOINTS.authorizationEndpoint,
      "Authorization endpoint mismatch",
    );
    assert(
      authorization.searchParams.get("client_id") === "test-client-id",
      "Authorization client ID mismatch",
    );
    assert(
      authorization.searchParams.get("redirect_uri") ===
        "http://localhost/auth/google/callback",
      "Authorization redirect URI mismatch",
    );
    assert(
      authorization.searchParams.get("response_type") === "code",
      "Authorization response type mismatch",
    );
    assert(
      authorization.searchParams.get("scope") === "openid email",
      "Authorization scope mismatch",
    );
    assert(
      authorization.searchParams.get("code_challenge_method") === "S256",
      "PKCE method mismatch",
    );
    const state = authorization.searchParams.get("state");
    const nonce = authorization.searchParams.get("nonce");
    const codeChallenge = authorization.searchParams.get("code_challenge");
    assert(state, "Missing OAuth state");
    assert(nonce, "Missing OAuth nonce");
    assert(codeChallenge, "Missing PKCE challenge");

    const startCookies = response.headers.getSetCookie();
    const browserToken = cookieValue(startCookies, OAUTH_BROWSER_COOKIE_NAME);
    sensitiveValues.push(browserToken);
    assert(
      startCookies.some(
        (cookie) =>
          cookie.startsWith(`${OAUTH_BROWSER_COOKIE_NAME}=`) &&
          cookie.includes("HttpOnly") &&
          cookie.includes("SameSite=Lax") &&
          cookie.includes("; Path=/auth/google;") &&
          cookie.includes("; Max-Age=600;"),
      ),
      "Browser cookie attributes mismatch",
    );

    const flowResult = await env.DB.prepare(
      "SELECT state_hash, browser_hash, nonce, code_verifier, stay_logged_in, expires_at FROM oauth_flow_states",
    ).all<FlowRow>();
    const flowRows = flowResult.results;
    assert(flowRows.length === 1, "Expected one OAuth flow row");
    const flow = flowRows[0];
    const expectedStateHash = await sha256Hex(state);
    const expectedBrowserHash = await sha256Hex(browserToken);
    assert(flow.state_hash === expectedStateHash, "State hash mismatch");
    assert(flow.browser_hash === expectedBrowserHash, "Browser hash mismatch");
    assert(flow.nonce === nonce, "Nonce mismatch");
    assert(
      flow.state_hash !== state && flow.browser_hash !== browserToken,
      "Raw state or browser token was stored",
    );
    assert(flow.code_verifier.length > 0, "Missing flow verifier");
    const expectedCodeChallenge = base64UrlEncode(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(flow.code_verifier),
        ),
      ),
    );
    assert(codeChallenge === expectedCodeChallenge, "PKCE challenge mismatch");
    assert(
      new Date(flow.expires_at).toISOString() === flow.expires_at,
      "Flow expiry is not canonical ISO",
    );
    assert(flow.expires_at > nowIso(), "Flow expiry is not in the future");
    assert(flow.stay_logged_in === 0, "Default OAuth flow requested a long session");
    sensitiveValues.push(flow.code_verifier);

    const callbackPath = `/auth/google/callback?code=test-code&state=${encodeURIComponent(state)}`;
    response = await request(callbackPath);
    assertCallbackRedirect(
      response,
      "/auth/callback?error=auth_failed",
      "Missing browser cookie",
    );
    assert((await count("oauth_flow_states")) === 1, "Missing browser consumed flow");
    assert((await count("sessions")) === 0, "Missing browser created a session");
    expectEqual(tokenRequestCount, 0, "Missing browser reached token endpoint");

    response = await request(callbackPath, {
      headers: { Cookie: `${OAUTH_BROWSER_COOKIE_NAME}=wrong-browser` },
    });
    assertCallbackRedirect(
      response,
      "/auth/callback?error=auth_failed",
      "Wrong browser cookie",
    );
    assert((await count("oauth_flow_states")) === 1, "Wrong browser consumed flow");
    assert((await count("sessions")) === 0, "Wrong browser created a session");
    expectEqual(tokenRequestCount, 0, "Wrong browser reached token endpoint");

    const nowSeconds = Math.floor(Date.now() / 1000);
    currentIdToken = await makeIdToken(privateKey, {
      iss: GOOGLE_ENDPOINTS.issuer,
      aud: "test-client-id",
      sub: "google-user-1",
      email: "user@example.test",
      email_verified: true,
      exp: nowSeconds + 3600,
      iat: nowSeconds,
      nonce,
    });
    sensitiveValues.push(currentIdToken);

    response = await request(callbackPath, {
      headers: { Cookie: `${OAUTH_BROWSER_COOKIE_NAME}=${browserToken}` },
    });
    assertCallbackRedirect(response, "/auth/callback", "Valid callback");
    const callbackBodyText = await response.text();
    assert(callbackBodyText === "", "Valid callback returned a response body");

    const callbackCookies = response.headers.getSetCookie();
    const sessionToken = cookieValue(callbackCookies, SESSION_COOKIE_NAME);
    sensitiveValues.push(sessionToken);
    assert(
      callbackCookies.some(
        (cookie) =>
          cookie.startsWith(`${SESSION_COOKIE_NAME}=`) &&
          cookie.includes("HttpOnly") &&
          cookie.includes("SameSite=Lax") &&
          cookie.includes("; Path=/;") &&
          cookie.includes("; Max-Age=3600;"),
      ),
      "Session cookie attributes mismatch",
    );
    assert(
      callbackCookies.some(
        (cookie) =>
          cookie.startsWith(`${OAUTH_BROWSER_COOKIE_NAME}=`) &&
          cookie.includes("; Max-Age=0;"),
      ),
      `Browser cookie was not expired: ${callbackCookies
        .map((cookie) => cookie.replace(/=([^;]*)/, "=<redacted>"))
        .join(" | ")}`,
    );
    response = await request("/auth/me", {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
    });
    assert(response.status === 200, "Callback session restoration status mismatch");
    const restoredBody = (await response.json()) as JsonBody;
    const user = restoredBody.data?.user;
    assert(user, "Missing restored callback user");
    assert(user.email === "user@example.test", "Callback email mismatch");
    assert(user.timezone === "Asia/Jakarta", "Callback timezone mismatch");

    expectEqual(tokenRequestCount, 1, "Valid callback token request count mismatch");
    assert(
      lastTokenForm?.get("grant_type") === "authorization_code",
      "Token grant type mismatch",
    );
    assert(lastTokenForm?.get("code") === "test-code", "Token code mismatch");
    assert(
      lastTokenForm?.get("client_id") === "test-client-id",
      "Token client ID mismatch",
    );
    assert(
      lastTokenForm?.get("client_secret") === "test-client-secret",
      "Token client secret mismatch",
    );
    assert(
      lastTokenForm?.get("redirect_uri") ===
        "http://localhost/auth/google/callback",
      "Token redirect URI mismatch",
    );
    assert(
      lastTokenForm?.get("code_verifier") === flow.code_verifier,
      "Token verifier mismatch",
    );
    assert((await count("oauth_flow_states")) === 0, "Flow was not consumed");
    assert((await count("sessions")) === 1, "Session was not created");
    assert((await count("users")) === 1, "User was not created");

    const sessionRow = await env.DB.prepare(
      "SELECT token_hash, user_id, stay_logged_in, expires_at FROM sessions",
    ).first<SessionRow>();
    assert(sessionRow, "Missing session row");
    assert(
      sessionRow.token_hash === (await sha256Hex(sessionToken)),
      "Session hash mismatch",
    );
    assert(sessionRow.token_hash !== sessionToken, "Raw session token was stored");
    assert(sessionRow.user_id === user.id, "Session user mismatch");
    assert(
      new Date(sessionRow.expires_at).toISOString() === sessionRow.expires_at,
      "Session expiry is not canonical ISO",
    );
    assert(
      sessionRow.expires_at > nowIso(),
      "Session expiry is not in the future",
    );
    assert(sessionRow.stay_logged_in === 0, "Default session requested a long lifetime");

    const userRow = await env.DB.prepare(
      "SELECT google_sub, email, timezone FROM users WHERE id = ?",
    )
      .bind(user.id)
      .first<UserRow>();
    assert(userRow, "Missing user row");
    assert(userRow.google_sub === "google-user-1", "User subject mismatch");
    assert(userRow.email === "user@example.test", "User email mismatch");
    assert(userRow.timezone === "Asia/Jakarta", "User timezone mismatch");

    const patchTimezone = (
      body: string | undefined,
      token: string = sessionToken,
    ): Promise<Response> =>
      request("/auth/me", {
        method: "PATCH",
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${token}`,
          "Content-Type": "application/json",
        },
        body,
      });

    const expectTimezoneUpdate = async (
      input: string,
      expected: string,
    ): Promise<void> => {
      const updateResponse = await patchTimezone(
        JSON.stringify({ timezone: input }),
      );
      assert(updateResponse.status === 200, `${input} update status mismatch`);
      const updateBody = (await updateResponse.json()) as JsonBody;
      assert(updateBody.message === "Timezone updated", `${input} update message mismatch`);
      assert(updateBody.data?.user?.timezone === expected, `${input} update timezone mismatch`);

      const meResponse = await request("/auth/me", {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      });
      assert(meResponse.status === 200, `${input} persisted GET status mismatch`);
      const persistedBody = (await meResponse.json()) as JsonBody;
      assert(persistedBody.data?.user?.timezone === expected, `${input} persisted timezone mismatch`);
    };

    const expectTimezoneIssue = async (
      body: string | undefined,
      expectedCode: string,
      label: string,
    ): Promise<void> => {
      const issueResponse = await patchTimezone(body);
      assert(issueResponse.status === 400, `${label} status mismatch`);
      const issueBody = (await issueResponse.json()) as JsonBody;
      assert(issueBody.message === "Invalid request", `${label} message mismatch`);
      const issues = issueBody.data?.issues;
      assert(issues && issues.length === 1, `${label} issue count mismatch`);
      const issue = issues[0];
      assert(issue.code === expectedCode, `${label} issue code mismatch`);
      assert(
        JSON.stringify(issue.path) === JSON.stringify(["timezone"]),
        `${label} issue path mismatch`,
      );
    };

    const secondUserId = "timezone-second-user";
    const secondToken = "timezone-second-token";
    const secondNow = nowIso();
    sensitiveValues.push(secondToken);
    await env.DB.prepare(
      "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(
        secondUserId,
        "timezone-second-google-sub",
        "timezone-second@example.test",
        secondNow,
        secondNow,
      )
      .run();
    await env.DB.prepare(
      "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    )
      .bind(
        await sha256Hex(secondToken),
        secondUserId,
        isoFromEpoch(Date.now() + 3_600_000),
        secondNow,
      )
      .run();

    const secondMeBefore = await request("/auth/me", {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${secondToken}` },
    });
    assert(secondMeBefore.status === 200, "Second user initial GET status mismatch");
    const secondBeforeBody = (await secondMeBefore.json()) as JsonBody;
    assert(secondBeforeBody.data?.user?.timezone === "Asia/Jakarta", "Second user default timezone mismatch");

    await expectTimezoneUpdate("america/new_york", "America/New_York");
    await expectTimezoneUpdate("US/Eastern", "US/Eastern");
    await expectTimezoneUpdate("us/eastern", "US/Eastern");

    const secondMeAfter = await request("/auth/me", {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${secondToken}` },
    });
    assert(secondMeAfter.status === 200, "Second user final GET status mismatch");
    const secondAfterBody = (await secondMeAfter.json()) as JsonBody;
    assert(secondAfterBody.data?.user?.timezone === "Asia/Jakarta", "Second user timezone changed with first user");

    await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?")
      .bind(secondUserId)
      .run();
    await env.DB.prepare("DELETE FROM users WHERE id = ?")
      .bind(secondUserId)
      .run();

    for (const [label, body] of [
      ["malformed JSON", "{"],
      ["missing body", undefined],
      ["zero-byte body", ""],
      ["null body", "null"],
      ["scalar body", "1"],
      ["array body", "[]"],
      ["empty object", "{}"],
    ] as const) {
      await expectTimezoneIssue(body, "invalid_type", label);
    }
    for (const value of ["", "   "]) {
      await expectTimezoneIssue(
        JSON.stringify({ timezone: value }),
        "too_small",
        "empty or whitespace timezone",
      );
    }
    await expectTimezoneIssue(
      JSON.stringify({ timezone: "x".repeat(101) }),
      "too_big",
      "101-character timezone",
    );
    for (const value of [
      "Mars/Olympus",
      "+07:00",
      "2021-08-19T17:30Z",
      "2021-08-19T17:30[UTC]",
    ]) {
      await expectTimezoneIssue(
        JSON.stringify({ timezone: value }),
        "custom",
        value,
      );
    }

    response = await request(callbackPath, {
      headers: { Cookie: `${OAUTH_BROWSER_COOKIE_NAME}=${browserToken}` },
    });
    assertCallbackRedirect(
      response,
      "/auth/callback?error=auth_failed",
      "Replay",
    );
    assert((await count("sessions")) === 1, "Replay created a session");
    expectEqual(tokenRequestCount, 1, "Replay reached token endpoint");

    response = await request(
      "/auth/google/callback?code=test-code&state=unknown",
      { headers: { Cookie: `${OAUTH_BROWSER_COOKIE_NAME}=${browserToken}` } },
    );
    assertCallbackRedirect(
      response,
      "/auth/callback?error=auth_failed",
      "Unknown state",
    );
    assert((await count("sessions")) === 1, "Unknown state created a session");
    expectEqual(tokenRequestCount, 1, "Unknown state reached token endpoint");

    response = await request("/auth/google");
    const secondStartBody = (await response.json()) as JsonBody;
    const secondAuthorizationUrl = secondStartBody.data?.authorizationUrl;
    assert(secondAuthorizationUrl, "Missing second authorization URL");
    const secondAuthorization = new URL(secondAuthorizationUrl);
    const secondState = secondAuthorization.searchParams.get("state");
    assert(secondState, "Missing second OAuth state");
    const secondBrowserToken = cookieValue(
      response.headers.getSetCookie(),
      OAUTH_BROWSER_COOKIE_NAME,
    );
    sensitiveValues.push(secondBrowserToken);
    const secondFlow = await env.DB.prepare(
      "SELECT state_hash, browser_hash, nonce, code_verifier, stay_logged_in, expires_at FROM oauth_flow_states WHERE state_hash = ?",
    )
      .bind(await sha256Hex(secondState))
      .first<FlowRow>();
    assert(secondFlow, "Missing second flow row");
    assert(
      new Date(secondFlow.expires_at).toISOString() === secondFlow.expires_at,
      "Second flow expiry is not canonical ISO",
    );
    assert(secondFlow.browser_hash === (await sha256Hex(secondBrowserToken)),
      "Second browser hash mismatch",
    );
    sensitiveValues.push(secondFlow.code_verifier);
    currentIdToken = await makeIdToken(privateKey, {
      iss: GOOGLE_ENDPOINTS.issuer,
      aud: "test-client-id",
      sub: "google-user-1",
      email: "user@example.test",
      email_verified: true,
      exp: nowSeconds + 3600,
      iat: nowSeconds,
      nonce: "wrong-nonce",
    });
    sensitiveValues.push(currentIdToken);

    response = await request(
      `/auth/google/callback?code=test-code&state=${encodeURIComponent(secondState)}`,
      { headers: { Cookie: `${OAUTH_BROWSER_COOKIE_NAME}=${secondBrowserToken}` } },
    );
    assertCallbackRedirect(
      response,
      "/auth/callback?error=auth_failed",
      "Wrong nonce",
    );
    assert((await count("sessions")) === 1, "Wrong nonce created a session");
    assert((await count("users")) === 1, "Wrong nonce created a user");
    expectEqual(tokenRequestCount, 2, "Wrong nonce token request count mismatch");
    assert((await count("oauth_flow_states")) === 0, "Wrong nonce left a flow row");

    response = await request("/auth/google");
    const badSignatureStartBody = (await response.json()) as JsonBody;
    const badSignatureAuthorizationUrl = badSignatureStartBody.data?.authorizationUrl;
    assert(badSignatureAuthorizationUrl, "Missing bad-signature authorization URL");
    const badSignatureAuthorization = new URL(badSignatureAuthorizationUrl);
    const badSignatureState = badSignatureAuthorization.searchParams.get("state");
    const badSignatureNonce = badSignatureAuthorization.searchParams.get("nonce");
    assert(badSignatureState, "Missing bad-signature OAuth state");
    assert(badSignatureNonce, "Missing bad-signature OAuth nonce");
    const badSignatureBrowserToken = cookieValue(
      response.headers.getSetCookie(),
      OAUTH_BROWSER_COOKIE_NAME,
    );
    sensitiveValues.push(badSignatureBrowserToken);
    const badSignatureFlow = await env.DB.prepare(
      "SELECT code_verifier FROM oauth_flow_states WHERE state_hash = ?",
    )
      .bind(await sha256Hex(badSignatureState))
      .first<{ code_verifier: string }>();
    assert(badSignatureFlow, "Missing bad-signature flow row");
    sensitiveValues.push(badSignatureFlow.code_verifier);
    currentIdToken = await makeIdToken(privateKey, {
      iss: GOOGLE_ENDPOINTS.issuer,
      aud: "test-client-id",
      sub: "google-user-1",
      email: "user@example.test",
      email_verified: true,
      exp: nowSeconds + 3600,
      iat: nowSeconds,
      nonce: badSignatureNonce,
    });
    const signatureStart = currentIdToken.lastIndexOf(".") + 1;
    const signatureReplacement =
      currentIdToken[signatureStart] === "A" ? "B" : "A";
    currentIdToken = `${currentIdToken.slice(0, signatureStart)}${signatureReplacement}${currentIdToken.slice(signatureStart + 1)}`;
    sensitiveValues.push(currentIdToken);

    response = await request(
      `/auth/google/callback?code=test-code&state=${encodeURIComponent(badSignatureState)}`,
      {
        headers: {
          Cookie: `${OAUTH_BROWSER_COOKIE_NAME}=${badSignatureBrowserToken}`,
        },
      },
    );
    assertCallbackRedirect(
      response,
      "/auth/callback?error=auth_failed",
      "Bad signature",
    );
    assert((await count("sessions")) === 1, "Bad signature created a session");
    assert((await count("users")) === 1, "Bad signature created a user");
    expectEqual(tokenRequestCount, 3, "Bad signature token request count mismatch");
    assert((await count("oauth_flow_states")) === 0, "Bad signature left a flow row");

    response = await request("/auth/google/callback?code=test-code", {
      headers: { Cookie: `${OAUTH_BROWSER_COOKIE_NAME}=${secondBrowserToken}` },
    });
    assertCallbackRedirect(
      response,
      "/auth/callback?error=auth_failed",
      "Missing state",
    );
    assert(
      response.headers.getSetCookie().some(
        (cookie) =>
          cookie.startsWith(`${OAUTH_BROWSER_COOKIE_NAME}=`) &&
          cookie.includes("; Max-Age=0;"),
      ),
      "Error callback did not expire browser cookie",
    );

    response = await request("/auth/google");
    const statusStartBody = (await response.json()) as JsonBody;
    const statusAuthorizationUrl = statusStartBody.data?.authorizationUrl;
    assert(statusAuthorizationUrl, "Missing status authorization URL");
    const statusAuthorization = new URL(statusAuthorizationUrl);
    const statusState = statusAuthorization.searchParams.get("state");
    const statusNonce = statusAuthorization.searchParams.get("nonce");
    assert(statusState, "Missing status OAuth state");
    assert(statusNonce, "Missing status OAuth nonce");
    const statusBrowserToken = cookieValue(
      response.headers.getSetCookie(),
      OAUTH_BROWSER_COOKIE_NAME,
    );
    sensitiveValues.push(statusBrowserToken);
    const statusFlow = await env.DB.prepare(
      "SELECT state_hash, browser_hash, nonce, code_verifier, stay_logged_in, expires_at FROM oauth_flow_states WHERE state_hash = ?",
    )
      .bind(await sha256Hex(statusState))
      .first<FlowRow>();
    assert(statusFlow, "Missing status flow row");
    assert(
      new Date(statusFlow.expires_at).toISOString() === statusFlow.expires_at,
      "Status flow expiry is not canonical ISO",
    );
    sensitiveValues.push(statusFlow.code_verifier);
    currentIdToken = await makeIdToken(privateKey, {
      iss: GOOGLE_ENDPOINTS.issuer,
      aud: "test-client-id",
      sub: "google-user-1",
      email: "user@example.test",
      email_verified: true,
      exp: nowSeconds + 3600,
      iat: nowSeconds,
      nonce: statusNonce,
    });
    sensitiveValues.push(currentIdToken);

    response = await request(
      `/auth/google/callback?code=status-201&state=${encodeURIComponent(statusState)}`,
      { headers: { Cookie: `${OAUTH_BROWSER_COOKIE_NAME}=${statusBrowserToken}` } },
    );
    assertCallbackRedirect(
      response,
      "/auth/callback?error=auth_failed",
      "Non-200 token",
    );
    assert((await count("sessions")) === 1, "Non-200 token created a session");
    assert((await count("users")) === 1, "Non-200 token created a user");
    expectEqual(tokenRequestCount, 4, "Non-200 token request count mismatch");
    assert((await count("oauth_flow_states")) === 0, "Non-200 token left a flow row");

    await env.DB.prepare("UPDATE sessions SET expires_at = ?")
      .bind(isoFromEpoch(0))
      .run();
    response = await request("/auth/me", {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
    });
    assert(response.status === 401, "Expired session status mismatch");
    await env.DB.prepare("UPDATE sessions SET expires_at = ?")
      .bind(isoFromEpoch(4102444800000))
      .run();

    response = await request("/auth/logout", {
      method: "POST",
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
    });
    assert(response.status === 200, "Logout status mismatch");
    const logoutBody = (await response.json()) as JsonBody;
    assert(logoutBody.message === "Logged out", "Logout body mismatch");
    assert(
      response.headers
        .getSetCookie()
        .some(
          (cookie) =>
            cookie.startsWith(`${SESSION_COOKIE_NAME}=`) &&
            cookie.includes("; Max-Age=0;"),
        ),
      "Logout cookie was not expired",
    );
    assert((await count("sessions")) === 0, "Logout did not revoke session");

    response = await request("/auth/me", {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
    });
    assert(response.status === 401, "Revoked session status mismatch");

    response = await request("/auth/logout", { method: "POST" });
    assert(response.status === 401, "Missing session logout status mismatch");
    const missingLogoutBody = (await response.json()) as JsonBody;
    assert(
      missingLogoutBody.message === "Unauthorized",
      "Missing session logout body mismatch",
    );
    assert((await count("sessions")) === 0, "Missing logout created a session");

    response = await request("/auth/logout", {
      method: "POST",
      headers: { Cookie: `${SESSION_COOKIE_NAME}=invalid-session` },
    });
    assert(response.status === 401, "Invalid session logout status mismatch");
    const invalidLogoutBody = (await response.json()) as JsonBody;
    assert(
      invalidLogoutBody.message === "Unauthorized",
      "Invalid session logout body mismatch",
    );

    response = await request("/auth/google?stayLoggedIn=false");
    assert(response.status === 200, "Re-authentication start status mismatch");
    const reauthStartBody = (await response.json()) as JsonBody;
    const reauthAuthorizationUrl = reauthStartBody.data?.authorizationUrl;
    assert(reauthAuthorizationUrl, "Missing re-authentication authorization URL");
    const reauthAuthorization = new URL(reauthAuthorizationUrl);
    const reauthState = reauthAuthorization.searchParams.get("state");
    const reauthNonce = reauthAuthorization.searchParams.get("nonce");
    assert(reauthState, "Missing re-authentication state");
    assert(reauthNonce, "Missing re-authentication nonce");
    const reauthBrowserToken = cookieValue(
      response.headers.getSetCookie(),
      OAUTH_BROWSER_COOKIE_NAME,
    );
    sensitiveValues.push(reauthBrowserToken);
    const reauthFlow = await env.DB.prepare(
      "SELECT code_verifier, stay_logged_in FROM oauth_flow_states",
    ).first<{ code_verifier: string; stay_logged_in: number }>();
    assert(reauthFlow, "Missing re-authentication flow");
    assert(reauthFlow.stay_logged_in === 0, "Explicit false requested a long flow");
    sensitiveValues.push(reauthFlow.code_verifier);

    const reauthNowSeconds = Math.floor(Date.now() / 1000);
    currentIdToken = await makeIdToken(privateKey, {
      iss: GOOGLE_ENDPOINTS.issuer,
      aud: "test-client-id",
      sub: "google-user-1",
      email: "reauth@example.test",
      email_verified: true,
      exp: reauthNowSeconds + 3600,
      iat: reauthNowSeconds,
      nonce: reauthNonce,
    });
    sensitiveValues.push(currentIdToken);
    response = await request(
      `/auth/google/callback?code=reauth-code&state=${encodeURIComponent(reauthState)}`,
      {
        headers: {
          Cookie: `${OAUTH_BROWSER_COOKIE_NAME}=${reauthBrowserToken}`,
        },
      },
    );
    assertCallbackRedirect(
      response,
      "/auth/callback",
      "Re-authentication callback",
    );
    const reauthSessionToken = cookieValue(
      response.headers.getSetCookie(),
      SESSION_COOKIE_NAME,
    );
    sensitiveValues.push(reauthSessionToken);
    expectEqual(await count("users"), 1, "Re-authentication user count mismatch");
    expectEqual(await count("sessions"), 1, "Re-authentication session count mismatch");
    expectEqual(await count("oauth_flow_states"), 0, "Re-authentication left an OAuth flow");
    const reauthSessionRow = await env.DB.prepare(
      "SELECT stay_logged_in FROM sessions WHERE token_hash = ?",
    )
      .bind(await sha256Hex(reauthSessionToken))
      .first<{ stay_logged_in: number }>();
    assert(
      reauthSessionRow?.stay_logged_in === 0,
      "Explicit false requested a long session",
    );

    response = await request("/auth/me", {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${reauthSessionToken}` },
    });
    assert(response.status === 200, "Re-authentication restoration status mismatch");
    const reauthBody = (await response.json()) as JsonBody;
    const reauthUser = reauthBody.data?.user;
    assert(reauthUser, "Missing re-authentication user");
    assert(reauthUser.id === user.id, "Re-authentication created a different user");
    assert(reauthUser.email === "reauth@example.test", "Re-authentication email update mismatch");
    assert(reauthUser.timezone === "US/Eastern", "Re-authentication reset the custom timezone");

    response = await request("/auth/google");
    assert(response.status === 200, "Known callback error start status mismatch");
    const knownErrorStartBody = (await response.json()) as JsonBody;
    const knownErrorAuthorizationUrl = knownErrorStartBody.data?.authorizationUrl;
    assert(knownErrorAuthorizationUrl, "Missing known-error authorization URL");
    const knownErrorState = new URL(knownErrorAuthorizationUrl).searchParams.get("state");
    assert(knownErrorState, "Missing known-error OAuth state");
    const knownErrorBrowserToken = cookieValue(
      response.headers.getSetCookie(),
      OAUTH_BROWSER_COOKIE_NAME,
    );
    sensitiveValues.push(knownErrorBrowserToken);
    const previousClientId = env.GOOGLE_CLIENT_ID;
    env.GOOGLE_CLIENT_ID = "";
    try {
      response = await request(
        `/auth/google/callback?code=config-error&state=${encodeURIComponent(knownErrorState)}`,
        {
          headers: {
            Cookie: `${OAUTH_BROWSER_COOKIE_NAME}=${knownErrorBrowserToken}`,
          },
        },
      );
      assert(response.status === 500, "Known callback error status mismatch");
      assert(
        response.headers.get("location") === null,
        "Known callback error returned a redirect",
      );
      const knownErrorBody = (await response.json()) as JsonBody;
      assert(
        knownErrorBody.message === "OAuth is not configured",
        "Known callback error message mismatch",
      );
      assert(knownErrorBody.data === null, "Known callback error data mismatch");
      assert(
        response.headers.getSetCookie().some(
          (cookie) =>
            cookie.startsWith(`${OAUTH_BROWSER_COOKIE_NAME}=`) &&
            cookie.includes("; Max-Age=0;"),
        ),
        "Known callback error did not expire browser cookie",
      );
    } finally {
      env.GOOGLE_CLIENT_ID = previousClientId;
    }
    expectEqual(await count("sessions"), 1, "Known callback error created a session");
    expectEqual(await count("oauth_flow_states"), 0, "Known callback error left a flow");

    response = await request("/auth/google?stayLoggedIn=true");
    assert(response.status === 200, "Stay-logged-in start status mismatch");
    const stayStartBody = (await response.json()) as JsonBody;
    const stayAuthorizationUrl = stayStartBody.data?.authorizationUrl;
    assert(stayAuthorizationUrl, "Missing stay-logged-in authorization URL");
    const stayAuthorization = new URL(stayAuthorizationUrl);
    const stayState = stayAuthorization.searchParams.get("state");
    const stayNonce = stayAuthorization.searchParams.get("nonce");
    assert(stayState, "Missing stay-logged-in state");
    assert(stayNonce, "Missing stay-logged-in nonce");
    assert(
      !stayAuthorization.searchParams.has("stayLoggedIn"),
      "Stay-logged-in choice leaked into Google authorization URL",
    );
    const stayBrowserToken = cookieValue(
      response.headers.getSetCookie(),
      OAUTH_BROWSER_COOKIE_NAME,
    );
    sensitiveValues.push(stayBrowserToken);
    const stayFlow = await env.DB.prepare(
      "SELECT code_verifier, stay_logged_in FROM oauth_flow_states WHERE state_hash = ?",
    )
      .bind(await sha256Hex(stayState))
      .first<{ code_verifier: string; stay_logged_in: number }>();
    assert(stayFlow, "Missing stay-logged-in flow");
    assert(stayFlow.stay_logged_in === 1, "Stay-logged-in flow flag mismatch");
    sensitiveValues.push(stayFlow.code_verifier);

    const stayNowSeconds = Math.floor(Date.now() / 1000);
    currentIdToken = await makeIdToken(privateKey, {
      iss: GOOGLE_ENDPOINTS.issuer,
      aud: "test-client-id",
      sub: "google-user-1",
      email: "reauth@example.test",
      email_verified: true,
      exp: stayNowSeconds + 3600,
      iat: stayNowSeconds,
      nonce: stayNonce,
    });
    sensitiveValues.push(currentIdToken);

    const stayCallbackStartedAt = Date.now();
    response = await request(
      `/auth/google/callback?code=stay-logged-in-code&state=${encodeURIComponent(stayState)}`,
      {
        headers: {
          Cookie: `${OAUTH_BROWSER_COOKIE_NAME}=${stayBrowserToken}`,
        },
      },
    );
    const stayCallbackFinishedAt = Date.now();
    assertCallbackRedirect(response, "/auth/callback", "Stay-logged-in callback");
    const stayCallbackCookies = response.headers.getSetCookie();
    const staySessionToken = cookieValue(
      stayCallbackCookies,
      SESSION_COOKIE_NAME,
    );
    sensitiveValues.push(staySessionToken);
    assert(
      stayCallbackCookies.some(
        (cookie) =>
          cookie.startsWith(`${SESSION_COOKIE_NAME}=`) &&
          cookie.includes("HttpOnly") &&
          cookie.includes("SameSite=Lax") &&
          cookie.includes("; Path=/;") &&
          cookie.includes("; Max-Age=2592000;"),
      ),
      "Stay-logged-in cookie attributes mismatch",
    );
    assert(
      stayCallbackCookies.some(
        (cookie) =>
          cookie.startsWith(`${OAUTH_BROWSER_COOKIE_NAME}=`) &&
          cookie.includes("; Max-Age=0;"),
      ),
      "Stay-logged-in callback did not expire browser cookie",
    );

    const staySessionRow = await env.DB.prepare(
      "SELECT stay_logged_in, expires_at FROM sessions WHERE token_hash = ?",
    )
      .bind(await sha256Hex(staySessionToken))
      .first<{ stay_logged_in: number; expires_at: string }>();
    assert(staySessionRow, "Missing stay-logged-in session row");
    assert(
      staySessionRow.stay_logged_in === 1,
      "Stay-logged-in session flag mismatch",
    );
    const stayExpiryEpoch = Date.parse(staySessionRow.expires_at);
    assert(
      Number.isFinite(stayExpiryEpoch) &&
        stayExpiryEpoch >= stayCallbackStartedAt + STAY_LOGGED_IN_TTL_MS &&
        stayExpiryEpoch <= stayCallbackFinishedAt + STAY_LOGGED_IN_TTL_MS,
      "Stay-logged-in session expiry mismatch",
    );

    response = await request("/auth/logout", {
      method: "POST",
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${staySessionToken}` },
    });
    assert(response.status === 200, "Stay-logged-in logout status mismatch");
    assert(
      response.headers.getSetCookie().some(
        (cookie) =>
          cookie.startsWith(`${SESSION_COOKIE_NAME}=`) &&
          cookie.includes("; Max-Age=0;"),
      ),
      "Stay-logged-in logout did not expire cookie",
    );
    expectEqual(await count("sessions"), 1, "Stay-logged-in logout removed standard session");
    expectEqual(await count("oauth_flow_states"), 0, "Stay-logged-in left an OAuth flow");
    response = await request("/auth/me", {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${reauthSessionToken}` },
    });
    assert(response.status === 200, "Stay-logged-in logout revoked standard session");

    response = await request("/docs/openapi.json");
    assert(response.status === 200, "OpenAPI status mismatch");
    const document = (await response.json()) as JsonBody;
    assert(
      document.tags?.some((tag) => tag.name === "auth"),
      "Missing auth documentation tag",
    );
    for (const path of [
      "/auth/google",
      "/auth/google/callback",
      "/auth/me",
      "/auth/logout",
    ]) {
      assert(document.paths && path in document.paths, `Missing auth docs for ${path}`);
    }

    const startOperation = (document.paths?.["/auth/google"] as Operation | undefined)?.get;
    const callbackOperation = (
      document.paths?.["/auth/google/callback"] as Operation | undefined
    )?.get;
    const meOperation = (document.paths?.["/auth/me"] as Operation | undefined)?.get;
    const mePatchOperation = (document.paths?.["/auth/me"] as Operation | undefined)?.patch;
    const logoutOperation = (
      document.paths?.["/auth/logout"] as Operation | undefined
    )?.post;
    assertJsonResponses(startOperation, ["200", "400", "500"], "Start docs");
    const stayLoggedInParameter = startOperation?.parameters?.find(
      (parameter) => parameter.name === "stayLoggedIn",
    );
    assert(
      stayLoggedInParameter?.in === "query" &&
        stayLoggedInParameter.required === false &&
        stayLoggedInParameter.schema?.type === "boolean" &&
        stayLoggedInParameter.schema.default === false,
      "Start docs stayLoggedIn parameter mismatch",
    );
    assertJsonResponses(callbackOperation, ["500"], "Callback docs");
    const callbackRedirect = callbackOperation?.responses?.["303"];
    assert(callbackRedirect, "Callback docs missing 303 response");
    assert(
      JSON.stringify(callbackRedirect.headers?.Location?.schema?.enum) ===
        JSON.stringify(["/auth/callback", "/auth/callback?error=auth_failed"]),
      "Callback docs Location mismatch",
    );
    for (const status of ["200", "400", "502"]) {
      assert(
        callbackOperation?.responses?.[status] === undefined,
        `Callback docs retained old ${status} response`,
      );
    }
    assertJsonResponses(meOperation, ["200", "401", "500"], "Me docs");
    assertJsonResponses(mePatchOperation, ["200", "400", "401", "500"], "Me PATCH docs");
    assertJsonResponses(logoutOperation, ["200", "401", "500"], "Logout docs");
    assert(startOperation?.security === undefined, "Start docs require authentication");
    assert(
      callbackOperation?.security === undefined,
      "Callback docs require authentication",
    );
    assert(
      JSON.stringify(meOperation?.security) === JSON.stringify([{ cookieAuth: [] }]),
      "Me docs security mismatch",
    );
    assert(
      JSON.stringify(mePatchOperation?.security) === JSON.stringify([{ cookieAuth: [] }]),
      "Me PATCH docs security mismatch",
    );
    assert(
      JSON.stringify(logoutOperation?.security) === JSON.stringify([{ cookieAuth: [] }]),
      "Logout docs security mismatch",
    );

    const startSchema = startOperation?.responses?.["200"]?.content?.[
      "application/json"
    ]?.schema;
    assert(startSchema?.required?.includes("code"), "Start schema missing code");
    assert(startSchema?.required?.includes("message"), "Start schema missing message");
    assert(startSchema?.required?.includes("data"), "Start schema missing data");
    assert(
      startSchema?.properties?.data?.required?.includes("authorizationUrl"),
      "Start schema missing authorizationUrl",
    );
    const meSchema = meOperation?.responses?.["200"]?.content?.[
      "application/json"
    ]?.schema;
    assert(meSchema?.required?.includes("code"), "Me schema missing code");
    assert(meSchema?.required?.includes("message"), "Me schema missing message");
    assert(meSchema?.required?.includes("data"), "Me schema missing data");
    assert(
      meSchema?.properties?.data?.properties?.user?.required?.includes("timezone"),
      "Me schema missing user timezone",
    );
    const patchRequestSchema = mePatchOperation?.requestBody?.content?.[
      "application/json"
    ]?.schema;
    assert(mePatchOperation?.requestBody?.required === true, "Me PATCH body is not required");
    assert(patchRequestSchema?.required?.includes("timezone"), "Me PATCH schema missing timezone");
    assert(patchRequestSchema?.properties?.timezone?.minLength === 1, "Me PATCH timezone minLength mismatch");
    assert(patchRequestSchema?.properties?.timezone?.maxLength === 100, "Me PATCH timezone maxLength mismatch");

    const cookieAuth = document.components?.securitySchemes?.cookieAuth as
      | { type?: string; in?: string; name?: string }
      | undefined;
    assert(cookieAuth, "Missing cookie security scheme");
    assert(cookieAuth.type === "apiKey", "Cookie scheme type mismatch");
    assert(cookieAuth.in === "cookie", "Cookie scheme location mismatch");
    assert(cookieAuth.name === SESSION_COOKIE_NAME, "Cookie scheme name mismatch");
    for (const { pathname, text, location } of authBodies) {
      for (const value of sensitiveValues) {
        assert(value.length > 0, "Empty sensitive value registered");
        assert(!text.includes(value), `Sensitive value leaked in ${pathname}`);
        assert(
          !location || !location.includes(value),
          `Sensitive value leaked in ${pathname} Location`,
        );
      }
    }
  } finally {
    await server?.stop(true);
    await proxy.dispose();
  }

  console.log("auth integration passed");
}

main().catch((error: unknown) => {
  if (stage === "migrations" && error instanceof Error) {
    console.error(error.message);
  } else if (error instanceof Error && error.message.startsWith("Assertion:")) {
    console.error(`${stage}: ${error.message}`);
  } else {
    console.error(
      `${stage}: ${error instanceof Error ? error.name : "UnknownError"}`,
    );
  }
  process.exit(1);
});
