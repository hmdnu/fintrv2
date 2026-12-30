# Repository Guidelines

## Project Overview

K.A.S is a personal finance tracker for Indonesia. This backend targets a Cloudflare Workers REST API with Hono, D1, and Drizzle.

Internal Worker, D1, cookie, and service identifiers use `kas` names.

Current code serves `GET /`, auth endpoints, and Scalar docs. Gmail ingestion, finance features, schedules, and queues are plans only. Inspect code to confirm current behavior.

For the planned BCA Gmail import, `../bca-expense.eml` is the expense email example. It contains personal and card data. Redact it before using it in fixtures, and never log its contents.

## Architecture & Data Flow

- `src/index.ts` is the sole Worker entrypoint. It exports fetch and scheduled handlers, routes API requests to Hono, and sends frontend requests to the assets binding.
- `src/app.ts` is the composition root. It constructs `AppModule`, registers middleware and error handlers, and mounts Scalar.
- `src/app.module.ts` constructs feature modules and registers their endpoints plus the root health route.
- `src/libs/spa.lib.ts` separates JSON API requests from HTML navigations and serves the SPA `index.html` fallback through `ASSETS`.
- `src/modules/gmail/engine/services/gmail-fetch-lock.service.ts` serializes scheduled Gmail fetches with a singleton D1 lease. Abandoned leases expire after 16 minutes.
- `src/modules/gmail/engine/` owns Gmail transport, persistence, parser contracts, and dispatch.
- `src/modules/gmail/parsers/` contains compile-time email parser plugins. See the [parser plugin guide](docs/parser-plugins.md) before adding a bank or e-wallet parser.
- `src/docs/index.ts` composes a static OpenAPI 3.1 document. Scalar serves `/docs` and `/docs/openapi.json`; routes do not generate the document.
- `src/types/app-env.types.ts` declares Worker bindings and request variables. Source code reads D1 through the injected database factory.

## Key Directories

| Path | Purpose |
|---|---|
| `src/modules/<feature>/` | Feature routes, controllers, `<feature>.dto.ts` Zod schemas, services, and additional flows under `services/`. Currently `auth/`. |
| `src/constants/` | Shared constants used across the project, grouped by context in `<context>.constants.ts`. |
| `src/types/` | Type declarations shared across the project, grouped by context in `<context>.types.ts`. |
| `src/middlewares/` | Hono middleware. |
| `src/libs/` | Utilities and module-owned helpers. |
| `src/docs/` | Static OpenAPI documents grouped by endpoint module. |
| `docs/` | Developer guides, including [parser plugin authoring](docs/parser-plugins.md). |
| `database/schema/` | Drizzle tables named `*.schema.ts`. |
| `database/migrations/` | Generated SQL migrations. Currently empty except `.gitkeep`. |
| `database/seeders/` | Seed scripts. Currently empty except `.gitkeep`. |

## Development Commands

Run from `backend/`.

| Task | Command |
|---|---|
| Install dependencies | `bun install` |
| Run local Worker | `bun run dev --port 8787` |
| Typecheck | `bun run typecheck` |
| Validate a release tag | `GITHUB_REF_TYPE=tag GITHUB_REF_NAME=v0.1.0 bun run verify:release` |
| Generate a migration | `bun run db:generate` |
| Apply local migrations | `bun run db:migrate:local` |
| Apply remote migrations | `bun run db:migrate:remote` |
| Validate deployment bundle | `bunx wrangler deploy --dry-run` |
| Deploy | `bun run deploy` |

No build, test, lint, or format script exists. Typecheck uses `tsc --noEmit`. Run `bun run build` in `../frontend` before deployment so `../frontend/dist` is current. Remote migration and deploy require a real D1 ID, production bindings, and Cloudflare authentication.

## Code Conventions & Common Patterns

