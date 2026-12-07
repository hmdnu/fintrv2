# Repository Guidelines

> **Implemented today:** a single Cloudflare Worker with `GET /` returning `Hello World`.
> **Everything else is planned:** read `../system-design.md` and `../TODO.md` before adding features.

## Project Overview

`fintrv2` is a personal IDR finance tracker. The MVP will ingest BCA transaction email, ShopeePay email with a PDF receipt, and manual income/expense entries. It is multi-tenant by design, read-only with respect to money, and must never store payment credentials.

- Design source of truth: `../system-design.md`.
- Implementation order: follow `../TODO.md` section by section: setup, users/login, accounts/transactions, Gmail polling, BCA reader, ShopeePay reader, review/status, final checks.
- The backend is a separate service; the frontend will talk to it over HTTP.
- Where `../system-design.md` says SvelteKit's adapter owns the Worker `fetch` handler, treat that part as superseded by the current separate frontend/backend decision. The planned `scheduled` and `queue` handlers still apply.
- A feature is not implemented because it appears in the design. Check the code before assuming it exists.

## Architecture & Data Flow

**Current implementation**

- `src/index.ts` is the entire application: one module-scope `new Hono()` instance, one `GET /` route, and `export default app`.
- The default export is the Workers `fetch` handler. There are no named exports, custom middleware, `scheduled` handler, `queue` handler, bindings, or persistence.
- Request flow: edge request -> Worker default export -> Hono router -> `GET /` -> `c.text("Hello World")`.
- Hono is the current HTTP layer. The design documents describe one Worker with `fetch`, `scheduled`, and `queue` handlers, but do not mention Hono specifically.

**Planned backend flow**

- Cloudflare Access authenticates invited users; `fetch` serves the API and reads/writes D1.
- A cron trigger runs every minute and enqueues one Gmail job per active Gmail credential.
- The queue consumer reads Gmail history, stores raw MIME, dispatches to the BCA or ShopeePay parser, and writes transactions.
- D1 holds users, credentials, raw events, accounts, transactions, transfer groups, categories, balances, rules, and sync state.
- Transfers are linked pairs; they must not be counted as income or expense. Every tenant query must be scoped by `user_id`.

**Target modular architecture (not implemented yet)**

The backend is a modular monolith: one Worker, one Hono app, one D1 database, and feature modules. Each module owns one feature and is wired in only by `src/app.ts`. Isolation is code-level (folders, public entrypoints, table ownership), not separate processes.

- Prefer the smallest structure that works. Do not add a layer, interface, or base class until it removes real duplication or isolates a real boundary.
- `src/index.ts` stays the Worker entrypoint. It calls `createApp()` from `src/app.ts` once and default-exports the app.
- `src/app.ts` is the composition root. It creates infrastructure and modules, registers each module, registers middleware imported from `src/middleware/`, and installs global error handling. List modules explicitly; no auto-discovery or DI container.
- `src/module.ts` defines the small `FeatureModule` contract and, once needed, the Hono `AppEnv` type. Do not add a `core/` layer.
- `src/modules/<feature>/` is one feature. Examples: `accounts`, `transactions`, `gmail`, `bca`, `shopeepay`, `review`.
- `src/modules/<feature>/index.ts` is the only public entrypoint. `src/app.ts` and other modules import only that file; do not import another module's internals.
- A module's tables are defined in `src/database/schema/<feature>.schema.ts`; a module queries only its own tables. Cross-module reads/writes go through the owning module's public methods in `index.ts`, never another module's tables or direct SQL.
- Cross-module dependencies are interfaces exported from the owning module's `index.ts` and passed through constructors. No global registry, static singleton, or direct sibling import.
- Modules register only their own routes. All `app.use` middleware lives in `src/middleware/` as `<context>.middleware.ts` and is registered by `src/app.ts`; error hooks (`onError`, `notFound`) stay in `src/app.ts`.
- `register(app)` is the HTTP plugin point. When `scheduled` or `queue` handlers are introduced, add optional methods to `FeatureModule` and wire them in `src/app.ts`; do not add feature-specific branches there.
- Put module-private function helpers in a `<Feature>Helper` class in `<feature>.helper.ts` at the module root; helper methods are static and the class is not instantiated. Move a helper to `src/lib/` only when a second module needs it; do not create `shared/` upfront. Keep module-private adapters inside the service that uses them.
- Define `AppEnv` in `src/module.ts` when the first binding or authenticated `userId` is added; include only what is used. Do not use `any`.

