# FINTR V2 Frontend Design

## Overview

FINTR V2 is a personal finance tracking application for users in Indonesia. The MVP centralizes BCA transactions imported from Gmail and manually entered income and expenses.

This document defines frontend behavior, architecture, and acceptance criteria. Backend implementation details belong in `prd.md`.

## Product decisions

- Use IDR only for the MVP.
- Serve the frontend and backend from one Worker with Cloudflare Workers Static Assets.
- Keep Dashboard summary-focused. Use a dedicated Transactions page for filtering and mutation.
- Manage scheduled income outside Settings.
- Use manual refresh and window-focus refetching. Do not poll continuously in the MVP.
- Treat money-source management as out of scope. Dashboard balance is currency-level, not per bank or e-wallet.

## MVP scope

### In scope

- Google SSO and cookie-based sessions.
- Gmail account connection, reconnection, disconnection, and status.
- BCA expense imports through the existing backend Gmail worker.
- Currency-level current balance and starter-balance settings.
- Dashboard summaries and recent transactions.
- Manual transaction create, edit, delete, and list.
- Category CRUD.
- Scheduled income CRUD.
- Income, spending, and category analytics.
- Profile timezone settings.

### Out of scope

- Bank and e-wallet source CRUD.
- Per-source balances.
- E-wallet imports and additional bank import parsers.
- Transfers and transfer creation.
- Budgeting, investments, goals, and net worth.
- Previous-period analytics comparisons.
- Realtime push updates and continuous frontend polling.
- Multi-currency UI.

## Backend prerequisites

These changes are required before the corresponding frontend flows can be completed.

| Area | Required backend contract | Reason |
|---|---|---|
| OAuth callback | Set the session cookie, then return a `303` redirect to `/auth/callback`. Remove the session token from the response body. | The current JSON callback does not complete a browser SPA flow cleanly. |
| Session renewal | Add session renewal or sliding rotation and document it in OpenAPI. | The current fixed one-hour session otherwise forces reauthentication every hour. |
| Gmail status | Expose `status`, `lastAttemptAt`, and `lastSuccessfulSyncAt` for each account. | Current account responses cannot drive sync status or last-sync UI. |
| Static assets | Use one Worker entrypoint to serve API routes and `frontend/dist`. Preserve API and docs routes. Add SPA fallback for frontend routes. | Same-origin deployment avoids credentialed CORS and cross-site cookie problems. |
| OpenAPI | Update `/docs/openapi.json` with every contract change. | Frontend types are generated from this document. |

Gmail status must use `ok`, `syncing`, or `error`. Timestamp fields must be nullable ISO strings.

If deployment moves to Cloudflare Pages, credentialed CORS and cookie-domain behavior must be redesigned first.

## Authentication and routing

### Routes

- `/login`
- `/auth/callback`
- `/` for Dashboard
- `/transactions`
- `/categories`
- `/income-schedules`
- `/analytics`
- `/settings`

All routes except `/login` and `/auth/callback` require an authenticated session.

### Login flow

1. Open `/login`.
2. If `/auth/me` already succeeds, redirect to Dashboard.
3. Validate `returnTo` as an internal path and store it in `sessionStorage`.
4. Submit `GET /auth/google` through the API client.
5. Redirect the browser to the returned `authorizationUrl`.
6. Google returns to the backend callback.
7. Backend sets the session cookie and redirects to `/auth/callback`.
8. Frontend calls `/auth/me`, stores only the public user in TanStack Query, and opens the saved route or Dashboard.
9. Remove the saved `returnTo` value after the callback completes.

Show pending and failure states on Login and Auth Callback. Provide a retry action after failure.

### Session rules

- Use the HttpOnly session cookie. Never store session tokens in `localStorage` or `sessionStorage`.
- Use `credentials: "include"` for direct cross-origin API requests when `API_BASE_URL` is set; use same-origin relative requests when it is empty.
- Restore the session with `/auth/me` before rendering protected content.
- On a session 401 response, clear authenticated query state and redirect to `/login`. A Gmail credential 401 with `reason: "gmail_authentication_failed"` stays inline in the Gmail form and does not clear the valid session.
- Validate `returnTo` as an internal path before storing it. Remove it after the callback.
- Renew the session through the backend prerequisite before production release.
- Provide logout through `POST /auth/logout`, then clear authenticated query state.

## Page requirements

### Login

Show the FINTR identity, a short product explanation, and one Google SSO button.

The button must show pending state and prevent duplicate submission. Show a readable error when authorization cannot start.

### Dashboard

Dashboard contains:

