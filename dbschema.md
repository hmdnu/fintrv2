# FINTR V2 Database Schema

- **Status:** Proposed
- **Source:** `prd.md:17-22`
- **Target:** Cloudflare D1 / SQLite / Drizzle

## Scope and Conventions

This schema covers Google SSO, BCA Gmail expense imports, manual income and expense entry, scheduled income, and categories. Money-source management is outside this MVP.

- IDs are application-generated UUIDs stored as `TEXT`. Database and column names use `snake_case`.
- Timestamps are UTC Unix epoch milliseconds stored as `INTEGER`. The application supplies `created_at` and `updated_at`.
- Amounts are positive integers. `kind` (`income` or `expense`) gives direction, and `currency` stores the currency code.
- Every user-owned table carries `user_id`, even if the personal deployment has only one user.
- `scheduled_for` is an ISO `YYYY-MM-DD` occurrence date for scheduled income.

`raw_events` and `sync_state` support the PRD Gmail import through deduplication and a resume position. Backend implementation and migrations are separate from this document.

## ER Model

```mermaid
erDiagram
  users ||--o| gmail_credentials : has
  users ||--o{ sync_state : owns
  users ||--o{ raw_events : owns
  users ||--o{ categories : owns
  users ||--o{ income_schedules : owns
  users ||--o{ transactions : owns
  categories |o--o{ income_schedules : defaults
  categories |o--o{ transactions : classifies
  raw_events |o--o| transactions : produces
  income_schedules |o--o{ transactions : generates
```

## Tables

### `users`

**Purpose:** Stores Google SSO identities.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| `id` | `TEXT` | NO | NONE | Primary key; application-generated UUID. |
| `google_sub` | `TEXT` | NO | NONE | Google SSO subject; uniqueness comes only from the index below. |
| `email` | `TEXT` | NO | NONE | Google account email. |
| `created_at` | `INTEGER` | NO | NONE | UTC Unix epoch milliseconds; application-supplied. |
| `updated_at` | `INTEGER` | NO | NONE | UTC Unix epoch milliseconds; application-supplied. |

**Indexes**

- `users_google_sub_unique`: UNIQUE (`google_sub`).

Every foreign key referencing `users.id` uses `ON DELETE RESTRICT`.

### `gmail_credentials`

**Purpose:** Stores each user's encrypted Gmail App Password.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| `user_id` | `TEXT` | NO | NONE | Primary key; FK to `users.id` with `ON DELETE RESTRICT`; one row per user. |
| `gmail_address` | `TEXT` | NO | NONE | Gmail address; may differ from `users.email`. |
| `app_password_enc` | `TEXT` | NO | NONE | Encrypted App Password ciphertext only. |
| `created_at` | `INTEGER` | NO | NONE | UTC Unix epoch milliseconds; application-supplied. |
| `updated_at` | `INTEGER` | NO | NONE | UTC Unix epoch milliseconds; application-supplied. |

The encryption key lives outside D1. Plaintext App Passwords are never stored or logged. Each user enters the credential manually, as required by `prd.md`.

### `sync_state`

**Purpose:** Tracks each user's Gmail sync cursor per source.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| `user_id` | `TEXT` | NO | NONE | Composite primary key; FK to `users.id` with `ON DELETE RESTRICT`. |
| `source` | `TEXT` | NO | `'bca'` | Initial source is BCA; later sources can use the same column. |
| `cursor` | `TEXT` | YES | NONE | Opaque Gmail sync position used to resume inbox reading; null before the first successful sync. |
| `updated_at` | `INTEGER` | NO | NONE | UTC Unix epoch milliseconds; application-supplied. |

**Constraints**

- Primary key (`user_id`, `source`).

### `raw_events`

**Purpose:** Stores Gmail messages, stable message IDs, and parsing outcomes for deduplication.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| `id` | `TEXT` | NO | NONE | Primary key; application-generated UUID. |
| `user_id` | `TEXT` | NO | NONE | FK to `users.id` with `ON DELETE RESTRICT`. |
| `source` | `TEXT` | NO | `'bca'` | Initial source is BCA; later sources can use the same column. |
| `external_id` | `TEXT` | NO | NONE | Stable Gmail message identifier used for deduplication and re-fetch. |
| `received_at` | `INTEGER` | NO | NONE | Receipt time as UTC Unix epoch milliseconds. |
| `raw_email` | `TEXT` | YES | NONE | AES-GCM ciphertext; null after retention purge or legacy discard. Metadata and `external_id` remain. |
| `raw_email_purged_at` | `TEXT` | YES | NONE | UTC ISO timestamp when retention removed raw content; null while ciphertext is retained. |
| `status` | `TEXT` | NO | `'received'` | Processing status: `received`, `parsed`, or `failed`. |
| `parser_version` | `TEXT` | YES | NONE | Parser version; required when `status = 'parsed'`. |
| `error_reason` | `TEXT` | YES | NONE | Failure reason; required when `status = 'failed'`. |
| `processed_at` | `INTEGER` | YES | NONE | UTC Unix epoch milliseconds; required when `status = 'parsed'`. |
| `created_at` | `INTEGER` | NO | NONE | UTC Unix epoch milliseconds; application-supplied. |