- **Formatting:** Use 2-space indentation, double quotes, semicolons, and trailing commas. No formatter is configured.
- **Naming:** Use kebab-case filenames with role suffixes such as `.module.ts`, `.controller.ts`, `.dto.ts`, `.service.ts`, `.docs.ts`, `.constants.ts`, and `.types.ts`. Use PascalCase for classes, camelCase for functions and methods, and upper snake case for constants.
- **Modules:** Modules register routes. Controllers validate input and return HTTP responses. Services own business logic. Put additional flows in `services/`.
- **DTOs:** Define feature DTO schemas in `src/modules/<feature>/<feature>.dto.ts` using Zod. Export the schemas and inferred TypeScript types; controllers and services import them instead of declaring schemas inline.
- **Constants:** Put constants shared across modules in `src/constants/<context>.constants.ts`. Use upper snake case names. Keep module-private constants with their owning module.
- **Types:** Put project-wide type declarations in `src/types/<context>.types.ts`. Keep feature- or utility-owned types with their owning module, even when another module imports them.
- **Dependency injection:** Construct dependencies in `src/app.ts` and inject them through `private readonly` constructor properties. Do not add a container, decorators, base classes, or repositories without a concrete need.
- **Responses:** Use `apiResponse` from `src/libs/response.lib.ts` for every JSON API response. The body must be `{ code, message, data }`: `code` is the numeric HTTP status, `message` is a human-readable message, and `data` is an object, array, detailed error, or `null`. Do not return ad-hoc `c.json` payloads. Scalar HTML and OpenAPI documents are exempt.
- **HTTP statuses:** Use `StatusCodes.*` from `http-status-codes` for application HTTP statuses. Do not hardcode numeric status codes in controllers, middleware, services, or error classes.
- **Validation and errors:** Use the feature DTO's Zod schemas with `safeParse` at input boundaries. Return validation details through `apiResponse` with `StatusCodes.BAD_REQUEST` and put issues in `data`. Global `onError` and `notFound` handlers also use the response envelope.
- **Async and state:** Middleware awaits `next()`. Use async/await for D1 work. Avoid mutable module-level state. Use Hono context for request state and `AppEnv` for bindings.
- **Imports:** Use extensionless relative imports and `import type` for type-only imports. No path aliases are configured.
- **Documentation:** Update `src/docs/<feature>.docs.ts` and `src/docs/index.ts` with route and response-envelope changes.

## Important Files

| Path | Role |
|---|---|
| `src/index.ts` | Worker fetch, asset routing, and scheduled entrypoints. |
| `src/app.ts` | Composition root, middleware, error handlers, and Scalar mount. |
| `src/app.module.ts` | Feature module construction and endpoint registration. |
| `src/modules/gmail/engine/services/gmail-fetch-lock.service.ts` | Atomic D1 lease for scheduled Gmail fetches. |
| `src/modules/gmail/parsers/index.ts` | Static email parser plugin registration. |
| `docs/parser-plugins.md` | Parser contract, ownership rules, and author workflow. |
| `src/modules/auth/auth.controller.ts` | Auth validation and HTTP responses. |
| `src/modules/auth/auth.dto.ts` | Auth Zod DTO schemas and inferred types. |
| `src/constants/auth.constants.ts` | Shared auth endpoints, cookie names, and TTL constants. |
| `src/libs/response.lib.ts` | Shared `{ code, message, data }` response envelope helper. |
| `src/libs/spa.lib.ts` | API detection, static asset forwarding, and SPA fallback. |
| `src/types/app-env.types.ts` | Worker binding and request environment types. |
| `src/docs/index.ts` | OpenAPI document composition. |
| `database/client.ts` | Typed D1 client factory and schema registration. |
| `database/database-config.ts` | Drizzle Kit schema and migration paths. |
| `wrangler.jsonc` | Worker entrypoint, frontend assets, compatibility date, and D1 binding. |
| `package.json` | Exact dependency pins and available scripts. |
| `tsconfig.json` | Strict, no-emit TypeScript configuration. |

## Runtime/Tooling Preferences

- Dev server lifecycle: first check whether the required server is already running and confirm its workspace. Reuse an existing server and leave it running when done. If it is not running, start it for the current task and stop that server when done. Never stop a server that was already running before the task.
- Target Cloudflare Workers with workerd. Use Bun for packages and local scripts, not as the server runtime. Do not assume Node built-ins; Node types are not configured.
- Credentialed CORS allows only `FRONTEND_ORIGIN`, defaulting to `http://localhost:5173`. Set the exact frontend origin for direct cross-origin browser requests; never use a wildcard with credentials.
- Direct pins: Hono 4.13.23, Zod 4.6.6, Drizzle ORM 0.45.4, Drizzle Kit 0.31.11, Scalar 0.12.30, http-status-codes 2.3.0, TypeScript 7.0.2, Wrangler 4.171.0, and Workers types 5.20261203.1.
- TypeScript uses ESNext, bundler resolution, strict mode, and Workers types. It includes `src/**/*.ts`, `database/**/*.ts`, `scripts/**/*.ts`, and `test/**/*.ts`.
- The D1 binding is `DB`, database name is `kasv2`, and the checked-in database ID is an all-zero placeholder. Replace it before remote use.
- Drizzle Kit discovers `database/schema/*.schema.ts`. `database/client.ts` explicitly registers only the example schema; register new schemas there for client typing.
- Commit `bun.lock`. Keep `node_modules/`, `.wrangler/`, `dist/`, `.dev.vars`, and `.env*` out of version control; `.env.example` is allowed.
- No Bun version is pinned by `packageManager`, `engines`, or a version file.

