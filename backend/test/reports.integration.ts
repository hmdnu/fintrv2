import { readFileSync } from "node:fs";
import { z } from "zod";
import { getPlatformProxy } from "wrangler";
import { createDatabase } from "../database/client";
import { sessions } from "../database/schema/sessions.schema";
import { users } from "../database/schema/users.schema";
import { createApp } from "../src/app";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
} from "../src/constants";
import type { AppEnv } from "../src/types/app-env.types";
import { sha256Hex } from "../src/libs/auth.lib";
import { isoFromEpoch } from "../src/libs/time.lib";
import { formatMoney } from "../src/libs/money.lib";
import { unusedImapClient } from "./imap-client.stub";

type Schema = {
  type?: string | string[];
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  pattern?: string;
  format?: string;
  enum?: string[];
  default?: unknown;
  minimum?: number;
  maximum?: number;
};

type ParameterDetail = {
  in?: string;
  name?: string;
  required?: boolean;
  schema?: Schema;
};

type OperationDetail = {
  operationId?: string;
  security?: unknown;
  requestBody?: unknown;
  parameters?: ParameterDetail[];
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

type ExpectedPoint = {
  readonly key: string;
  readonly label: string;
  readonly amount: number;
};

type ExpectedReport = {
  readonly groupBy: "day" | "week" | "month" | "category";
  readonly from: string;
  readonly to: string;
  readonly total: number;
  readonly points: readonly ExpectedPoint[];
  readonly currency?: string;
};

type TestUser = { readonly id: string; readonly token: string };

type SeedTransactionInput = {
  userId: string;
  kind: "income" | "expense" | "transfer";
  amount: number;
  postedAt: string;
  currency?: string;
  categoryId?: string | null;
  deletedAt?: string | null;
  origin?: "manual" | "gmail" | "scheduled";
  rawEventId?: string | null;
  externalRef?: string | null;
};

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

const FIXED_NOW = Date.parse("2026-12-26T12:00:00+07:00");
const FIXED_NOW_ISO = isoFromEpoch(FIXED_NOW);
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const reportPointBodySchema = z.strictObject({
  key: z.string(),
  label: z.string(),
  amount: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  amountFormatted: z.string(),
});

const reportBodySchema = z.strictObject({
  currency: z.string().regex(CURRENCY_PATTERN),
  groupBy: z.enum(["day", "week", "month", "category"]),
  from: z.string().regex(DATE_PATTERN),
  to: z.string().regex(DATE_PATTERN),
  total: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  totalFormatted: z.string(),
  points: z.array(reportPointBodySchema),
});

const reportEnvelopeSchema = z.strictObject({
  code: z.number(),
  message: z.string(),
  data: z.strictObject({ report: reportBodySchema }),
});

const errorEnvelopeSchema = z.strictObject({
  code: z.number(),
  message: z.string(),
  data: z.union([
    z.null(),
    z.strictObject({
      issues: z.array(z.unknown()).optional(),
      reason: z.string().optional(),
    }),
  ]),
});

type ReportBody = z.infer<typeof reportBodySchema>;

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

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = sortKeys(record[key]);
    }
    return sorted;
  }
  return value;
}

