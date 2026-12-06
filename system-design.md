# WHAT IS THIS?

Finance management with automatic expense and income tracking.

# WHY

Personal finance tracker to track income and expense automatically via email or proxy app.

# SCOPE AND BOUNDARIES

- Multi-user: each user is an isolated tenant with their own accounts, transactions, and credentials.
- Read-only with respect to money: track transactions, never store payment credentials or move money.
- Currency: IDR. Store signed integer amounts in rupiah; no fractional rupiah; display in `Asia/Jakarta`.
- Not in the MVP: shared/household ledgers, roles/permissions, public self-serve signup, budgets, bank APIs, CLI, Google Play distribution, Android proxy ingestion, Telegram bot.

# FROM WHERE THE MONEY IS TRACKED?

1. BCA via email (Gmail).
2. ShopeePay via email where the log is a PDF attachment (MVP); proxy app post-MVP.
3. Gopay via an Android notification proxy - post-MVP; not tracked automatically in the MVP.
4. Manual income and expense entries.

## Source reality check

Initial samples exist for BCA (`bca-expense.eml`) and ShopeePay (`shopeepay-expense.eml` + PDF); redact PII and use them as fixtures. Record which transaction classes appear (transfers, QRIS, card, fees, refunds), which fields are present (amount, merchant, timestamp, reference), and what is missing.

Exit criteria: known coverage per source and parser fixtures from real messages. A source that omits transactions cannot be the sole truth for that account.

# ARCHITECTURE DESIGN

## Client side

1. Web application - SvelteKit + TypeScript.
2. CLI - not in the MVP.

## Server side

One Cloudflare Worker in one repository, with `fetch`, `scheduled`, and `queue` handlers, sharing one D1 database and Queues.

### `app` Worker

- SvelteKit web application.
- User authentication via Cloudflare Access (invited users); maps the Access email to `users`.
- Manual entry and correction API.
- Reads the caller's ledger and ingestion status; writes manual transactions, categories, and corrections.
- Gmail ingestion (BCA + ShopeePay): per-user scheduled Gmail API watcher (no Pub/Sub).
- Gmail OAuth connect/callback; per-user refresh tokens encrypted at rest.
- Queue consumer and parser.
- Writes `raw_events`, auto-imported transactions, and parser state.
- Holds the Gmail client secret and token-encryption key.

One Worker is simpler to deploy. The tradeoff is that the public web code and the Gmail secret share one runtime; accepted for the MVP.

## Tenant isolation

Every tenant table carries `user_id`. Every query is scoped to the authenticated user in a repository layer; D1 has no row-level security. Cross-tenant reads and writes are a data leak, so isolation tests are required for every tenant table. Transfers cannot cross users.

## Data flow

```mermaid
flowchart LR
  G["Gmail API (BCA + ShopeePay)"] -->|"scheduled poll"| A["app Worker<br/>fetch · scheduled · queue"]
  B["Browser"] --> A
  A --> Q[["Queue"]]
  Q -->|"job"| A
  A --> D1[("D1: raw email + ledger")]
```

# GMAIL INGESTION

Gmail has no sender-scoped webhook. The `users.watch` API only publishes change notifications to Google Pub/Sub, which is not used. The watcher is a scheduled job on the `app` Worker that adds one polling job per connected user to the queue for BCA and ShopeePay mail.

## Per-user watcher

- Each user connects a Gmail mailbox through the app's OAuth flow. Scope `gmail.readonly`; store the refresh token encrypted in `gmail_credentials`.
- Create Gmail filters for the real BCA and ShopeePay senders and subjects (`Internet Transaction Journal`, `[ShopeePay] Bukti Transaksi`); apply a shared label `finance` (or one label per source).
- Every minute: the scheduled handler adds one job per active `gmail_credentials` row to the queue. A queue consumer exchanges that user's refresh token for an access token and calls `history.list(startHistoryId=lastProcessed, labelId=<finance>)`.
- First run/backfill per user: call `users.getProfile` for the current `historyId`, then paginate `messages.list?q=from:(<BCA sender>) OR from:(<ShopeePay sender>)`; start `history.list` from the captured `historyId`.
- For each new message: `messages.get(id, format=raw)`, verify the sender/auth headers and subject, dispatch to the BCA HTML parser or the ShopeePay email+PDF parser, store the raw MIME in `raw_events.raw_email`, and enqueue `{user_id, message_id}`.
- Persist the new `historyId` only after the message IDs are enqueued. On `404`, do a full resync for that user.
- Deduplicate on `(user_id, gmail_message_id)`; polling is at-least-once.
- Disconnecting an account deletes the stored refresh token and stops its polling jobs.

