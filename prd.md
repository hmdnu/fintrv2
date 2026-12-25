# FINTR V2 Backend API

## Overview

FINTR V2 is a personal finance tracking application for users in Indonesia. Its core feature is automatic transaction tracking from mobile banking and e-wallets. The application centralizes financial activity across banks and e-wallets.

This document defines the backend REST API.

## How It Works

The initial mobile banking integration reads myBCA transaction notifications from Gmail. After a user completes a transaction, myBCA sends an email to the user's Gmail inbox. The backend reads and parses the email, then saves the transaction as an expense.

E-wallet support will follow the initial mobile banking implementation.

## Features

- **Authentication:** Google SSO.
- **BCA expense imports:** Read Gmail inboxes for BCA transaction emails. Collect each user's Google App Password manually and store it in the database. Use the stored credentials to read and parse emails, then save the transactions as expenses.
- **Manual transactions:** Create income and expense entries manually.
- **Scheduled income:** Create income entries automatically through scheduled jobs, such as a salary received on a specific day each month.
- **Categories:** CRUD operations for categories.
- **Money sources:** Manage bank and e-wallet sources, including each source's balance and income/expense activity. Support BCA only for the initial implementation. **Not part of the MVP.**

## Tech Stack

- **Language:** TypeScript
- **Backend framework:** Hono
- **Input validation:** Zod
- **Database:** Cloudflare D1
- **Deployment:** Cloudflare Workers
- **Package manager:** Bun
- **ORM:** Drizzle ORM
- **API documentation:** Scalar

## Design and Coding Style

- Use object-oriented programming with dependency injection instead of inheritance.
- Configure dependency injection in `src/app.ts`, the main application gateway.
- Avoid unnecessary abstractions.
- Keep code simple and direct.

## Project Structure

```text
fintrv2/
├── node_modules/
├── src/
│   ├── constants/             # Shared constants used across the project
│   ├── docs/                  # Scalar documentation objects
│   │   └── [feature-docs].ts  # Documentation grouped by endpoint module
│   ├── [middlewares]/
│   ├── [modules]/             # Feature modules
│   │   └── [features]/
│   │       ├── feature.module.ts      # Route definitions
│   │       ├── feature.controller.ts  # Request-to-service layer connection
│   │       ├── feature.dto.ts         # Zod DTO schemas and inferred types
│   │       ├── feature.service.ts     # Main business logic
│   │       └── services/              # Additional services split by feature
│   │           └── [more-services].ts
│   ├── [libs]/
│   └── app.ts                   # Main application gateway
└── database/
    ├── migrations/
    ├── seeders/
    └── database-config.ts
```

Group documentation by endpoint module. For example, the four `/auth/*` endpoints form one documentation module. Split additional services into separate files by feature and context to keep the main service readable.

Define feature DTO schemas in `feature.dto.ts` inside the feature module. Use Zod for validation and export the schemas with their inferred TypeScript types. Controllers and services import these schemas instead of declaring them inline.

Put constants shared across modules in `src/constants/<context>.constants.ts`. Keep module-private constants with their owning module instead of placing them in the shared folder.

Add files or directories when needed, but follow this layout wherever possible.