**Indexes**

- `raw_events_user_source_external_unique`: UNIQUE (`user_id`, `source`, `external_id`).
- `raw_events_user_status_idx`: (`user_id`, `status`).
- `raw_events_user_received_idx`: (`user_id`, `received_at`).
- `raw_events_raw_email_created_idx`: (`created_at`) `WHERE raw_email IS NOT NULL`.

**Checks**

- `CHECK (status IN ('received', 'parsed', 'failed'))`.
- `CHECK (status <> 'parsed' OR (parser_version IS NOT NULL AND processed_at IS NOT NULL))`.
- `CHECK (status <> 'failed' OR error_reason IS NOT NULL)`.
- `CHECK ((raw_email IS NOT NULL AND raw_email_purged_at IS NULL) OR (raw_email IS NULL AND raw_email_purged_at IS NOT NULL) OR (raw_email IS NULL AND status = 'failed'))`.

### `categories`

**Purpose:** Groups financial entries into user-defined income or expense categories.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| `id` | `TEXT` | NO | NONE | Primary key; application-generated UUID. |
| `user_id` | `TEXT` | NO | NONE | FK to `users.id` with `ON DELETE RESTRICT`. |
| `name` | `TEXT` | NO | NONE | Category name. |
| `kind` | `TEXT` | NO | NONE | `CHECK (kind IN ('income', 'expense'))`. |
| `created_at` | `INTEGER` | NO | NONE | UTC Unix epoch milliseconds; application-supplied. |
| `updated_at` | `INTEGER` | NO | NONE | UTC Unix epoch milliseconds; application-supplied. |
| `deleted_at` | `INTEGER` | YES | NONE | UTC Unix epoch milliseconds; soft-delete marker. |

**Indexes**

- `categories_user_name_active_unique`: UNIQUE (`user_id`, `name`) `WHERE deleted_at IS NULL`.
- `categories_user_kind_active_idx`: (`user_id`, `kind`) `WHERE deleted_at IS NULL`.

Category DELETE is a soft delete through `deleted_at`. Hard delete is restricted when referenced.

### `income_schedules`

**Purpose:** Defines recurring income, such as monthly salary.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| `id` | `TEXT` | NO | NONE | Primary key; application-generated UUID. |
| `user_id` | `TEXT` | NO | NONE | FK to `users.id` with `ON DELETE RESTRICT`. |
| `category_id` | `TEXT` | YES | NONE | Optional category; FK to `categories.id` with `ON DELETE RESTRICT`. |
| `amount` | `INTEGER` | NO | NONE | Positive amount in `currency`; `CHECK (amount > 0)`. |
| `currency` | `TEXT` | NO | `'IDR'` | Currency code; defaults to IDR but other codes are allowed. |
| `description` | `TEXT` | NO | NONE | Schedule description. |
| `day_of_month` | `INTEGER` | NO | NONE | `CHECK (day_of_month BETWEEN 1 AND 31)`. |
| `created_at` | `INTEGER` | NO | NONE | UTC Unix epoch milliseconds; application-supplied. |
| `updated_at` | `INTEGER` | NO | NONE | UTC Unix epoch milliseconds; application-supplied. |

**Indexes**

- `income_schedules_user_idx`: (`user_id`).
- `income_schedules_day_idx`: (`day_of_month`).

### `transactions`

