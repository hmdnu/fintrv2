import { readFileSync } from "node:fs";
import { getPlatformProxy, type PlatformProxy } from "wrangler";
import type { Hono } from "hono";
import { createDatabase, type Database } from "../database/client";
import { sessions } from "../database/schema/sessions.schema";
import { transactions } from "../database/schema/transactions.schema";
import { users } from "../database/schema/users.schema";
import { createApp } from "../src/app";
import {
  DEFAULT_USER_TIMEZONE,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
} from "../src/constants";
import type { AppEnv } from "../src/types/app-env.types";
import { sha256Hex } from "../src/libs/auth.lib";
import { unusedImapClient } from "./imap-client.stub";
import {
  addZonedDays,
  addZonedMonths,
  zonedDateKey,
  zonedDayRange,
  zonedDayStart,
  zonedMonthRange,
  zonedMonthStart,
  zonedWeekStart,
  type ZonedDateRange,
} from "../src/libs/zoned-date.lib";
import { isoFromEpoch, nowIso } from "../src/libs/time.lib";
import { reportsQuerySchema } from "../src/modules/reports/reports.dto";
import {
  getTimeBucketKey,
  listTimeBucketKeys,
  resolveReportRange,
} from "../src/modules/reports/reports-period";
import { getCashflowPeriodRange } from "../src/modules/cashflow/cashflow-period";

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

function expectJson(actual: unknown, expected: unknown, message: string): void {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(
      `Assertion: ${message}; expected ${expectedJson}, received ${actualJson}`,
    );
  }
}

function expectRange(
  range: ZonedDateRange,
  start: string,
  end: string,
  hours: number | undefined,
  label: string,
): void {
  expectEqual(isoFromEpoch(range.startEpochMs), start, `${label} start`);
  expectEqual(isoFromEpoch(range.endEpochMs), end, `${label} end`);
  if (hours !== undefined) {
    expectEqual(
      (range.endEpochMs - range.startEpochMs) / 3_600_000,
      hours,
      `${label} hours`,
    );
  }
}

const newYork = "America/New_York";
const jakarta = "Asia/Jakarta";
const spring = zonedDayRange("2026-03-08", newYork);
expectRange(
  spring,
  "2026-03-08T05:00:00.000Z",
  "2026-03-09T04:00:00.000Z",
  23,
  "New York spring day",
);
expectEqual(
  isoFromEpoch(addZonedDays(spring.startEpochMs, 1, newYork)),
  isoFromEpoch(spring.endEpochMs),
  "New York spring next midnight",
);

const fall = zonedDayRange("2026-11-01", newYork);
expectRange(
  fall,
  "2026-11-01T04:00:00.000Z",
  "2026-11-02T05:00:00.000Z",
  25,
  "New York fall day",
);
expectEqual(
  isoFromEpoch(addZonedDays(fall.startEpochMs, 1, newYork)),
  isoFromEpoch(fall.endEpochMs),
  "New York fall next midnight",
);

expectRange(
  zonedDayRange("2026-03-08", jakarta),
  "2026-03-07T17:00:00.000Z",
  "2026-03-08T17:00:00.000Z",
  24,
  "Jakarta day",
);

const month = zonedMonthRange("2026-03", newYork);
expectRange(
  month,
  "2026-03-01T05:00:00.000Z",
  "2026-04-01T04:00:00.000Z",
  undefined,
  "New York month",
);
expectEqual(
  isoFromEpoch(addZonedMonths(month.startEpochMs, 1, newYork)),
  isoFromEpoch(month.endEpochMs),
  "New York next month",
);

const saoPaulo = zonedDayRange("2015-10-18", "America/Sao_Paulo");
expectRange(
  saoPaulo,
  "2015-10-18T03:00:00.000Z",
  "2015-10-19T02:00:00.000Z",
  23,
  "Sao Paulo skipped midnight",
);
expectEqual(
  isoFromEpoch(
    addZonedDays(saoPaulo.startEpochMs, 1, "America/Sao_Paulo"),
  ),
  isoFromEpoch(saoPaulo.endEpochMs),
  "Sao Paulo next midnight",
);