Do not poll every user's mailbox in one scheduled run. One job per user keeps each run within the Worker limit and isolates a revoked token or malformed mailbox to one user.

## OAuth note

Multi-user changes the OAuth constraint. `gmail.readonly` is a restricted scope:

- Testing status: 100-user cap and refresh tokens that expire after 7 days.
- Unverified production: warning screen and 100-user cap; acceptable for an invite-only MVP if current Google policy allows it.
- Public launch beyond that: Google verification plus CASA.

If verification is not acceptable for the MVP, the alternative is per-user Gmail forwarding instead of OAuth; that is a product decision, not the current design.

# SOURCE PARSERS

Samples used as fixtures: `bca-expense.eml`, `shopeepay-expense.eml`, and `shopeepay-expense-pdf.pdf`. Redact PII before committing fixtures; the raw samples contain names, email addresses, masked account numbers, PANs, and phone numbers. Never log PANs, account numbers, phone numbers, or email addresses; keep them in the access-controlled raw object.

## BCA email

- Envelope: `From: BCA <bca@bca.co.id>`, `Subject: Internet Transaction Journal`, `Content-Type: multipart/mixed` with a `text/html` part. DKIM, SPF, and DMARC pass for `bca.co.id`.
- Parse the HTML label/value table, not the rendered text. The sample's table markup is not strictly valid, so use a lenient HTML parser or HTMLRewriter.
- Fields: Status, Transaction Date, Transaction Type, Payment to, Merchant Location, Acquirer, Merchant PAN, Terminal ID, Source of Fund, Customer PAN, Total Payment, RRN, Reference No.
- Only parse `Status: Successful`; quarantine other statuses with a recorded reason.
- Sign: payment and debit types are negative; credits are positive. The sample only covers a QRIS payment; collect credit and transfer samples before finalizing the type-to-sign map.
- `Acquirer: SHOPEEPAY` is metadata. The source account is `Source of Fund` (BCA); do not map this transaction to the ShopeePay wallet.
- Map: `Payment to` -> `merchant`; `Transaction Type` + `Merchant Location` -> `description`; `Total Payment` -> `amount_idr`; `Transaction Date` -> `posted_at`; `Reference No.` -> `external_ref`; `Source of Fund` -> `account_id` (match the masked suffix).
- Dedup: raw event = RFC822 `Message-ID`; transaction external ref = `Reference No.` (RRN secondary).
- Amount format is English locale (comma thousands, dot decimals): `IDR 15,900.00` means 15900 rupiah. Parse to an integer; do not use a float.
- Transaction date is WIB (`05 Dec 2026 11:29:58` in the sample); store UTC.

## ShopeePay email + PDF

- Envelope: `From: Shopee <booking.id@shopee.com>`, `Subject: [ShopeePay] Bukti Transaksi untuk No. Pesanan <order>`, `Content-Type: multipart/mixed` with `text/html` and `application/pdf`. DKIM, SPF, and DMARC pass for `shopee.com` and `mg.shopee.com`.
- The HTML body only carries the order number and a pointer to the attachment. The transaction is in the attached PDF (`application/pdf`, base64, filename `ShopeePay - <order>.pdf`). Do not create a transaction from the email body alone.
- The HTML part is quoted-printable and the PDF part is base64. Use a MIME parser, not string splitting.
- The sample PDF has a text layer (generated by react-pdf); extract text, no OCR needed. Fields: No. Pesanan, Produk, No. Handphone, No. Serial, Tanggal Transaksi, Harga.
- The email and PDF are one raw event and one transaction. `No. Pesanan` joins the subject, attachment filename, and PDF.
- Dedup: raw event = email `Message-ID`; transaction external ref = `No. Pesanan`.
- Amount format is Indonesian locale (dot thousands, comma decimals): `Rp12.000,00` means 12000 rupiah. Parse to an integer; do not use a float.
- The sample PDF time is consistent with WIB, not UTC; treat `Tanggal Transaksi` as `Asia/Jakarta` and validate against the email `Date` header.
- The PDF does not state the funding account or payment method. Treat it as a ShopeePay wallet expense for now; if a matching BCA top-up or transfer exists, pair them as a transfer instead of two expenses.
- Map: `Produk` -> `description`; `Harga` -> `amount_idr`; `Tanggal Transaksi` -> `posted_at`; `No. Pesanan` -> `external_ref`; merchant is `ShopeePay` (the PDF has no merchant); account is the user's ShopeePay account.
- `No. Handphone` and `No. Serial` are product metadata, not merchant or account fields.
- Missing or unparseable PDF: quarantine the raw email; do not guess a transaction.