Target layout:

```text
src/
  index.ts                    # Worker entrypoint
  app.ts                      # composition root
  module.ts                   # FeatureModule contract + AppEnv
  middleware/
    <context>.middleware.ts   # Hono app.use middleware, one per concern
  docs/
    index.ts                  # composes the OpenAPI 3.1 document
    shared/
      schemas.ts              # shared OpenAPI response schemas
    <feature>/
      index.ts                # per-feature OpenAPI tag, paths, schemas
  config/                     # typed runtime configuration
  constants/
    <context>.constants.ts    # constant variables for one context
  database/
    client.ts                 # Drizzle client factory + database type
    drizzle.config.ts         # Drizzle Kit configuration
    schema/
      <feature>.schema.ts     # table definitions, one file per feature
    seeders/
      <feature>.seeder.ts     # explicit seed data
    migrations/
      *.sql                   # generated migration files
  modules/
    <feature>/
      index.ts                # public exports only
      <feature>.module.ts     # required: registers routes and wires the service
      <feature>.service.ts    # required: primary business flow for the feature
      <feature>.dto.ts        # optional: zod request schemas + inferred types
      <feature>.helper.ts     # optional: static <Feature>Helper class
      <feature>.types.ts      # optional: module-private types
      services/
        <flow>.service.ts     # additional business flows
  lib/                        # shared helpers
    response.ts               # global JSON API response envelope
```

Database and constants rules:

- All database artifacts live under `src/database/`: `client.ts` (Drizzle client factory and database type), `drizzle.config.ts` (Drizzle Kit config), `schema/<feature>.schema.ts`, `seeders/<feature>.seeder.ts`, and `migrations/*.sql`. Do not put schema, seeders, migrations, or Drizzle config in feature modules or at the project root.
- `src/database/drizzle.config.ts` uses `schema: ["./src/database/schema/*.schema.ts"]` and `out: "./src/database/migrations"`. `wrangler.jsonc` must set `d1_databases[].migrations_dir` to `src/database/migrations`. `db:generate` must run `drizzle-kit generate --config=src/database/drizzle.config.ts`; `db:migrate:local` and `db:migrate:remote` apply the Wrangler migrations from that directory.
- Construct the Drizzle client from the request's D1 binding in `src/app.ts` and inject it into services through constructors. Do not use a module-level mutable database singleton.
- A module may import only its own `src/database/schema/<feature>.schema.ts` and query only its own tables. Cross-module reads/writes go through the owning module's `index.ts` contract, never another module's tables.
- Seeders are explicit scripts under `src/database/seeders/`; do not run seeders from Worker startup or request handlers.
- Never hard-delete domain rows. `accounts`, `transactions`, and `categories` carry nullable `deleted_at` (Unix ms); `DELETE` handlers set it, and every read/filter includes `deleted_at IS NULL`. User-visible unique indexes are partial (`WHERE deleted_at IS NULL`) so names can be reused. Hard deletes are limited to ephemeral auth rows (`sessions`) and test fixture cleanup.
- No repository classes or `<feature>.repository.ts` files. Services receive the Drizzle database (or a database interface exported from `src/database/client.ts`) through constructor injection and keep queries for their own tables in the service.
- Constant variables live in `src/constants/<context>.constants.ts`; the filename names the owning context (`auth.constants.ts`, `database.constants.ts`). Use `SCREAMING_SNAKE_CASE` and include the context in the name when it could be ambiguous (`AUTH_SESSION_COOKIE`, `AUTH_SESSION_TTL_SECONDS`). Import the context file directly; do not create a catch-all `src/constants/index.ts` or a single `src/constants/constants.ts`.

