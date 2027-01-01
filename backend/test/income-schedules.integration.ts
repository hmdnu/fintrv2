import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { getPlatformProxy, type PlatformProxy } from "wrangler";
import type { Hono } from "hono";
import { createDatabase, type Database } from "../database/client";
import { categories } from "../database/schema/categories.schema";
import { incomeSchedules } from "../database/schema/income-schedules.schema";
import { sessions } from "../database/schema/sessions.schema";
import { transactions } from "../database/schema/transactions.schema";
import { users } from "../database/schema/users.schema";
import { createApp } from "../src/app";
import { createIncomePostingService } from "../src/app.module";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
} from "../src/constants";
import type { AppEnv } from "../src/types/app-env.types";
import { sha256Hex } from "../src/libs/auth.lib";
import { isoFromEpoch, nowIso } from "../src/libs/time.lib";
import {
  getDueIncomeOccurrence,
  getIncomeScheduleMetadata,
  INCOME_MISSED_GRACE_MS,
  type IncomeOccurrence,
  type IncomeScheduleMetadata,
} from "../src/modules/income-schedules/income-schedule-occurrence";
import { unusedImapClient } from "./imap-client.stub";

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
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(
      `Assertion: ${message}; expected ${expectedJson}, received ${actualJson}`,
    );
  }
}

function expectOccurrence(
  actual: IncomeOccurrence | null,
  expected: IncomeOccurrence | null,
  message: string,
): void {
  if (actual === null || expected === null) {
    expectEqual(actual, expected, message);
    return;
  }
  expectEqual(actual.localDate, expected.localDate, `${message} local date`);
  expectEqual(
    isoFromEpoch(actual.postedAtEpochMs),
    isoFromEpoch(expected.postedAtEpochMs),
    `${message} posted instant`,
  );
}

function expectMetadata(
  actual: IncomeScheduleMetadata,
  expected: IncomeScheduleMetadata,
  message: string,
): void {
  expectEqual(
    actual.nextPostingEpochMs === null
      ? null
      : isoFromEpoch(actual.nextPostingEpochMs),
    expected.nextPostingEpochMs === null
      ? null
      : isoFromEpoch(expected.nextPostingEpochMs),
    `${message} next posting`,
  );
  expectEqual(
    actual.missedOccurrenceCount,
    expected.missedOccurrenceCount,
    `${message} missed count`,
  );
}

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
  "database/migrations/0019_dear_marvel_zombies.sql",
  "database/migrations/0020_workable_speedball.sql",
] as const;

const TZ = "Asia/Jakarta";
const NEW_YORK = "America/New_York";

expectOccurrence(
  getDueIncomeOccurrence(
    Date.parse("2026-02-28T03:00:00.000Z"),
    TZ,
    31,
    "09:15",
    Date.parse("2026-02-27T00:00:00.000Z"),
  ),
  {
    localDate: "2026-02-28",
    postedAtEpochMs: Date.parse("2026-02-28T02:15:00.000Z"),
  },
  "Jakarta short-month occurrence",
);
expectOccurrence(
  getDueIncomeOccurrence(
    Date.parse("2026-02-28T02:14:59.000Z"),
    TZ,
    31,
    "09:15",
    Date.parse("2026-02-27T00:00:00.000Z"),
  ),
  null,
  "Before scheduled instant",
);
expectOccurrence(
  getDueIncomeOccurrence(
    Date.parse("2026-02-28T02:15:00.000Z"),
    TZ,
    31,
    "09:15",
    Date.parse("2026-02-27T00:00:00.000Z"),
  ),
  {
    localDate: "2026-02-28",
    postedAtEpochMs: Date.parse("2026-02-28T02:15:00.000Z"),
  },
  "Exact scheduled instant",
);
expectOccurrence(
  getDueIncomeOccurrence(
    Date.parse("2026-02-28T04:00:00.000Z"),
    TZ,
    31,
    "09:15",
    Date.parse("2026-02-28T03:00:00.000Z"),
  ),
  null,
  "Created after occurrence",
);
expectOccurrence(
  getDueIncomeOccurrence(
    Date.parse("2026-03-02T03:00:00.000Z"),
    TZ,
    1,
    "09:00",
    Date.parse("2026-02-01T00:00:00.000Z"),
  ),
  null,
  "No previous-day catch-up",
);
expectOccurrence(
  getDueIncomeOccurrence(
    Date.parse("2028-02-29T03:00:00.000Z"),
    TZ,
    31,
    "09:15",
    Date.parse("2028-01-01T00:00:00.000Z"),
  ),
  {
    localDate: "2028-02-29",
    postedAtEpochMs: Date.parse("2028-02-29T02:15:00.000Z"),
  },
  "Leap February last day",
);
expectOccurrence(
  getDueIncomeOccurrence(
    Date.parse("2026-04-30T03:00:00.000Z"),
    TZ,
    31,
    "09:15",
    Date.parse("2026-03-01T00:00:00.000Z"),
  ),
  {
    localDate: "2026-04-30",
    postedAtEpochMs: Date.parse("2026-04-30T02:15:00.000Z"),
  },
  "April last day",
);
expectOccurrence(
  getDueIncomeOccurrence(
    Date.parse("2026-03-31T03:00:00.000Z"),
    TZ,
    31,
    "09:15",
    Date.parse("2026-03-01T00:00:00.000Z"),
  ),
  {
    localDate: "2026-03-31",
    postedAtEpochMs: Date.parse("2026-03-31T02:15:00.000Z"),
  },
  "Full month day 31",
);
expectOccurrence(
  getDueIncomeOccurrence(
    Date.parse("2026-03-08T08:00:00.000Z"),
    NEW_YORK,
    8,
    "02:30",
    Date.parse("2026-03-01T00:00:00.000Z"),
  ),
  {
    localDate: "2026-03-08",
    postedAtEpochMs: Date.parse("2026-03-08T07:30:00.000Z"),
  },
  "DST spring gap",
);
expectOccurrence(
  getDueIncomeOccurrence(
    Date.parse("2026-11-01T06:30:00.000Z"),
    NEW_YORK,
    1,
    "01:30",
    Date.parse("2026-10-01T00:00:00.000Z"),
  ),
  {
    localDate: "2026-11-01",
    postedAtEpochMs: Date.parse("2026-11-01T05:30:00.000Z"),
  },
  "DST fall overlap uses earlier instant",
);

expectEqual(
  INCOME_MISSED_GRACE_MS,
  5 * 60 * 1000,
  "Missed grace window",
);

