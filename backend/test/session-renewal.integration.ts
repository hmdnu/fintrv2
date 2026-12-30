import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { createApp } from "../src/app";
import { createDatabase } from "../database/client";
import { SessionService } from "../src/modules/auth/services/session.service";
import type { AppEnv, AuthBindings } from "../src/types/app-env.types";
import {
  SESSION_COOKIE_NAME,
  SESSION_RENEWAL_WINDOW_MS,
  SESSION_TTL_MS,
  SESSION_TTL_SECONDS,
  STAY_LOGGED_IN_RENEWAL_INTERVAL_MS,
  STAY_LOGGED_IN_TTL_MS,
  STAY_LOGGED_IN_TTL_SECONDS,
} from "../src/constants/auth.constants";
import { sha256Hex } from "../src/libs/auth.lib";
import { isoFromEpoch } from "../src/libs/time.lib";
import { unusedImapClient } from "./imap-client.stub";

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

const START = Date.parse("2026-01-01T00:00:00.000Z");

type Envelope = {
  code?: number;
  message?: string;
  data?: unknown;
};

type HttpResult = {
  readonly status: number;
  readonly body: Envelope;
  readonly cookies: string[];
};

type SessionRecord = {
  token_hash: string;
  user_id: string;
  expires_at: string;
  created_at: string;
  stay_logged_in: number;
};

type SeededSession = {
  readonly userId: string;
  readonly token: string;
  readonly tokenHash: string;
  readonly createdAt: string;
  readonly stayLoggedIn: boolean;
};

type OpenApiOperation = {
  parameters?: Array<{
    in?: string;
    name?: string;
    required?: boolean;
    schema?: { type?: string; default?: unknown };
  }>;
  responses?: Record<
    string,
    {
      description?: string;
      headers?: Record<string, { description?: string }>;
    }
  >;
};

type OpenApiDocument = {
  components?: {
    securitySchemes?: Record<string, { description?: string }>;
  };
  paths?: Record<string, Record<string, OpenApiOperation>>;
};

type SqlPrepareHook = (
  sql: string,
  statement: D1PreparedStatement,
) => D1PreparedStatement;