const instant = Date.parse("2026-03-08T02:00:00.000Z");
expectEqual(zonedDateKey(instant, newYork), "2026-03-07", "New York date key");
expectEqual(zonedDateKey(instant, jakarta), "2026-03-08", "Jakarta date key");
expectEqual(
  isoFromEpoch(zonedDayStart(instant, newYork)),
  "2026-03-07T05:00:00.000Z",
  "New York day start",
);
expectEqual(
  isoFromEpoch(zonedDayStart(instant, jakarta)),
  "2026-03-07T17:00:00.000Z",
  "Jakarta day start",
);

const newYorkWeek = zonedWeekStart(Date.parse("2026-03-08T12:00:00.000Z"), newYork);
expectEqual(
  isoFromEpoch(newYorkWeek),
  "2026-03-02T05:00:00.000Z",
  "New York Monday week start",
);
expectEqual(
  isoFromEpoch(addZonedDays(newYorkWeek, 7, newYork)),
  "2026-03-09T04:00:00.000Z",
  "New York week across DST",
);
expectEqual(
  isoFromEpoch(zonedWeekStart(Date.parse("2026-03-08T12:00:00.000Z"), jakarta)),
  "2026-03-01T17:00:00.000Z",
  "Jakarta Monday week start",
);
expectEqual(
  isoFromEpoch(zonedMonthStart(instant, newYork)),
  "2026-03-01T05:00:00.000Z",
  "New York month start",
);
expectEqual(
  isoFromEpoch(zonedMonthStart(instant, jakarta)),
  "2026-02-28T17:00:00.000Z",
  "Jakarta month start",
);

function expectReportIssue(
  input: Record<string, unknown>,
  expected: { code: string; path: string[]; message: string },
  label: string,
): void {
  const result = reportsQuerySchema.safeParse({
    groupBy: "day",
    currency: "IDR",
    ...input,
  });
  if (result.success) {
    throw new Error(`Assertion: ${label} unexpectedly passed validation`);
  }
  expectJson(
    result.error.issues.map(({ code, path, message }) => ({
      code,
      path,
      message,
    })),
    [expected],
    label,
  );
}

expectReportIssue(
  { to: "2026-03-09" },
  {
    code: "custom",
    path: ["from"],
    message: "from is required when to is provided",
  },
  "missing report from",
);
expectReportIssue(
  { from: "2026-03-08" },
  {
    code: "custom",
    path: ["to"],
    message: "to is required when from is provided",
  },
  "missing report to",
);
expectReportIssue(
  { from: "2026-03-09", to: "2026-03-08" },
  {
    code: "custom",
    path: ["to"],
    message: "to must be on or after from",
  },
  "reversed report range",
);
expectReportIssue(
  { from: "2026-01-01", to: "2027-01-02" },
  {
    code: "custom",
    path: ["to"],
    message: "Date range must not exceed 366 days",
  },
  "367-day report range",
);
expectReportIssue(
  { from: "2026-1-01", to: "2026-03-09" },
  {
    code: "invalid_format",
    path: ["from"],
    message: "Invalid ISO date",
  },
  "malformed report from",
);
expectReportIssue(
  { from: "2026-03-08", to: "2026-02-30" },
  {
    code: "invalid_format",
    path: ["to"],
    message: "Invalid ISO date",
  },
  "malformed report to",
);
expectEqual(
  reportsQuerySchema.safeParse({
    groupBy: "day",
    currency: "IDR",
    from: "2026-01-01",
    to: "2027-01-01",
  }).success,
  true,
  "366-day report range",
);

const reportRange = resolveReportRange(
  "2026-03-08",
  "2026-03-09",
  Date.parse("2026-03-10T12:00:00.000Z"),
  newYork,
);
expectEqual(reportRange.from, "2026-03-08", "report range from");
expectEqual(reportRange.to, "2026-03-09", "report range to");
expectRange(
  reportRange,
  "2026-03-08T05:00:00.000Z",
  "2026-03-10T04:00:00.000Z",
  47,
  "New York two-day report range",
);
expectJson(
  listTimeBucketKeys("day", reportRange, newYork),
  ["2026-03-08", "2026-03-09"],
  "day report bucket keys",
);
expectJson(
  listTimeBucketKeys("week", reportRange, newYork),
  ["2026-03-02", "2026-03-09"],
  "partial week report bucket keys",
);
expectJson(
  listTimeBucketKeys("month", reportRange, newYork),
  ["2026-03"],
  "month report bucket keys",
);