- Current IDR balance from `GET /balances`.
- Income and spending summary from `GET /cashflow`.
- A `today`, `week`, or `month` cashflow period selector.
- Current-month spending by category from `GET /reports/spending?groupBy=category&currency=IDR`.
- Ten recent transactions from `GET /transactions`.
- An Add transaction action that opens the shared transaction form.
- A manual Refresh action.
- A link to the full Transactions page.

Use the user's timezone for every period and date label. Do not recalculate backend balances or report totals in the frontend.

Refetch visible queries on manual Refresh and when the window regains focus. Do not continuously poll.

Each card and chart needs loading, empty, and error states. A failure in one widget must not blank the entire page.

### Transactions

The Transactions page contains:

- A month filter or a single-date filter. These filters are mutually exclusive.
- A transaction table on desktop and transaction cards on small screens.
- Date, merchant, category, origin, and signed amount columns.
- Create, edit, and delete actions for manual and Gmail transactions. Scheduled income transactions support edit only.
- Scheduled income rows support edit but not delete. Gmail rows support edit and delete actions.
- A Load more action using `limit` and `offset`.

Do not show total page counts. The current API does not return a total count.

Do not promise search, kind filters, or category filters until the backend supports them.

Resolve category names through the Categories query. Use `Uncategorized` when `categoryId` is null or unavailable.

#### Transaction form

Use a modal on desktop and a full-screen sheet on small screens.

Fields:

- `kind`: income or expense.
- `amount`: positive IDR amount, converted to the backend integer representation.
- `categoryId`: optional and filtered by the selected kind.
- `merchant`: optional, maximum 500 characters.
- `postedAt`: local date and time, converted to an ISO timestamp with offset.
- `currency`: fixed to IDR and not editable in the MVP.

Validate with Zod and React Hook Form. Disable submit while pending. Show field errors inline and general errors in the form.

After a successful mutation, close the form, show a toast, and invalidate transactions, balances, cashflow, and reports.

Require confirmation before deletion. Manual and Gmail transactions support edit and delete actions. Scheduled income transactions support edit only; changes apply to the posted occurrence, not the schedule template or future occurrences. Later Gmail syncs must preserve locally edited or deleted rows.

### Categories

The Categories page contains separate income and expense groups.

Each category has:

- `name`: required, trimmed, maximum 128 characters.
- `kind`: income or expense.

Support create, edit, and soft delete. Require confirmation before deletion.

Show backend duplicate-name and in-use conflicts without losing form input. Do not add color, icon, reorder, or bulk-assignment UI unless the backend adds those capabilities.

Provide loading, empty, and error states.

### Scheduled income

Use a dedicated Scheduled income page, not Settings.

Each schedule has:

- `description`: required, maximum 500 characters.
- `amount`: positive IDR amount.
- `categoryId`: optional, restricted to income categories.
- `dayOfMonth`: integer from 1 to 31.
- `timeOfDay`: `HH:mm` in the user's timezone.
- `currency`: fixed to IDR in the MVP.

Support create, edit, and soft delete. Require confirmation before deletion.

Explain the short-month rule next to `dayOfMonth`: when the selected day does not exist, posting occurs on the last day of that month.

Show the configured day and time. Do not display a next-occurrence value unless the backend supplies it.

### Analytics

Analytics contains:

- Income and spending trend charts.
- A category breakdown bar chart.
- Report totals and an accessible tabular representation of chart data.
- `from` and `to` date filters.
- `day`, `week`, `month`, and `category` grouping where applicable.

Use `GET /reports/income` and `GET /reports/spending`.

Default to the current month in the user's timezone. Require both dates for a custom range. Reject reversed ranges and ranges longer than 366 days.

Do not include previous-period comparison in the MVP.

Lazy-load Analytics and its chart components.

### Settings

Settings contains four sections:

1. **Profile:** read-only email from `/auth/me`.
2. **Timezone:** an IANA timezone selector using `PATCH /auth/me`. Default display must respect the saved user timezone.
3. **Starter balance:** IDR amount using `PUT /balances/starter`.
4. **Gmail accounts:** connection status, last successful sync, reconnect, and disconnect.

After a timezone change, invalidate the user query and every period-based query.

#### Gmail connection form

Fields:

- Gmail address.
- Google app password.

Explain that Google SSO and Gmail import credentials are separate. Link to Google's app-password instructions.

Send credentials directly to the backend over HTTPS. Never write them to browser storage, analytics, or logs. Clear the app-password field after submission settles.

Show authentication, connection, and validation failures inline. Require confirmation before disconnecting an account.

Never display raw email contents in the frontend.