type RawExecutionGate = (
  execute: () => Promise<unknown[]>,
) => Promise<unknown[]>;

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
  if (actual !== expected) {
    throw new Error(
      `Assertion: ${message} (expected ${String(expected)}, got ${String(actual)})`,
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

function wrapDatabase(db: D1Database, hook: SqlPrepareHook): D1Database {
  return new Proxy(db, {
    get(target, property, receiver) {
      if (property === "prepare") {
        return (sql: string) => hook(sql, target.prepare(sql));
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function gateRaw(
  statement: D1PreparedStatement,
  gate: RawExecutionGate,
): D1PreparedStatement {
  const wrapBound = (bound: D1PreparedStatement): D1PreparedStatement => {
    const wrapper = {
      bind: (...values: unknown[]) => wrapBound(bound.bind(...values)),
      first: (...args: unknown[]) =>
        (
          bound.first as unknown as (
            ...args: unknown[]
          ) => Promise<unknown>
        )(...args),
      run: () => bound.run(),
      all: () => bound.all(),
      raw: (options?: unknown) =>
        gate(() =>
          (
            bound.raw as unknown as (
              options?: unknown,
            ) => Promise<unknown[]>
          )(options),
        ),
    };
    return wrapper as unknown as D1PreparedStatement;
  };
  return wrapBound(statement);
}

function sessionCookies(cookies: readonly string[]): string[] {
  return cookies.filter((cookie) =>
    cookie.startsWith(`${SESSION_COOKIE_NAME}=`),
  );
}

function cookieValue(cookie: string): string {
  return cookie.slice(SESSION_COOKIE_NAME.length + 1).split(";", 1)[0] ?? "";
}

function assertNoSessionCookie(
  cookies: readonly string[],
  label: string,
): void {
  expectEqual(
    sessionCookies(cookies).length,
    0,
    `${label} unexpectedly set a session cookie`,
  );
}

function assertRenewalCookie(
  cookies: readonly string[],
  token: string,
  label: string,
  secure: boolean,
  maxAge: number = SESSION_TTL_SECONDS,
): void {
  const found = sessionCookies(cookies);
  expectEqual(found.length, 1, `${label} renewal cookie count`);
  const cookie = found[0];
  assert(cookie, `${label} missing renewal cookie`);
  expectEqual(cookieValue(cookie), token, `${label} renewal token changed`);
  for (const attribute of [
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${maxAge}`,
  ]) {
    assert(
      cookie.includes(attribute),
      `${label} renewal cookie missing ${attribute}`,
    );
  }
  if (secure) {
    assert(cookie.includes("Secure"), `${label} renewal cookie missing Secure`);
  } else {
    assert(
      !cookie.includes("Secure"),
      `${label} renewal cookie unexpectedly Secure`,
    );
  }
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
  const ctx = proxy.ctx;

  let now = START;
  const app = createApp({
    imapClient: unusedImapClient,
    now: () => now,
  });

  const httpRequest = async (
    path: string,
    options: {
      readonly token?: string;
      readonly method?: string;
      readonly base?: string;
    } = {},
  ): Promise<HttpResult> => {
    const headers: Record<string, string> = {};
    if (options.token !== undefined) {
      headers.Cookie = `${SESSION_COOKIE_NAME}=${options.token}`;
    }
    const response = await app.fetch(
      new Request(`${options.base ?? "http://localhost"}${path}`, {
        method: options.method,
        headers,
      }),
      env,
      ctx,
    );
    return {
      status: response.status,
      body: (await response.json()) as Envelope,
      cookies: response.headers.getSetCookie(),
    };
  };

  const readSession = async (
    token: string,
  ): Promise<SessionRecord | null> => {
    return env.DB.prepare(
      "SELECT token_hash, user_id, expires_at, created_at, stay_logged_in FROM sessions WHERE token_hash = ?",
    )
      .bind(await sha256Hex(token))
      .first<SessionRecord>();
  };

  const sessionCount = async (): Promise<number> => {
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM sessions",
    ).first<{ count: number }>();
    return row?.count ?? 0;
  };

  const resetFixture = async (): Promise<void> => {
    await env.DB.prepare("DELETE FROM sessions").run();
    await env.DB.prepare("DELETE FROM users").run();
    now = START;
  };

  const seedSession = async (
    expiresAt: string,
    stayLoggedIn = false,
  ): Promise<SeededSession> => {
    const userId = crypto.randomUUID();
    const token = `session-renewal-${crypto.randomUUID()}`;
    const tokenHash = await sha256Hex(token);
    const createdAt = isoFromEpoch(now - 10 * 60 * 1000);
    await env.DB.prepare(
      "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(
        userId,
        `google-${userId}`,
        `${userId}@example.test`,
        createdAt,
        createdAt,
      )
      .run();
    await env.DB.prepare(
      "INSERT INTO sessions (token_hash, user_id, expires_at, created_at, stay_logged_in) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(tokenHash, userId, expiresAt, createdAt, stayLoggedIn ? 1 : 0)
      .run();
    return { userId, token, tokenHash, createdAt, stayLoggedIn };
  };

  const docs = async (): Promise<OpenApiDocument> => {
    const result = await httpRequest("/docs/openapi.json");
    expectEqual(result.status, 200, "OpenAPI status");
    return result.body as OpenApiDocument;
  };

  try {
    stage = "migrations";
    for (const path of MIGRATIONS) {
      await applyMigration(env.DB, path);
    }

    stage = "outside-window-ttl";
    await resetFixture();
    {
      const seeded = await seedSession(isoFromEpoch(now + SESSION_TTL_MS));
      const before = await readSession(seeded.token);
      const result = await httpRequest("/auth/me", { token: seeded.token });
      expectEqual(result.status, 200, "TTL-remaining status");
      assertNoSessionCookie(result.cookies, "TTL-remaining");
      const after = await readSession(seeded.token);
      expectEqual(
        after?.expires_at,
        before?.expires_at,
        "TTL-remaining stored expiry changed",
      );
    }

    stage = "outside-window-plus-one";
    await resetFixture();
    {
      const seeded = await seedSession(
        isoFromEpoch(now + SESSION_RENEWAL_WINDOW_MS + 1),
      );
      const before = await readSession(seeded.token);
      const result = await httpRequest("/auth/me", { token: seeded.token });
      expectEqual(result.status, 200, "Window+1ms status");
      assertNoSessionCookie(result.cookies, "Window+1ms");
      const after = await readSession(seeded.token);
      expectEqual(
        after?.expires_at,
        before?.expires_at,
        "Window+1ms stored expiry changed",
      );
    }

    stage = "exact-window";
    await resetFixture();
    {
      const seeded = await seedSession(
        isoFromEpoch(now + SESSION_RENEWAL_WINDOW_MS),
      );
      const result = await httpRequest("/auth/me", { token: seeded.token });
      expectEqual(result.status, 200, "Exact-window status");
      assertRenewalCookie(result.cookies, seeded.token, "Exact-window", false);
      const row = await readSession(seeded.token);
      assert(row, "Exact-window session row missing");
      expectEqual(
        row.expires_at,
        isoFromEpoch(now + SESSION_TTL_MS),
        "Exact-window expiry not slid",
      );
      expectEqual(row.token_hash, seeded.tokenHash, "Exact-window hash changed");
      expectEqual(row.user_id, seeded.userId, "Exact-window user changed");
      expectEqual(
        row.created_at,
        seeded.createdAt,
        "Exact-window createdAt changed",
      );
      expectEqual(await sessionCount(), 1, "Exact-window session row count");
    }

    stage = "one-ms-window";
    await resetFixture();
    {
      const seeded = await seedSession(isoFromEpoch(now + 1));
      const result = await httpRequest("/auth/me", { token: seeded.token });
      expectEqual(result.status, 200, "Now+1ms status");
      assertRenewalCookie(result.cookies, seeded.token, "Now+1ms", false);
      const row = await readSession(seeded.token);
      assert(row, "Now+1ms session row missing");
      expectEqual(
        row.expires_at,
        isoFromEpoch(now + SESSION_TTL_MS),
        "Now+1ms expiry not slid",
      );
      expectEqual(row.token_hash, seeded.tokenHash, "Now+1ms hash changed");
      expectEqual(row.user_id, seeded.userId, "Now+1ms user changed");
      expectEqual(row.created_at, seeded.createdAt, "Now+1ms createdAt changed");
      expectEqual(await sessionCount(), 1, "Now+1ms session row count");
    }

    stage = "expiry-at-now";
    await resetFixture();
    {
      const seeded = await seedSession(isoFromEpoch(now));
      const result = await httpRequest("/auth/me", { token: seeded.token });
      expectEqual(result.status, 401, "Expiry-at-now status");
      assertNoSessionCookie(result.cookies, "Expiry-at-now");
    }

    stage = "expiry-before-now";
    await resetFixture();
    {
      const seeded = await seedSession(isoFromEpoch(now - 1));
      const result = await httpRequest("/auth/me", { token: seeded.token });
      expectEqual(result.status, 401, "Expired status");
      assertNoSessionCookie(result.cookies, "Expired");
    }

    stage = "repeated-renewal";
    await resetFixture();
    {
      const seeded = await seedSession(
        isoFromEpoch(now + 14 * 60 * 1000),
      );
      const first = await httpRequest("/auth/me", { token: seeded.token });
      expectEqual(first.status, 200, "Repeated first status");
      assertRenewalCookie(first.cookies, seeded.token, "Repeated first", false);
      const firstRow = await readSession(seeded.token);
      assert(firstRow, "Repeated first row missing");
      expectEqual(
        firstRow.expires_at,
        isoFromEpoch(now + SESSION_TTL_MS),
        "Repeated first expiry",
      );

      now = Date.parse(firstRow.expires_at) - 14 * 60 * 1000;
      const second = await httpRequest("/auth/me", { token: seeded.token });
      expectEqual(second.status, 200, "Repeated second status");
      assertRenewalCookie(
        second.cookies,
        seeded.token,
        "Repeated second",
        false,
      );
      const secondRow = await readSession(seeded.token);
      assert(secondRow, "Repeated second row missing");
      expectEqual(
        secondRow.expires_at,
        isoFromEpoch(now + SESSION_TTL_MS),
        "Repeated second expiry",
      );
      expectEqual(
        secondRow.token_hash,
        seeded.tokenHash,
        "Repeated token hash changed",
      );
      expectEqual(secondRow.user_id, seeded.userId, "Repeated user changed");
      expectEqual(
        secondRow.created_at,
        seeded.createdAt,
        "Repeated createdAt changed",
      );
      expectEqual(await sessionCount(), 1, "Repeated session row count");
    }

    stage = "persistent-outside-window";
    await resetFixture();
    {
      const seeded = await seedSession(
        isoFromEpoch(
          now +
            STAY_LOGGED_IN_TTL_MS -
            STAY_LOGGED_IN_RENEWAL_INTERVAL_MS +
            1,
        ),
        true,
      );
      const before = await readSession(seeded.token);
      const result = await httpRequest("/auth/me", { token: seeded.token });
      expectEqual(result.status, 200, "Persistent outside-window status");
      assertNoSessionCookie(result.cookies, "Persistent outside-window");
      const after = await readSession(seeded.token);
      expectEqual(
        after?.expires_at,
        before?.expires_at,
        "Persistent outside-window expiry changed",
      );
      expectEqual(
        after?.stay_logged_in,
        1,
        "Persistent outside-window flag changed",
      );
    }

    stage = "persistent-exact-window";
    await resetFixture();
    {
      const seeded = await seedSession(
        isoFromEpoch(
          now + STAY_LOGGED_IN_TTL_MS - STAY_LOGGED_IN_RENEWAL_INTERVAL_MS,
        ),
        true,
      );
      const result = await httpRequest("/auth/me", { token: seeded.token });
      expectEqual(result.status, 200, "Persistent exact-window status");
      assertRenewalCookie(
        result.cookies,
        seeded.token,
        "Persistent exact-window",
        false,
        STAY_LOGGED_IN_TTL_SECONDS,
      );
      const firstRow = await readSession(seeded.token);
      assert(firstRow, "Persistent exact-window session row missing");
      expectEqual(
        firstRow.expires_at,
        isoFromEpoch(now + STAY_LOGGED_IN_TTL_MS),
        "Persistent exact-window expiry not slid",
      );
      expectEqual(
        firstRow.token_hash,
        seeded.tokenHash,
        "Persistent exact-window hash changed",
      );
      expectEqual(
        firstRow.user_id,
        seeded.userId,
        "Persistent exact-window user changed",
      );
      expectEqual(
        firstRow.created_at,
        seeded.createdAt,
        "Persistent exact-window createdAt changed",
      );
      expectEqual(
        firstRow.stay_logged_in,
        1,
        "Persistent exact-window flag changed",
      );
      expectEqual(
        await sessionCount(),
        1,
        "Persistent exact-window session row count",
      );

      const second = await httpRequest("/auth/me", { token: seeded.token });
      expectEqual(second.status, 200, "Persistent immediate second status");
      assertNoSessionCookie(second.cookies, "Persistent immediate second");
      const secondRow = await readSession(seeded.token);
      expectEqual(
        secondRow?.expires_at,
        firstRow.expires_at,
        "Persistent immediate second renewed",
      );

      now += STAY_LOGGED_IN_RENEWAL_INTERVAL_MS;
      const third = await httpRequest("/auth/me", { token: seeded.token });
      expectEqual(third.status, 200, "Persistent next-day status");
      assertRenewalCookie(
        third.cookies,
        seeded.token,
        "Persistent next-day",
        false,
        STAY_LOGGED_IN_TTL_SECONDS,
      );
      const thirdRow = await readSession(seeded.token);
      assert(thirdRow, "Persistent next-day session row missing");
      expectEqual(
        thirdRow.expires_at,
        isoFromEpoch(now + STAY_LOGGED_IN_TTL_MS),
        "Persistent next-day expiry not slid",
      );
      expectEqual(
        thirdRow.token_hash,
        seeded.tokenHash,
        "Persistent next-day hash changed",
      );
      expectEqual(
        thirdRow.user_id,
        seeded.userId,
        "Persistent next-day user changed",
      );
      expectEqual(
        thirdRow.created_at,
        seeded.createdAt,
        "Persistent next-day createdAt changed",
      );
      expectEqual(
        thirdRow.stay_logged_in,
        1,
        "Persistent next-day flag changed",
      );
      expectEqual(await sessionCount(), 1, "Persistent next-day row count");
    }

    stage = "route-coverage";
    await resetFixture();
    {
      const seeded = await seedSession(
        isoFromEpoch(now + SESSION_RENEWAL_WINDOW_MS),
      );
      const publicResult = await httpRequest("/", { token: seeded.token });
      expectEqual(publicResult.status, 200, "Public root status");
      assertNoSessionCookie(publicResult.cookies, "Public root");
      const publicRow = await readSession(seeded.token);
      expectEqual(
        publicRow?.expires_at,
        isoFromEpoch(now + SESSION_RENEWAL_WINDOW_MS),
        "Public root renewed session",
      );

      const categories = await httpRequest("/categories", {
        token: seeded.token,
      });
      expectEqual(categories.status, 200, "Categories status");
      assertRenewalCookie(categories.cookies, seeded.token, "Categories", false);
      const renewedRow = await readSession(seeded.token);
      expectEqual(
        renewedRow?.expires_at,
        isoFromEpoch(now + SESSION_TTL_MS),
        "Categories did not renew session",
      );
    }

    stage = "logout";
    await resetFixture();
    {
      const seeded = await seedSession(isoFromEpoch(now + 1));
      const logout = await httpRequest("/auth/logout", {
        token: seeded.token,
        method: "POST",
      });
      expectEqual(logout.status, 200, "Logout status");
      expectEqual(logout.body.message, "Logged out", "Logout body");
      const found = sessionCookies(logout.cookies);
      expectEqual(found.length, 1, "Logout session cookie count");
      const cookie = found[0];
      assert(cookie, "Logout clearing cookie missing");
      expectEqual(cookieValue(cookie), "", "Logout cookie value not empty");
      assert(cookie.includes("Max-Age=0"), "Logout cookie not expired");
      assert(
        !cookie.includes("Max-Age=3600"),
        "Logout emitted a renewal cookie",
      );
      assert(!cookie.includes("Secure"), "Logout HTTP cookie unexpectedly Secure");
      expectEqual(await sessionCount(), 0, "Logout did not delete session");

      const after = await httpRequest("/auth/me", { token: seeded.token });
      expectEqual(after.status, 401, "Post-logout me status");
      assertNoSessionCookie(after.cookies, "Post-logout me");
    }

    stage = "https-renewal";
    await resetFixture();
    {
      const seeded = await seedSession(isoFromEpoch(now + 1));
      const result = await httpRequest("/auth/me", {
        token: seeded.token,
        base: "https://localhost",
      });
      expectEqual(result.status, 200, "HTTPS renewal status");
      assertRenewalCookie(result.cookies, seeded.token, "HTTPS renewal", true);
      const row = await readSession(seeded.token);
      expectEqual(
        row?.expires_at,
        isoFromEpoch(now + SESSION_TTL_MS),
        "HTTPS renewal expiry",
      );
    }

    stage = "missing-credential";
    await resetFixture();
    {
      const result = await httpRequest("/auth/me");
      expectEqual(result.status, 401, "Missing cookie status");
      assertNoSessionCookie(result.cookies, "Missing cookie");
    }

    stage = "invalid-credential";
    await resetFixture();
    {
      const result = await httpRequest("/auth/me", { token: "invalid-token" });
      expectEqual(result.status, 401, "Invalid cookie status");
      assertNoSessionCookie(result.cookies, "Invalid cookie");
    }

    stage = "revoked-credential";
    await resetFixture();
    {
      const seeded = await seedSession(isoFromEpoch(now + 1));
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?")
        .bind(seeded.tokenHash)
        .run();
      const result = await httpRequest("/auth/me", { token: seeded.token });
      expectEqual(result.status, 401, "Revoked cookie status");
      assertNoSessionCookie(result.cookies, "Revoked cookie");
    }

    stage = "openapi";
    await resetFixture();
    {
      const document = await docs();
      const scheme = document.components?.securitySchemes?.cookieAuth;
      assert(scheme?.description, "Cookie scheme description missing");
      assert(
        scheme.description.includes("15 minutes"),
        "Cookie scheme missing 15-minute window",
      );
      assert(
        scheme.description.includes("one hour"),
        "Cookie scheme missing one-hour slide",
      );
      assert(
        scheme.description.includes("Max-Age=3600"),
        "Cookie scheme missing Max-Age",
      );
      assert(
        scheme.description.includes("Max-Age=2592000"),
        "Cookie scheme missing persistent Max-Age",
      );
      assert(
        scheme.description.includes("30 days"),
        "Cookie scheme missing 30-day lifetime",
      );
      assert(
        /renew after each day/i.test(scheme.description),
        "Cookie scheme missing daily renewal contract",
      );
      assert(
        /logout revokes without renewal/i.test(scheme.description),
        "Cookie scheme missing logout contract",
      );

      const startGet = document.paths?.["/auth/google"]?.get;
      assert(startGet, "Start Google docs missing");
      const stayParameter = startGet.parameters?.find(
        (parameter) => parameter.name === "stayLoggedIn",
      );
      assert(stayParameter, "Start Google stayLoggedIn query docs missing");
      expectEqual(
        stayParameter.in,
        "query",
        "Start Google stayLoggedIn parameter location",
      );
      expectEqual(
        stayParameter.required,
        false,
        "Start Google stayLoggedIn parameter required",
      );
      expectEqual(
        stayParameter.schema?.type,
        "boolean",
        "Start Google stayLoggedIn parameter type",
      );
      expectEqual(
        stayParameter.schema?.default,
        false,
        "Start Google stayLoggedIn parameter default",
      );
      const invalidStart = startGet.responses?.["400"];
      assert(invalidStart?.description, "Start Google 400 docs missing");
      assert(
        /invalid/i.test(invalidStart.description),
        "Start Google 400 docs missing invalid statement",
      );

      const meGet = document.paths?.["/auth/me"]?.get;
      const mePatch = document.paths?.["/auth/me"]?.patch;
      const logoutPost = document.paths?.["/auth/logout"]?.post;
      assert(meGet, "Me GET docs missing");
      assert(mePatch, "Me PATCH docs missing");
      assert(logoutPost, "Logout docs missing");

      for (const [label, operation] of [
        ["Me GET", meGet],
        ["Me PATCH", mePatch],
      ] as const) {
        const header = operation.responses?.["200"]?.headers?.["Set-Cookie"];
        assert(header?.description, `${label} Set-Cookie docs missing`);
        for (const attribute of [
          "HttpOnly",
          "SameSite=Lax",
          "Path=/",
          "Max-Age=3600",
          "Max-Age=2592000",
          "Secure",
        ]) {
          assert(
            header.description.includes(attribute),
            `${label} Set-Cookie docs missing ${attribute}`,
          );
        }
      }

      const logoutResponse = logoutPost.responses?.["200"];
      assert(logoutResponse?.description, "Logout 200 docs missing");
      assert(
        /revoked/i.test(logoutResponse.description),
        "Logout docs missing revocation",
      );
      assert(
        /does not renew/i.test(logoutResponse.description),
        "Logout docs missing no-renewal statement",
      );
      assert(
        logoutResponse.headers?.["Set-Cookie"] === undefined,
        "Logout docs advertise renewal Set-Cookie",
      );
    }

    stage = "concurrent-renewal";
    await resetFixture();
    {
      const seeded = await seedSession(
        isoFromEpoch(now + SESSION_RENEWAL_WINDOW_MS),
      );
      const events: string[] = [];
      let selectionCount = 0;
      const selections = Promise.withResolvers<void>();
      let updateCount = 0;
      const updates = Promise.withResolvers<void>();

      const gatedDb = wrapDatabase(env.DB, (sql, statement) => {
        if (/^\s*select\b/i.test(sql)) {
          events.push("select");
          selectionCount += 1;
          if (selectionCount === 2) {
            selections.resolve();
          }
          return statement;
        }
        if (/^\s*update\b/i.test(sql)) {
          return gateRaw(statement, async (execute) => {
            await selections.promise;
            events.push("update");
            updateCount += 1;
            if (updateCount === 2) {
              updates.resolve();
            }
            if (updateCount <= 2) {
              await updates.promise;
            }
            return execute();
          });
        }
        return statement;
      });

      const service = new SessionService(createDatabase, () => now);
      const bindings: AuthBindings = { ...env, DB: gatedDb };
      const [first, second] = await Promise.all([
        service.authenticate(bindings, seeded.token),
        service.authenticate(bindings, seeded.token),
      ]);
      assert(first, "Concurrent first result missing");
      assert(second, "Concurrent second result missing");
      expectEqual(first.user.id, seeded.userId, "Concurrent first user");
      expectEqual(second.user.id, seeded.userId, "Concurrent second user");
      const renewed = [first, second].filter((result) => result.renewed);
      const settled = [first, second].filter((result) => !result.renewed);
      expectEqual(renewed.length, 1, "Concurrent renewed count");
      expectEqual(settled.length, 1, "Concurrent non-renewed count");
      expectEqual(
        JSON.stringify(events),
        JSON.stringify(["select", "select", "update", "update", "select"]),
        "Concurrent SQL event sequence",
      );
      expectEqual(await sessionCount(), 1, "Concurrent session row count");
      const row = await readSession(seeded.token);
      assert(row, "Concurrent session row missing");
      expectEqual(
        row.expires_at,
        isoFromEpoch(now + SESSION_TTL_MS),
        "Concurrent final expiry",
      );
      expectEqual(row.token_hash, seeded.tokenHash, "Concurrent hash changed");
      expectEqual(row.user_id, seeded.userId, "Concurrent user changed");
      expectEqual(
        row.created_at,
        seeded.createdAt,
        "Concurrent createdAt changed",
      );
    }

    stage = "revoke-during-renewal";
    await resetFixture();
    {
      const seeded = await seedSession(isoFromEpoch(now + 1));
      const updateArrival = Promise.withResolvers<void>();
      const updateRelease = Promise.withResolvers<void>();

      const gatedDb = wrapDatabase(env.DB, (sql, statement) => {
        if (/^\s*update\b/i.test(sql)) {
          return gateRaw(statement, async (execute) => {
            updateArrival.resolve();
            await updateRelease.promise;
            return execute();
          });
        }
        return statement;
      });

      const service = new SessionService(createDatabase, () => now);
      const bindings: AuthBindings = { ...env, DB: gatedDb };
      const pending = service.authenticate(bindings, seeded.token);
      await updateArrival.promise;
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?")
        .bind(seeded.tokenHash)
        .run();
      updateRelease.resolve();
      const result = await pending;
      assert(
        result === null,
        "Revoke-during-renewal authenticated a deleted session",
      );
      expectEqual(await sessionCount(), 0, "Revoke-during-renewal row count");
    }

    stage = "done";
    console.log("session-renewal integration: ok");
  } finally {
    await proxy.dispose();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(`session-renewal integration failed at ${stage}: ${message}`);
  process.exitCode = 1;
});
