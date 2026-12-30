# Repository Guidelines

## Project Overview

K.A.S frontend is a React SPA for personal finance tracking. The current vertical slice implements Google login/callback, cookie-session restoration and guards, a responsive authenticated shell, Dashboard summaries/chart/recent transactions, and manual transaction create.

Internal `kas` storage, event, and package identifiers are used consistently.

Other product capabilities remain planned. Inspect code to confirm current functionality.

## Architecture & Data Flow

Current render flow:

`index.html` → `src/main.tsx` → `App` → `QueryClientProvider` → `AppToaster` → `RouterProvider`

- `src/main.tsx:1` mounts React in `StrictMode` and imports global CSS.
- `src/App.tsx:1` composes providers and owns the global `kas:unauthorized` listener.
- `src/app/router.tsx:1` defines lazy public routes (`/login`, `/auth/callback`) and a pathless authenticated route. `ProtectedLayout` restores `/auth/me` before `AppShell` renders the Dashboard `Outlet`.
- `src/app/query-client.ts:1` exports the shared `QueryClient`: retries off, no polling, window-focus refetch on.
- Feature `api.ts` modules own query keys and requests. They use `apiFetch` and types generated in `src/lib/api-types.ts`.

Keep server state in TanStack Query and ephemeral UI state in local React state. No global store or DI container exists.

## Key Directories

| Path | Current purpose |
|---|---|
| `src/app/` | Router, query client, and shared route states |
| `src/components/ui/` | Generated shadcn/ui primitives |
| `src/components/shared/` | Authenticated shell and toaster compositions |
| `src/features/` | Auth, categories, Dashboard, and transactions modules |
| `src/hooks/` | Shared browser hooks, currently `useMediaQuery` |
| `src/lib/` | API client, generated contracts, formatting, and `cn` |
| `src/test/` | Vitest setup and browser API test doubles |
| `scripts/` | Reproducible OpenAPI generation |
| `src/` | React entrypoint, providers, and global CSS |

## Development Commands

Run commands from `frontend/`.

| Task | Command | Notes |
|---|---|---|
| Install dependencies | `bun install` | Updates `bun.lock` when dependencies change |
| Start dev server | `bun run dev` | Vite defaults to port 5173 and uses `API_BASE_URL` for browser requests and the dev proxy |
| Generate API types | `bun run generate:api` | Requires backend at `API_BASE_URL`; writes `src/lib/api-types.ts` |
| Typecheck | `bun run typecheck` | Runs `tsc -b` for app, configs, and generator script |
| Lint | `bun run lint` | Runs oxlint |
| Test | `bun run test` | Runs the colocated Vitest suite once |
| Production build | `bun run build` | Typechecks, then writes `dist/` |
| Preview build | `bun run preview` | Serves the production build |

There is no format or deploy script.

## Code Conventions & Common Patterns

### TypeScript and React

- Strict TypeScript is enabled with unused checks, `verbatimModuleSyntax`, and `erasableSyntaxOnly` (`tsconfig.app.json:16`). Use `import type` for type-only imports.
- Do not add unused imports, parameter properties, or non-erasable enums.
- React 19 uses the automatic JSX transform. Do not import React only for JSX.
- Use kebab-case filenames, PascalCase components, and camelCase functions.
- Hand-written files use 2-space indentation, double quotes, semicolons, and trailing commas.
- Generated shadcn files omit semicolons. Do not reflow generated primitives only for style.
- Keep route components in separate files from router exports for fast refresh, as in `src/features/dashboard/components/dashboard-page.tsx:1`.

The `@/*` alias maps to `./src/*` in `vite.config.ts:9`, `tsconfig.app.json:21`, and `tsconfig.json:7`. TypeScript 7 removed `baseUrl`; do not add it back. Keep all three alias declarations synchronized.

### Components and styling