function expectJsonEqual(
  actual: unknown,
  expected: unknown,
  message: string,
): void {
  const actualJson = JSON.stringify(sortKeys(actual));
  const expectedJson = JSON.stringify(sortKeys(expected));
  if (actualJson !== expectedJson) {
    throw new Error(
      `Assertion: ${message}; expected ${expectedJson}, received ${actualJson}`,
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

async function applyMigration(db: D1Database, path: string): Promise<void> {
  const sql = readFileSync(path, "utf8");
  for (const part of sql.split("--> statement-breakpoint")) {
    const statement = part.trim();
    if (statement) {
      await db.prepare(statement).run();
    }
  }
}

function parseEnvelope<T>(
  schema: z.ZodType<T>,
  body: unknown,
  label: string,
): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new Error(
      `Assertion: ${label} envelope shape mismatch; ${parsed.error.message}`,
    );
  }
  return parsed.data;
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

  try {
    stage = "migrations";
    Object.assign(env, {
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
      GOOGLE_REDIRECT_URI: "http://localhost/auth/google/callback",
    });
    for (const path of MIGRATIONS) {
      await applyMigration(env.DB, path);
    }

    stage = "fixtures";
    const db = createDatabase(env.DB);
    const app = createApp({
      imapClient: unusedImapClient,
      now: () => FIXED_NOW,
    });
    const realNow = Date.now();
    const realNowAt = isoFromEpoch(realNow);

    const createUser = async (label: string): Promise<TestUser> => {
      const id = crypto.randomUUID();
      const token = `reports-integration-${label}-${crypto.randomUUID()}`;
      await db.insert(users).values({
        id,
        googleSub: `reports-integration-${label}-${id}`,
        email: `reports-${label}@example.com`,
        createdAt: realNowAt,
        updatedAt: realNowAt,
      });
      await db.insert(sessions).values({
        tokenHash: await sha256Hex(token),
        userId: id,
        expiresAt: isoFromEpoch(realNow + SESSION_TTL_MS),
        createdAt: realNowAt,
      });
      return { id, token };
    };

    const request = async (
      path: string,
      token?: string,
    ): Promise<{ status: number; body: unknown }> => {
      stage = `GET ${path}`;
      const headers: Record<string, string> = {};
      if (token !== undefined) {
        headers.Cookie = `${SESSION_COOKIE_NAME}=${token}`;
      }
      const response = await app.fetch(
        new Request(`http://localhost${path}`, { headers }),
        env,
        proxy.ctx,
      );
      const body: unknown = await response.json();
      return { status: response.status, body };
    };

    const buildTransactionStatement = (
      options: SeedTransactionInput,
    ): { readonly id: string; readonly statement: D1PreparedStatement } => {
      const id = crypto.randomUUID();
      const statement = env.DB.prepare(
        "INSERT INTO transactions (id, user_id, category_id, raw_event_id, income_schedule_id, kind, amount, currency, merchant, posted_at, origin, parser_id, external_ref, scheduled_for, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?, ?)",
      ).bind(
        id,
        options.userId,
        options.categoryId ?? null,
        options.rawEventId ?? null,
        options.kind,
        options.amount,
        options.currency ?? "IDR",
        options.postedAt,
        options.origin ?? "manual",
        (options.origin ?? "manual") === "gmail" ? "bca" : null,
        options.externalRef ?? null,
        realNowAt,
        realNowAt,
        options.deletedAt ?? null,
      );
      return { id, statement };
    };

    const seedTransaction = async (
      options: SeedTransactionInput,
    ): Promise<string> => {
      const { id, statement } = buildTransactionStatement(options);
      await statement.run();
      return id;
    };

    const seedTransactions = async (
      rows: readonly SeedTransactionInput[],
    ): Promise<void> => {
      const statements = rows.map(
        (row) => buildTransactionStatement(row).statement,
      );
      for (let index = 0; index < statements.length; index += 100) {
        await env.DB.batch(statements.slice(index, index + 100));
      }
    };

    const seedTransfer = async (
      userId: string,
      amount: number,
      postedAt: string,
      reference: string,
    ): Promise<void> => {
      const rawEventId = crypto.randomUUID();
      await env.DB.prepare(
        "INSERT INTO raw_events (id, user_id, source, external_id, received_at, raw_email, status, parser_id, parser_version, error_reason, processed_at, created_at) VALUES (?, ?, 'bca', ?, ?, 'synthetic report transfer', 'parsed', 'bca', 'bca-html-v3', NULL, ?, ?)",
      )
        .bind(
          rawEventId,
          userId,
          `report-${rawEventId}`,
          postedAt,
          realNowAt,
          realNowAt,
        )
        .run();
      await seedTransaction({
        userId,
        kind: "transfer",
        amount,
        postedAt,
        origin: "gmail",
        rawEventId,
        externalRef: `${reference}-${rawEventId}`,
      });
    };

    const seedCategory = async (options: {
      userId: string;
      name: string;
      kind: "income" | "expense";
      deletedAt?: string | null;
    }): Promise<string> => {
      const id = crypto.randomUUID();
      await env.DB.prepare(
        "INSERT INTO categories (id, user_id, name, kind, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
        .bind(
          id,
          options.userId,
          options.name,
          options.kind,
          realNowAt,
          realNowAt,
          options.deletedAt ?? null,
        )
        .run();
      return id;
    };

    const expectReport = async (
      token: string,
      route: "spending" | "income",
      query: string,
      label: string,
      expected: ExpectedReport,
    ): Promise<ReportBody> => {
      const { status, body } = await request(`/reports/${route}?${query}`, token);
      const envelope = parseEnvelope(
        reportEnvelopeSchema,
        body,
        `${label} response`,
      );
      expectEqual(status, 200, `${label} status mismatch`);
      expectEqual(envelope.code, 200, `${label} envelope code mismatch`);
      expectEqual(
        envelope.message,
        route === "spending" ? "Spending report" : "Income report",
        `${label} message mismatch`,
      );
      const currency = expected.currency ?? "IDR";
      expectJsonEqual(
        envelope.data.report,
        {
          currency,
          groupBy: expected.groupBy,
          from: expected.from,
          to: expected.to,
          total: expected.total,
          totalFormatted: formatMoney(expected.total, currency),
          points: expected.points.map((point) => ({
            key: point.key,
            label: point.label,
            amount: point.amount,
            amountFormatted: formatMoney(point.amount, currency),
          })),
        },
        `${label} report mismatch`,
      );
      return envelope.data.report;
    };

    const expectValidation = async (
      token: string,
      route: "spending" | "income",
      query: string,
      label: string,
    ): Promise<void> => {
      const { status, body } = await request(`/reports/${route}?${query}`, token);
      const envelope = parseEnvelope(
        errorEnvelopeSchema,
        body,
        `${label} response`,
      );
      expectEqual(status, 400, `${label} status mismatch`);
      expectEqual(envelope.code, 400, `${label} envelope code mismatch`);
      expectEqual(envelope.message, "Invalid request", `${label} message`);
      const data = envelope.data;
      if (data === null) {
        throw new Error(`Assertion: ${label} validation data is null`);
      }
      assert(
        Array.isArray(data.issues) && data.issues.length > 0,
        `${label} missing validation issues`,
      );
    };

    const expectConflict = async (
      token: string,
      route: "spending" | "income",
      query: string,
      label: string,
    ): Promise<void> => {
      const { status, body } = await request(`/reports/${route}?${query}`, token);
      const envelope = parseEnvelope(
        errorEnvelopeSchema,
        body,
        `${label} response`,
      );
      expectEqual(status, 409, `${label} status mismatch`);
      expectEqual(envelope.code, 409, `${label} envelope code mismatch`);
      expectEqual(
        envelope.message,
        "Report total is outside the supported integer range",
        `${label} message mismatch`,
      );
      const data = envelope.data;
      if (data === null) {
        throw new Error(`Assertion: ${label} conflict data is null`);
      }
      expectEqual(
        data.reason,
        "report_out_of_range",
        `${label} reason mismatch`,
      );
    };

    const expectUnauthorized = async (
      token: string | undefined,
      route: "spending" | "income",
      label: string,
    ): Promise<void> => {
      const { status, body } = await request(
        `/reports/${route}?groupBy=day`,
        token,
      );
      const envelope = parseEnvelope(
        errorEnvelopeSchema,
        body,
        `${label} response`,
      );
      expectEqual(status, 401, `${label} status mismatch`);
      expectEqual(envelope.code, 401, `${label} envelope code mismatch`);
      expectEqual(envelope.message, "Unauthorized", `${label} message`);
      expectEqual(envelope.data, null, `${label} data mismatch`);
    };

    const noon = (date: string): string => `${date}T05:00:00.000Z`;

    stage = "daily spending";
    const dailySpender = await createUser("daily-spending");
    const outsider = await createUser("outsider");
    await seedTransaction({
      userId: dailySpender.id,
      kind: "expense",
      amount: 1_000,
      postedAt: noon("2026-12-25"),
    });
    await seedTransaction({
      userId: dailySpender.id,
      kind: "expense",
      amount: 2_000,
      postedAt: noon("2026-12-25"),
    });
    await seedTransaction({
      userId: dailySpender.id,
      kind: "expense",
      amount: 4_000,
      postedAt: FIXED_NOW_ISO,
    });
    await seedTransaction({
      userId: dailySpender.id,
      kind: "expense",
      amount: 8_000,
      postedAt: "2026-12-26T05:00:00.001Z",
    });
    await seedTransaction({
      userId: dailySpender.id,
      kind: "expense",
      amount: 16_000,
      postedAt: noon("2026-12-27"),
    });
    await seedTransaction({
      userId: dailySpender.id,
      kind: "income",
      amount: 50_000,
      postedAt: noon("2026-12-25"),
    });
    await seedTransfer(dailySpender.id, 70_000, noon("2026-12-25"), "daily");
    await seedTransaction({
      userId: dailySpender.id,
      kind: "expense",
      amount: 9_000,
      currency: "USD",
      postedAt: noon("2026-12-25"),
    });
    await seedTransaction({
      userId: dailySpender.id,
      kind: "expense",
      amount: 11_000,
      postedAt: noon("2026-12-25"),
      deletedAt: FIXED_NOW_ISO,
    });
    await seedTransaction({
      userId: outsider.id,
      kind: "expense",
      amount: 13_000,
      postedAt: noon("2026-12-25"),
    });

    await expectReport(
      dailySpender.token,
      "spending",
      "groupBy=day&from=2026-12-25&to=2026-12-27&currency=idr",
      "daily spending",
      {
        groupBy: "day",
        from: "2026-12-25",
        to: "2026-12-27",
        total: 7_000,
        points: [
          { key: "2026-12-25", label: "2026-12-25", amount: 3_000 },
          { key: "2026-12-26", label: "2026-12-26", amount: 4_000 },
          { key: "2026-12-27", label: "2026-12-27", amount: 0 },
        ],
      },
    );

    await expectReport(
      dailySpender.token,
      "spending",
      "groupBy=day&from=2026-12-25&to=2026-12-25",
      "inclusive single day",
      {
        groupBy: "day",
        from: "2026-12-25",
        to: "2026-12-25",
        total: 3_000,
        points: [{ key: "2026-12-25", label: "2026-12-25", amount: 3_000 }],
      },
    );

    await expectReport(
      dailySpender.token,
      "spending",
      "groupBy=day&period=today",
      "today day period",
      {
        groupBy: "day",
        from: "2026-12-26",
        to: "2026-12-26",
        total: 4_000,
        points: [{ key: "2026-12-26", label: "2026-12-26", amount: 4_000 }],
      },
    );

    await expectReport(
      dailySpender.token,
      "spending",
      "groupBy=day&period=week",
      "week day period",
      {
        groupBy: "day",
        from: "2026-12-21",
        to: "2026-12-27",
        total: 7_000,
        points: [
          { key: "2026-12-21", label: "2026-12-21", amount: 0 },
          { key: "2026-12-22", label: "2026-12-22", amount: 0 },
          { key: "2026-12-23", label: "2026-12-23", amount: 0 },
          { key: "2026-12-24", label: "2026-12-24", amount: 0 },
          { key: "2026-12-25", label: "2026-12-25", amount: 3_000 },
          { key: "2026-12-26", label: "2026-12-26", amount: 4_000 },
          { key: "2026-12-27", label: "2026-12-27", amount: 0 },
        ],
      },
    );

    await expectReport(
      dailySpender.token,
      "spending",
      "groupBy=week&period=week",
      "week of week period",
      {
        groupBy: "week",
        from: "2026-12-21",
        to: "2026-12-27",
        total: 7_000,
        points: [{ key: "2026-12-21", label: "2026-12-21", amount: 7_000 }],
      },
    );

    await expectReport(
      dailySpender.token,
      "spending",
      "groupBy=month&period=month",
      "month of month period",
      {
        groupBy: "month",
        from: "2026-12-01",
        to: "2026-12-31",
        total: 7_000,
        points: [{ key: "2026-12", label: "2026-12", amount: 7_000 }],
      },
    );

    stage = "partial weeks";
    const weekSpender = await createUser("week-spending");
    for (const [date, amount] of [
      ["2026-12-01", 1_000],
      ["2026-12-02", 100],
      ["2026-12-06", 200],
      ["2026-12-07", 300],
      ["2026-12-13", 400],
      ["2026-12-14", 500],
      ["2026-12-15", 1_000],
    ] as const) {
      await seedTransaction({
        userId: weekSpender.id,
        kind: "expense",
        amount,
        postedAt: noon(date),
      });
    }
    await expectReport(
      weekSpender.token,
      "spending",
      "groupBy=week&from=2026-12-02&to=2026-12-14",
      "partial weeks",
      {
        groupBy: "week",
        from: "2026-12-02",
        to: "2026-12-14",
        total: 1_500,
        points: [
          { key: "2026-11-30", label: "2026-11-30", amount: 300 },
          { key: "2026-12-07", label: "2026-12-07", amount: 700 },
          { key: "2026-12-14", label: "2026-12-14", amount: 500 },
        ],
      },
    );

    stage = "partial months";
    const monthSpender = await createUser("month-spending");
    for (const [date, amount] of [
      ["2026-10-14", 1_000],
      ["2026-10-15", 100],
      ["2026-10-31", 200],
      ["2026-11-01", 300],
      ["2026-11-30", 400],
      ["2026-12-01", 500],
      ["2026-12-15", 600],
      ["2026-12-16", 1_000],
    ] as const) {
      await seedTransaction({
        userId: monthSpender.id,
        kind: "expense",
        amount,
        postedAt: noon(date),
      });
    }
    await expectReport(
      monthSpender.token,
      "spending",
      "groupBy=month&from=2026-10-15&to=2026-12-15",
      "partial months",
      {
        groupBy: "month",
        from: "2026-10-15",
        to: "2026-12-15",
        total: 2_100,
        points: [
          { key: "2026-10", label: "2026-10", amount: 300 },
          { key: "2026-11", label: "2026-11", amount: 700 },
          { key: "2026-12", label: "2026-12", amount: 1_100 },
        ],
      },
    );

    await expectReport(
      monthSpender.token,
      "spending",
      "groupBy=month&period=all",
      "all-time monthly trend",
      {
        groupBy: "month",
        from: "2026-10-14",
        to: "2026-12-26",
        total: 4_100,
        points: [
          { key: "2026-10", label: "2026-10", amount: 1_300 },
          { key: "2026-11", label: "2026-11", amount: 700 },
          { key: "2026-12", label: "2026-12", amount: 2_100 },
        ],
      },
    );

    stage = "all-time history";
    const historySpender = await createUser("all-time-history");
    const catHistory = await seedCategory({
      userId: historySpender.id,
      name: "History",
      kind: "expense",
    });
    for (const [date, amount, categoryId] of [
      ["2024-03-15", 100, catHistory],
      ["2024-12-31", 200, catHistory],
      ["2025-06-30", 300, null],
      ["2026-01-01", 400, catHistory],
      ["2026-12-25", 500, catHistory],
    ] as const) {
      await seedTransaction({
        userId: historySpender.id,
        kind: "expense",
        amount,
        postedAt: noon(date),
        categoryId,
      });
    }
    await seedTransaction({
      userId: historySpender.id,
      kind: "income",
      amount: 6_500,
      postedAt: noon("2026-12-20"),
    });
    await seedTransfer(historySpender.id, 7_000, noon("2026-12-20"), "history");
    await seedTransaction({
      userId: historySpender.id,
      kind: "expense",
      amount: 8_000,
      currency: "USD",
      postedAt: noon("2026-12-20"),
    });
    await seedTransaction({
      userId: historySpender.id,
      kind: "expense",
      amount: 8_500,
      postedAt: noon("2026-12-20"),
      deletedAt: FIXED_NOW_ISO,
    });
    await seedTransaction({
      userId: historySpender.id,
      kind: "expense",
      amount: 9_000,
      postedAt: noon("2026-12-27"),
    });
    await seedTransaction({
      userId: outsider.id,
      kind: "expense",
      amount: 9_500,
      postedAt: noon("2026-12-20"),
    });

    await expectReport(
      historySpender.token,
      "spending",
      "groupBy=day&period=all",
      "all-time sparse days",
      {
        groupBy: "day",
        from: "2024-03-15",
        to: "2026-12-26",
        total: 1_500,
        points: [
          { key: "2024-03-15", label: "2024-03-15", amount: 100 },
          { key: "2024-12-31", label: "2024-12-31", amount: 200 },
          { key: "2025-06-30", label: "2025-06-30", amount: 300 },
          { key: "2026-01-01", label: "2026-01-01", amount: 400 },
          { key: "2026-12-25", label: "2026-12-25", amount: 500 },
        ],
      },
    );

    await expectReport(
      historySpender.token,
      "spending",
      "groupBy=week&period=all",
      "all-time sparse weeks",
      {
        groupBy: "week",
        from: "2024-03-15",
        to: "2026-12-26",
        total: 1_500,
        points: [
          { key: "2024-03-11", label: "2024-03-11", amount: 100 },
          { key: "2024-12-30", label: "2024-12-30", amount: 200 },
          { key: "2025-06-30", label: "2025-06-30", amount: 300 },
          { key: "2025-12-29", label: "2025-12-29", amount: 400 },
          { key: "2026-12-21", label: "2026-12-21", amount: 500 },
        ],
      },
    );

    await expectReport(
      historySpender.token,
      "spending",
      "groupBy=month&period=all",
      "all-time sparse months",
      {
        groupBy: "month",
        from: "2024-03-15",
        to: "2026-12-26",
        total: 1_500,
        points: [
          { key: "2024-03", label: "2024-03", amount: 100 },
          { key: "2024-12", label: "2024-12", amount: 200 },
          { key: "2025-06", label: "2025-06", amount: 300 },
          { key: "2026-01", label: "2026-01", amount: 400 },
          { key: "2026-12", label: "2026-12", amount: 500 },
        ],
      },
    );

    await expectReport(
      historySpender.token,
      "spending",
      "groupBy=category&period=all",
      "all-time categories",
      {
        groupBy: "category",
        from: "2024-03-15",
        to: "2026-12-26",
        total: 1_500,
        points: [
          { key: catHistory, label: "History", amount: 1_200 },
          { key: "uncategorized", label: "Uncategorized", amount: 300 },
        ],
      },
    );

    await expectReport(
      historySpender.token,
      "income",
      "groupBy=day&period=all",
      "all-time income days",
      {
        groupBy: "day",
        from: "2026-12-20",
        to: "2026-12-26",
        total: 6_500,
        points: [{ key: "2026-12-20", label: "2026-12-20", amount: 6_500 }],
      },
    );

    stage = "all-time future rows";
    const futureSpender = await createUser("all-time-future");
    await seedTransaction({
      userId: futureSpender.id,
      kind: "expense",
      amount: 5_000,
      postedAt: noon("2026-12-27"),
    });
    await seedTransaction({
      userId: futureSpender.id,
      kind: "expense",
      amount: 6_000,
      postedAt: "2027-06-01T05:00:00.000Z",
    });
    await expectReport(
      futureSpender.token,
      "spending",
      "groupBy=day&period=all",
      "all-time future-only days",
      {
        groupBy: "day",
        from: "2026-12-26",
        to: "2026-12-26",
        total: 0,
        points: [],
      },
    );

    stage = "all-time keyset pagination";
    const pagedSpender = await createUser("all-time-keyset");
    const pagedTimestamp = noon("2026-12-20");
    const pagedTotal = 253;
    await seedTransactions(
      Array.from({ length: pagedTotal }, (_, index) => ({
        userId: pagedSpender.id,
        kind: "expense" as const,
        amount: 1,
        postedAt: index === 250 ? noon("2026-12-21") : pagedTimestamp,
      })),
    );
    await expectReport(
      pagedSpender.token,
      "spending",
      "groupBy=day&period=all",
      "all-time mixed timestamps across keyset pages",
      {
        groupBy: "day",
        from: "2026-12-20",
        to: "2026-12-26",
        total: pagedTotal,
        points: [
          {
            key: "2026-12-20",
            label: "2026-12-20",
            amount: pagedTotal - 1,
          },
          {
            key: "2026-12-21",
            label: "2026-12-21",
            amount: 1,
          },
        ],
      },
    );
    await expectReport(
      pagedSpender.token,
      "spending",
      "groupBy=category&period=all",
      "all-time equal timestamp categories",
      {
        groupBy: "category",
        from: "2026-12-20",
        to: "2026-12-26",
        total: pagedTotal,
        points: [
          { key: "uncategorized", label: "Uncategorized", amount: pagedTotal },
        ],
      },
    );

    stage = "category spending";
    const categorySpender = await createUser("category-spending");
    const catDeleted = await seedCategory({
      userId: categorySpender.id,
      name: "Duplicate",
      kind: "expense",
      deletedAt: realNowAt,
    });
    const catLive = await seedCategory({
      userId: categorySpender.id,
      name: "Duplicate",
      kind: "expense",
    });
    const catOld = await seedCategory({
      userId: categorySpender.id,
      name: "Old",
      kind: "expense",
      deletedAt: realNowAt,
    });
    const catTransport = await seedCategory({
      userId: categorySpender.id,
      name: "Transport",
      kind: "expense",
    });
    const catFood = await seedCategory({
      userId: categorySpender.id,
      name: "Food",
      kind: "expense",
    });
    await seedTransaction({
      userId: categorySpender.id,
      kind: "expense",
      amount: 8_000,
      postedAt: noon("2026-12-05"),
      categoryId: catDeleted,
    });
    await seedTransaction({
      userId: categorySpender.id,
      kind: "expense",
      amount: 7_000,
      postedAt: noon("2026-12-10"),
      categoryId: catLive,
    });
    await seedTransaction({
      userId: categorySpender.id,
      kind: "expense",
      amount: 6_000,
      postedAt: noon("2026-12-12"),
    });
    await seedTransaction({
      userId: categorySpender.id,
      kind: "expense",
      amount: 5_000,
      postedAt: noon("2026-12-15"),
      categoryId: catOld,
    });
    await seedTransaction({
      userId: categorySpender.id,
      kind: "expense",
      amount: 4_000,
      postedAt: noon("2026-12-20"),
      categoryId: catTransport,
    });
    await seedTransaction({
      userId: categorySpender.id,
      kind: "expense",
      amount: 3_000,
      postedAt: noon("2026-12-24"),
      categoryId: catFood,
    });
    await seedTransfer(
      categorySpender.id,
      90_000,
      noon("2026-12-18"),
      "category",
    );
    await seedTransaction({
      userId: categorySpender.id,
      kind: "income",
      amount: 50_000,
      postedAt: noon("2026-12-19"),
    });
    await seedTransaction({
      userId: categorySpender.id,
      kind: "expense",
      amount: 9_000,
      currency: "USD",
      postedAt: noon("2026-12-21"),
    });
    await seedTransaction({
      userId: categorySpender.id,
      kind: "expense",
      amount: 11_000,
      postedAt: noon("2026-12-22"),
      deletedAt: FIXED_NOW_ISO,
    });
    await seedTransaction({
      userId: outsider.id,
      kind: "expense",
      amount: 13_000,
      postedAt: noon("2026-12-23"),
    });
    await seedTransaction({
      userId: categorySpender.id,
      kind: "expense",
      amount: 1_000,
      postedAt: noon("2026-11-30"),
    });
    await seedTransaction({
      userId: categorySpender.id,
      kind: "expense",
      amount: 1_000,
      postedAt: noon("2026-12-27"),
    });
    await expectReport(
      categorySpender.token,
      "spending",
      "groupBy=category&from=2026-12-01&to=2026-12-31",
      "category spending",
      {
        groupBy: "category",
        from: "2026-12-01",
        to: "2026-12-31",
        total: 33_000,
        points: [
          { key: catDeleted, label: "Duplicate", amount: 8_000 },
          { key: catLive, label: "Duplicate", amount: 7_000 },
          { key: "uncategorized", label: "Uncategorized", amount: 6_000 },
          { key: catOld, label: "Old", amount: 5_000 },
          { key: catTransport, label: "Transport", amount: 4_000 },
          { key: catFood, label: "Food", amount: 3_000 },
        ],
      },
    );

    await expectReport(
      categorySpender.token,
      "spending",
      "groupBy=category&period=today",
      "category today period",
      {
        groupBy: "category",
        from: "2026-12-26",
        to: "2026-12-26",
        total: 0,
        points: [],
      },
    );
    await expectReport(
      categorySpender.token,
      "spending",
      "groupBy=category&period=week",
      "category week period",
      {
        groupBy: "category",
        from: "2026-12-21",
        to: "2026-12-27",
        total: 3_000,
        points: [{ key: catFood, label: "Food", amount: 3_000 }],
      },
    );
    await expectReport(
      categorySpender.token,
      "spending",
      "groupBy=category&period=month",
      "category month period",
      {
        groupBy: "category",
        from: "2026-12-01",
        to: "2026-12-31",
        total: 33_000,
        points: [
          { key: catDeleted, label: "Duplicate", amount: 8_000 },
          { key: catLive, label: "Duplicate", amount: 7_000 },
          { key: "uncategorized", label: "Uncategorized", amount: 6_000 },
          { key: catOld, label: "Old", amount: 5_000 },
          { key: catTransport, label: "Transport", amount: 4_000 },
          { key: catFood, label: "Food", amount: 3_000 },
        ],
      },
    );
    await expectReport(
      categorySpender.token,
      "spending",
      "groupBy=category&period=all",
      "category all period",
      {
        groupBy: "category",
        from: "2026-11-30",
        to: "2026-12-26",
        total: 34_000,
        points: [
          { key: catDeleted, label: "Duplicate", amount: 8_000 },
          { key: catLive, label: "Duplicate", amount: 7_000 },
          { key: "uncategorized", label: "Uncategorized", amount: 7_000 },
          { key: catOld, label: "Old", amount: 5_000 },
          { key: catTransport, label: "Transport", amount: 4_000 },
          { key: catFood, label: "Food", amount: 3_000 },
        ],
      },
    );

    stage = "income daily";
    const dailyIncome = await createUser("daily-income");
    await seedTransaction({
      userId: dailyIncome.id,
      kind: "income",
      amount: 1_000,
      postedAt: noon("2026-12-25"),
    });
    await seedTransaction({
      userId: dailyIncome.id,
      kind: "income",
      amount: 2_000,
      postedAt: noon("2026-12-25"),
    });
    await seedTransaction({
      userId: dailyIncome.id,
      kind: "income",
      amount: 4_000,
      postedAt: FIXED_NOW_ISO,
    });
    await seedTransaction({
      userId: dailyIncome.id,
      kind: "income",
      amount: 8_000,
      postedAt: "2026-12-26T05:00:00.001Z",
    });
    await seedTransaction({
      userId: dailyIncome.id,
      kind: "income",
      amount: 16_000,
      postedAt: noon("2026-12-27"),
    });
    await seedTransaction({
      userId: dailyIncome.id,
      kind: "expense",
      amount: 50_000,
      postedAt: noon("2026-12-25"),
    });
    await seedTransfer(dailyIncome.id, 70_000, noon("2026-12-25"), "income-daily");
    await seedTransaction({
      userId: dailyIncome.id,
      kind: "income",
      amount: 9_000,
      currency: "USD",
      postedAt: noon("2026-12-25"),
    });
    await seedTransaction({
      userId: dailyIncome.id,
      kind: "income",
      amount: 11_000,
      postedAt: noon("2026-12-25"),
      deletedAt: FIXED_NOW_ISO,
    });
    await seedTransaction({
      userId: outsider.id,
      kind: "income",
      amount: 13_000,
      postedAt: noon("2026-12-25"),
    });
    await expectReport(
      dailyIncome.token,
      "income",
      "groupBy=day&from=2026-12-25&to=2026-12-27&currency=idr",
      "income daily",
      {
        groupBy: "day",
        from: "2026-12-25",
        to: "2026-12-27",
        total: 7_000,
        points: [
          { key: "2026-12-25", label: "2026-12-25", amount: 3_000 },
          { key: "2026-12-26", label: "2026-12-26", amount: 4_000 },
          { key: "2026-12-27", label: "2026-12-27", amount: 0 },
        ],
      },
    );

    stage = "income weekly";
    const weekIncome = await createUser("week-income");
    for (const [date, amount] of [
      ["2026-12-01", 1_000],
      ["2026-12-02", 100],
      ["2026-12-06", 200],
      ["2026-12-07", 300],
      ["2026-12-13", 400],
      ["2026-12-14", 500],
      ["2026-12-15", 1_000],
    ] as const) {
      await seedTransaction({
        userId: weekIncome.id,
        kind: "income",
        amount,
        postedAt: noon(date),
      });
    }
    await expectReport(
      weekIncome.token,
      "income",
      "groupBy=week&from=2026-12-02&to=2026-12-14",
      "income weekly",
      {
        groupBy: "week",
        from: "2026-12-02",
        to: "2026-12-14",
        total: 1_500,
        points: [
          { key: "2026-11-30", label: "2026-11-30", amount: 300 },
          { key: "2026-12-07", label: "2026-12-07", amount: 700 },
          { key: "2026-12-14", label: "2026-12-14", amount: 500 },
        ],
      },
    );

    stage = "income monthly";
    const monthIncome = await createUser("month-income");
    for (const [date, amount] of [
      ["2026-10-14", 1_000],
      ["2026-10-15", 100],
      ["2026-10-31", 200],
      ["2026-11-01", 300],
      ["2026-11-30", 400],
      ["2026-12-01", 500],
      ["2026-12-15", 600],
      ["2026-12-16", 1_000],
    ] as const) {
      await seedTransaction({
        userId: monthIncome.id,
        kind: "income",
        amount,
        postedAt: noon(date),
      });
    }
    await expectReport(
      monthIncome.token,
      "income",
      "groupBy=month&from=2026-10-15&to=2026-12-15",
      "income monthly",
      {
        groupBy: "month",
        from: "2026-10-15",
        to: "2026-12-15",
        total: 2_100,
        points: [
          { key: "2026-10", label: "2026-10", amount: 300 },
          { key: "2026-11", label: "2026-11", amount: 700 },
          { key: "2026-12", label: "2026-12", amount: 1_100 },
        ],
      },
    );

    stage = "income category";
    const categoryIncome = await createUser("category-income");
    const incomeCatDeleted = await seedCategory({
      userId: categoryIncome.id,
      name: "Duplicate",
      kind: "income",
      deletedAt: realNowAt,
    });
    const incomeCatLive = await seedCategory({
      userId: categoryIncome.id,
      name: "Duplicate",
      kind: "income",
    });
    const incomeCatOld = await seedCategory({
      userId: categoryIncome.id,
      name: "Old",
      kind: "income",
      deletedAt: realNowAt,
    });
    const incomeCatTransport = await seedCategory({
      userId: categoryIncome.id,
      name: "Transport",
      kind: "income",
    });
    const incomeCatFood = await seedCategory({
      userId: categoryIncome.id,
      name: "Food",
      kind: "income",
    });
    await seedTransaction({
      userId: categoryIncome.id,
      kind: "income",
      amount: 8_000,
      postedAt: noon("2026-12-05"),
      categoryId: incomeCatDeleted,
    });
    await seedTransaction({
      userId: categoryIncome.id,
      kind: "income",
      amount: 7_000,
      postedAt: noon("2026-12-10"),
      categoryId: incomeCatLive,
    });
    await seedTransaction({
      userId: categoryIncome.id,
      kind: "income",
      amount: 6_000,
      postedAt: noon("2026-12-12"),
    });
    await seedTransaction({
      userId: categoryIncome.id,
      kind: "income",
      amount: 5_000,
      postedAt: noon("2026-12-15"),
      categoryId: incomeCatOld,
    });
    await seedTransaction({
      userId: categoryIncome.id,
      kind: "income",
      amount: 4_000,
      postedAt: noon("2026-12-20"),
      categoryId: incomeCatTransport,
    });
    await seedTransaction({
      userId: categoryIncome.id,
      kind: "income",
      amount: 3_000,
      postedAt: noon("2026-12-24"),
      categoryId: incomeCatFood,
    });
    await seedTransfer(
      categoryIncome.id,
      90_000,
      noon("2026-12-18"),
      "income-category",
    );
    await seedTransaction({
      userId: categoryIncome.id,
      kind: "expense",
      amount: 50_000,
      postedAt: noon("2026-12-19"),
    });
    await seedTransaction({
      userId: categoryIncome.id,
      kind: "income",
      amount: 9_000,
      currency: "USD",
      postedAt: noon("2026-12-21"),
    });
    await seedTransaction({
      userId: categoryIncome.id,
      kind: "income",
      amount: 11_000,
      postedAt: noon("2026-12-22"),
      deletedAt: FIXED_NOW_ISO,
    });
    await seedTransaction({
      userId: outsider.id,
      kind: "income",
      amount: 13_000,
      postedAt: noon("2026-12-23"),
    });
    await seedTransaction({
      userId: categoryIncome.id,
      kind: "income",
      amount: 1_000,
      postedAt: noon("2026-11-30"),
    });
    await seedTransaction({
      userId: categoryIncome.id,
      kind: "income",
      amount: 1_000,
      postedAt: noon("2026-12-27"),
    });
    await expectReport(
      categoryIncome.token,
      "income",
      "groupBy=category&from=2026-12-01&to=2026-12-31",
      "income category",
      {
        groupBy: "category",
        from: "2026-12-01",
        to: "2026-12-31",
        total: 33_000,
        points: [
          { key: incomeCatDeleted, label: "Duplicate", amount: 8_000 },
          { key: incomeCatLive, label: "Duplicate", amount: 7_000 },
          { key: "uncategorized", label: "Uncategorized", amount: 6_000 },
          { key: incomeCatOld, label: "Old", amount: 5_000 },
          { key: incomeCatTransport, label: "Transport", amount: 4_000 },
          { key: incomeCatFood, label: "Food", amount: 3_000 },
        ],
      },
    );

    stage = "defaults and empty data";
    const emptyUser = await createUser("empty");
    const defaultDayPoints: ExpectedPoint[] = Array.from(
      { length: 31 },
      (_, index) => {
        const key = `2026-12-${String(index + 1).padStart(2, "0")}`;
        return { key, label: key, amount: 0 };
      },
    );
    const defaultWeekPoints: ExpectedPoint[] = [
      "2026-11-30",
      "2026-12-07",
      "2026-12-14",
      "2026-12-21",
      "2026-12-28",
    ].map((key) => ({ key, label: key, amount: 0 }));
    const defaultMonthPoints: ExpectedPoint[] = [
      { key: "2026-12", label: "2026-12", amount: 0 },
    ];
    await expectReport(
      emptyUser.token,
      "spending",
      "groupBy=day",
      "default day report",
      {
        groupBy: "day",
        from: "2026-12-01",
        to: "2026-12-31",
        total: 0,
        points: defaultDayPoints,
      },
    );
    await expectReport(
      emptyUser.token,
      "spending",
      "groupBy=week",
      "default week report",
      {
        groupBy: "week",
        from: "2026-12-01",
        to: "2026-12-31",
        total: 0,
        points: defaultWeekPoints,
      },
    );
    await expectReport(
      emptyUser.token,
      "spending",
      "groupBy=month",
      "default month report",
      {
        groupBy: "month",
        from: "2026-12-01",
        to: "2026-12-31",
        total: 0,
        points: defaultMonthPoints,
      },
    );
    await expectReport(
      emptyUser.token,
      "spending",
      "groupBy=category",
      "empty category report",
      {
        groupBy: "category",
        from: "2026-12-01",
        to: "2026-12-31",
        total: 0,
        points: [],
      },
    );
    await expectReport(
      emptyUser.token,
      "spending",
      "groupBy=category&period=all",
      "empty all category report",
      {
        groupBy: "category",
        from: "2026-12-26",
        to: "2026-12-26",
        total: 0,
        points: [],
      },
    );
    await expectReport(
      emptyUser.token,
      "spending",
      "groupBy=day&period=all",
      "empty all-time daily trend",
      {
        groupBy: "day",
        from: "2026-12-26",
        to: "2026-12-26",
        total: 0,
        points: [],
      },
    );
    await expectReport(
      emptyUser.token,
      "spending",
      "groupBy=week&period=all",
      "empty all-time weekly trend",
      {
        groupBy: "week",
        from: "2026-12-26",
        to: "2026-12-26",
        total: 0,
        points: [],
      },
    );
    await expectReport(
      emptyUser.token,
      "spending",
      "groupBy=month&period=all",
      "empty all-time monthly trend",
      {
        groupBy: "month",
        from: "2026-12-26",
        to: "2026-12-26",
        total: 0,
        points: [],
      },
    );
    await expectReport(
      emptyUser.token,
      "income",
      "groupBy=month&period=all",
      "empty all-time monthly income trend",
      {
        groupBy: "month",
        from: "2026-12-26",
        to: "2026-12-26",
        total: 0,
        points: [],
      },
    );
    await expectReport(
      emptyUser.token,
      "income",
      "groupBy=category",
      "empty income category report",
      {
        groupBy: "category",
        from: "2026-12-01",
        to: "2026-12-31",
        total: 0,
        points: [],
      },
    );

    stage = "validation";
    const invalidQueries = [
      "from=2026-12-01&to=2026-12-02",
      "groupBy=",
      "groupBy=year",
      "groupBy=category&period=year",
      "groupBy=category&period=all&from=2026-12-01&to=2026-12-31",
      "groupBy=category&period=month&to=2026-12-31",
      "groupBy=day&from=2026-12-01",
      "groupBy=day&to=2026-12-02",
      "groupBy=day&from=2026-1-01&to=2026-12-02",
      "groupBy=day&from=2026-12-01&to=2026-02-30",
      "groupBy=day&from=2026-12-03&to=2026-12-02",
      "groupBy=day&currency=ID",
      "groupBy=day&currency=12A",
      "groupBy=day&currency=",
      "groupBy=day&from=&to=2026-12-02",
      "groupBy=day&from=2026-01-01&to=2027-01-02",
    ] as const;
    for (const route of ["spending", "income"] as const) {
      for (const query of invalidQueries) {
        await expectValidation(
          emptyUser.token,
          route,
          query,
          `${route} invalid ${query}`,
        );
      }
    }
    const longRangePoints: ExpectedPoint[] = Array.from(
      { length: 366 },
      (_, index) => {
        const key = new Date(Date.UTC(2026, 0, 1) + index * DAY_MS)
          .toISOString()
          .slice(0, 10);
        return { key, label: key, amount: 0 };
      },
    );
    await expectReport(
      emptyUser.token,
      "spending",
      "groupBy=day&from=2026-01-01&to=2027-01-01",
      "inclusive 366 day range",
      {
        groupBy: "day",
        from: "2026-01-01",
        to: "2027-01-01",
        total: 0,
        points: longRangePoints,
      },
    );

    stage = "overflow";
    const overflowUser = await createUser("overflow");
    await seedTransaction({
      userId: overflowUser.id,
      kind: "expense",
      amount: Number.MAX_SAFE_INTEGER,
      postedAt: FIXED_NOW_ISO,
    });
    await seedTransaction({
      userId: overflowUser.id,
      kind: "expense",
      amount: Number.MAX_SAFE_INTEGER,
      postedAt: FIXED_NOW_ISO,
    });
    await expectConflict(
      overflowUser.token,
      "spending",
      "groupBy=day&from=2026-12-26&to=2026-12-26",
      "day overflow",
    );
    await expectConflict(
      overflowUser.token,
      "spending",
      "groupBy=category&from=2026-12-26&to=2026-12-26",
      "category overflow",
    );

    stage = "unauthorized reports";
    for (const route of ["spending", "income"] as const) {
      for (const token of [undefined, "invalid-session"]) {
        await expectUnauthorized(token, route, `${route} unauthorized`);
      }
    }

    stage = "docs";
    const docsResponse = await app.fetch(
      new Request("http://localhost/docs/openapi.json"),
      env,
      proxy.ctx,
    );
    expectEqual(docsResponse.status, 200, "Docs status mismatch");
    const document = (await docsResponse.json()) as OpenApiDocument;
    assert(
      document.tags?.some((tag) => tag.name === "reports"),
      "Reports tag missing",
    );
    const operations = [
      { path: "/reports/spending", id: "getSpendingReport" },
      { path: "/reports/income", id: "getIncomeReport" },
    ] as const;
    const statuses = ["200", "400", "401", "409", "500"] as const;
    for (const item of operations) {
      const operation = document.paths?.[item.path]?.get;
      assert(operation, `${item.id} operation missing`);
      expectEqual(
        operation.operationId,
        item.id,
        `${item.id} operation ID mismatch`,
      );
      expectJsonEqual(
        operation.security,
        [{ cookieAuth: [] }],
        `${item.id} security mismatch`,
      );
      expectEqual(
        operation.requestBody,
        undefined,
        `${item.id} unexpected request body`,
      );
      expectJsonEqual(
        Object.keys(operation.responses ?? {}).sort(),
        [...statuses].sort(),
        `${item.id} response statuses mismatch`,
      );
      expectEqual(
        operation.parameters?.length,
        5,
        `${item.id} parameter count mismatch`,
      );
      expectJsonEqual(
        operation.parameters?.map((parameter) => parameter.name).sort(),
        ["currency", "from", "groupBy", "period", "to"],
        `${item.id} parameter names mismatch`,
      );
      const findParameter = (name: string): ParameterDetail | undefined =>
        operation.parameters?.find((parameter) => parameter.name === name);
      const groupByParameter = findParameter("groupBy");
      const currencyParameter = findParameter("currency");
      const periodParameter = findParameter("period");
      const fromParameter = findParameter("from");
      const toParameter = findParameter("to");
      for (const parameter of [
        groupByParameter,
        currencyParameter,
        periodParameter,
        fromParameter,
        toParameter,
      ]) {
        expectEqual(parameter?.in, "query", `${item.id} parameter location`);
        expectEqual(
          parameter?.schema?.type,
          "string",
          `${item.id} parameter type mismatch`,
        );
      }
      expectEqual(
        groupByParameter?.required,
        true,
        `${item.id} groupBy required mismatch`,
      );
      expectJsonEqual(
        groupByParameter?.schema?.enum,
        ["day", "week", "month", "category"],
        `${item.id} groupBy enum mismatch`,
      );
      expectEqual(
        currencyParameter?.required,
        false,
        `${item.id} currency required mismatch`,
      );
      expectEqual(
        currencyParameter?.schema?.pattern,
        "^[A-Z]{3}$",
        `${item.id} currency pattern mismatch`,
      );
      expectEqual(
        currencyParameter?.schema?.default,
        "IDR",
        `${item.id} currency default mismatch`,
      );
      expectEqual(
        periodParameter?.required,
        false,
        `${item.id} period required mismatch`,
      );
      expectJsonEqual(
        periodParameter?.schema?.enum,
        ["all", "today", "week", "month"],
        `${item.id} period enum mismatch`,
      );
      for (const parameter of [fromParameter, toParameter]) {
        expectEqual(
          parameter?.required,
          false,
          `${item.id} date parameter required mismatch`,
        );
        expectEqual(
          parameter?.schema?.format,
          "date",
          `${item.id} date parameter format mismatch`,
        );
        expectEqual(
          parameter?.schema?.pattern,
          "^\\d{4}-\\d{2}-\\d{2}$",
          `${item.id} date parameter pattern mismatch`,
        );
      }

      for (const status of statuses) {
        const schema =
          operation.responses?.[status]?.content?.["application/json"]?.schema;
        assert(schema, `${item.id} missing schema for ${status}`);
        expectJsonEqual(
          [...(schema.required ?? [])].sort(),
          ["code", "data", "message"],
          `${item.id} ${status} envelope keys mismatch`,
        );
      }

      const successData =
        operation.responses?.["200"]?.content?.["application/json"]?.schema
          ?.properties?.data;
      assert(successData, `${item.id} success data missing`);
      expectJsonEqual(
        successData.required,
        ["report"],
        `${item.id} success data keys mismatch`,
      );
      const reportSchema = successData.properties?.report;
      assert(reportSchema, `${item.id} report schema missing`);
      const reportKeys = [
        "currency",
        "from",
        "groupBy",
        "points",
        "to",
        "total",
        "totalFormatted",
      ];
      expectJsonEqual(
        [...(reportSchema.required ?? [])].sort(),
        reportKeys,
        `${item.id} report required keys mismatch`,
      );
      expectJsonEqual(
        Object.keys(reportSchema.properties ?? {}).sort(),
        reportKeys,
        `${item.id} report properties mismatch`,
      );
      expectEqual(
        reportSchema.properties?.currency?.pattern,
        "^[A-Z]{3}$",
        `${item.id} report currency pattern mismatch`,
      );
      expectJsonEqual(
        reportSchema.properties?.groupBy?.enum,
        ["day", "week", "month", "category"],
        `${item.id} report groupBy enum mismatch`,
      );
      for (const field of ["from", "to"] as const) {
        expectEqual(
          reportSchema.properties?.[field]?.format,
          "date",
          `${item.id} report ${field} format mismatch`,
        );
      }
      const totalSchema = reportSchema.properties?.total;
      expectEqual(totalSchema?.type, "integer", `${item.id} total type`);
      expectEqual(totalSchema?.minimum, 0, `${item.id} total minimum`);
      expectEqual(
        totalSchema?.maximum,
        Number.MAX_SAFE_INTEGER,
        `${item.id} total maximum`,
      );
      expectEqual(
        reportSchema.properties?.totalFormatted?.type,
        "string",
        `${item.id} totalFormatted type mismatch`,
      );
      const pointsSchema = reportSchema.properties?.points;
      assert(pointsSchema, `${item.id} points schema missing`);
      expectEqual(pointsSchema.type, "array", `${item.id} points type`);
      const pointSchema = pointsSchema.items;
      assert(pointSchema, `${item.id} point schema missing`);
      const pointKeys = ["amount", "amountFormatted", "key", "label"];
      expectJsonEqual(
        [...(pointSchema.required ?? [])].sort(),
        pointKeys,
        `${item.id} point required keys mismatch`,
      );
      expectJsonEqual(
        Object.keys(pointSchema.properties ?? {}).sort(),
        pointKeys,
        `${item.id} point properties mismatch`,
      );
      for (const field of ["key", "label"] as const) {
        expectEqual(
          pointSchema.properties?.[field]?.type,
          "string",
          `${item.id} point ${field} type mismatch`,
        );
      }
      const pointAmountSchema = pointSchema.properties?.amount;
      expectEqual(
        pointAmountSchema?.type,
        "integer",
        `${item.id} point amount type`,
      );
      expectEqual(
        pointAmountSchema?.minimum,
        0,
        `${item.id} point amount minimum`,
      );
      expectEqual(
        pointAmountSchema?.maximum,
        Number.MAX_SAFE_INTEGER,
        `${item.id} point amount maximum`,
      );
      expectEqual(
        pointSchema.properties?.amountFormatted?.type,
        "string",
        `${item.id} point amountFormatted type mismatch`,
      );

      const validationErrorData =
        operation.responses?.["400"]?.content?.["application/json"]?.schema
          ?.properties?.data;
      assert(validationErrorData, `${item.id} validation error data missing`);
      expectEqual(
        validationErrorData.properties?.issues?.type,
        "array",
        `${item.id} validation issues schema mismatch`,
      );
      const conflictErrorData =
        operation.responses?.["409"]?.content?.["application/json"]?.schema
          ?.properties?.data;
      assert(conflictErrorData, `${item.id} conflict error data missing`);
      assert(
        schemaIncludesType(conflictErrorData, "object"),
        `${item.id} conflict error data excludes objects`,
      );
      expectJsonEqual(
        conflictErrorData.properties?.reason?.enum,
        ["report_out_of_range"],
        `${item.id} error reason mismatch`,
      );
      const unexpectedErrorData =
        operation.responses?.["500"]?.content?.["application/json"]?.schema
          ?.properties?.data;
      assert(unexpectedErrorData, `${item.id} unexpected error data missing`);
      expectJsonEqual(
        [...(unexpectedErrorData.required ?? [])].sort(),
        ["requestId"],
        `${item.id} unexpected error data keys mismatch`,
      );
    }

    console.log("reports integration passed");
  } finally {
    await proxy.dispose();
  }
}

main().catch((error: unknown) => {
  console.error(
    `${stage}: ${error instanceof Error ? error.message : "UnknownError"}`,
  );
  process.exit(1);
});
