# Transactions schema

## Context

The database currently has only `users` and `sessions` (`src/database/schema/auth.schema.ts`, migration `0000_init_auth.sql`). Add the ledger data model: `accounts`, `categories`, `transfer_groups`, and `transactions`. `transactions` is the one-signed-row-per-account-movement table described in `../system-design.md`; transfers are two rows sharing a `transfer_group_id`.

This change is schema only: no HTTP module, service, DTO, OpenAPI, or seed data. `raw_events` is not in scope, so `transactions.raw_event_id` is a nullable plain `text` column with no foreign key. Adding an FK later requires a SQLite table rebuild and is deferred with that table.

End state: two Drizzle schema files, one generated migration, and D1 tests proving the tenant, dedup, and transfer constraints.

## Approach

### 1. Add the `accounts` table

Create `src/database/schema/accounts.schema.ts` with exactly:

```ts
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { users } from "./auth.schema";

export const accounts = sqliteTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["bank", "ewallet", "cash"] }).notNull(),
    currency: text("currency").notNull().default("IDR"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("accounts_user_id_idx").on(table.userId)],
);
```

Do not add a unique index on `(user_id, name)`: the design does not require account names to be unique, and the parser will match accounts by other means.

### 2. Add the transaction-side tables

Create `src/database/schema/transactions.schema.ts` with exactly:

```ts
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { accounts } from "./accounts.schema";
import { users } from "./auth.schema";

export const categories = sqliteTable(
  "categories",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["income", "expense"] }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("categories_user_id_idx").on(table.userId)],
);

export const transferGroups = sqliteTable(
  "transfer_groups",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("transfer_groups_user_id_idx").on(table.userId)],
);

export const transactions = sqliteTable(
  "transactions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "no action" }),
    postedAt: integer("posted_at", { mode: "timestamp_ms" }).notNull(),
    amountIdr: integer("amount_idr").notNull(),
    currency: text("currency").notNull().default("IDR"),
    description: text("description").notNull(),
    merchant: text("merchant"),
    categoryId: text("category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
    transferGroupId: text("transfer_group_id").references(
      () => transferGroups.id,
      { onDelete: "no action" },
    ),
    rawEventId: text("raw_event_id"),
    externalRef: text("external_ref"),
    parserVersion: text("parser_version"),
    origin: text("origin", {
      enum: ["auto", "manual", "imported"],
    }).notNull(),
    status: text("status", {
      enum: ["parsed", "needs_review", "confirmed", "quarantined"],
    })
      .notNull()
      .default("parsed"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    check(
      "transactions_amount_idr_integer",
      sql`typeof(${table.amountIdr}) = 'integer'`,
    ),
    uniqueIndex("transactions_user_external_ref_unique").on(
      table.userId,
      table.externalRef,
    ),
    index("transactions_user_posted_at_idx").on(table.userId, table.postedAt),
    index("transactions_account_posted_at_idx").on(
      table.accountId,
      table.postedAt,
    ),
    index("transactions_transfer_group_id_idx").on(table.transferGroupId),
    index("transactions_raw_event_id_idx").on(table.rawEventId),
  ],
);
```

Consequences of these choices:

- `amount_idr` stays an `INTEGER` column; the CHECK rejects a fractional value such as `-15900.5` at the database boundary. Negative and positive integers are both valid.
- `external_ref` is nullable for manual rows. SQLite unique indexes treat NULLs as distinct, so manual rows without a ref do not collide; non-null refs are unique per user, which is the ingestion idempotency key.
- `status` defaults to `parsed` so parser inserts may omit it. Manual inserts must pass `origin = 'manual'` and `status = 'confirmed'`; the table does not infer one from the other.
- `account_id` and `transfer_group_id` use `no action`: deleting a referenced account or transfer group is refused, but a user cascade delete can remove both the parent and the transaction rows in one statement. `category_id` uses `set null` so deleting a category leaves the movement uncategorized.
- Transfer legs are not linked to each other; both rows point at the same `transfer_groups.id`. The service that creates transfers is responsible for using one `user_id` for the group and both legs.
- `raw_event_id` has no FK by design until `raw_events` exists.

### 3. Generate the migration

From `/home/nerots/src/fintrv2/backend` run:

```bash
bun run db:generate
```

This updates `src/database/migrations/meta/_journal.json`, adds `src/database/migrations/meta/0001_snapshot.json`, and creates `src/database/migrations/0001_*.sql`. Keep the generated tag and SQL as produced; do not hand-write or rename the migration. The generated SQL must create `accounts`, `categories`, `transfer_groups`, and `transactions` (in an order valid for SQLite FKs), plus the declared indexes/CHECK. `drizzle.config.ts` already globs `src/database/schema/*.schema.ts`, and `wrangler.jsonc` already points migrations at this directory.

### 4. Add D1 constraint tests