- Use Tailwind utilities and semantic theme tokens such as `bg-background` and `text-muted-foreground` (`src/index.css:7`).
- Generate primitives with `bunx shadcn@latest add <name>`. `components.json:3` defines the `radix-nova` style.
- Keep generated primitives under `src/components/ui/`. Their lint override permits component and variant exports (`.oxlintrc.json:8`).
- Use `@/lib/utils` for `cn` in new hand-written code. `src/lib/utils.ts:1` re-exports the `cn` package.
- Generated Button currently imports `cn` directly (`src/components/ui/button.tsx:3`). Leave generated imports unchanged.
- Do not add `clsx` or `tailwind-merge` as replacements for the installed `cn` package.

### State, async work, errors, and dependency injection

- Shared state is limited to router and query-client singletons. No global store or DI container exists.
- Send requests through `src/lib/api-client.ts`; do not scatter raw `fetch` calls through components. `ApiError` carries status, reason, and issues.
- Generate contracts with `bun run generate:api`. Never hand-edit `src/lib/api-types.ts` or invent a second wire format.
- Keep query keys/options in feature `api.ts` modules. Use TanStack Query for server data and local React state for dialogs and other ephemeral UI. Invalidate every query affected by a mutation.
- Keep request failures inside the affected widget with Retry. Map form issues to fields and preserve input after failure.
- `src/features/transactions/components/transaction-form.tsx` is the React Hook Form + Zod pattern for subsequent forms.
- Avoid unnecessary containers, repositories, Model/ViewModel layers, and barrel files.

## Important Files

| File | Role |
|---|---|
| `index.html:1` | HTML entry, K.A.S title, and root element |
| `src/main.tsx:1` | React mount, `StrictMode`, and CSS import |
| `src/App.tsx:1` | Providers, toaster, and unauthorized listener |
| `src/app/router.tsx:1` | Lazy public/protected routes and router registration |
| `src/app/route-state.tsx:1` | Shared pending, error, and not-found routes |
| `src/app/query-client.ts:1` | Shared `QueryClient` defaults |
| `src/components/shared/app-shell.tsx:1` | Responsive authenticated shell |
| `src/features/auth/api.ts:1` | Public-user contract and auth queries |
| `src/features/dashboard/components/dashboard-page.tsx:1` | Current `/` page |
| `src/features/transactions/components/transaction-form.tsx:1` | Manual create Dialog/Sheet |
| `src/lib/api-client.ts:1` | Typed env-based fetch and `ApiError` |
| `src/lib/api-types.ts:1` | Generated OpenAPI contracts; do not edit |
| `src/lib/format.ts:1` | IDR, date, and Temporal helpers |
| `src/index.css:1` | Tailwind, DESIGN tokens, focus, and dark variant |
| `scripts/generate-api.ts:1` | Isolated TypeScript 5 OpenAPI generator |
| `vitest.config.ts:1` | jsdom and Testing Library configuration |
| `vite.config.ts:1` | React/Tailwind plugins, `@` alias, and dev proxy |
| `tsconfig.app.json:1` | Strict application compiler settings |
| `components.json:1` | shadcn style and import aliases |
| `package.json:1` | Scripts and exact dependency pins |

## Runtime/Tooling Preferences