### Versioning

- `backend/package.json` is canonical. `APP_VERSION` in `src/constants/app.constants.ts` is derived from it and must feed health and OpenAPI `info.version`; never duplicate the literal in runtime handlers or OpenAPI composition. Update documentation examples when the release version changes.
- Use SemVer `MAJOR.MINOR.PATCH`: major for breaking contracts, minor for backward-compatible features and additive fields, and patch for backward-compatible fixes. Bump once per release, not per commit.

#### Release decision rules

- When asked to version a change, inspect the actual diff and the release intent. Do not edit either manifest during ordinary implementation unless a release is requested.
- Do not bump for local experiments, unreleased work, documentation-only changes, comments, tests, formatting, behavior-preserving refactors, or CI-only changes. Include those changes in the next release instead of versioning each one.
- Use PATCH for backward-compatible bug, security, and performance fixes. Use MINOR for backward-compatible features, additive endpoints or fields, and new integrations. Use MAJOR for breaking request, response, auth, or data contracts and changes requiring manual migration.
- A database change does not automatically mean MAJOR. Additive backward-compatible migrations can be MINOR or PATCH; breaking changes or required manual intervention are MAJOR. Always create a new append-only migration.
- Parser logic changes always require an independent parser-version bump. Choose the app-version bump separately from the user-facing release impact.
- For mixed releases, choose the highest impact: MAJOR over MINOR over PATCH. Record the reason for the selected bump in the release commit or release notes.
- If backward compatibility is unclear, inspect callers, schemas, and generated contracts. Ask the user when the evidence is insufficient instead of guessing silently.
- Put the bump in a dedicated release commit before the matching tag. Never reuse or move an existing release tag.
- **Tag deployment:** Git release tags use `v` followed by the SemVer (for example `v0.1.0`). CI deploys only pushed tags that pass `bun run verify:release`; pushes to `main` and manual dispatches verify without deploying. The workflow passes the validated tag to `wrangler deploy --tag`.
- Keep D1 migrations independent and append-only (`NNNN_slug.sql` plus `database/migrations/meta/_journal.json`). Never edit or rename an applied migration; generate and review a new migration, then apply local and remote migrations separately.
- Keep parser versions independent. Follow `docs/parser-plugins.md` (“Versions, replay, and deduplication”): bump a parser's `version` whenever parsing logic changes so replay selects the appropriate raw events.
- For every API response or schema change, update the relevant `src/docs/*.docs.ts` and regenerate frontend types. Additive health fields are backward-compatible; breaking request or response changes require a major release.

## Testing & QA

Integration coverage includes `test/auth.integration.ts` and `test/deployment.integration.ts`; run them with `bun test/auth.integration.ts` and `bun test/deployment.integration.ts`. Run release validation tests with `bun test/release-version.integration.ts`. Current QA also includes typecheck and HTTP smoke checks. Parser changes must follow the [parser plugin guide](docs/parser-plugins.md) and include synthetic redacted tests.

With the local Worker running on port 8787:

| Check | Expected result |
|---|---|
| `bun run typecheck` | Exit code 0. |
| `bun test/deployment.integration.ts` | API, asset, and SPA routing checks pass. |
| `curl -fsS http://127.0.0.1:8787/` | `{"code":200,"message":"Service is healthy","data":{"name":"kasv2-backend","status":"ok","version":"0.1.0"}}` |
| `curl -fsS -H 'Accept: text/html' http://127.0.0.1:8787/` | Frontend `index.html`. |
| `curl -fsS http://127.0.0.1:8787/docs/openapi.json` | OpenAPI 3.1 JSON containing `/` and `/auth/google`. |
