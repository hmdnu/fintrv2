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
import type { GoogleIdentity, GoogleOAuthClient, GoogleTokenExchangeRequest } from "../src/modules/auth/auth.types";

const ORIGIN = "http://localhost";
const WEB_APP_URL = "http://localhost:5173";

const DEFAULT_IDENTITY: GoogleIdentity = {
  sub: "google-sub-1",
  email: "User@Example.COM",
  emailVerified: true,
  name: "Test User",
  picture: "https://example.com/p.png",
};

type TestApp = Hono<AppEnv>;

interface FakeGoogle {
  readonly calls: GoogleTokenExchangeRequest[];
  readonly client: GoogleOAuthClient;
}

function createFakeGoogle(identity: GoogleIdentity): FakeGoogle {
  const calls: GoogleTokenExchangeRequest[] = [];
  return {
    calls,
    client: {
      async start() {
        return {
          authorizationUrl:
            "https://accounts.google.com/o/oauth2/v2/auth?state=test-state&code_challenge=test-challenge&code_challenge_method=S256",
          oauthCookie: "test-state.test-verifier",
        };
      },
      async exchangeCode(request) {
        calls.push(request);
        return identity;
      },
    },
  };
}

async function fetchApp(app: TestApp, path: string, init?: RequestInit): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await app.fetch(new Request(`${ORIGIN}${path}`, init), env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

function findCookie(response: Response, name: string): string {
  const cookie = response.headers
    .getSetCookie()
    .find((header) => header.startsWith(`${name}=`));
  if (cookie === undefined) {
    throw new Error(`Expected a ${name} cookie`);
  }
  return cookie;
}

function cookieValue(response: Response, name: string): string {
  const pair = findCookie(response, name).split(";")[0];
  return pair.slice(name.length + 1);
}

interface OAuthStartState {
  readonly authorizationUrl: string;
  readonly state: string;
  readonly oauthCookie: string;
}

async function beginLogin(
  app: TestApp,
  path = "/auth/google",
): Promise<OAuthStartState> {
  const response = await fetchApp(app, path);
  expect(response.status).toBe(200);

  const body = (await response.json()) as ApiResponse<{
    authorizationUrl: string;
  }>;
  expect(body.code).toBe("OK");
  expect(body.message).toBe("Google authorization URL");

  const authorizationUrl = body.data.authorizationUrl;
  const state = new URL(authorizationUrl).searchParams.get("state");
  if (state === null) {
    throw new Error("Missing OAuth state");
  }

  return {
    authorizationUrl,
    state,
    oauthCookie: cookieValue(response, "fin_oauth"),
  };
}

async function sendCallback(app: TestApp, start: OAuthStartState): Promise<Response> {
  return fetchApp(
    app,
    `/auth/google/callback?code=test-code&state=${encodeURIComponent(start.state)}`,
    { headers: { Cookie: `fin_oauth=${start.oauthCookie}` } },
  );
}

interface PublicUser {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
  readonly pictureUrl: string | null;
}

interface CompletedLogin {
  readonly callbackResponse: Response;
  readonly sessionCookie: string;
  readonly token: string;
  readonly user: PublicUser;
}

async function completeLogin(app: TestApp): Promise<CompletedLogin> {
  const start = await beginLogin(app);
  const callbackResponse = await sendCallback(app, start);
  expect(callbackResponse.status).toBe(200);
  expect(callbackResponse.headers.get("Location")).toBeNull();

  const body = (await callbackResponse.json()) as ApiResponse<{
    token: string;
    tokenType: string;
    expiresIn: number;
    user: PublicUser;
  }>;
  expect(body.code).toBe("OK");
  expect(body.message).toBe("Authenticated");
  expect(body.data.tokenType).toBe("Bearer");
  expect(body.data.expiresIn).toBe(2592000);

  const token = body.data.token;
  const sessionCookie = cookieValue(callbackResponse, "fin_session");
  const me = await fetchApp(app, "/auth/me", {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(me.status).toBe(200);
  const meBody = (await me.json()) as ApiResponse<{ user: PublicUser }>;
  expect(meBody.code).toBe("OK");
  expect(meBody.message).toBe("Current user");
  return {
    callbackResponse,
    sessionCookie,
    token,
    user: body.data.user,
  };
}

async function countRows(table: "users" | "sessions"): Promise<number> {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first<{
    count: number;
  }>();
  return row?.count ?? 0;
}

interface SeedUserInput {
  readonly id: string;
  readonly googleSub: string;
  readonly email: string;
  readonly status?: "active" | "disabled";
}

async function seedUser(input: SeedUserInput): Promise<void> {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO users
       (id, google_sub, email, auth_provider, name, picture_url, status, created_at, last_login_at)
     VALUES (?, ?, ?, 'google', NULL, NULL, ?, ?, ?)`,
  )
    .bind(input.id, input.googleSub, input.email, input.status ?? "active", now, now)
    .run();
}

beforeEach(async () => {
  await reset();
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  // This provider's reset() only clears Durable Objects, so clear D1 rows too.
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions"),
    env.DB.prepare("DELETE FROM users"),
  ]);
});

describe("GET /auth/google", () => {
  it("returns the Google authorization URL and sets the OAuth cookie", async () => {
    const app = createApp();

    const response = await fetchApp(app, "/auth/google");

    expect(response.status).toBe(200);
    expect(response.headers.get("Location")).toBeNull();

    const body = (await response.json()) as ApiResponse<{
      authorizationUrl: string;
    }>;
    expect(body.code).toBe("OK");
    expect(body.message).toBe("Google authorization URL");

    const url = new URL(body.data.authorizationUrl);
    expect(`${url.origin}${url.pathname}`).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    expect(url.searchParams.get("client_id")).toBe("test-client-id");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "http://localhost/auth/google/callback",
    );
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBe("openid email profile");
    expect(url.searchParams.get("state")).toBeTruthy();
    expect(url.searchParams.get("code_challenge")).toBeTruthy();
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("prompt")).toBe("select_account");

    const oauthCookie = findCookie(response, "fin_oauth");
    expect(oauthCookie).toContain("HttpOnly");
    expect(oauthCookie).toContain("SameSite=Lax");
    expect(oauthCookie).toContain("Path=/auth");
    expect(oauthCookie).toContain("Max-Age=600");
    expect(oauthCookie).not.toContain("Secure");

    const value = cookieValue(response, "fin_oauth");
    expect(value.startsWith(`${url.searchParams.get("state")}.`)).toBe(true);
    expect(value.slice(String(url.searchParams.get("state")).length + 1)).not.toBe("");
  });
});

describe("GET /auth/google/callback", () => {
  it("creates the user and session, then serves the current user", async () => {
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });

    const { callbackResponse, sessionCookie, user } = await completeLogin(app);

    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toEqual({
      code: "test-code",
      redirectUri: "http://localhost/auth/google/callback",
      codeVerifier: "test-verifier",
    });
    expect(callbackResponse.headers.get("Cache-Control")).toBe("no-store");

    const sessionCookieHeader = findCookie(callbackResponse, "fin_session");
    expect(sessionCookieHeader).toContain("HttpOnly");
    expect(sessionCookieHeader).toContain("SameSite=Lax");
    expect(sessionCookieHeader).toContain("Path=/");
    expect(sessionCookieHeader).toContain("Max-Age=2592000");
    expect(sessionCookieHeader).not.toContain("Secure");

    const clearedOAuthCookie = findCookie(callbackResponse, "fin_oauth");
    expect(clearedOAuthCookie).toContain("Max-Age=0");
    expect(clearedOAuthCookie).toContain("Path=/auth");

    expect(user.email).toBe("user@example.com");
    expect(user.name).toBe("Test User");
    expect(user.pictureUrl).toBe("https://example.com/p.png");
    expect(user.id).toBeTruthy();
    expect(Object.keys(user).sort()).toEqual(["email", "id", "name", "pictureUrl"]);

    const me = await fetchApp(app, "/auth/me", {
      headers: { Cookie: `fin_session=${sessionCookie}` },
    });
    expect(me.status).toBe(200);
    expect(me.headers.get("Cache-Control")).toBe("no-store");

    const row = await env.DB.prepare(
      "SELECT google_sub, email, auth_provider, status FROM users",
    ).first<{
      google_sub: string;
      email: string;
      auth_provider: string;
      status: string;
    }>();
    expect(row).toEqual({
      google_sub: "google-sub-1",
      email: "user@example.com",
      auth_provider: "google",
      status: "active",
    });
  });

  it("reuses the same user on a second login and creates a second session", async () => {
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });

    const first = await completeLogin(app);
    const second = await completeLogin(app);

    expect(second.user.id).toBe(first.user.id);
    expect(await countRows("users")).toBe(1);
    expect(await countRows("sessions")).toBe(2);
  });

  it("rejects a callback without an authorization code", async () => {
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });

    const response = await fetchApp(app, "/auth/google/callback");

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      code: "Bad Request",
      message: "Invalid OAuth callback",
      data: { reason: "invalid_callback" },
    });
    expect(fake.calls).toHaveLength(0);
    expect(await countRows("users")).toBe(0);
    expect(await countRows("sessions")).toBe(0);
  });

  it("rejects a mismatched state without calling Google", async () => {
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });
    const { oauthCookie } = await beginLogin(app);

    const response = await fetchApp(
      app,
      "/auth/google/callback?code=test-code&state=wrong-state",
      { headers: { Cookie: `fin_oauth=${oauthCookie}` } },
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      code: "Bad Request",
      message: "OAuth state mismatch",
      data: { reason: "state_mismatch" },
    });
    expect(fake.calls).toHaveLength(0);
    expect(await countRows("users")).toBe(0);
    expect(await countRows("sessions")).toBe(0);
  });

  it("rejects a callback without the OAuth cookie", async () => {
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });
    const { state } = await beginLogin(app);

    const response = await fetchApp(
      app,
      `/auth/google/callback?code=test-code&state=${encodeURIComponent(state)}`,
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      code: "Bad Request",
      message: "OAuth state mismatch",
      data: { reason: "state_mismatch" },
    });
    expect(fake.calls).toHaveLength(0);
    expect(await countRows("users")).toBe(0);
    expect(await countRows("sessions")).toBe(0);
  });

  it("maps an access_denied callback to oauth_denied", async () => {
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });

    const response = await fetchApp(
      app,
      "/auth/google/callback?error=access_denied",
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: "Forbidden",
      message: "Google authorization was denied",
      data: { reason: "oauth_denied" },
    });
    expect(fake.calls).toHaveLength(0);
    expect(await countRows("users")).toBe(0);
    expect(await countRows("sessions")).toBe(0);
  });

  it("rejects an unverified Google email", async () => {
    const fake = createFakeGoogle({ ...DEFAULT_IDENTITY, emailVerified: false });
    const app = createApp({ google: fake.client });
    const start = await beginLogin(app);

    const response = await sendCallback(app, start);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: "Forbidden",
      message: "Google email is not verified",
      data: { reason: "email_unverified" },
    });
    expect(await countRows("users")).toBe(0);
    expect(await countRows("sessions")).toBe(0);
  });

  it("rejects an email already owned by another Google account", async () => {
    await seedUser({
      id: "existing-user",
      googleSub: "different-google-sub",
      email: "user@example.com",
    });
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });
    const start = await beginLogin(app);

    const response = await sendCallback(app, start);

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      code: "Conflict",
      message: "Account email is already linked",
      data: { reason: "account_conflict" },
    });
    expect(await countRows("users")).toBe(1);
    expect(await countRows("sessions")).toBe(0);
  });

  it("rejects a disabled user", async () => {
    await seedUser({
      id: "disabled-user",
      googleSub: DEFAULT_IDENTITY.sub,
      email: "user@example.com",
      status: "disabled",
    });
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });
    const start = await beginLogin(app);

    const response = await sendCallback(app, start);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: "Forbidden",
      message: "Account is disabled",
      data: { reason: "account_disabled" },
    });
    expect(await countRows("sessions")).toBe(0);
  });
});

describe("session lifecycle", () => {
  it("rejects and deletes an expired session", async () => {
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });
    const { sessionCookie } = await completeLogin(app);

    await env.DB.prepare("UPDATE sessions SET expires_at = ?")
      .bind(Date.now() - 1000)
      .run();

    const me = await fetchApp(app, "/auth/me", {
      headers: { Cookie: `fin_session=${sessionCookie}` },
    });

    expect(me.status).toBe(401);
    expect(await me.json()).toEqual({
      code: "Unauthorized",
      message: "Authentication required",
      data: null,
    });
    expect(findCookie(me, "fin_session")).toContain("Max-Age=0");
    expect(await countRows("sessions")).toBe(0);
  });

  it("logs out with a Bearer token and clears the session cookie", async () => {
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });
    const { token } = await completeLogin(app);

    const response = await fetchApp(app, "/auth/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      code: "OK",
      message: "Logged out",
      data: null,
    });
    expect(findCookie(response, "fin_session")).toContain("Max-Age=0");
    expect(await countRows("sessions")).toBe(0);

    const me = await fetchApp(app, "/auth/me", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(me.status).toBe(401);
  });

  it("logs out and clears the session cookie", async () => {
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });
    const { sessionCookie } = await completeLogin(app);

    const response = await fetchApp(app, "/auth/logout", {
      method: "POST",
      headers: { Cookie: `fin_session=${sessionCookie}` },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      code: "OK",
      message: "Logged out",
      data: null,
    });
    expect(findCookie(response, "fin_session")).toContain("Max-Age=0");
    expect(await countRows("sessions")).toBe(0);

    const me = await fetchApp(app, "/auth/me", {
      headers: { Cookie: `fin_session=${sessionCookie}` },
    });
    expect(me.status).toBe(401);
  });

  it("rejects an invalid Bearer token", async () => {
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });

    const me = await fetchApp(app, "/auth/me", {
      headers: { Authorization: "Bearer invalid-token" },
    });

    expect(me.status).toBe(401);
    expect(await me.json()).toEqual({
      code: "Unauthorized",
      message: "Authentication required",
      data: null,
    });
    expect(me.headers.getSetCookie()).toEqual([]);
  });

  it("returns 401 from /auth/me without a session", async () => {
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });

    const me = await fetchApp(app, "/auth/me");

    expect(me.status).toBe(401);
    expect(await me.json()).toEqual({
      code: "Unauthorized",
      message: "Authentication required",
      data: null,
    });
    expect(me.headers.getSetCookie()).toEqual([]);
  });
});

describe("CORS", () => {
  it("answers preflight requests from the web app origin", async () => {
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });

    const response = await fetchApp(app, "/auth/me", {
      method: "OPTIONS",
      headers: {
        Origin: WEB_APP_URL,
        "Access-Control-Request-Method": "GET",
      },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(WEB_APP_URL);
    expect(response.headers.get("Access-Control-Allow-Credentials")).toBe("true");
    expect(response.headers.get("Access-Control-Allow-Methods")).toBe(
      "GET, POST, PATCH, DELETE, OPTIONS",
    );
    expect(response.headers.get("Access-Control-Allow-Headers")).toBe(
      "Content-Type, Authorization",
    );
    expect(response.headers.get("Access-Control-Max-Age")).toBe("600");
    expect(response.headers.get("Vary")).toBe("Origin");
  });

  it("does not allow preflight requests from other origins", async () => {
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });

    const response = await fetchApp(app, "/auth/me", {
      method: "OPTIONS",
      headers: {
        Origin: "https://evil.example",
        "Access-Control-Request-Method": "GET",
      },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(response.headers.get("Access-Control-Allow-Credentials")).toBeNull();
  });
});

describe("configuration", () => {
  it("returns server_misconfigured when the bindings are invalid", async () => {
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });
    const ctx = createExecutionContext();

    const response = await app.fetch(
      new Request(`${ORIGIN}/auth/me`),
      {
        DB: env.DB,
        GOOGLE_CLIENT_ID: "x",
        GOOGLE_CLIENT_SECRET: "y",
        WEB_APP_URL: "",
      },
      ctx,
    );
    await waitOnExecutionContext(ctx);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      code: "Internal Server Error",
      message: "Server misconfigured",
      data: null,
    });
  });

  it("serves the health endpoint", async () => {
    const fake = createFakeGoogle(DEFAULT_IDENTITY);
    const app = createApp({ google: fake.client });

    const response = await fetchApp(app, "/");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      code: "OK",
      message: "Service is healthy",
      data: {
        name: "fintrv2-backend",
        status: "ok",
      },
    });
  });

  it("returns the error envelope for unknown routes", async () => {
    const app = createApp();

    const response = await fetchApp(app, "/missing");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      code: "Not Found",
      message: "Route not found",
      data: null,
    });
  });
});