- Dev server lifecycle: first check whether the required server is already running and confirm its workspace. Reuse an existing server and leave it running when done. If it is not running, start it for the current task and stop that server when done. Never stop a server that was already running before the task.
- Use Bun for installation, scripts, and `bunx`. `bun.lock` is the only lockfile. Do not create npm, pnpm, or Yarn lockfiles.
- Dependencies use exact pins. Install with `bun add --exact` and keep `bun.lock` updated.
- The app uses TypeScript 7.1.2. `openapi-typescript@7.13.0` requires the TypeScript 5 compiler API, so the exact `typescript-5` alias and `scripts/generate-api.ts` isolate that compiler for generation only. Use the package script, not the bare generator CLI.
- No Node version, `engines`, or `packageManager` field is pinned. `cn@0.5.2` declares Node 22 or newer for direct Node usage.
- Use oxlint, not ESLint. No Prettier or other formatter is configured.
- Set `API_BASE_URL` in `.env` to configure browser API requests, the Vite proxy, and OpenAPI generation. Leave it empty for same-origin relative browser requests; the local example uses `http://localhost:8787`. Vite exposes only `API_BASE_URL` and `APP_VERSION` to client code. Direct cross-origin requests require backend `FRONTEND_ORIGIN` and credentialed CORS. `/auth/callback` remains an SPA route.
- Production uses `../backend/wrangler.jsonc` to serve the API, Scalar docs, and `frontend/dist` from one Cloudflare Worker origin. Worker-first routing preserves JSON API and root health responses while HTML navigations receive static assets or the SPA `index.html` fallback. Run `bun run build` here before `cd ../backend && bun run deploy`. Validate locally with `cd ../backend && bunx wrangler deploy --dry-run`. Remote deployment still requires a real D1 ID, Cloudflare authentication, and production bindings.
- `.gitignore` covers `node_modules`, `dist`, `.wrangler`, and local `.env` files. Keep `.env.example` tracked and never commit credentials.
- Follow the security rules for auth or Gmail: no tokens or app passwords in browser storage, and no credential, cookie, or raw-email logging.

### Versioning

- `backend/package.json` is the canonical app version. `frontend/package.json` is a metadata mirror and must be updated to the same SemVer in the same release change. The tag workflow runs `bun run verify:release` in `backend` and requires both manifests to match the pushed `vMAJOR.MINOR.PATCH` tag before building and deploying.
- Never hardcode the app version in React components. Use only the Vite-defined `import.meta.env.APP_VERSION`; rebuild the frontend after every version bump and before every Worker deploy because the value is frozen into static assets.
- Use SemVer `MAJOR.MINOR.PATCH`: major for breaking contracts, minor for backward-compatible features and additive fields, and patch for backward-compatible fixes. Bump once per release, not per commit.

#### Release decision rules

- When asked to version a change, inspect the actual diff and the release intent. Do not edit either manifest during ordinary implementation unless a release is requested.
- Do not bump for local experiments, unreleased work, documentation-only changes, comments, tests, formatting, behavior-preserving refactors, or CI-only changes. Include those changes in the next release instead of versioning each one.
- Use PATCH for backward-compatible bug, security, performance, or UI fixes. Use MINOR for new backward-compatible user features, additive behavior, or integrations. Use MAJOR for removed or renamed behavior and breaking contracts.
- For mixed releases, choose the highest impact: MAJOR over MINOR over PATCH. Record the reason for the selected bump in the release commit or release notes.
- If backward compatibility is unclear, inspect callers and generated contracts. Ask the user when the evidence is insufficient instead of guessing silently.
- Put the bump in a dedicated release commit before the matching tag. Never reuse or move an existing release tag.
- Tests must stub `APP_VERSION` with `vi.stubEnv` and clean up with `vi.unstubAllEnvs`; do not create a second version source in Vitest.
- Treat `src/lib/api-types.ts` as generated. After API or schema changes, run `bun run generate:api`; never hand-edit it.

## Testing & QA

Current quality gates:

```bash
bun run typecheck
bun run lint
bun run test
bun run build
```

`bun run build` repeats `tsc -b` before Vite builds. Vitest and Testing Library use jsdom at `http://localhost:5173/`; setup lives in `src/test/setup.ts`. Tests are colocated under `src`, import Vitest APIs explicitly, and do not use globals.

Run a focused file with `bunx vitest run <path>`. No coverage threshold or CI workflow is defined. Playwright remains planned, not installed.

For UI changes, inspect the actual page through the Vite dev server and check the browser console. Current routes are `/`, `/login`, and `/auth/callback`; other planned routes are not implemented.

For same-origin deployment checks, build this frontend, reuse the backend Worker on port 8787, and inspect `http://localhost:8787`. Verify HTML navigations, JSON API requests, static assets, Scalar docs, and the browser console.