const dstInstants = [
  Date.parse("2026-03-08T06:30:00.000Z"),
  Date.parse("2026-03-08T07:30:00.000Z"),
  Date.parse("2026-03-09T03:30:00.000Z"),
  Date.parse("2026-03-09T04:00:00.000Z"),
];
expectJson(
  dstInstants.map((epoch) => getTimeBucketKey("day", epoch, newYork)),
  ["2026-03-08", "2026-03-08", "2026-03-08", "2026-03-09"],
  "DST day row keys",
);
expectJson(
  dstInstants.map((epoch) => getTimeBucketKey("week", epoch, newYork)),
  ["2026-03-02", "2026-03-02", "2026-03-02", "2026-03-09"],
  "DST week row keys",
);
expectJson(
  dstInstants.map((epoch) => getTimeBucketKey("month", epoch, newYork)),
  ["2026-03", "2026-03", "2026-03", "2026-03"],
  "DST month row keys",
);

const defaultNow = Date.parse("2026-03-01T02:00:00.000Z");
const jakartaDefault = resolveReportRange(
  undefined,
  undefined,
  defaultNow,
  jakarta,
);
expectEqual(jakartaDefault.from, "2026-03-01", "Jakarta default from");
expectEqual(jakartaDefault.to, "2026-03-31", "Jakarta default to");
expectRange(
  jakartaDefault,
  "2026-02-28T17:00:00.000Z",
  "2026-03-31T17:00:00.000Z",
  undefined,
  "Jakarta default month",
);
const newYorkDefault = resolveReportRange(
  undefined,
  undefined,
  defaultNow,
  newYork,
);
expectEqual(newYorkDefault.from, "2026-02-01", "New York default from");
expectEqual(newYorkDefault.to, "2026-02-28", "New York default to");
expectRange(
  newYorkDefault,
  "2026-02-01T05:00:00.000Z",
  "2026-03-01T05:00:00.000Z",
  undefined,
  "New York default month",
);

const cashflowNow = Date.parse("2026-03-08T12:00:00.000Z");
expectRange(
  getCashflowPeriodRange("today", cashflowNow, newYork),
  "2026-03-08T05:00:00.000Z",
  "2026-03-09T04:00:00.000Z",
  23,
  "New York cashflow today",
);
expectRange(
  getCashflowPeriodRange("week", cashflowNow, newYork),
  "2026-03-02T05:00:00.000Z",
  "2026-03-09T04:00:00.000Z",
  167,
  "New York cashflow week",
);
expectRange(
  getCashflowPeriodRange("month", cashflowNow, newYork),
  "2026-03-01T05:00:00.000Z",
  "2026-04-01T04:00:00.000Z",
  undefined,
  "New York cashflow month",
);
expectRange(
  getCashflowPeriodRange("month", defaultNow, jakarta),
  "2026-02-28T17:00:00.000Z",
  "2026-03-31T17:00:00.000Z",
  undefined,
  "Jakarta cashflow default month",
);
expectRange(
  getCashflowPeriodRange("month", defaultNow, newYork),
  "2026-02-01T05:00:00.000Z",
  "2026-03-01T05:00:00.000Z",
  undefined,
  "New York cashflow default month",
);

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

type Envelope<T> = {
  code: number;
  message: string;
  data: T;
};

type AppContext = {
  env: AppEnv["Bindings"];
  db: Database;
  app: Hono<AppEnv>;
  ctx: PlatformProxy<AppEnv["Bindings"]>["ctx"];
};

type TestRequestInit = {
  readonly method?: string;
  readonly body?: string;
  readonly headers?: Record<string, string>;
};

type TestUser = {
  readonly id: string;
  readonly token: string;
};

type SeedExpense = {
  readonly id: string;
  readonly userId: string;
  readonly postedAt: string;
  readonly amount?: number;
  readonly merchant?: string;
};

type TransactionListData = {
  readonly transactions: readonly { readonly id: string }[];
};

type ReportData = {
  readonly report: {
    readonly from: string;
    readonly to: string;
    readonly total: number;
    readonly points: readonly {
      readonly key: string;
      readonly amount: number;
    }[];
  };
};

type CashflowData = {
  readonly summary: {
    readonly currency: string;
    readonly income: number;
    readonly spending: number;
  };
};

type ExpectedReport = {
  readonly from: string;
  readonly to: string;
  readonly total: number;
  readonly points: readonly {
    readonly key: string;
    readonly amount: number;
  }[];
};