## Shared UX requirements

- Use skeletons for initial loading and spinners only for pending actions.
- Provide useful empty states with a relevant next action.
- Keep errors inline near the affected form or widget.
- Use toasts for successful mutations, not for every background refetch.
- Trap focus in modals. Support Escape, focus return, labels, and keyboard operation.
- Use a sidebar on large screens and bottom navigation on small screens.
- Convert transaction tables to cards on small screens.
- Use signs and text for income and expense. Never rely on color alone.
- Meet WCAG 2.2 AA contrast and keyboard requirements.

## Tech stack

| Area | Decision |
|---|---|
| Language | Strict TypeScript |
| Framework | React |
| Build | Vite |
| Package manager | Bun |
| Routing | TanStack Router |
| Server state | TanStack Query |
| Forms | React Hook Form |
| Validation | Zod with `@hookform/resolvers` |
| Styling | Tailwind CSS |
| Components | shadcn/ui with CSS variables |
| Charts | Recharts through shadcn/ui chart components |
| API | Typed `fetch` wrapper with OpenAPI-generated types |
| Unit tests | Vitest and Testing Library |
| Browser tests | Playwright |
| Deployment | Cloudflare Workers Static Assets, same origin as the API |

Do not add Zustand, Axios, Moment, Ant Design, Module Federation, or a Model/ViewModel layer.

Lazy-load Analytics and chart components. Review the Dashboard bundle after its first implementation.

## Project structure

```text
frontend/
├── src/
│   ├── app/                  # Providers, router setup, and layouts
│   ├── routes/               # Route definitions and guards
│   ├── components/
│   │   ├── ui/               # shadcn/ui primitives
│   │   └── shared/           # Reused compositions only
│   ├── features/
│   │   ├── auth/
│   │   ├── gmail/
│   │   ├── transactions/
│   │   ├── categories/
│   │   ├── income-schedules/
│   │   ├── dashboard/
│   │   ├── analytics/
│   │   └── settings/
│   └── lib/
│       ├── api-client.ts
│       ├── format.ts
│       └── utils.ts
├── package.json
├── vite.config.ts
└── tsconfig.json
```

The deployment configuration must reference the existing backend Worker entrypoint and `frontend/dist`. Do not create a second API origin.

Each feature may contain `components/`, `hooks/`, `api.ts`, `schemas.ts`, and `types.ts`. Create only the files that feature needs.

Use feature-first organization. Atomic Design is optional for shared presentational primitives. Do not force every component into atom, molecule, organism, template, and page layers.

Use kebab-case filenames, PascalCase components, and camelCase functions. Keep TypeScript strict. Avoid barrel files unless they remove a real import problem.

## API and state conventions

- Every API response uses `{ code, message, data }`.
- Generate API types from `/docs/openapi.json` after backend contract changes.
- Throw a typed `ApiError` containing HTTP status, reason, and validation issues.
- Map known reason codes to readable messages. Keep unknown errors generic.
- Use TanStack Query for server data. Use local React state for dialogs and other ephemeral UI.
- Keep Gmail app passwords out of persistent query state and browser storage.
- Invalidate every query affected by a mutation.
- Invalidate balances, cashflow, transactions, and reports after transaction mutations.
- Invalidate period-based queries after timezone changes.
- Use manual refresh and window-focus refetching for Gmail imports.

## Security and privacy

- Use HTTPS in production.
- Never store session tokens or Gmail app passwords in browser storage.
- Never log credentials, session cookies, raw emails, or transaction email bodies.
- Render only approved transaction fields returned by the backend.
- Validate `returnTo` as an internal path before redirecting.
- Keep dependencies and generated API types current with backend contracts.

## Verification and acceptance criteria

Run typecheck, lint, unit tests, and critical Playwright flows before release.

The MVP is accepted when:

- A new user can complete Google login and reach Dashboard.
- A returning user restores a valid session.
- An expired session returns to Login without exposing protected data.
- A user can connect, reconnect, and disconnect a Gmail account.
- Gmail status and last successful sync match the backend contract.
- A user can set a timezone and starter balance.
- A user can create, edit, and delete a manual transaction.
- Scheduled income transactions support occurrence edits but not deletion. Gmail transactions support edit and delete actions without later syncs overwriting or restoring them.
- Category duplicate and in-use errors are understandable.
- A user can manage scheduled income and understands the short-month rule.
- Analytics rejects invalid and over-366-day ranges.
- Dashboard widgets fail independently.
- Core flows work with keyboard input and on small screens.
- No credential, cookie, or raw email content appears in logs or browser storage.