expectMetadata(
  getIncomeScheduleMetadata(
    Date.parse("2026-02-28T03:00:00.000Z"),
    TZ,
    31,
    "09:15",
    Date.parse("2026-02-27T00:00:00.000Z"),
    Date.parse("2026-02-01T00:00:00.000Z"),
    new Set(),
  ),
  {
    nextPostingEpochMs: Date.parse("2026-02-28T02:15:00.000Z"),
    missedOccurrenceCount: 1,
  },
  "Current-day due occurrence stays next posting",
);
expectMetadata(
  getIncomeScheduleMetadata(
    Date.parse("2026-02-28T03:00:00.000Z"),
    TZ,
    31,
    "09:15",
    Date.parse("2026-02-27T00:00:00.000Z"),
    Date.parse("2026-02-01T00:00:00.000Z"),
    new Set(["2026-02-28"]),
  ),
  {
    nextPostingEpochMs: Date.parse("2026-03-31T02:15:00.000Z"),
    missedOccurrenceCount: 0,
  },
  "Posted current day advances one month",
);
expectMetadata(
  getIncomeScheduleMetadata(
    Date.parse("2026-02-28T02:15:00.000Z"),
    TZ,
    31,
    "09:15",
    Date.parse("2026-02-27T00:00:00.000Z"),
    Date.parse("2026-02-01T00:00:00.000Z"),
    new Set(),
  ),
  {
    nextPostingEpochMs: Date.parse("2026-02-28T02:15:00.000Z"),
    missedOccurrenceCount: 0,
  },
  "Occurrence exactly at now",
);
expectMetadata(
  getIncomeScheduleMetadata(
    Date.parse("2026-02-28T02:20:00.000Z"),
    TZ,
    31,
    "09:15",
    Date.parse("2026-02-27T00:00:00.000Z"),
    Date.parse("2026-02-01T00:00:00.000Z"),
    new Set(),
  ),
  {
    nextPostingEpochMs: Date.parse("2026-02-28T02:15:00.000Z"),
    missedOccurrenceCount: 0,
  },
  "Exactly five minutes is not missed",
);
expectMetadata(
  getIncomeScheduleMetadata(
    Date.parse("2026-02-28T02:20:00.001Z"),
    TZ,
    31,
    "09:15",
    Date.parse("2026-02-27T00:00:00.000Z"),
    Date.parse("2026-02-01T00:00:00.000Z"),
    new Set(),
  ),
  {
    nextPostingEpochMs: Date.parse("2026-02-28T02:15:00.000Z"),
    missedOccurrenceCount: 1,
  },
  "More than five minutes is missed",
);
expectMetadata(
  getIncomeScheduleMetadata(
    Date.parse("2026-04-30T03:00:00.000Z"),
    TZ,
    31,
    "09:15",
    Date.parse("2026-03-01T00:00:00.000Z"),
    Date.parse("2026-04-01T00:00:00.000Z"),
    new Set(),
  ),
  {
    nextPostingEpochMs: Date.parse("2026-04-30T02:15:00.000Z"),
    missedOccurrenceCount: 1,
  },
  "Short-month clamp keeps the clamped day",
);
expectMetadata(
  getIncomeScheduleMetadata(
    Date.parse("2026-03-08T08:00:00.000Z"),
    NEW_YORK,
    8,
    "02:30",
    Date.parse("2026-03-01T00:00:00.000Z"),
    Date.parse("2026-03-01T00:00:00.000Z"),
    new Set(),
  ),
  {
    nextPostingEpochMs: Date.parse("2026-03-08T07:30:00.000Z"),
    missedOccurrenceCount: 1,
  },
  "DST gap uses compatible disambiguation",
);
expectMetadata(
  getIncomeScheduleMetadata(
    Date.parse("2026-02-28T03:00:00.000Z"),
    TZ,
    31,
    "09:15",
    Date.parse("2026-02-28T03:00:00.000Z"),
    Date.parse("2026-02-28T03:00:00.000Z"),
    new Set(),
  ),
  {
    nextPostingEpochMs: Date.parse("2026-03-31T02:15:00.000Z"),
    missedOccurrenceCount: 0,
  },
  "Creation gate skips today's past occurrence",
);
expectMetadata(
  getIncomeScheduleMetadata(
    Date.parse("2026-02-20T03:00:00.000Z"),
    TZ,
    15,
    "09:15",
    Date.parse("2026-01-01T00:00:00.000Z"),
    Date.parse("2026-02-01T00:00:00.000Z"),
    new Set(),
  ),
  {
    nextPostingEpochMs: Date.parse("2026-03-15T02:15:00.000Z"),
    missedOccurrenceCount: 1,
  },
  "Earlier clamped day is not due now",
);
expectMetadata(
  getIncomeScheduleMetadata(
    Date.parse("2026-03-20T03:00:00.000Z"),
    TZ,
    15,
    "09:15",
    Date.parse("2026-01-01T00:00:00.000Z"),
    Date.parse("2026-03-16T00:00:00.000Z"),
    new Set(),
  ),
  {
    nextPostingEpochMs: Date.parse("2026-04-15T02:15:00.000Z"),
    missedOccurrenceCount: 0,
  },
  "Occurrences before the update are excluded",
);
expectMetadata(
  getIncomeScheduleMetadata(
    Date.parse("2026-02-02T03:00:00.000Z"),
    TZ,
    1,
    "09:00",
    Date.parse("2026-01-01T00:00:00.000Z"),
    Date.parse("2026-02-01T00:00:00.000Z"),
    new Set(["2026-03-01", "2026-04-01"]),
  ),
  {
    nextPostingEpochMs: Date.parse("2026-05-01T02:00:00.000Z"),
    missedOccurrenceCount: 1,
  },
  "Posted months consume the candidate window",
);

const blockedLocalDates = new Set<string>();
for (let month = 3; month <= 12; month += 1) {
  blockedLocalDates.add(`2026-${String(month).padStart(2, "0")}-01`);
}
blockedLocalDates.add("2027-01-01");
blockedLocalDates.add("2027-02-01");
expectMetadata(
  getIncomeScheduleMetadata(
    Date.parse("2026-02-02T03:00:00.000Z"),
    TZ,
    1,
    "09:00",
    Date.parse("2026-01-01T00:00:00.000Z"),
    Date.parse("2026-02-01T00:00:00.000Z"),
    blockedLocalDates,
  ),
  {
    nextPostingEpochMs: Date.parse("2027-03-01T02:00:00.000Z"),
    missedOccurrenceCount: 1,
  },
  "Candidate evaluation is bounded by posted dates",
);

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

type TestUser = {
  readonly id: string;
  readonly token: string;
};

type TestRequestInit = {
  readonly method?: string;
  readonly body?: string;
  readonly headers?: Record<string, string>;
};

type ErrorIssue = {
  readonly code?: string;
  readonly path: (string | number)[];
  readonly message?: string;
};

type ErrorData = {
  readonly issues?: readonly ErrorIssue[];
  readonly reason?: string;
};

type ScheduleJson = {
  readonly id: string;
  readonly categoryId: string | null;
  readonly amount: number;
  readonly amountFormatted: string;
  readonly currency: string;
  readonly description: string;
  readonly dayOfMonth: number;
  readonly timeOfDay: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly nextPostingAt: string | null;
  readonly missedOccurrenceCount: number;
};

type ScheduleData = { readonly schedule: ScheduleJson };
type ScheduleListData = { readonly schedules: readonly ScheduleJson[] };

type Schema = {
  readonly type?: string | string[];
  readonly required?: string[];
  readonly pattern?: string;
  readonly minimum?: number;
  readonly minProperties?: number;
  readonly properties?: Record<string, Schema>;
  readonly items?: Schema;
};

type OperationDetail = {
  readonly operationId?: string;
  readonly security?: unknown;
  readonly requestBody?: {
    readonly required?: boolean;
    readonly content?: Record<string, { readonly schema?: Schema }>;
  };
  readonly responses?: Record<
    string,
    { readonly content?: Record<string, { readonly schema?: Schema }> }
  >;
};

type OpenApiDocument = {
  readonly paths?: Record<
    string,
    Record<string, OperationDetail | undefined> | undefined
  >;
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
    const context: AppContext = {
      env: proxy.env,
      db: createDatabase(proxy.env.DB),
      app: createApp({
        imapClient: unusedImapClient,
        now: () => now,
      }),
      ctx: proxy.ctx,
    };
    await run(context);
  } finally {
    await proxy.dispose();
  }
}

async function request<T>(
  context: AppContext,
  path: string,
  token: string | null,
  init: TestRequestInit = {},
): Promise<{ response: Response; body: Envelope<T> }> {
  const headers: Record<string, string> = { ...init.headers };
  if (token !== null) {
    headers.Cookie = `${SESSION_COOKIE_NAME}=${token}`;
  }
  if (init.body !== undefined) {
    headers["Content-Type"] ??= "application/json";
  }
  const response = await context.app.fetch(
    new Request(`http://localhost${path}`, { ...init, headers }),
    context.env,
    context.ctx,
  );
  return {
    response,
    body: (await response.json()) as Envelope<T>,
  };
}