async function applyMigration(db: D1Database, path: string): Promise<void> {
  const sql = readFileSync(path, "utf8");
  for (const part of sql.split("--> statement-breakpoint")) {
    const statement = part.trim();
    if (statement) {
      await db.prepare(statement).run();
    }
  }
}

async function withApp(
  now: number,
  run: (context: AppContext) => Promise<void>,
  migrations: readonly string[] = MIGRATIONS,
  timezoneCatalog?: readonly string[],
): Promise<void> {
  const proxy = await getPlatformProxy<AppEnv["Bindings"]>({
    configPath: "test/wrangler.jsonc",
    persist: false,
    remoteBindings: false,
    envFiles: ["empty.env"],
  });

  try {
    for (const path of migrations) {
      await applyMigration(proxy.env.DB, path);
    }
    const env = proxy.env;
    const context: AppContext = {
      env,
      db: createDatabase(env.DB),
      app: createApp({
        imapClient: unusedImapClient,
        now: () => now,
        timezoneCatalog,
      }),
      ctx: proxy.ctx,
    };
    await run(context);
  } finally {
    await proxy.dispose();
  }
}

async function apiRequest<T>(
  context: AppContext,
  path: string,
  token: string,
  init: TestRequestInit = {},
): Promise<{ response: Response; body: Envelope<T> }> {
  const headers: Record<string, string> = { ...init.headers };
  headers.Cookie = `${SESSION_COOKIE_NAME}=${token}`;
  const response = await context.app.fetch(
    new Request(`http://localhost${path}`, { ...init, headers }),
    context.env,
    context.ctx,
  );
  return { response, body: (await response.json()) as Envelope<T> };
}

async function createUserPair(context: AppContext): Promise<{
  jakarta: TestUser;
  newYork: TestUser;
}> {
  const createUser = async (label: string): Promise<TestUser> => {
    const id = crypto.randomUUID();
    const token = `timezone-${label}-${crypto.randomUUID()}`;
    const realNow = Date.now();
    const realNowAt = isoFromEpoch(realNow);
    await context.db.insert(users).values({
      id,
      googleSub: `timezone-${label}-${id}`,
      email: `${label}@example.test`,
      createdAt: realNowAt,
      updatedAt: realNowAt,
    });
    await context.db.insert(sessions).values({
      tokenHash: await sha256Hex(token),
      userId: id,
      expiresAt: isoFromEpoch(realNow + SESSION_TTL_MS),
      createdAt: realNowAt,
    });
    return { id, token };
  };

  return {
    jakarta: await createUser("jakarta"),
    newYork: await createUser("new-york"),
  };
}

async function patchTimezone(
  context: AppContext,
  token: string,
  input: string,
  expected: string,
): Promise<void> {
  const { response, body } = await apiRequest<{
    user: { timezone: string };
  }>(context, "/auth/me", token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ timezone: input }),
  });
  expectEqual(response.status, 200, `${input} PATCH status`);
  expectEqual(body.data.user.timezone, expected, `${input} PATCH timezone`);
}

/** D1 rejects a statement with more than 100 bound variables. */
const SEED_INSERT_CHUNK = 5;

async function seedExpenses(
  context: AppContext,
  rows: readonly SeedExpense[],
): Promise<void> {
  const createdAt = nowIso();
  const values = rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    categoryId: null,
    rawEventId: null,
    incomeScheduleId: null,
    kind: "expense" as const,
    amount: row.amount ?? 1_000,
    currency: "IDR",
    merchant: row.merchant ?? null,
    postedAt: row.postedAt,
    origin: "manual" as const,
    externalRef: null,
    scheduledFor: null,
    createdAt,
    updatedAt: createdAt,
    deletedAt: null,
  }));
  for (let index = 0; index < values.length; index += SEED_INSERT_CHUNK) {
    await context.db
      .insert(transactions)
      .values(values.slice(index, index + SEED_INSERT_CHUNK));
  }
}

async function expectTransactionIds(
  context: AppContext,
  token: string,
  path: string,
  expected: readonly string[],
): Promise<void> {
  const { response, body } = await apiRequest<TransactionListData>(
    context,
    path,
    token,
  );
  expectEqual(response.status, 200, `${path} status`);
  expectEqual(body.message, "Transactions", `${path} message`);
  expectJson(
    body.data.transactions.map((transaction) => transaction.id),
    expected,
    `${path} transaction IDs`,
  );
}