### PDF extraction

- MIME-parse the raw message from `raw_events.raw_email` (e.g. `postal-mime`), extract the `application/pdf` part, and base64-decode it. Do not store a separate PDF.
- Run text extraction in the queue consumer with `unpdf` (serverless PDF.js build compatible with Workers).
- Guard input: `getDocumentProxy(bytes, { isEvalSupported: false, maxImageSize: 16 * 1024 * 1024 })`, cap pages (e.g. 5), and race extraction against a timeout.
- Extract with `extractText(pdf, { mergePages: true })`; if table order is unreliable, use `extractTextItems` and group items by `y`, then sort by `x`.
- Parse labels from normalized text: `No. Pesanan`, `Tanggal Transaksi`, `Harga`; quarantine if any required field is missing.
- PDF.js does not execute embedded scripts, but do not render pages in the Worker. `renderPageAsImage` needs canvas and is not part of this path.
- No OCR in the MVP. If `inspectPages` detects a scanned page (low text, high image coverage), quarantine it.
- If CPU or memory exceeds the Worker limit, move the same `unpdf` extraction to a Container, or run `pdftotext` (poppler-utils) there. The Queue contract and parser output stay the same.

## Parser rules

- One raw event produces zero or one parsed transaction for these two sources. The ShopeePay email + PDF is one event, not two.
- Dispatch by sender and subject: BCA HTML parser vs ShopeePay email+PDF parser.
- Store raw MIME in `raw_events.raw_email`; parse the PDF from it; stamp `parser_version`; reprocess from D1 after parser fixes.
- Parse amounts with the source-specific locale; never a generic float parser.
- Verify sender and authentication headers before parsing.
- A parse failure quarantines the raw event; it never disappears and never creates a guessed transaction.

# DATA MODEL

| Table | Purpose | Key fields |
|---|---|---|
| `users` | Tenant/account | `id, email, auth_provider, status, created_at` |
| `gmail_credentials` | Per-user Gmail connection | `user_id, gmail_address, refresh_token_enc, scopes, status, last_sync_at` |
| `raw_events` | Inbox | `id, user_id, source, external_id, received_at, raw_email, status` - `UNIQUE(user_id, source, external_id)` |
| `accounts` | BCA, ShopeePay, Gopay, cash | `id, user_id, name, kind, currency` |
| `transactions` | One signed row per account movement | `id, user_id, account_id, posted_at, amount_idr, currency, description, merchant, category_id, transfer_group_id, raw_event_id, external_ref, parser_version, origin, status` |
| `transfer_groups` | Links the two legs of a transfer | `id, user_id` |
| `categories` | Income/expense categories | `id, user_id, name, kind` |
| `balances` | Reconciliation snapshots | `user_id, account_id, as_of, amount_idr, source` |
| `rules` | Auto-categorization | `user_id, matcher, category_id, priority` |
| `sync_state` | Gmail polling cursor per user | `user_id, source, history_id` - `PRIMARY KEY(user_id, source)` |

Invariants:

- Every tenant table has `user_id`; every read and write is scoped to one user.
- `amount_idr` is a signed integer in rupiah from the account's perspective; the samples' `.00` fraction is validated as zero.
- `origin` is `auto`, `manual`, or `imported`; `status` is `parsed`, `needs_review`, `confirmed`, or `quarantined`.
- Timestamps stored UTC; displayed in `Asia/Jakarta`.
- External IDs: Gmail message ID scoped by `user_id`; BCA `Reference No.` and ShopeePay `No. Pesanan` as transaction external refs; content hash as fallback.
- Cross-tenant references are invalid; transfers, rules, and balances never span users.
- Raw email text is stored in `raw_events.raw_email` (capped) and is replayable; `parser_version` records which parser produced the row. Oversized mail keeps the Gmail message ID and is re-fetched when needed.