DTO and validation rules:

- A module that accepts structured input has exactly one `<feature>.dto.ts` containing its zod schemas and inferred TypeScript types for request bodies, query params, and route params. Do not create per-endpoint DTO files.
- `<feature>.module.ts` parses the request with the DTO schema, returns a 400 response for invalid input, and passes the inferred typed value to the service. `<feature>.service.ts` never reads Hono `Context` or raw request bodies.
- Zod is the validation library. Declare it as a direct dependency in `package.json` when the first `.dto.ts` is added; do not import a transitive copy.

Response rules:

- Every JSON API response uses `apiResponse` from `src/lib/response.ts`; do not return ad-hoc `{ error }` objects or raw payloads from routes.
- Success body: `{ code, message, data }`; `code` is the HTTP status reason phrase, `message` is the success message, and `data` is the response payload.
- Error body: `{ code, message, data }`; `message` is the primary cause, and `data` carries error details (for example validation issues or a reason) or `null`.
- Use `http-status-codes` for statuses and reason phrases: pass `StatusCodes.*` to `apiResponse`, which derives `code` with `getReasonPhrase`; never hardcode numeric statuses or status text in responses.
- `apiResponse` accepts a contentful Hono status (`Exclude<ContentfulStatusCode, -1>`), the message, and the data. Bodyless CORS preflight responses and Scalar docs responses keep their native shape.

API documentation rules:

- Scalar API Reference is mounted at `/docs` in `src/app.ts` as global infrastructure, not a feature module.
- `OPENAPI_DOCUMENT` in `src/docs/index.ts` is the OpenAPI 3.1 source of truth; it composes `src/docs/<feature>/index.ts` (`{ tag, paths, schemas }`) with shared schemas from `src/docs/shared/schemas.ts`. `Scalar.serve` exposes it at `/docs/openapi.json`.
- `/docs` HTML and `/docs/openapi.json` raw document responses are not JSON API responses; they are exempt from `apiResponse`.
- `/docs` and `/docs/openapi.json` set `Access-Control-Allow-Origin: *` so Scalar's web client can import the public document; do not add credentials to that wildcard response.
- Feature OpenAPI paths and schemas live under `src/docs/<feature>/index.ts`; do not add feature docs to `src/docs/index.ts` or `src/constants/`.
- OAuth endpoints are visible in Scalar; document the manual flow: call `GET /auth/google`, open the returned authorization URL in the same browser, copy `data.token` from the callback response, then use Scalar's HTTP Bearer authentication. Do not hide the endpoints with `x-internal` or add a sign-in redirect link.
- Keep `OPENAPI_DOCUMENT` in sync with routes, request parameters, response envelopes, auth cookies, and status codes whenever those change.

Auth and session rules:

- `GET /auth/google` returns the Google authorization URL as JSON; it does not redirect.
- `GET /auth/google/callback` exchanges the Google code, returns `{ token, tokenType, expiresIn, user }`, and sets the `fin_session` cookie; it does not redirect.
- Session tokens are opaque, database-backed credentials stored hashed. `/auth/me` and `/auth/logout` accept `Authorization: Bearer` first, with the `fin_session` cookie as fallback. Logout invalidates both presented tokens.
- Never put session tokens in URLs or logs.

Module contract:

```ts
// src/module.ts
import type { Env, Hono } from "hono";

export interface FeatureModule<E extends Env = Env> {
  readonly name: string;
  register(app: Hono<E>): void;
}
```

A module implements the contract; the composition root does the wiring:

```ts
import type { Context, Env, Hono } from "hono";
import type { FeatureModule } from "../../module";

export class TransactionsModule implements FeatureModule<Env> {
  readonly name = "transactions";

  register(app: Hono<Env>): void {
    app.get("/transactions", (c) => this.list(c));
  }

  private async list(c: Context<Env>) {
    return c.json([]);
  }
}
```

The composition root constructs modules once:

```ts
// src/app.ts
import { Hono } from "hono";
import type { Env } from "hono";
import { TransactionsModule } from "./modules/transactions";

export function createApp(): Hono<Env> {
  const app = new Hono<Env>();
  new TransactionsModule().register(app);
  return app;
}
```

OOP rules:

- Each module is a class implementing `FeatureModule`. `<feature>.module.ts` registers routes, parses request input with the DTO schema, and delegates to its injected service; it contains no business logic or SQL.
- Keep a module's top-level files to `index.ts`, `<feature>.module.ts`, `<feature>.service.ts`, optional `<feature>.dto.ts`, optional `<feature>.helper.ts`, optional `<feature>.types.ts`, and the optional `services/` folder. Do not add repository, controller, manager, or adapter files at the top level.
- Every module has `<feature>.service.ts` for its primary business flow. One `.service.ts` file holds exactly one business-flow context; if a module has more than one business flow, add `services/<flow>.service.ts` files instead of growing a catch-all service.
- Put module-private function helpers in a `<Feature>Helper` class in `<feature>.helper.ts` at the module root (for example `AuthHelper` in `auth.helper.ts`). All helper methods are static and the class is never instantiated. Helpers take plain values/domain types, never Hono `Context`; do not put route handlers or SQL there. Keep the helper module-private; do not export it from `index.ts`.
- Services are stateless and take plain values/domain types, never Hono `Context`. Keep queries for the module's own tables in its services; there is no repository layer.
- Classes receive dependencies through their constructor and store them as `private readonly`; only `src/app.ts` constructs them. Use constructor injection; no DI container, decorators, or service locator.
- Use composition, not inheritance. Do not add base classes or class hierarchies.
- Domain data starts as interfaces/types. Introduce a class only when it owns behavior or invariants (for example, money); do not create data-bag classes.
- Request state (for example the authenticated `userId`) travels through Hono context. No module-level mutable state; D1 is the source of truth.
- Use Hono's `onError` once in `src/app.ts`. Do not build a custom error hierarchy until a concrete need appears.
- Register handlers with closures such as `(c) => this.list(c)` or with bound methods; never pass an unbound class method to Hono.

To add a feature:

1. If the feature persists data, add `src/database/schema/<feature>.schema.ts`, generate the migration into `src/database/migrations/`, and add `src/database/seeders/<feature>.seeder.ts` when seed data is required.
2. Create `src/modules/<feature>/` with `index.ts`, `<feature>.module.ts`, `<feature>.service.ts`, `<feature>.dto.ts` when the module accepts structured input, and `<feature>.helper.ts` with a static `<Feature>Helper` class when the module has shared private function helpers; the module validates input and wires routes, and the service owns the primary business flow.
3. Add `services/<flow>.service.ts` for each additional business flow and put constant variables in `src/constants/<context>.constants.ts`. Do not add a repository file.
4. Construct the Drizzle database/client in `src/app.ts`, inject it into the service through its constructor, and register the module once in `src/app.ts`.
5. Add tests with the module; a module's own tests may import its internals, other modules must use its `index.ts`.

The current single-file `GET /` is the exception. Do not add new feature routes or business logic to `src/index.ts`; introduce the module structure with the first real feature.

## Key Directories

| Path | Purpose |
|---|---|
| `src/` | Worker source. Currently only `index.ts`; the target layout adds `app.ts`, `module.ts`, and `modules/`. |
| `src/app.ts` (planned) | Composition root: constructs modules and registers them. |
| `src/module.ts` (planned) | `FeatureModule` contract and `AppEnv` type. |
| `src/config/` | Typed runtime configuration (`Bindings`/`AppConfig`). |
| `src/constants/` | Constant variables grouped by context in `<context>.constants.ts`. |
| `src/middleware/` | Hono `app.use` middleware; one `<context>.middleware.ts` per concern. |
| `src/docs/` | OpenAPI 3.1 document: `index.ts` composition, `<feature>/index.ts`, and `shared/schemas.ts`. |
| `src/database/` | Drizzle client/config, schema files, seeders, and generated migrations. |
| `src/modules/<feature>/` | One feature module; top-level files are limited to `index.ts`, `<feature>.module.ts`, `<feature>.service.ts`, optional `<feature>.dto.ts`, optional `<feature>.helper.ts` (static `<Feature>Helper`), optional `<feature>.types.ts`, and `services/`. |
| `src/lib/` | Shared helpers; `response.ts` provides the global JSON API response envelope. |
| `.wrangler/` | Local Miniflare/Wrangler state; ignored. |
| `node_modules/` | Installed dependencies; ignored. |
| `../system-design.md` | Architecture, schema, parsing rules, and constraints. |
| `../TODO.md` | Ordered MVP checklist. |
| `../bca-expense.eml`, `../shopeepay-expense.eml`, `../shopeepay-expense-pdf.pdf` | Real, unredacted parser samples. Do not copy into the repo or tests until redacted. |