Create `test/transactions-schema.test.ts` using `env` from `cloudflare:workers` and `beforeEach` from `vitest`. Use raw `env.DB.prepare(...)` statements, not the Drizzle client, so the tests assert the generated SQL column names.

Helpers:

```ts
async function seedUser(id: string): Promise<void>; // users row: google_sub `${id}-sub`, email `${id}@example.com`, auth_provider 'google', status 'active', now ms for created_at/last_login_at
async function seedAccount(id: string, userId: string, name: string, kind: "bank" | "ewallet" | "cash"): Promise<void>;
async function insertTransaction(values: {
  id: string;
  userId: string;
  accountId: string;
  postedAt?: number;
  amountIdr: number;
  description?: string;
  merchant?: string | null;
  categoryId?: string | null;
  transferGroupId?: string | null;
  rawEventId?: string | null;
  externalRef?: string | null;
  parserVersion?: string | null;
  origin: "auto" | "manual" | "imported";
  status?: "parsed" | "needs_review" | "confirmed" | "quarantined";
}): Promise<D1Result>;
```

`insertTransaction` inserts every column except `currency` (assert the default) and `status` when omitted; `createdAt` is `Date.now()`.

`beforeEach` deletes in FK-safe order: `transactions`, `transfer_groups`, `categories`, `accounts`, `sessions`, `users`. The setup file `test/apply-migrations.ts` already applies migrations.

Tests and exact expected observations:

1. **Defaults and signed amount** — seed user/account, insert `amountIdr: -15900`, `origin: "auto"`, `externalRef: "REF-1"`, `parserVersion: "bca-v1"`. Select the row and expect `amount_idr = -15900`, `currency = "IDR"`, `status = "parsed"`, `category_id = null`, `transfer_group_id = null`, `raw_event_id = null`.
2. **Dedup per user** — insert `REF-1` for user A; a second user-A row with `REF-1` must reject (unique constraint). A user-B row with `REF-1` must succeed. Two user-A manual rows with `externalRef: null` must both succeed.
3. **Rupiah integer check** — an insert with `amountIdr: -15900.5` must reject (CHECK constraint).
4. **Account/category FKs** — inserting a transaction with a missing `account_id` must reject. Insert a referenced category, then `DELETE FROM categories` succeeds and the transaction's `category_id` reads back `null`. `DELETE FROM accounts` for an account with a transaction must reject.
5. **Transfer group protection** — seed two accounts, insert one `transfer_groups` row and two legs (`+100000` and `-100000`) sharing it. `DELETE FROM transfer_groups` must reject while legs exist; delete both legs, then the group delete succeeds.

Assert rejections with `await expect(statement.run()).rejects.toThrow()`; do not pin D1's error wording.

### 5. Do not touch other code

No changes to `src/app.ts`, `src/module.ts`, `src/constants/openapi.constants.ts`, `package.json`, or `wrangler.jsonc`. There are no routes to document and no module to register yet.

## Critical files & anchors

| File | Anchor / reason |
|---|---|
| `src/database/schema/auth.schema.ts` | `users` export; the new FKs reference `users.id`. |
| `src/database/schema/accounts.schema.ts` | New; sole owner of the `accounts` Drizzle table. |
| `src/database/schema/transactions.schema.ts` | New; `categories`, `transferGroups`, `transactions`. |
| `src/database/migrations/meta/_journal.json` | Must gain the generated `0001` entry; never hand-edited. |
| `test/transactions-schema.test.ts` | New; raw-SQL D1 constraint proof. |

## Verification

Run from `/home/nerots/src/fintrv2/backend`:

1. `bun run typecheck` — exits 0 with the two new schema files.
2. `bun run test` — setup applies the generated `0001` migration; the new file's five tests pass, and the existing `auth`, `docs`, and `google-oauth.service` tests still pass.
3. `bun run db:migrate:local` is not required: Vitest applies the same migration files to a fresh D1 database, which is the observable proof that the migration is valid.

Failure handling: if a constraint test does not reject, fix the schema/generated SQL, not the assertion. If `bun run db:generate` produces an empty migration, rerun it after confirming both new schema files match the `src/database/schema/*.schema.ts` glob. If Drizzle emits `ON DELETE no action` explicitly or omits it, both are equivalent; leave the generated SQL alone.

## Assumptions & contingencies

- D1 enforces foreign keys by default; the tests rely on that. If FK rejection does not occur, inspect whether the generated SQL omitted the FK clauses and regenerate; do not remove the FK assertions.
- `status` default `parsed` is intentional. A later manual-entry service must write `origin: "manual"` and `status: "confirmed"`; this schema does not derive `status` from `origin`.
- Account and category names are not unique; duplicate prevention belongs to the future services, not this migration.
- The generated migration tag is whatever Drizzle assigns (`0001_*`); do not rename it or edit the journal by hand.
