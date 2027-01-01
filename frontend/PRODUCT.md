# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Individuals tracking their own income and spending. The current deployment is personal. Household sharing and business or team use are not confirmed.

## Product Purpose

K.A.S reduces manual financial recording through automation-first receipt import while retaining personal finance records and reports. Specific success metrics are not yet confirmed.

## Positioning

An automation-first receipt-to-transaction importer for personal finance, using a separate read-only Gmail connection and parser plugins. Current manual tracking, categorization, recurring income, balances, cash flow, and reports support the imported data. No broader market or exclusivity claim is confirmed.

## Operating Context

People use the responsive web application in a browser. Current workflows include Google OAuth sign-in, manual transaction forms, and optional Gmail account connection through a separate app password and read-only IMAP access. Each user has an IANA timezone for local dates and reporting periods. Scheduled Worker jobs synchronize Gmail, post due income, and clean up expired data.

## Capabilities and Constraints

- Current capabilities include dashboard summaries, transaction create/edit/delete/filter/search, category and merchant-rule management, recurring income schedules, analytics charts with equivalent tables, and profile, timezone, starter-balance, and Gmail settings.
- Current email parser registrations are BCA and ShopeePay.
- External financial access must remain read-only. The product must not connect directly to a bank account or move money.
- Per-user data isolation must be preserved.
- The current deployment is personal. Access-control requirements before wider exposure are not yet defined.
- Open decisions: specific success metrics, whether Google OAuth remains a long-term requirement, whether BCA and ShopeePay support remains required, and whether the product will support audiences beyond individual personal use.

## Brand Commitments

The name **K.A.S** and its meaning, **KAS Analyzes Spending**, must be preserved. No voice, personality, or additional identity constraints are confirmed.

## Evidence on Hand

- `../README.md`: product, architecture, and deployment overview.
- `public/favicon.svg`: existing K.A.S favicon.
- `src/app/router.tsx`: current authenticated application routes.
- `../backend/src/modules/gmail/parsers/index.ts`: current BCA and ShopeePay parser registration.
- No testimonials, case studies, press, or product demos are confirmed.

## Product Principles

- Make automation the primary path from supported email to normalized transaction data.
- Keep external financial access read-only. Never move money or connect directly to a bank.
- Preserve per-user data isolation.
- Preserve the K.A.S name and its confirmed meaning.

## Accessibility & Inclusion

Analytics charts have equivalent accessible tables. No formal accessibility standard or specific user accessibility needs are confirmed.