async function expectReport(
  context: AppContext,
  token: string,
  path: string,
  expected: ExpectedReport,
): Promise<void> {
  const { response, body } = await apiRequest<ReportData>(context, path, token);
  expectEqual(response.status, 200, `${path} status`);
  expectEqual(body.message, "Spending report", `${path} message`);
  expectEqual(body.data.report.from, expected.from, `${path} from`);
  expectEqual(body.data.report.to, expected.to, `${path} to`);
  expectEqual(body.data.report.total, expected.total, `${path} total`);
  expectJson(
    body.data.report.points.map(({ key, amount }) => ({ key, amount })),
    expected.points,
    `${path} points`,
  );
}

async function expectCashflow(
  context: AppContext,
  token: string,
  income: number,
  spending: number,
): Promise<void> {
  const { response, body } = await apiRequest<CashflowData>(
    context,
    "/cashflow?period=month&currency=IDR",
    token,
  );
  expectEqual(response.status, 200, "cashflow status");
  expectEqual(body.message, "Cashflow summary", "cashflow message");
  expectEqual(body.data.summary.currency, "IDR", "cashflow currency");
  expectEqual(body.data.summary.income, income, "cashflow income");
  expectEqual(body.data.summary.spending, spending, "cashflow spending");
}

async function runLegacyMigrationTest(): Promise<void> {
  await withApp(
    Date.parse("2026-03-10T12:00:00.000Z"),
    async (context) => {
      const createdAt = nowIso();
      const legacyId = "timezone-legacy-user";
      await context.env.DB.prepare(
        "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      )
        .bind(
          legacyId,
          "timezone-legacy-google-sub",
          "timezone-legacy@example.test",
          createdAt,
          createdAt,
        )
        .run();
      await applyMigration(
        context.env.DB,
        "database/migrations/0014_luxuriant_katie_power.sql",
      );
      const legacy = await context.env.DB.prepare(
        "SELECT timezone FROM users WHERE id = ?",
      )
        .bind(legacyId)
        .first<{ timezone: string }>();
      expectEqual(
        legacy?.timezone,
        DEFAULT_USER_TIMEZONE,
        "legacy timezone backfill",
      );

      const insertedId = "timezone-default-insert-user";
      await context.env.DB.prepare(
        "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      )
        .bind(
          insertedId,
          "timezone-default-insert-google-sub",
          "timezone-default-insert@example.test",
          createdAt,
          createdAt,
        )
        .run();
      const inserted = await context.env.DB.prepare(
        "SELECT timezone FROM users WHERE id = ?",
      )
        .bind(insertedId)
        .first<{ timezone: string }>();
      expectEqual(
        inserted?.timezone,
        DEFAULT_USER_TIMEZONE,
        "inserted user timezone default",
      );
    },
    MIGRATIONS.slice(
      0,
      MIGRATIONS.findIndex((path) => path.includes("0014_")),
    ),
  );
}

async function runTransactionFilterTest(): Promise<void> {
  await withApp(Date.parse("2026-03-10T12:00:00.000Z"), async (context) => {
    const pair = await createUserPair(context);
    await patchTimezone(context, pair.newYork.token, "america/new_york", newYork);
    const rows = [
      { name: "mar1", postedAt: "2026-03-01T02:00:00.000Z" },
      { name: "mar8a", postedAt: "2026-03-08T02:00:00.000Z" },
      { name: "mar8b", postedAt: "2026-03-08T08:00:00.000Z" },
    ] as const;
    for (const [prefix, user] of [
      ["jakarta", pair.jakarta],
      ["ny", pair.newYork],
    ] as const) {
      await seedExpenses(
        context,
        rows.map((row) => ({
          id: `${prefix}-${row.name}`,
          userId: user.id,
          postedAt: row.postedAt,
          merchant: row.name,
        })),
      );
    }

    await expectTransactionIds(
      context,
      pair.jakarta.token,
      "/transactions?date=2026-03-08&limit=100",
      ["jakarta-mar8b", "jakarta-mar8a"],
    );
    await expectTransactionIds(
      context,
      pair.newYork.token,
      "/transactions?date=2026-03-08&limit=100",
      ["ny-mar8b"],
    );
    await expectTransactionIds(
      context,
      pair.jakarta.token,
      "/transactions?month=2026-03&limit=100",
      ["jakarta-mar8b", "jakarta-mar8a", "jakarta-mar1"],
    );
    await expectTransactionIds(
      context,
      pair.newYork.token,
      "/transactions?month=2026-03&limit=100",
      ["ny-mar8b", "ny-mar8a"],
    );
    await expectTransactionIds(
      context,
      pair.jakarta.token,
      "/transactions?month=2026-02&limit=100",
      [],
    );
    await expectTransactionIds(
      context,
      pair.newYork.token,
      "/transactions?month=2026-02&limit=100",
      ["ny-mar1"],
    );

    for (const [prefix, user] of [
      ["jakarta", pair.jakarta],
      ["ny", pair.newYork],
    ] as const) {
      await seedExpenses(context, [
        {
          id: `${prefix}-future`,
          userId: user.id,
          postedAt: "2027-01-15T05:00:00.000Z",
        },
      ]);
      await expectTransactionIds(
        context,
        user.token,
        "/transactions?month=2027-01&limit=100",
        [`${prefix}-future`],
      );
    }
  });
}

async function runReportAndCashflowTest(): Promise<void> {
  const reportNow = Date.parse("2026-03-01T02:00:00.000Z");
  await withApp(reportNow, async (context) => {
    const pair = await createUserPair(context);
    await patchTimezone(context, pair.newYork.token, "america/new_york", newYork);
    for (const [prefix, user] of [
      ["jakarta", pair.jakarta],
      ["ny", pair.newYork],
    ] as const) {
      await seedExpenses(context, [
        {
          id: `${prefix}-previous`,
          userId: user.id,
          postedAt: "2026-02-28T10:00:00.000Z",
          amount: 70,
        },
        {
          id: `${prefix}-current`,
          userId: user.id,
          postedAt: "2026-03-01T02:00:00.000Z",
          amount: 50,
        },
      ]);
    }

    const jakartaExpected: ExpectedReport = {
      from: "2026-03-01",
      to: "2026-03-31",
      total: 50,
      points: [{ key: "2026-03", amount: 50 }],
    };
    const newYorkExpected: ExpectedReport = {
      from: "2026-02-01",
      to: "2026-02-28",
      total: 120,
      points: [{ key: "2026-02", amount: 120 }],
    };
    await expectReport(
      context,
      pair.jakarta.token,
      "/reports/spending?groupBy=month&currency=IDR",
      jakartaExpected,
    );
    await expectReport(
      context,
      pair.newYork.token,
      "/reports/spending?groupBy=month&currency=IDR",
      newYorkExpected,
    );
    await expectCashflow(context, pair.jakarta.token, 0, 50);
    await expectCashflow(context, pair.newYork.token, 0, 120);

    for (const [prefix, user] of [
      ["jakarta", pair.jakarta],
      ["ny", pair.newYork],
    ] as const) {
      await seedExpenses(context, [
        {
          id: `${prefix}-after-now`,
          userId: user.id,
          postedAt: "2026-03-01T02:00:00.001Z",
          amount: 500,
        },
      ]);
    }
    await expectReport(
      context,
      pair.jakarta.token,
      "/reports/spending?groupBy=month&currency=IDR",
      jakartaExpected,
    );
    await expectReport(
      context,
      pair.newYork.token,
      "/reports/spending?groupBy=month&currency=IDR",
      newYorkExpected,
    );
    await expectCashflow(context, pair.jakarta.token, 0, 50);
    await expectCashflow(context, pair.newYork.token, 0, 120);
  });
}

async function runDstReportTest(): Promise<void> {
  await withApp(Date.parse("2026-03-10T12:00:00.000Z"), async (context) => {
    const pair = await createUserPair(context);
    await patchTimezone(context, pair.newYork.token, "america/new_york", newYork);
    await seedExpenses(context, [
      {
        id: "ny-dst-1",
        userId: pair.newYork.id,
        postedAt: "2026-03-08T06:30:00.000Z",
        amount: 100,
      },
      {
        id: "ny-dst-2",
        userId: pair.newYork.id,
        postedAt: "2026-03-08T07:30:00.000Z",
        amount: 200,
      },
      {
        id: "ny-dst-3",
        userId: pair.newYork.id,
        postedAt: "2026-03-09T03:30:00.000Z",
        amount: 400,
      },
      {
        id: "ny-dst-4",
        userId: pair.newYork.id,
        postedAt: "2026-03-09T04:00:00.000Z",
        amount: 800,
      },
    ]);
    await expectReport(
      context,
      pair.newYork.token,
      "/reports/spending?groupBy=day&from=2026-03-08&to=2026-03-09&currency=IDR",
      {
        from: "2026-03-08",
        to: "2026-03-09",
        total: 1_500,
        points: [
          { key: "2026-03-08", amount: 700 },
          { key: "2026-03-09", amount: 800 },
        ],
      },
    );
  });
}

async function runAllTimeDstReportTest(): Promise<void> {
  await withApp(Date.parse("2026-12-10T12:00:00.000Z"), async (context) => {
    const pair = await createUserPair(context);
    await patchTimezone(
      context,
      pair.newYork.token,
      "america/new_york",
      newYork,
    );
    await seedExpenses(context, [
      {
        id: "ny-all-dst-1",
        userId: pair.newYork.id,
        postedAt: "2026-03-08T06:30:00.000Z",
        amount: 100,
      },
      {
        id: "ny-all-dst-2",
        userId: pair.newYork.id,
        postedAt: "2026-03-08T07:30:00.000Z",
        amount: 200,
      },
      {
        id: "ny-all-dst-3",
        userId: pair.newYork.id,
        postedAt: "2026-11-01T05:30:00.000Z",
        amount: 300,
      },
      {
        id: "ny-all-dst-4",
        userId: pair.newYork.id,
        postedAt: "2026-11-01T06:30:00.000Z",
        amount: 400,
      },
      {
        id: "ny-all-dst-5",
        userId: pair.newYork.id,
        postedAt: "2026-11-02T04:30:00.000Z",
        amount: 500,
      },
      {
        id: "ny-all-dst-6",
        userId: pair.newYork.id,
        postedAt: "2026-11-02T05:00:00.000Z",
        amount: 600,
      },
      {
        id: "ny-all-dst-future",
        userId: pair.newYork.id,
        postedAt: "2026-12-11T05:00:00.000Z",
        amount: 9_000,
      },
    ]);
    await expectReport(
      context,
      pair.newYork.token,
      "/reports/spending?groupBy=day&period=all&currency=IDR",
      {
        from: "2026-03-08",
        to: "2026-12-10",
        total: 2_100,
        points: [
          { key: "2026-03-08", amount: 300 },
          { key: "2026-11-01", amount: 1_200 },
          { key: "2026-11-02", amount: 600 },
        ],
      },
    );
    await expectReport(
      context,
      pair.newYork.token,
      "/reports/spending?groupBy=week&period=all&currency=IDR",
      {
        from: "2026-03-08",
        to: "2026-12-10",
        total: 2_100,
        points: [
          { key: "2026-03-02", amount: 300 },
          { key: "2026-10-26", amount: 1_200 },
          { key: "2026-11-02", amount: 600 },
        ],
      },
    );
    await expectReport(
      context,
      pair.newYork.token,
      "/reports/spending?groupBy=month&period=all&currency=IDR",
      {
        from: "2026-03-08",
        to: "2026-12-10",
        total: 2_100,
        points: [
          { key: "2026-03", amount: 300 },
          { key: "2026-11", amount: 1_800 },
        ],
      },
    );
  });
}

async function runTimezoneCatalogTest(): Promise<void> {
  type CatalogData = {
    readonly timezones: readonly string[];
    readonly limit: number;
    readonly offset: number;
    readonly total: number;
    readonly hasMore: boolean;
  };

  const now = Date.parse("2026-03-10T12:00:00.000Z");
  const catalog = [
    "Asia/Tokyo",
    "Africa/Abidjan",
    "Europe/London",
    ...Array.from(
      { length: 55 },
      (_, index) => `Test/Zone${String(index).padStart(2, "0")}`,
    ),
  ];
  const sortedCatalog = [...catalog].sort();

  await withApp(
    now,
    async (context) => {
      async function request<T>(
        path: string,
      ): Promise<{ response: Response; body: Envelope<T> }> {
        const response = await context.app.fetch(
          new Request(`http://localhost${path}`),
          context.env,
          context.ctx,
        );
        return {
          response,
          body: (await response.json()) as Envelope<T>,
        };
      }

      const first = await request<CatalogData>(
        "/timezones?limit=50&offset=0",
      );
      expectEqual(first.response.status, 200, "catalog first page status");
      expectEqual(first.body.message, "Timezones", "catalog message");
      expectEqual(
        first.body.data.timezones.length,
        50,
        "catalog first page size",
      );
      expectEqual(first.body.data.limit, 50, "catalog first page limit");
      expectEqual(first.body.data.offset, 0, "catalog first page offset");
      expectEqual(
        first.body.data.total,
        catalog.length,
        "catalog first page total",
      );
      expectEqual(first.body.data.hasMore, true, "catalog first page hasMore");
      expectJson(
        Object.keys(first.body.data).sort(),
        ["hasMore", "limit", "offset", "timezones", "total"],
        "catalog response keys",
      );

      const second = await request<CatalogData>(
        "/timezones?limit=50&offset=50",
      );
      expectEqual(second.response.status, 200, "catalog second page status");
      expectEqual(
        second.body.data.timezones.length,
        catalog.length - 50,
        "catalog second page size",
      );
      expectEqual(second.body.data.offset, 50, "catalog second page offset");
      expectEqual(second.body.data.hasMore, false, "catalog second page hasMore");
      const combined = [
        ...first.body.data.timezones,
        ...second.body.data.timezones,
      ];
      expectJson(combined, sortedCatalog, "catalog pages are stable");
      expectEqual(
        new Set(combined).size,
        combined.length,
        "catalog pages have no duplicates",
      );

      const beyond = await request<CatalogData>(
        "/timezones?limit=50&offset=999",
      );
      expectEqual(beyond.response.status, 200, "catalog beyond status");
      expectJson(beyond.body.data.timezones, [], "catalog beyond items");
      expectEqual(beyond.body.data.offset, 999, "catalog beyond offset");
      expectEqual(
        beyond.body.data.total,
        catalog.length,
        "catalog beyond total",
      );
      expectEqual(beyond.body.data.hasMore, false, "catalog beyond hasMore");

      const search = await request<CatalogData>(
        "/timezones?search=tOkYo&include=UTC&limit=50&offset=0",
      );
      expectEqual(search.response.status, 200, "catalog search status");
      expectJson(
        search.body.data.timezones,
        ["Asia/Tokyo"],
        "catalog case-insensitive search",
      );
      expectEqual(search.body.data.total, 1, "catalog search total");
      expectEqual(search.body.data.hasMore, false, "catalog search hasMore");

      const included = await request<CatalogData>(
        "/timezones?include=UTC&limit=1&offset=0",
      );
      expectEqual(included.response.status, 200, "catalog include status");
      expectJson(
        included.body.data.timezones,
        ["UTC"],
        "catalog include is pinned first",
      );
      expectEqual(
        included.body.data.total,
        catalog.length + 1,
        "catalog include total",
      );
      expectEqual(included.body.data.hasMore, true, "catalog include hasMore");

      const includedSearch = await request<CatalogData>(
        "/timezones?search=utc&include=UTC&limit=50&offset=0",
      );
      expectJson(
        includedSearch.body.data.timezones,
        ["UTC"],
        "catalog include matches search",
      );
      expectEqual(
        includedSearch.body.data.total,
        1,
        "catalog include search total",
      );

      for (const path of [
        "/timezones?limit=51",
        "/timezones?limit=0",
        "/timezones?offset=-1",
        `/timezones?search=${"x".repeat(101)}`,
        "/timezones?include=Invalid%2FZone",
      ]) {
        const invalid = await request<{ issues?: unknown[] } | null>(path);
        expectEqual(invalid.response.status, 400, `${path} status`);
        expectEqual(
          Array.isArray(invalid.body.data?.issues),
          true,
          `${path} issues`,
        );
      }
    },
    [],
    catalog,
  );

  await withApp(
    now,
    async (context) => {
      const originalError = console.error;
      console.error = () => {};
      try {
        const response = await context.app.fetch(
          new Request("http://localhost/timezones"),
          context.env,
          context.ctx,
        );
        const body = (await response.json()) as Envelope<{
          requestId: string;
        }>;
        expectEqual(response.status, 500, "empty catalog status");
        expectEqual(
          body.message,
          "Something went wrong while processing this request",
          "empty catalog message",
        );
        expectEqual(
          typeof body.data.requestId,
          "string",
          "empty catalog request ID",
        );
      } finally {
        console.error = originalError;
      }
    },
    [],
    [],
  );
}

await runLegacyMigrationTest();
await runTransactionFilterTest();
await runReportAndCashflowTest();
await runDstReportTest();
await runAllTimeDstReportTest();
await runTimezoneCatalogTest();
console.log("timezone integration passed");