`src/database/`, `src/constants/`, `src/middleware/`, and `src/docs/` are the required homes for database code, constant variables, Hono `app.use` middleware, and the OpenAPI document respectively; do not create root-level `db/`, `migrations/`, or `constants/` directories. `src/lib/` appears only when two or more modules need a shared helper; `src/docs/shared/` is only for OpenAPI schemas. No `core/`, `routes/`, or `fixtures/` directories, and no top-level `shared/`.

## Development Commands

Run from `/home/nerots/src/fintrv2/backend`:

```bash
bun install          # install from bun.lock
bun run dev          # wrangler dev; local workerd server
bun run typecheck    # tsc --noEmit
bun run deploy       # wrangler deploy; requires Cloudflare auth
```

- `bun run dev` defaults to `http://127.0.0.1:8787`.
- API docs: open `http://localhost:8787/docs` after starting `bun run dev`. Use `localhost` (not `127.0.0.1`) for Google OAuth so the callback matches the registered redirect URI.
- Smoke test: `curl -i http://127.0.0.1:8787/` must return `200` with `Hello World`.
- `bun run deploy` has no `account_id`, routes, or first-deploy configuration in the repo.
- There are no `build`, `test`, `lint`, or `format` scripts. Do not claim they were run.
- Use Bun for installs and scripts. The lockfile is `bun.lock`; do not switch to npm, pnpm, or Yarn.

## Code Conventions & Common Patterns

- ESM only (`"type": "module"`), strict TypeScript.
- `verbatimModuleSyntax` is enabled: use `import type` for type-only imports.
- `moduleResolution: "Bundler"`: extensionless relative imports are fine; do not add `.js`.
- The Worker runtime is workerd, not Node or Bun. Use Web/Workers APIs and Hono. There is no `nodejs_compat` flag, so Node built-ins are unavailable unless that config is deliberately added.
- `lib` is `ESNext` only; there are no DOM globals. Worker globals come from `@cloudflare/workers-types`.
- `src/index.ts` is the only Worker entrypoint: call `createApp()` once and default-export the Hono app. Do not add feature routes or business logic there.
- `src/app.ts` is the only composition root: construct dependencies and modules with `new`, inject them through constructors, and call each module's `register(app)`. No DI container or service locator.
- Follow the module contract in `src/module.ts`; a feature lives in `src/modules/<feature>/` and exposes only its `index.ts`.
- File naming: lower-case feature folders; `<feature>.module.ts` and `<feature>.service.ts` are required; `<feature>.dto.ts` is optional when the module accepts structured input; `<feature>.helper.ts` is optional and exports the static `<Feature>Helper` class for module-private function helpers; `<feature>.types.ts` is optional; additional business flows are `services/<flow>.service.ts`; `index.ts` is the only public barrel. No `<feature>.repository.ts`. Database files: `src/database/schema/<feature>.schema.ts`, `src/database/seeders/<feature>.seeder.ts`, `src/database/migrations/*.sql`, config `src/database/drizzle.config.ts`. Constants: `src/constants/<context>.constants.ts`. Middleware: `src/middleware/<context>.middleware.ts`. OpenAPI docs: `src/docs/index.ts` (composition), `src/docs/<feature>/index.ts` (feature tag, paths, schemas), and `src/docs/shared/schemas.ts` (shared schemas). Classes/interfaces PascalCase; methods camelCase; route paths plural kebab-case.
- Modules may import `src/module.ts`, `src/config/`, `src/database/`, `src/constants/`, `src/lib/`, and their own files. Cross-module imports go only through the other module's `index.ts`; never import another module's internals or query its tables directly.
- No module-level mutable state, static singletons, or unbound methods passed to Hono. Request-scoped values use Hono context; D1 is the source of truth.
- Type Hono as `Hono<AppEnv>` once `AppEnv` exists; do not use `any`.
- Async work should be awaited. Per the design, heavy PDF parsing belongs in the queue consumer, not the cron handler.
- Domain invariants to preserve when implementing: `amount_idr` is a signed integer from the account's perspective with no fractional rupiah; store UTC and display `Asia/Jakarta`; scope every tenant query by `user_id`; deduplicate raw events; parse failures go to review or quarantine rather than guessing.
- Never log raw email bodies or other personal data.