async function createUser(
  context: AppContext,
  label: string,
  timeZone = TZ,
): Promise<TestUser> {
  const id = crypto.randomUUID();
  const token = `income-schedule-${label}-${crypto.randomUUID()}`;
  const realNow = Date.now();
  const createdAt = isoFromEpoch(realNow);
  await context.db.insert(users).values({
    id,
    googleSub: `income-schedule-${label}`,
    email: `income-schedule-${label}@example.test`,
    timezone: timeZone,
    createdAt,
    updatedAt: createdAt,
  });
  await context.db.insert(sessions).values({
    tokenHash: await sha256Hex(token),
    userId: id,
    expiresAt: isoFromEpoch(realNow + SESSION_TTL_MS),
    createdAt,
  });
  return { id, token };
}

async function createCategory(
  context: AppContext,
  userId: string,
  name: string,
  kind: "income" | "expense",
): Promise<string> {
  const id = crypto.randomUUID();
  const now = nowIso();
  await context.db.insert(categories).values({
    id,
    userId,
    name,
    kind,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

async function runMigrationTest(): Promise<void> {
  const preMigration = MIGRATIONS.slice(
    0,
    MIGRATIONS.findIndex((path) => path.includes("0015_")),
  );
  await withApp(
    Date.parse("2026-02-28T03:00:00.000Z"),
    async (context) => {
      const now = nowIso();
      await context.env.DB.prepare(
        "INSERT INTO users (id, google_sub, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      )
        .bind(
          "legacy-income-schedule-user",
          "legacy-income-schedule-sub",
          "legacy-income-schedule@example.test",
          now,
          now,
        )
        .run();
      await context.env.DB.prepare(
        "INSERT INTO income_schedules (id, user_id, category_id, amount, currency, description, day_of_month, created_at, updated_at) VALUES (?, ?, NULL, 125000, 'IDR', 'Legacy salary', 31, ?, ?)",
      )
        .bind(
          "legacy-income-schedule",
          "legacy-income-schedule-user",
          now,
          now,
        )
        .run();

      await applyMigration(
        context.env.DB,
        "database/migrations/0015_low_korg.sql",
      );

      const legacy = await context.env.DB.prepare(
        "SELECT time_of_day, deleted_at FROM income_schedules WHERE id = ?",
      )
        .bind("legacy-income-schedule")
        .first<{ time_of_day: string; deleted_at: string | null }>();
      expectEqual(
        legacy?.time_of_day,
        "00:00",
        "Legacy schedule time backfill",
      );
      expectEqual(
        legacy?.deleted_at,
        null,
        "Legacy schedule deletion default",
      );

      let invalidRejected = false;
      try {
        await context.env.DB.prepare(
          "UPDATE income_schedules SET time_of_day = '24:00' WHERE id = ?",
        )
          .bind("legacy-income-schedule")
          .run();
      } catch {
        invalidRejected = true;
      }
      expectEqual(invalidRejected, true, "HH:mm check rejected 24:00");
      await context.env.DB.prepare(
        "UPDATE income_schedules SET time_of_day = '23:59' WHERE id = ?",
      )
        .bind("legacy-income-schedule")
        .run();

      const occurrenceIndex = await context.env.DB.prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'transactions_schedule_occurrence_unique'",
      ).first<{ sql: string }>();
      const indexSql = occurrenceIndex?.sql ?? "";
      expectEqual(
        indexSql.includes("income_schedule_id"),
        true,
        "Occurrence index schedule column",
      );
      expectEqual(
        indexSql.includes("scheduled_for"),
        true,
        "Occurrence index occurrence column",
      );
    },
    preMigration,
  );
}

async function runCrudTest(): Promise<void> {
  const fixedNow = Date.parse("2026-02-28T03:00:00.000Z");
  await withApp(fixedNow, async (context) => {
    const userA = await createUser(context, "crud-a");
    const userB = await createUser(context, "crud-b");
    const incomeCategoryId = await createCategory(
      context,
      userA.id,
      "Salary",
      "income",
    );
    const expenseCategoryId = await createCategory(
      context,
      userA.id,
      "Food",
      "expense",
    );
    const otherIncomeCategoryId = await createCategory(
      context,
      userB.id,
      "Other salary",
      "income",
    );

    const unauthenticated: Array<{
      readonly method: string;
      readonly path: string;
      readonly body?: string;
    }> = [
      { method: "GET", path: "/income-schedules" },
      {
        method: "POST",
        path: "/income-schedules",
        body: JSON.stringify({
          amount: 1,
          description: "x",
          dayOfMonth: 1,
          timeOfDay: "00:00",
        }),
      },
      { method: "GET", path: "/income-schedules/missing" },
      {
        method: "PATCH",
        path: "/income-schedules/missing",
        body: JSON.stringify({ amount: 2 }),
      },
      { method: "DELETE", path: "/income-schedules/missing" },
    ];
    for (const item of unauthenticated) {
      const result = await request<null>(
        context,
        item.path,
        null,
        { method: item.method, body: item.body },
      );
      expectEqual(
        result.response.status,
        401,
        `${item.method} ${item.path} auth status`,
      );
      expectEqual(
        result.body.message,
        "Unauthorized",
        `${item.method} ${item.path} auth message`,
      );
    }

    const created = await request<ScheduleData>(
      context,
      "/income-schedules",
      userA.token,
      {
        method: "POST",
        body: JSON.stringify({
          categoryId: incomeCategoryId,
          amount: 125000,
          currency: "IDR",
          description: "Monthly salary",
          dayOfMonth: 31,
          timeOfDay: "09:15",
        }),
      },
    );
    expectEqual(created.response.status, 201, "Create status");
    expectEqual(
      created.body.message,
      "Income schedule created",
      "Create message",
    );
    const primary = created.body.data.schedule;
    expectEqual(primary.amount, 125000, "Create amount");
    expectEqual(
      primary.amountFormatted,
      "Rp 125.000",
      "Create formatted amount",
    );
    expectEqual(primary.currency, "IDR", "Create currency");
    expectEqual(primary.categoryId, incomeCategoryId, "Create category");
    expectEqual(primary.description, "Monthly salary", "Create description");
    expectEqual(primary.dayOfMonth, 31, "Create day");
    expectEqual(primary.timeOfDay, "09:15", "Create time");
    expectEqual(
      primary.createdAt,
      isoFromEpoch(fixedNow),
      "Create timestamp uses app clock",
    );
    expectJsonEqual(
      Object.keys(primary).sort(),
      [
        "amount",
        "amountFormatted",
        "categoryId",
        "createdAt",
        "currency",
        "dayOfMonth",
        "description",
        "id",
        "missedOccurrenceCount",
        "nextPostingAt",
        "timeOfDay",
        "updatedAt",
      ],
      "Create response keys",
    );

    for (const timeOfDay of ["24:00", "09:60", "9:00", "09:00:00"]) {
      const invalid = await request<ErrorData>(
        context,
        "/income-schedules",
        userA.token,
        {
          method: "POST",
          body: JSON.stringify({
            amount: 1000,
            description: "Invalid time",
            dayOfMonth: 1,
            timeOfDay,
          }),
        },
      );
      expectEqual(
        invalid.response.status,
        400,
        `${timeOfDay} validation status`,
      );
      expectEqual(
        invalid.body.data?.issues?.length,
        1,
        `${timeOfDay} issue count`,
      );
      expectJsonEqual(
        invalid.body.data?.issues?.[0]?.path,
        ["timeOfDay"],
        `${timeOfDay} issue path`,
      );
    }

    const malformed = await request<ErrorData>(
      context,
      "/income-schedules",
      userA.token,
      { method: "POST", body: "{" },
    );
    expectEqual(malformed.response.status, 400, "Malformed JSON status");

    for (const [label, payload] of [
      [
        "day 0",
        {
          amount: 1000,
          description: "Invalid day",
          dayOfMonth: 0,
          timeOfDay: "09:00",
        },
      ],
      [
        "day 32",
        {
          amount: 1000,
          description: "Invalid day",
          dayOfMonth: 32,
          timeOfDay: "09:00",
        },
      ],
      [
        "zero amount",
        {
          amount: 0,
          description: "Invalid amount",
          dayOfMonth: 1,
          timeOfDay: "09:00",
        },
      ],
      [
        "blank description",
        {
          amount: 1000,
          description: "   ",
          dayOfMonth: 1,
          timeOfDay: "09:00",
        },
      ],
    ] as const) {
      const invalid = await request<ErrorData>(
        context,
        "/income-schedules",
        userA.token,
        { method: "POST", body: JSON.stringify(payload) },
      );
      expectEqual(invalid.response.status, 400, `${label} status`);
    }

    const emptyPatch = await request<ErrorData>(
      context,
      `/income-schedules/${primary.id}`,
      userA.token,
      { method: "PATCH", body: "{}" },
    );
    expectEqual(emptyPatch.response.status, 400, "Empty patch status");

    const expenseCategory = await request<ErrorData>(
      context,
      "/income-schedules",
      userA.token,
      {
        method: "POST",
        body: JSON.stringify({
          categoryId: expenseCategoryId,
          amount: 1000,
          description: "Wrong category",
          dayOfMonth: 1,
          timeOfDay: "09:00",
        }),
      },
    );
    expectEqual(expenseCategory.response.status, 400, "Expense category status");
    expectEqual(
      expenseCategory.body.data?.reason,
      "category_kind_mismatch",
      "Expense category reason",
    );

    const otherCategory = await request<ErrorData>(
      context,
      "/income-schedules",
      userA.token,
      {
        method: "POST",
        body: JSON.stringify({
          categoryId: otherIncomeCategoryId,
          amount: 1000,
          description: "Other user's category",
          dayOfMonth: 1,
          timeOfDay: "09:00",
        }),
      },
    );
    expectEqual(otherCategory.response.status, 400, "Other category status");
    expectEqual(
      otherCategory.body.data?.reason,
      "invalid_category",
      "Other category reason",
    );

    const update = await request<ScheduleData>(
      context,
      `/income-schedules/${primary.id}`,
      userA.token,
      {
        method: "PATCH",
        body: JSON.stringify({
          amount: 150000,
          dayOfMonth: 30,
          description: "Updated salary",
          timeOfDay: "10:45",
        }),
      },
    );
    expectEqual(update.response.status, 200, "Update status");
    expectEqual(update.body.message, "Income schedule updated", "Update message");
    expectEqual(update.body.data.schedule.amount, 150000, "Update amount");
    expectEqual(
      update.body.data.schedule.amountFormatted,
      "Rp 150.000",
      "Update formatted amount",
    );
    expectEqual(update.body.data.schedule.dayOfMonth, 30, "Update day");
    expectEqual(update.body.data.schedule.timeOfDay, "10:45", "Update time");

    const updateExpenseCategory = await request<ErrorData>(
      context,
      `/income-schedules/${primary.id}`,
      userA.token,
      {
        method: "PATCH",
        body: JSON.stringify({ categoryId: expenseCategoryId }),
      },
    );
    expectEqual(
      updateExpenseCategory.response.status,
      400,
      "Update expense category status",
    );
    expectEqual(
      updateExpenseCategory.body.data?.reason,
      "category_kind_mismatch",
      "Update expense category reason",
    );

    const crossTenant = await request<ErrorData>(
      context,
      `/income-schedules/${primary.id}`,
      userB.token,
    );
    expectEqual(crossTenant.response.status, 404, "Cross-tenant GET status");
    expectEqual(
      crossTenant.body.data?.reason,
      "income_schedule_not_found",
      "Cross-tenant GET reason",
    );

    const earlier = await request<ScheduleData>(
      context,
      "/income-schedules",
      userA.token,
      {
        method: "POST",
        body: JSON.stringify({
          amount: 1000,
          description: "Day one early",
          dayOfMonth: 1,
          timeOfDay: "09:00",
        }),
      },
    );
    const later = await request<ScheduleData>(
      context,
      "/income-schedules",
      userA.token,
      {
        method: "POST",
        body: JSON.stringify({
          amount: 1000,
          description: "Day one later",
          dayOfMonth: 1,
          timeOfDay: "10:00",
        }),
      },
    );
    const otherUserSchedule = await request<ScheduleData>(
      context,
      "/income-schedules",
      userB.token,
      {
        method: "POST",
        body: JSON.stringify({
          amount: 2000,
          description: "Other user schedule",
          dayOfMonth: 2,
          timeOfDay: "08:00",
        }),
      },
    );
    expectEqual(earlier.response.status, 201, "Earlier schedule status");
    expectEqual(later.response.status, 201, "Later schedule status");
    expectEqual(
      otherUserSchedule.response.status,
      201,
      "Other user schedule status",
    );

    const list = await request<ScheduleListData>(
      context,
      "/income-schedules",
      userA.token,
    );
    expectEqual(list.response.status, 200, "List status");
    expectEqual(list.body.message, "Income schedules", "List message");
    expectJsonEqual(
      list.body.data.schedules.map((schedule) => schedule.id),
      [
        earlier.body.data.schedule.id,
        later.body.data.schedule.id,
        primary.id,
      ],
      "List ordering and tenant scope",
    );

    const otherList = await request<ScheduleListData>(
      context,
      "/income-schedules",
      userB.token,
    );
    expectJsonEqual(
      otherList.body.data.schedules.map((schedule) => schedule.id),
      [otherUserSchedule.body.data.schedule.id],
      "Other user list scope",
    );

    const blockedKindChange = await request<ErrorData>(
      context,
      `/categories/${incomeCategoryId}`,
      userA.token,
      {
        method: "PATCH",
        body: JSON.stringify({ kind: "expense" }),
      },
    );
    expectEqual(
      blockedKindChange.response.status,
      409,
      "Active schedule category kind status",
    );
    expectEqual(
      blockedKindChange.body.data?.reason,
      "category_in_use",
      "Active schedule category kind reason",
    );
    const blockedCategoryDelete = await request<ErrorData>(
      context,
      `/categories/${incomeCategoryId}`,
      userA.token,
      { method: "DELETE" },
    );
    expectEqual(
      blockedCategoryDelete.response.status,
      409,
      "Active schedule category delete status",
    );
    expectEqual(
      blockedCategoryDelete.body.data?.reason,
      "category_in_use",
      "Active schedule category delete reason",
    );

    const removed = await request<null>(
      context,
      `/income-schedules/${earlier.body.data.schedule.id}`,
      userA.token,
      { method: "DELETE" },
    );
    expectEqual(removed.response.status, 200, "Delete status");
    expectEqual(removed.body.message, "Income schedule deleted", "Delete message");
    expectEqual(removed.body.data, null, "Delete data");
    const missing = await request<ErrorData>(
      context,
      `/income-schedules/${earlier.body.data.schedule.id}`,
      userA.token,
    );
    expectEqual(missing.response.status, 404, "Deleted GET status");
    const afterDelete = await request<ScheduleListData>(
      context,
      "/income-schedules",
      userA.token,
    );
    expectEqual(
      afterDelete.body.data.schedules.some(
        (schedule) => schedule.id === earlier.body.data.schedule.id,
      ),
      false,
      "Deleted schedule remains in list",
    );
    const deletedRow = await context.env.DB.prepare(
      "SELECT deleted_at FROM income_schedules WHERE id = ?",
    )
      .bind(earlier.body.data.schedule.id)
      .first<{ deleted_at: string | null }>();
    expectEqual(
      typeof deletedRow?.deleted_at,
      "string",
      "Delete must be soft",
    );

    const primaryDelete = await request<null>(
      context,
      `/income-schedules/${primary.id}`,
      userA.token,
      { method: "DELETE" },
    );
    expectEqual(primaryDelete.response.status, 200, "Primary delete status");
    const allowedKindChange = await request<ScheduleData>(
      context,
      `/categories/${incomeCategoryId}`,
      userA.token,
      {
        method: "PATCH",
        body: JSON.stringify({ kind: "expense" }),
      },
    );
    expectEqual(
      allowedKindChange.response.status,
      200,
      "Soft-deleted schedule category kind status",
    );
    const allowedCategoryDelete = await request<null>(
      context,
      `/categories/${incomeCategoryId}`,
      userA.token,
      { method: "DELETE" },
    );
    expectEqual(
      allowedCategoryDelete.response.status,
      200,
      "Soft-deleted schedule category delete status",
    );
  });
}

type ScheduleSeed = {
  readonly id?: string;
  readonly userId: string;
  readonly categoryId?: string | null;
  readonly amount?: number;
  readonly description?: string;
  readonly dayOfMonth: number;
  readonly timeOfDay: string;
  readonly createdAt: string;
  readonly updatedAt?: string;
  readonly deletedAt?: string | null;
};

async function insertSchedule(
  context: AppContext,
  seed: ScheduleSeed,
): Promise<string> {
  const id = seed.id ?? crypto.randomUUID();
  await context.db.insert(incomeSchedules).values({
    id,
    userId: seed.userId,
    categoryId: seed.categoryId ?? null,
    amount: seed.amount ?? 125000,
    currency: "IDR",
    description: seed.description ?? "Scheduled salary",
    dayOfMonth: seed.dayOfMonth,
    timeOfDay: seed.timeOfDay,
    createdAt: seed.createdAt,
    updatedAt: seed.updatedAt ?? seed.createdAt,
    deletedAt: seed.deletedAt ?? null,
  });
  return id;
}

async function runPostingTest(): Promise<void> {
  const fixedNow = Date.parse("2026-02-28T03:00:00.000Z");
  const occurrenceCreatedAt = "2026-02-27T00:00:00.000Z";

  await withApp(fixedNow, async (context) => {
    const user = await createUser(context, "posting");
    const scheduleId = await insertSchedule(context, {
      id: "posting-primary-schedule",
      userId: user.id,
      description: "Monthly salary",
      dayOfMonth: 31,
      timeOfDay: "09:15",
      createdAt: occurrenceCreatedAt,
    });
    let now = fixedNow;
    const posting = createIncomePostingService({
      imapClient: unusedImapClient,
      now: () => now,
    });

    const first = await posting.postDue(context.env);
    expectJsonEqual(
      first,
      { schedules: 1, due: 1, posted: 1, alreadyPosted: 0, failed: 0 },
      "First posting summary",
    );
    const rows = await context.db
      .select()
      .from(transactions)
      .where(eq(transactions.incomeScheduleId, scheduleId));
    expectEqual(rows.length, 1, "First posting row count");
    const row = rows[0];
    if (!row) {
      throw new Error("Missing posted scheduled income");
    }
    expectJsonEqual(
      {
        kind: row.kind,
        origin: row.origin,
        amount: row.amount,
        currency: row.currency,
        scheduledFor: row.scheduledFor,
        postedAt: row.postedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        merchant: row.merchant,
        rawEventId: row.rawEventId,
        externalRef: row.externalRef,
        deletedAt: row.deletedAt,
      },
      {
        kind: "income",
        origin: "scheduled",
        amount: 125000,
        currency: "IDR",
        scheduledFor: "2026-02-28",
        postedAt: "2026-02-28T02:15:00.000Z",
        createdAt: "2026-02-28T03:00:00.000Z",
        updatedAt: "2026-02-28T03:00:00.000Z",
        merchant: null,
        rawEventId: null,
        externalRef: null,
        deletedAt: null,
      },
      "Posted scheduled transaction fields",
    );

    const repeat = await posting.postDue(context.env);
    expectJsonEqual(
      repeat,
      { schedules: 1, due: 1, posted: 0, alreadyPosted: 1, failed: 0 },
      "Repeated posting summary",
    );

    await context.db
      .update(users)
      .set({ timezone: "Asia/Shanghai" })
      .where(eq(users.id, user.id));
    const timezoneChange = await posting.postDue(context.env);
    expectJsonEqual(
      timezoneChange,
      { schedules: 1, due: 1, posted: 0, alreadyPosted: 1, failed: 0 },
      "Timezone change posting summary",
    );

    await context.db
      .update(incomeSchedules)
      .set({ timeOfDay: "08:00" })
      .where(eq(incomeSchedules.id, scheduleId));
    const timeChange = await posting.postDue(context.env);
    expectEqual(timeChange.posted, 0, "Time edit reposted same date");
    expectEqual(timeChange.alreadyPosted, 1, "Time edit conflict count");

    now = Date.parse("2026-03-31T04:00:00.000Z");
    const nextMonth = await posting.postDue(context.env);
    expectJsonEqual(
      nextMonth,
      { schedules: 1, due: 1, posted: 1, alreadyPosted: 0, failed: 0 },
      "Next-month posting summary",
    );
    const allRows = await context.db
      .select({ scheduledFor: transactions.scheduledFor })
      .from(transactions)
      .where(eq(transactions.incomeScheduleId, scheduleId));
    expectJsonEqual(
      allRows.map((item) => item.scheduledFor).sort(),
      ["2026-02-28", "2026-03-31"],
      "Distinct monthly occurrence keys",
    );

    await context.db
      .update(incomeSchedules)
      .set({ deletedAt: "2026-03-31T04:00:00.000Z" })
      .where(eq(incomeSchedules.id, scheduleId));
    now = Date.parse("2026-04-30T04:00:00.000Z");
    const deleted = await posting.postDue(context.env);
    expectJsonEqual(
      deleted,
      { schedules: 0, due: 0, posted: 0, alreadyPosted: 0, failed: 0 },
      "Soft-deleted schedule summary",
    );

    let hardDeleteRejected = false;
    try {
      await context.db
        .delete(incomeSchedules)
        .where(eq(incomeSchedules.id, scheduleId));
    } catch {
      hardDeleteRejected = true;
    }
    expectEqual(hardDeleteRejected, true, "Posted schedule hard delete");
  });

  await withApp(fixedNow, async (context) => {
    const user = await createUser(context, "posting-legacy-key");
    const scheduleId = await insertSchedule(context, {
      id: "posting-legacy-schedule",
      userId: user.id,
      dayOfMonth: 28,
      timeOfDay: "09:15",
      createdAt: occurrenceCreatedAt,
    });
    const legacyKey = "2026-02-28T00:00:00.000Z";
    const executionTimestamp = "2026-02-28T03:00:00.000Z";
    await context.db.insert(transactions).values({
      id: "posting-legacy-transaction",
      userId: user.id,
      categoryId: null,
      rawEventId: null,
      incomeScheduleId: scheduleId,
      kind: "income",
      amount: 125000,
      currency: "IDR",
      merchant: null,
      postedAt: "2026-02-28T02:15:00.000Z",
      origin: "scheduled",
      parserId: null,
      externalRef: null,
      scheduledFor: legacyKey,
      createdAt: executionTimestamp,
      updatedAt: executionTimestamp,
      deletedAt: null,
    });
    let now = fixedNow;
    const posting = createIncomePostingService({
      imapClient: unusedImapClient,
      now: () => now,
    });

    const first = await posting.postDue(context.env);
    expectJsonEqual(
      first,
      { schedules: 1, due: 1, posted: 0, alreadyPosted: 1, failed: 0 },
      "Legacy occurrence first summary",
    );
    const repeat = await posting.postDue(context.env);
    expectJsonEqual(
      repeat,
      { schedules: 1, due: 1, posted: 0, alreadyPosted: 1, failed: 0 },
      "Legacy occurrence repeat summary",
    );
    const legacyRows = await context.db
      .select()
      .from(transactions)
      .where(eq(transactions.incomeScheduleId, scheduleId));
    expectEqual(legacyRows.length, 1, "Legacy occurrence row count");
    expectEqual(
      legacyRows[0]?.id,
      "posting-legacy-transaction",
      "Legacy occurrence row preserved",
    );
    expectEqual(
      legacyRows[0]?.scheduledFor,
      legacyKey,
      "Legacy occurrence format preserved",
    );

    now = Date.parse("2026-03-28T04:00:00.000Z");
    const nextMonth = await posting.postDue(context.env);
    expectJsonEqual(
      nextMonth,
      { schedules: 1, due: 1, posted: 1, alreadyPosted: 0, failed: 0 },
      "Legacy occurrence next-month summary",
    );
    const occurrenceRows = await context.db
      .select({ scheduledFor: transactions.scheduledFor })
      .from(transactions)
      .where(eq(transactions.incomeScheduleId, scheduleId));
    expectJsonEqual(
      occurrenceRows.map((row) => row.scheduledFor).sort(),
      [legacyKey, "2026-03-28"],
      "Legacy and next-month occurrence keys",
    );
  });

  await withApp(fixedNow, async (context) => {
    const user = await createUser(context, "posting-concurrent");
    const scheduleId = await insertSchedule(context, {
      userId: user.id,
      dayOfMonth: 28,
      timeOfDay: "09:15",
      createdAt: occurrenceCreatedAt,
    });
    const posting = createIncomePostingService({
      imapClient: unusedImapClient,
      now: () => fixedNow,
    });
    const summaries = await Promise.all([
      posting.postDue(context.env),
      posting.postDue(context.env),
    ]);
    const rowCount = await context.env.DB.prepare(
      "SELECT COUNT(*) AS count FROM transactions WHERE income_schedule_id = ?",
    )
      .bind(scheduleId)
      .first<{ count: number }>();
    expectEqual(rowCount?.count, 1, "Concurrent posting row count");
    expectEqual(
      summaries.reduce((total, summary) => total + summary.posted, 0),
      1,
      "Concurrent posted count",
    );
    expectEqual(
      summaries.reduce(
        (total, summary) => total + summary.alreadyPosted,
        0,
      ),
      1,
      "Concurrent duplicate count",
    );
  });

  await withApp(fixedNow, async (context) => {
    const invalidUser = await createUser(
      context,
      "posting-invalid-zone",
      "Mars/Olympus",
    );
    const validUser = await createUser(context, "posting-valid-after-error");
    await insertSchedule(context, {
      userId: invalidUser.id,
      dayOfMonth: 28,
      timeOfDay: "09:15",
      createdAt: occurrenceCreatedAt,
    });
    await insertSchedule(context, {
      userId: validUser.id,
      dayOfMonth: 28,
      timeOfDay: "09:15",
      createdAt: occurrenceCreatedAt,
    });
    const posting = createIncomePostingService({
      imapClient: unusedImapClient,
      now: () => fixedNow,
    });
    const summary = await posting.postDue(context.env);
    expectJsonEqual(
      summary,
      { schedules: 2, due: 1, posted: 1, alreadyPosted: 0, failed: 1 },
      "Per-schedule failure isolation",
    );
  });
}

async function runAggregateTest(): Promise<void> {
  const fixedNow = Date.parse("2026-02-28T03:00:00.000Z");
  await withApp(fixedNow, async (context) => {
    const user = await createUser(context, "aggregate");
    const categoryId = await createCategory(
      context,
      user.id,
      "Salary aggregate",
      "income",
    );
    const scheduleId = await insertSchedule(context, {
      userId: user.id,
      categoryId,
      amount: 125000,
      dayOfMonth: 31,
      timeOfDay: "09:15",
      createdAt: "2026-02-27T00:00:00.000Z",
    });
    const posting = createIncomePostingService({
      imapClient: unusedImapClient,
      now: () => fixedNow,
    });
    const summary = await posting.postDue(context.env);
    expectEqual(summary.posted, 1, "Aggregate posting count");

    const transactionList = await request<{
      transactions: Array<{
        id: string;
        origin: string;
        amount: number;
        amountFormatted: string;
      }>;
    }>(context, "/transactions?limit=100", user.token);
    expectEqual(transactionList.response.status, 200, "Transactions status");
    expectEqual(
      transactionList.body.data.transactions.length,
      1,
      "Transactions count",
    );
    const posted = transactionList.body.data.transactions[0];
    expectEqual(posted?.origin, "scheduled", "Transaction origin");
    expectEqual(posted?.amount, 125000, "Transaction amount");
    expectEqual(
      posted?.amountFormatted,
      "Rp 125.000",
      "Transaction formatted amount",
    );
    if (!posted) {
      throw new Error("Missing posted transaction response");
    }

    const editedUpdate = await request<{
      transaction: { amount: number; origin: string; kind: string };
    }>(context, `/transactions/${posted.id}`, user.token, {
      method: "PATCH",
      body: JSON.stringify({ amount: 130000 }),
    });
    expectEqual(editedUpdate.response.status, 200, "Scheduled edit status");
    expectEqual(
      editedUpdate.body.data.transaction.amount,
      130000,
      "Scheduled edit amount",
    );
    expectEqual(
      editedUpdate.body.data.transaction.origin,
      "scheduled",
      "Scheduled edit origin",
    );
    expectEqual(
      editedUpdate.body.data.transaction.kind,
      "income",
      "Scheduled edit kind",
    );

    const invalidKindUpdate = await request<ErrorData>(
      context,
      `/transactions/${posted.id}`,
      user.token,
      {
        method: "PATCH",
        body: JSON.stringify({ kind: "expense" }),
      },
    );
    expectEqual(
      invalidKindUpdate.response.status,
      400,
      "Scheduled kind change status",
    );
    expectEqual(
      invalidKindUpdate.body.data?.reason,
      "invalid_transaction_kind",
      "Scheduled kind change reason",
    );

    const repost = await posting.postDue(context.env);
    expectEqual(repost.posted, 0, "Edited occurrence was posted again");
    expectEqual(repost.alreadyPosted, 1, "Edited occurrence dedup count");
    const afterRepost = await request<{
      transactions: Array<{ id: string; amount: number; kind: string }>;
    }>(context, "/transactions?limit=100", user.token);
    expectEqual(
      afterRepost.body.data.transactions.length,
      1,
      "Edited occurrence duplicate count",
    );
    expectEqual(
      afterRepost.body.data.transactions[0]?.amount,
      130000,
      "Repost overwrote the edited amount",
    );
    expectEqual(
      afterRepost.body.data.transactions[0]?.kind,
      "income",
      "Invalid kind change wrote the occurrence",
    );

    const restoredUpdate = await request<{
      transaction: { amount: number };
    }>(context, `/transactions/${posted.id}`, user.token, {
      method: "PATCH",
      body: JSON.stringify({ amount: 125000 }),
    });
    expectEqual(
      restoredUpdate.response.status,
      200,
      "Scheduled edit restore status",
    );
    const readOnlyDelete = await request<ErrorData>(
      context,
      `/transactions/${posted.id}`,
      user.token,
      { method: "DELETE" },
    );
    expectEqual(readOnlyDelete.response.status, 409, "Scheduled delete status");

    const balances = await request<{
      balances: Array<{
        currency: string;
        starterBalance: number;
        currentBalance: number;
        starterBalanceFormatted: string;
        currentBalanceFormatted: string;
      }>;
    }>(context, "/balances", user.token);
    expectEqual(
      balances.body.data.balances.length,
      1,
      "Balance currency count",
    );
    const balance = balances.body.data.balances[0];
    expectEqual(balance?.currency, "IDR", "Balance currency");
    expectEqual(balance?.starterBalance, 0, "Balance starter amount");
    expectEqual(balance?.currentBalance, 125000, "Balance current amount");
    expectEqual(
      balance?.currentBalanceFormatted,
      "Rp 125.000",
      "Balance formatted current amount",
    );

    const cashflow = await request<{
      summary: { currency: string; income: number; spending: number };
    }>(context, "/cashflow?period=month&currency=IDR", user.token);
    expectEqual(cashflow.response.status, 200, "Cashflow status");
    expectEqual(
      cashflow.body.data.summary.income,
      125000,
      "Cashflow scheduled income",
    );
    expectEqual(cashflow.body.data.summary.spending, 0, "Cashflow spending");

    const report = await request<{
      report: {
        total: number;
        points: Array<{
          key: string;
          label: string;
          amount: number;
          amountFormatted: string;
        }>;
      };
    }>(
      context,
      "/reports/income?groupBy=month&currency=IDR",
      user.token,
    );
    expectEqual(report.response.status, 200, "Income report status");
    expectEqual(report.body.data.report.total, 125000, "Income report total");
    expectJsonEqual(
      report.body.data.report.points,
      [
        {
          key: "2026-02",
          label: "2026-02",
          amount: 125000,
          amountFormatted: "Rp 125.000",
        },
      ],
      "Income report points",
    );

    const deletedSchedule = await request<null>(
      context,
      `/income-schedules/${scheduleId}`,
      user.token,
      { method: "DELETE" },
    );
    expectEqual(
      deletedSchedule.response.status,
      200,
      "Aggregate schedule delete status",
    );
    const afterDelete = await request<{
      transactions: Array<{ id: string }>;
    }>(context, "/transactions?limit=100", user.token);
    expectJsonEqual(
      afterDelete.body.data.transactions.map((item) => item.id),
      [posted.id],
      "Soft-deleted schedule preserves posted transaction",
    );
  });
}

async function runMetadataTest(): Promise<void> {
  const fixedNow = Date.parse("2026-02-28T03:00:00.000Z");
  const executionTimestamp = isoFromEpoch(fixedNow);
  const occurrenceCreatedAt = "2026-02-27T00:00:00.000Z";

  await withApp(fixedNow, async (context) => {
    const userA = await createUser(context, "metadata-a");
    const userB = await createUser(context, "metadata-b", NEW_YORK);
    const dueScheduleId = await insertSchedule(context, {
      id: "metadata-due-schedule",
      userId: userA.id,
      dayOfMonth: 31,
      timeOfDay: "09:15",
      createdAt: occurrenceCreatedAt,
    });
    const legacyScheduleId = await insertSchedule(context, {
      id: "metadata-legacy-schedule",
      userId: userA.id,
      dayOfMonth: 28,
      timeOfDay: "09:15",
      createdAt: occurrenceCreatedAt,
    });
    const deletedScheduleId = await insertSchedule(context, {
      id: "metadata-deleted-schedule",
      userId: userA.id,
      dayOfMonth: 28,
      timeOfDay: "09:15",
      createdAt: "2026-02-01T00:00:00.000Z",
    });
    const otherScheduleId = await insertSchedule(context, {
      id: "metadata-other-schedule",
      userId: userB.id,
      dayOfMonth: 31,
      timeOfDay: "09:15",
      createdAt: occurrenceCreatedAt,
    });

    await context.db.insert(transactions).values({
      id: "metadata-legacy-transaction",
      userId: userA.id,
      categoryId: null,
      rawEventId: null,
      incomeScheduleId: legacyScheduleId,
      kind: "income",
      amount: 125000,
      currency: "IDR",
      merchant: null,
      postedAt: "2026-02-28T02:15:00.000Z",
      origin: "scheduled",
      parserId: null,
      externalRef: null,
      scheduledFor: "2026-02-28T00:00:00.000Z",
      createdAt: executionTimestamp,
      updatedAt: executionTimestamp,
      deletedAt: null,
    });
    await context.db.insert(transactions).values({
      id: "metadata-deleted-transaction",
      userId: userA.id,
      categoryId: null,
      rawEventId: null,
      incomeScheduleId: deletedScheduleId,
      kind: "income",
      amount: 125000,
      currency: "IDR",
      merchant: null,
      postedAt: "2026-02-28T02:15:00.000Z",
      origin: "scheduled",
      parserId: null,
      externalRef: null,
      scheduledFor: "2026-02-28",
      createdAt: executionTimestamp,
      updatedAt: executionTimestamp,
      deletedAt: executionTimestamp,
    });

    const list = await request<ScheduleListData>(
      context,
      "/income-schedules",
      userA.token,
    );
    expectEqual(list.response.status, 200, "Metadata list status");
    const byId = new Map(
      list.body.data.schedules.map((schedule) => [schedule.id, schedule]),
    );
    const dueSchedule = byId.get(dueScheduleId);
    expectJsonEqual(
      dueSchedule?.nextPostingAt,
      "2026-02-28T02:15:00.000Z",
      "Due now next posting",
    );
    expectEqual(
      dueSchedule?.missedOccurrenceCount,
      1,
      "Due now missed count",
    );
    expectJsonEqual(
      byId.get(legacyScheduleId)?.nextPostingAt,
      "2026-03-28T02:15:00.000Z",
      "Legacy scheduledFor next posting",
    );
    expectEqual(
      byId.get(legacyScheduleId)?.missedOccurrenceCount,
      0,
      "Legacy scheduledFor missed count",
    );
    expectEqual(
      byId.get(deletedScheduleId)?.missedOccurrenceCount,
      0,
      "Deleted transaction history missed count",
    );
    expectJsonEqual(
      dueSchedule ? Object.keys(dueSchedule).sort() : null,
      [
        "amount",
        "amountFormatted",
        "categoryId",
        "createdAt",
        "currency",
        "dayOfMonth",
        "description",
        "id",
        "missedOccurrenceCount",
        "nextPostingAt",
        "timeOfDay",
        "updatedAt",
      ],
      "Metadata list keys",
    );

    const otherList = await request<ScheduleListData>(
      context,
      "/income-schedules",
      userB.token,
    );
    expectJsonEqual(
      otherList.body.data.schedules.map((schedule) => schedule.id),
      [otherScheduleId],
      "Metadata tenant isolation",
    );
    expectJsonEqual(
      otherList.body.data.schedules[0]?.nextPostingAt,
      "2026-02-28T14:15:00.000Z",
      "Metadata uses the owner timezone",
    );
    expectEqual(
      otherList.body.data.schedules[0]?.missedOccurrenceCount,
      0,
      "Metadata tenant missed count",
    );

    const found = await request<ScheduleData>(
      context,
      `/income-schedules/${dueScheduleId}`,
      userA.token,
    );
    expectEqual(found.response.status, 200, "Metadata findOne status");
    expectJsonEqual(
      found.body.data.schedule.nextPostingAt,
      "2026-02-28T02:15:00.000Z",
      "Metadata findOne next posting",
    );
    expectEqual(
      found.body.data.schedule.missedOccurrenceCount,
      1,
      "Metadata findOne missed count",
    );

    const created = await request<ScheduleData>(
      context,
      "/income-schedules",
      userA.token,
      {
        method: "POST",
        body: JSON.stringify({
          amount: 1000,
          description: "Fresh schedule",
          dayOfMonth: 31,
          timeOfDay: "09:15",
        }),
      },
    );
    expectEqual(created.response.status, 201, "Metadata create status");
    expectJsonEqual(
      created.body.data.schedule.nextPostingAt,
      "2026-03-31T02:15:00.000Z",
      "Metadata create next posting",
    );
    expectEqual(
      created.body.data.schedule.missedOccurrenceCount,
      0,
      "Metadata create missed count",
    );

    const updated = await request<ScheduleData>(
      context,
      `/income-schedules/${dueScheduleId}`,
      userA.token,
      {
        method: "PATCH",
        body: JSON.stringify({ timeOfDay: "10:45" }),
      },
    );
    expectEqual(updated.response.status, 200, "Metadata update status");
    expectJsonEqual(
      updated.body.data.schedule.nextPostingAt,
      "2026-02-28T03:45:00.000Z",
      "Metadata update next posting",
    );
    expectEqual(
      updated.body.data.schedule.missedOccurrenceCount,
      0,
      "Metadata update resets missed count",
    );
  });

  await withApp(
    Date.parse("2026-02-20T03:00:00.000Z"),
    async (context) => {
      const user = await createUser(context, "metadata-earlier-day");
      await insertSchedule(context, {
        id: "metadata-day-fifteen",
        userId: user.id,
        dayOfMonth: 15,
        timeOfDay: "09:15",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-02-01T00:00:00.000Z",
      });
      const list = await request<ScheduleListData>(
        context,
        "/income-schedules",
        user.token,
      );
      const schedule = list.body.data.schedules[0];
      expectJsonEqual(
        schedule?.nextPostingAt,
        "2026-03-15T02:15:00.000Z",
        "Earlier clamped day is not due now",
      );
      expectEqual(
        schedule?.missedOccurrenceCount,
        1,
        "Earlier clamped day missed count",
      );
    },
  );

  await withApp(
    Date.parse("2026-03-20T03:00:00.000Z"),
    async (context) => {
      const user = await createUser(context, "metadata-edit-window");
      await insertSchedule(context, {
        id: "metadata-edit-window-schedule",
        userId: user.id,
        dayOfMonth: 15,
        timeOfDay: "09:15",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-03-16T00:00:00.000Z",
      });
      const list = await request<ScheduleListData>(
        context,
        "/income-schedules",
        user.token,
      );
      const schedule = list.body.data.schedules[0];
      expectJsonEqual(
        schedule?.nextPostingAt,
        "2026-04-15T02:15:00.000Z",
        "Edited rule next posting",
      );
      expectEqual(
        schedule?.missedOccurrenceCount,
        0,
        "Edit excludes occurrences before updatedAt",
      );
    },
  );

  await withApp(fixedNow, async (context) => {
    const user = await createUser(context, "metadata-cron");
    const scheduleId = await insertSchedule(context, {
      id: "metadata-cron-schedule",
      userId: user.id,
      dayOfMonth: 31,
      timeOfDay: "09:15",
      createdAt: occurrenceCreatedAt,
    });
    const beforeRun = await request<ScheduleListData>(
      context,
      "/income-schedules",
      user.token,
    );
    expectJsonEqual(
      beforeRun.body.data.schedules[0]?.nextPostingAt,
      "2026-02-28T02:15:00.000Z",
      "Cron pending next posting",
    );
    expectEqual(
      beforeRun.body.data.schedules[0]?.missedOccurrenceCount,
      1,
      "Cron pending missed count",
    );

    const posting = createIncomePostingService({
      imapClient: unusedImapClient,
      now: () => fixedNow,
    });
    const summary = await posting.postDue(context.env);
    expectEqual(summary.posted, 1, "Cron posted the due occurrence");

    const afterRun = await request<ScheduleListData>(
      context,
      "/income-schedules",
      user.token,
    );
    expectJsonEqual(
      afterRun.body.data.schedules[0]?.nextPostingAt,
      "2026-03-31T02:15:00.000Z",
      "Cron run advances next posting",
    );
    expectEqual(
      afterRun.body.data.schedules[0]?.missedOccurrenceCount,
      0,
      "Cron run clears missed count",
    );
    expectEqual(
      afterRun.body.data.schedules[0]?.id,
      scheduleId,
      "Cron schedule identity",
    );
  });
}

async function runDocsTest(): Promise<void> {
  await withApp(
    Date.parse("2026-02-28T03:00:00.000Z"),
    async (context) => {
      const response = await context.app.fetch(
        new Request("http://localhost/docs/openapi.json"),
        context.env,
        context.ctx,
      );
      expectEqual(response.status, 200, "OpenAPI status");
      const document = (await response.json()) as OpenApiDocument;
      const operations = [
        {
          path: "/income-schedules",
          method: "post",
          id: "createIncomeSchedule",
          statuses: ["201", "400", "401", "500"],
        },
        {
          path: "/income-schedules",
          method: "get",
          id: "listIncomeSchedules",
          statuses: ["200", "401", "500"],
        },
        {
          path: "/income-schedules/{id}",
          method: "get",
          id: "getIncomeSchedule",
          statuses: ["200", "400", "401", "404", "500"],
        },
        {
          path: "/income-schedules/{id}",
          method: "patch",
          id: "updateIncomeSchedule",
          statuses: ["200", "400", "401", "404", "500"],
        },
        {
          path: "/income-schedules/{id}",
          method: "delete",
          id: "deleteIncomeSchedule",
          statuses: ["200", "400", "401", "404", "500"],
        },
      ] as const;

      for (const item of operations) {
        const operation = document.paths?.[item.path]?.[item.method];
        if (!operation) {
          throw new Error(`Missing operation ${item.id}`);
        }
        expectEqual(operation.operationId, item.id, `${item.id} operation ID`);
        expectJsonEqual(
          operation.security,
          [{ cookieAuth: [] }],
          `${item.id} security`,
        );
        expectJsonEqual(
          Object.keys(operation.responses ?? {}).sort(),
          [...item.statuses].sort(),
          `${item.id} response statuses`,
        );
      }

      const create = document.paths?.["/income-schedules"]?.post;
      const createSchema = create?.requestBody?.content?.[
        "application/json"
      ]?.schema;
      expectEqual(create?.requestBody?.required, true, "Create body required");
      expectJsonEqual(
        [...(createSchema?.required ?? [])].sort(),
        ["amount", "dayOfMonth", "description", "timeOfDay"],
        "Create required fields",
      );
      expectEqual(
        createSchema?.properties?.timeOfDay?.pattern,
        "^(?:[01]\\d|2[0-3]):[0-5]\\d$",
        "Create time pattern",
      );
      expectEqual(
        createSchema?.properties?.amount?.type,
        "integer",
        "Create amount type",
      );

      const update = document.paths?.["/income-schedules/{id}"]?.patch;
      const updateSchema = update?.requestBody?.content?.[
        "application/json"
      ]?.schema;
      expectEqual(
        updateSchema?.minProperties,
        1,
        "Update minimum properties",
      );

      const createdResponse = create?.responses?.["201"]?.content?.[
        "application/json"
      ]?.schema;
      const scheduleSchema =
        createdResponse?.properties?.data?.properties?.schedule;
      expectEqual(
        scheduleSchema?.properties?.amountFormatted?.type,
        "string",
        "Schedule formatted amount schema",
      );
      expectEqual(
        scheduleSchema?.required?.includes("amountFormatted"),
        true,
        "Schedule formatted amount required",
      );
      expectEqual(
        scheduleSchema?.required?.includes("timeOfDay"),
        true,
        "Schedule time required",
      );
      expectEqual(
        scheduleSchema?.required?.includes("nextPostingAt"),
        true,
        "Schedule next posting required",
      );
      expectEqual(
        scheduleSchema?.required?.includes("missedOccurrenceCount"),
        true,
        "Schedule missed count required",
      );
      expectJsonEqual(
        scheduleSchema?.properties?.nextPostingAt?.type,
        ["string", "null"],
        "Schedule next posting nullable",
      );
      expectEqual(
        scheduleSchema?.properties?.missedOccurrenceCount?.type,
        "integer",
        "Schedule missed count type",
      );
      expectEqual(
        scheduleSchema?.properties?.missedOccurrenceCount?.minimum,
        0,
        "Schedule missed count minimum",
      );
    },
  );
}

await runMigrationTest();
await runCrudTest();
await runPostingTest();
await runAggregateTest();
await runMetadataTest();
await runDocsTest();
console.log("income schedules integration passed");
