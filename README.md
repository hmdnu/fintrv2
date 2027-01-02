# K.A.S

**K.A.S** stands for **KAS Analyzes Spending**.

K.A.S does not move money or connect directly to a bank account. It records financial activity and reads supported notification emails through a separate, read-only Gmail connection.

## What it does

- **Dashboard:** balance and cash-flow summaries, a spending chart, and recent transactions.
- **Transactions:** create, edit, delete, filter, and categorize income, expenses, and transfers.
- **Categories:** manage the categories used by transactions and reports.
- **Income schedules:** define recurring income and post due occurrences automatically.
- **Analytics:** explore cash-flow and category reports with charts and accessible tables.
- **Settings:** manage the signed-in profile, IANA timezone, starter balance, and Gmail accounts.
- **Gmail import:** connect, reconnect, disconnect, and check the status of Gmail accounts.
- **Appearance:** responsive layouts with light, dark, and system themes.

The current email parser supports **BCA notification emails**. Other senders are ignored until a parser plugin is registered for them.

## Latest release: v1.2.0

[Read the `v1.2.0` release notes on GitHub](https://github.com/hmdnu/kas/releases/tag/v1.2.0).

- Added All time analytics, transaction date ordering, and selectable trend and category chart types.
- Applied the Dashboard period filter to **Spending by category** and restored the desktop **Settings** link.
- Added `period` (`all`, `today`, `week`, `month`) to `GET /reports/income` and `GET /reports/spending`, and `order` (`asc` or `desc`) to `GET /transactions`.
- Normalized transfer `categoryId` values to `null` and displayed transfers as **Uncategorized**.

## How it works

```mermaid
flowchart LR
  Browser["React SPA in the browser"] -->|HTTPS JSON| Worker["Cloudflare Worker<br/>Hono API + static SPA"]
  Worker --> D1[("Cloudflare D1 / SQLite")]
  Worker --> Google["Google OAuth"]
  Worker --> Gmail["Gmail IMAP<br/>read-only"]
  Cron["Scheduled trigger"] --> Worker
```

1. **Sign in:** the Worker starts Google OAuth at `/auth/google`. The callback creates a user and a session, then redirects to the frontend at `/auth/callback`. `/auth/me` restores the session when the SPA loads. Sessions use HTTP-only cookies and renew near expiry.
2. **Record activity:** manual forms send validated JSON to the Worker. Gmail sync uses an email address and Google app password, opens the inbox with IMAP `EXAMINE`, searches by sender and UID, and fetches messages with `BODY.PEEK[]`. It does not use the Google login scope for Gmail.
3. **Normalize email:** parser plugins convert supported raw emails into transaction data. The Gmail engine handles encryption, cursors, raw-event storage, replay, and deduplication. Only the BCA parser is registered currently.
4. **Calculate finances:** balances, cash flow, and reports read the D1 data. The user's timezone controls local dates and reporting periods. Scheduled income uses the same transaction data.
5. **Run background work:** the Worker cron runs Gmail synchronization, expired raw-email cleanup, and due income posting. The current schedule is every minute.
6. **Render the app:** React Query caches server state and invalidates affected queries after mutations. In production, the same Worker serves the API, the built frontend, and the SPA fallback.

API responses use a consistent `{ code, message, data }` envelope. Frontend request helpers include cookies and convert failures into `ApiError` instances.

## Tech stack

| Layer                | Tools                                                       |
| -------------------- | ----------------------------------------------------------- |
| Frontend             | React 19, TypeScript, Vite, TanStack Router, TanStack Query |
| Forms and validation | React Hook Form, Zod                                        |
| Styling              | Tailwind CSS, shadcn/ui, lucide-react                       |
| Charts               | Recharts                                                    |
| Backend              | Hono on Cloudflare Workers                                  |
| Database             | Cloudflare D1, SQLite, Drizzle ORM                          |
| API documentation    | OpenAPI and Scalar                                          |
| Testing              | Vitest, Testing Library, backend integration scripts        |
| Tooling              | Bun, oxlint, Wrangler, GitHub Actions                       |

## Project structure

| Path                             | Purpose                                                                                        |
| -------------------------------- | ---------------------------------------------------------------------------------------------- |
| `frontend/`                      | React SPA, routes, feature modules, components, and browser tests                              |
| `frontend/src/features/`         | Auth, dashboard, transactions, categories, schedules, analytics, Gmail, balances, and settings |
| `frontend/src/lib/api-types.ts`  | Generated OpenAPI contracts; do not edit by hand                                               |
| `backend/`                       | Hono Worker, API modules, services, and Worker entrypoint                                      |
| `backend/database/`              | Drizzle schemas, D1 client, and migrations                                                     |
| `backend/test/`                  | Backend and deployment integration scripts                                                     |
| `backend/docs/parser-plugins.md` | Guide for adding email parser plugins                                                          |
| `.github/workflows/ci-cd.yml`    | Verification and production deployment pipeline                                                |

## Getting started

### Prerequisites

- Bun. CI currently uses Bun `1.4.5`.
- A Google Cloud OAuth web client for sign-in.
- A Cloudflare account and Wrangler authentication for remote commands.
- A Google app password only if you want to use Gmail import.

### 1. Install dependencies

Run from the repository root:

```bash
cd frontend
bun install

cd ../backend
bun install
```

### 2. Configure local environment files

```bash
cd frontend
cp .env.example .env

cd ../backend
cp .dev.vars.example .dev.vars
```

Edit both files. Do not commit `.env`, `.dev.vars`, client secrets, app passwords, or encryption keys.

| Variable                     | Purpose                                                                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `API_BASE_URL`               | Frontend API origin and Vite proxy target. Use `http://localhost:8787` locally. Leave it empty for same-origin production requests. |
| `GOOGLE_CLIENT_ID`           | Google OAuth web client ID.                                                                                                         |
| `GOOGLE_CLIENT_SECRET`       | Google OAuth web client secret. Keep it server-side.                                                                                |
| `GOOGLE_REDIRECT_URI`        | Google callback URL. The local example uses `http://localhost:5173/auth/google/callback`.                                           |
| `FRONTEND_ORIGIN`            | SPA origin used after authentication. Use `http://localhost:5173` locally.                                                          |
| `GMAIL_TOKEN_ENCRYPTION_KEY` | Base64-encoded 32-byte key used to encrypt Gmail app passwords and raw email content.                                               |

Register the exact local callback URI in Google Cloud Console. For the current production deployment, the callback is `https://kas.hmdnu.my.id/auth/google/callback` and the frontend origin is `https://kas.hmdnu.my.id`.

A local encryption key can be generated with:

```bash
openssl rand -base64 32
```

### 3. Initialize the local database

```bash
cd backend
bun run db:migrate:local
```

This applies migrations to the local D1 simulation. It does not sync or modify the remote database.

### 4. Start the development servers

Use two terminals from the repository root:

```bash
# Terminal 1: API and Worker
cd backend
bun run dev -- --port 8787
```

```bash
# Terminal 2: frontend
cd frontend
bun run dev -- --port 5173
```

Open [http://localhost:5173](http://localhost:5173). Scalar API documentation is available at [http://localhost:8787/docs](http://localhost:8787/docs).

The Vite development proxy forwards API paths to the Worker. In production, the frontend uses relative same-origin requests.

### 5. Regenerate API types after API changes

With the backend running:

```bash
cd frontend
API_BASE_URL=http://localhost:8787 bun run generate:api
```

The command writes `frontend/src/lib/api-types.ts`. Review the generated diff instead of editing that file manually.

## Development commands

| Task                      | Command                                   |
| ------------------------- | ----------------------------------------- |
| Frontend dev server       | `cd frontend && bun run dev`              |
| Backend dev server        | `cd backend && bun run dev`               |
| Frontend typecheck        | `cd frontend && bun run typecheck`        |
| Frontend lint             | `cd frontend && bun run lint`             |
| Frontend tests            | `cd frontend && bun run test`             |
| Frontend production build | `cd frontend && bun run build`            |
| Backend typecheck         | `cd backend && bun run typecheck`         |
| Generate a migration      | `cd backend && bun run db:generate`       |
| Apply local migrations    | `cd backend && bun run db:migrate:local`  |
| Apply remote migrations   | `cd backend && bun run db:migrate:remote` |

Run the backend integration scripts after building the frontend, because the deployment integration test reads `frontend/dist/index.html`:

```bash
cd frontend
bun run build

cd ../backend
for test_file in test/*.integration.ts; do
  bun "$test_file"
done
```

## Deployment

The production Worker serves both the Hono API and `frontend/dist`. Its custom domain is `kas.hmdnu.my.id`, and its D1 binding is `DB`.

For a new Cloudflare environment:

1. Update `backend/wrangler.jsonc` with the Worker name, custom domain, D1 database ID, callback URL, and frontend origin.
2. Configure the Google OAuth callback and origin for that hostname.
3. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GMAIL_TOKEN_ENCRYPTION_KEY` as Worker secrets. Never put secret values in `wrangler.jsonc` or source control.
4. Build the frontend and deploy the Worker:

```bash
cd frontend
bun run build

cd ../backend
bun run deploy -- --tag "vX.Y.Z"
```

Replace `vX.Y.Z` with the version in both package manifests.

**Database migrations are separate from deployment.** Review them and back up remote data before running:

```bash
cd backend
bun run db:migrate:remote
```

That command targets the remote D1 database. It does not run automatically during CI.

## CI/CD

The workflow in `.github/workflows/ci-cd.yml` runs on pull requests, pushes to `main`, manual dispatches, and pushes of stable semantic-version tags.

- **Verify:** installs both projects, runs frontend typecheck/lint/tests, backend typecheck, builds the frontend, runs backend integration scripts, and validates the Worker bundle. Tag runs also validate the release tag before building.
- **Deploy production:** runs only for pushed semantic-version tags after Verify. It revalidates the tag, builds the frontend, and passes the tag to `wrangler deploy --tag`. Pushes to `main` and manual dispatches do not deploy. It uses the `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` GitHub Actions secrets.
- **Release tags:** bump both package manifests to the same `MAJOR.MINOR.PATCH`, commit the change, and push a tag such as `v1.2.0`. `bun run verify:release` requires the tag and both manifest versions to match exactly.
- **Approval:** the workflow uses the `production` GitHub environment. Configure required reviewers in GitHub repository settings when manual release approval is wanted.
- **Migrations:** not part of the workflow. Run and review them separately.

## Security and privacy

- Google sign-in requests the `openid email` scope. Gmail access is a separate IMAP connection using an app password.
- Session cookies are HTTP-only, `SameSite=Lax`, and `Secure` on HTTPS. Session tokens are stored as hashes in D1.
- Gmail opens the inbox with `EXAMINE INBOX` and fetches with `BODY.PEEK[]`, which are read-only operations.
- Gmail app passwords and raw email content are encrypted with `GMAIL_TOKEN_ENCRYPTION_KEY` before storage.
- Scheduled cleanup removes expired raw emails. Keep the encryption key secret and do not log credentials, cookies, or raw email content.
- This is currently a personal deployment. Add an access-control layer before exposing it to other users.

## Contributing

1. Create a branch from `main`.
2. Keep frontend server state in TanStack Query and ephemeral UI state in React state.
3. Send requests through `frontend/src/lib/api-client.ts` and keep query keys in feature `api.ts` modules.
4. Regenerate API types after contract changes.
5. Run the focused tests and the commands in the development section.
6. For a new email source, follow [the parser plugin guide](backend/docs/parser-plugins.md).

Additional project conventions are in [frontend/AGENTS.md](frontend/AGENTS.md), [backend/AGENTS.md](backend/AGENTS.md), and [frontend/DESIGN.md](frontend/DESIGN.md).

## License

This project is licensed under the [MIT License](LICENSE).