**Purpose:** Stores manual, Gmail-imported, and scheduled income and expense entries.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| `id` | `TEXT` | NO | NONE | Primary key; application-generated UUID. |
| `user_id` | `TEXT` | NO | NONE | FK to `users.id` with `ON DELETE RESTRICT`. |
| `category_id` | `TEXT` | YES | NONE | FK to `categories.id` with `ON DELETE RESTRICT`. |
| `raw_event_id` | `TEXT` | YES | NONE | FK to `raw_events.id` with `ON DELETE RESTRICT`. |
| `income_schedule_id` | `TEXT` | YES | NONE | FK to `income_schedules.id` with `ON DELETE RESTRICT`. |
| `kind` | `TEXT` | NO | NONE | `CHECK (kind IN ('income', 'expense'))`. |
| `amount` | `INTEGER` | NO | NONE | Positive amount in `currency`; `CHECK (amount > 0)`. |
| `currency` | `TEXT` | NO | `'IDR'` | Currency code; defaults to IDR but other codes are allowed. |
| `description` | `TEXT` | NO | NONE | Transaction description. |
| `merchant` | `TEXT` | YES | NONE | Optional merchant name. |
| `posted_at` | `INTEGER` | NO | NONE | UTC epoch milliseconds for the transaction. |
| `origin` | `TEXT` | NO | NONE | `CHECK (origin IN ('manual', 'gmail', 'scheduled'))`. |
| `external_ref` | `TEXT` | YES | NONE | External transaction reference for Gmail imports; null for manual and scheduled rows. |
| `scheduled_for` | `TEXT` | YES | NONE | ISO `YYYY-MM-DD` occurrence date for scheduled rows; null otherwise. |
| `created_at` | `INTEGER` | NO | NONE | UTC Unix epoch milliseconds; application-supplied. |
| `updated_at` | `INTEGER` | NO | NONE | UTC Unix epoch milliseconds; application-supplied. |

**Origin consistency check**

```sql
CHECK (
  (
    origin = 'manual'
    AND raw_event_id IS NULL
    AND income_schedule_id IS NULL
    AND scheduled_for IS NULL
    AND external_ref IS NULL
  )
  OR (
    origin = 'gmail'
    AND kind = 'expense'
    AND raw_event_id IS NOT NULL
    AND income_schedule_id IS NULL
    AND scheduled_for IS NULL
  )
  OR (
    origin = 'scheduled'
    AND kind = 'income'
    AND income_schedule_id IS NOT NULL
    AND scheduled_for IS NOT NULL
    AND raw_event_id IS NULL
    AND external_ref IS NULL
  )
)
```

**Indexes**

- `transactions_user_external_ref_unique`: UNIQUE (`user_id`, `external_ref`) `WHERE external_ref IS NOT NULL`.
- `transactions_raw_event_unique`: UNIQUE (`raw_event_id`) `WHERE raw_event_id IS NOT NULL`.
- `transactions_schedule_occurrence_unique`: UNIQUE (`income_schedule_id`, `scheduled_for`) `WHERE income_schedule_id IS NOT NULL`.
- `transactions_user_posted_idx`: (`user_id`, `posted_at`).
- `transactions_user_kind_posted_idx`: (`user_id`, `kind`, `posted_at`).
- `transactions_user_category_idx`: (`user_id`, `category_id`).

Category `kind` must match transaction `kind`. All referenced rows must share the transaction's `user_id`. Single-column D1 foreign keys cannot enforce either rule. Application writes must validate both.

## Cross-Table Behavior

### Tenancy and Deletion

- Every foreign key uses `ON DELETE RESTRICT`. Category DELETE remains the soft delete described above.
- Initial SSO resolution queries `users` by the unique `google_sub`.
- Every later query and write against user-owned tables is scoped by `user_id`. D1 foreign keys do not enforce matching tenant IDs across references, so application writes must verify that every referenced row has the same `user_id`.

### Gmail Ingestion

1. Read the Gmail message and insert `raw_events` with `status = 'received'` and a stable `external_id`.
2. Parse the BCA email and insert an expense with `origin = 'gmail'`.
3. Mark the raw event `parsed`, set `parser_version` and `processed_at`, and advance `sync_state.cursor` after the expense is saved.
4. On failure, mark the raw event `failed`, set `error_reason`, and advance the cursor after recording the failure. Do not create a transaction.

Unique `external_id` and `raw_event_id` values prevent duplicate imports. If a run stops, resume from the existing raw event and transaction before advancing the cursor.

Raw MIME can contain personal data and must not be logged.

### Scheduled Income

- Generate transactions from `income_schedules`.
- Store each occurrence in `scheduled_for`.
- The partial unique index on (`income_schedule_id`, `scheduled_for`) prevents duplicate entries when the job retries.

## Constraint Examples

- Duplicate (user_id, source, external_id) raw event: second insert fails.
- Duplicate (income_schedule_id, scheduled_for) transaction: second insert fails.
- Gmail-origin income transaction: CHECK fails.