## Important Files

| File | Role |
|---|---|
| `src/index.ts` | Worker entrypoint; currently the hello-world app, target is a thin `createApp()` delegate. |
| `src/app.ts` (planned) | Composition root; constructs and registers feature modules. |
| `src/module.ts` (planned) | `FeatureModule` plugin contract and Hono `AppEnv` type. |
| `src/docs/index.ts` | OpenAPI 3.1 document composition served by Scalar at `/docs`. |
| `wrangler.jsonc` | Worker name, entrypoint, compatibility date, observability. No bindings yet. |
| `package.json` | Scripts and dependencies. |
| `tsconfig.json` | Strict ESM TypeScript with Workers types. |
| `.gitignore` | Ignores `node_modules/`, `.wrangler/`, `.dev.vars`, `dist/`. |
| `bun.lock` | Bun dependency lockfile. |
| `../system-design.md` | Product scope, architecture, schema, parsing rules. |
| `../TODO.md` | Required implementation order. |

## Runtime/Tooling Preferences

- Package manager: Bun 1.4.5. The repo does not pin a Bun version (`packageManager`, `.bun-version`, and `engines` are absent).
- Deployment runtime: Cloudflare Workers (workerd), configured by Wrangler 4.171.0 with compatibility date `2025-09-01`.
- TypeScript 7.0.2; Hono 4.13.23; `@cloudflare/workers-types` 5.20261203.1; `http-status-codes` 2.3.0; `@scalar/hono-api-reference` 0.12.30.
- No D1, Queues, cron, KV, R2, Durable Objects, services, or vars are configured in `wrangler.jsonc`.
- No SvelteKit or frontend package is present here.
- Local Cloudflare resources use `.wrangler/`; secrets go in `.dev.vars` (gitignored).
- Workers limits to respect: 10 ms CPU on Free, 128 MB memory, cron minimum 1 minute, and D1 as the only database. The design assigns PDF parsing to a queue consumer or container.
- The design names `postal-mime` and `unpdf` for future MIME/PDF parsing; they are not installed.

## Testing & QA

- No tests, test runner, test config, fixtures directory, CI, linter, or formatter exists.
- The only automated check is `bun run typecheck` (`tsc --noEmit`).
- Current manual smoke test: start `bun run dev`, then `curl -i http://127.0.0.1:8787/`; expect `200` and `Hello World`.
- `tsconfig.json` includes only `src/**/*.ts`; adding tests requires a test config or an expanded `include`.
- Planned tests from `../TODO.md` and `../system-design.md`: redacted BCA and ShopeePay parser fixtures; duplicate email/transaction handling; transfer totals; amount/date parsing; failed-read review; and per-tenant data isolation for every tenant table.
- Redact names, email addresses, phone numbers, account numbers, and PANs before adding fixtures. The root `.eml` and `.pdf` samples are unredacted.
- The design uses “coverage” to mean known transaction-class/source coverage, not code coverage. No coverage threshold exists.