# CORRECTNESS RULES

- **Transfers are not income or expense.** A BCA debit funding a Gopay/ShopeePay top-up is two legs in one `transfer_group_id`: BCA negative, wallet positive. Pair on amount, time window, and account pair; exclude transfers from income/expense aggregates. Both legs belong to the same user.
- **Refunds and reversals** are opposite-signed rows, not new income or expense.
- **One wallet, two sources.** ShopeePay proxied notifications and email PDFs can describe the same transactions. Choose a source precedence and deduplicate per user; never silently accept both.
- **Manual vs automatic.** Match manual entries against auto-imports by account, amount, and time; surface candidates for review instead of merging blindly.
- **Idempotency.** Every ingestion path is at-least-once. Deduplicate on `(user_id, source, external_id)` before insert.

# AUTH AND SECRETS

- Web: Cloudflare Access for invited users; map the Access email to `users`. No custom password auth and no public self-serve signup in the MVP.
- Gmail: per-user OAuth; the client secret and token-encryption key are Worker secrets; refresh tokens are stored encrypted in D1 and never logged.
- Use a dedicated Gmail mailbox per user for bank mail so `gmail.readonly` cannot read a personal inbox.

# FAILURE HANDLING AND RECONCILIATION

- `raw_events` moves through `received -> parsed -> quarantined`; parse failures are surfaced in the web app instead of disappearing.
- Per-user source health: one revoked Gmail token or malformed mailbox must not block other users.
- Ingestion status per user in the web app: last event age, parsed count, unparsed count.
- Dead-man's switch per user/source: flag stale sources in the web app when a source has produced no events for longer than expected.
- Monthly balance or statement reconciliation per user: compare parsed totals against a known balance; investigate gaps.
- D1 Time Travel plus a per-user CSV export for backups.
- Queue retries with backoff; failures surface as quarantined events for that user.
- Rebuild derivation from `raw_events.raw_email` after parser fixes; if absent, re-fetch from Gmail.

# CLOUDFLARE WORKERS CONSTRAINTS

- Workers run on workerd, not Bun. Bun is only for package management, tests, and local scripts; server code targets Workers APIs.
- CPU: 10 ms Free / 5 min Paid (30 s default). Memory: 128 MB. Subrequests: 50 Free / 10,000 Paid per invocation. Cron minimum interval: 1 minute; 5 triggers on Free, UTC only.
- PDF parsing does not belong in the cron invocation. Use a Queue consumer or a Container.
- SvelteKit's adapter owns the `fetch` entrypoint. Add `scheduled()` and `queue()` through a custom Worker entrypoint.
- D1 is the single database for the app; do not introduce a second database.

# MVP FEATURE

0. Use the existing BCA and ShopeePay samples as redacted fixtures.
1. Multi-user foundation and web: `users`, `user_id` on every tenant table, Cloudflare Access, repository-level isolation tests; accounts, transactions, transfers, manual entry, categories, monthly summary, CSV export, ingestion status.
2. BCA email: per-user Gmail OAuth connection and scheduled watcher for BCA and ShopeePay senders (`history.list`), with encrypted refresh tokens and queue jobs.
3. ShopeePay PDF: last, because it is the most fragile; parse the attachment, not the email body; the wrapper email + PDF is one transaction; quarantine a missing or unparseable PDF.

# TECH STACK

- App: one Cloudflare Worker with SvelteKit, scheduled checks, and queue handling.
- Auth: Cloudflare Access for invited users.
- Gmail: per-user Gmail API polling.
- Runtime: Cloudflare Workers (workerd). Bun for package management, tests, and local scripts.
- Database: D1 (raw email text + ledger). Async work: Queues.
- Gmail credentials: per-user refresh tokens encrypted in D1; client secret and encryption key in Worker secrets.
- Email parsing: `postal-mime`; BCA HTML parser; ShopeePay PDF via `unpdf` (serverless PDF.js) in the Queue consumer; `pdftotext` Container fallback.
