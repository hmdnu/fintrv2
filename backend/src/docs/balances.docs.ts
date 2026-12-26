import type { SchemaObject } from "@scalar/types/openapi/3.1";
import type { DocsModule } from "./docs.types";
import {
  errorDataSchema,
  formattedMoneySchema,
  responseEnvelopeSchema,
  unexpectedErrorResponseSchema,
} from "./response.docs";

const currencySchema = {
  type: "string",
  pattern: "^[A-Z]{3}$",
  description: "Three-letter uppercase currency code.",
} satisfies SchemaObject;

const safeIntegerSchema = {
  type: "integer",
  minimum: Number.MIN_SAFE_INTEGER,
  maximum: Number.MAX_SAFE_INTEGER,
  description: "Signed amount in the currency's existing integer units.",
} satisfies SchemaObject;

const starterBalanceSchema = {
  type: "object",
  required: ["currency", "starterBalance", "starterBalanceFormatted"],
  properties: {
    currency: currencySchema,
    starterBalance: {
      ...safeIntegerSchema,
      description:
        "Signed opening balance before all recorded transactions.",
    },
    starterBalanceFormatted: formattedMoneySchema,
  },
} satisfies SchemaObject;

const balanceSchema = {
  type: "object",
  required: [
    "currency",
    "starterBalance",
    "starterBalanceFormatted",
    "currentBalance",
    "currentBalanceFormatted",
  ],
  properties: {
    currency: currencySchema,
    starterBalance: starterBalanceSchema.properties.starterBalance,
    starterBalanceFormatted: formattedMoneySchema,
    currentBalance: {
      ...safeIntegerSchema,
      description:
        "Starter balance plus active income minus active expenses for this currency. Own-wallet transfer principal is excluded; admin-fee expenses are included.",
    },
    currentBalanceFormatted: formattedMoneySchema,
  },
} satisfies SchemaObject;

const balanceListDataSchema = {
  type: "object",
  required: ["balances"],
  properties: {
    balances: {
      type: "array",
      description: "Balances sorted by currency code ascending.",
      items: balanceSchema,
    },
  },
} satisfies SchemaObject;

const setStarterBalanceRequestSchema = {
  type: "object",
  required: ["currency", "starterBalance"],
  properties: {
    currency: currencySchema,
    starterBalance: starterBalanceSchema.properties.starterBalance,
  },
} satisfies SchemaObject;

const starterBalanceDataSchema = {
  type: "object",
  required: ["balance"],
  properties: {
    balance: starterBalanceSchema,
  },
} satisfies SchemaObject;

const balanceErrorDataSchema = {
  ...errorDataSchema,
  properties: {
    issues: {
      type: "array",
      items: { type: "object" },
    },
    reason: {
      type: "string",
      enum: ["balance_out_of_range"],
    },
  },
} satisfies SchemaObject;

const balanceListResponseSchema = responseEnvelopeSchema(
  balanceListDataSchema,
);
const starterBalanceResponseSchema = responseEnvelopeSchema(
  starterBalanceDataSchema,
);
const errorResponseSchema = responseEnvelopeSchema(balanceErrorDataSchema);

const json = (schema: SchemaObject) => ({
  "application/json": { schema },
});

export const balancesDocs = {
  tag: {
    name: "balances",
    description:
      "Per-currency starter and current balances. Currencies are independent and are not converted.",
  },
  paths: {
    "/balances": {
      get: {
        tags: ["balances"],
        operationId: "listBalances",
        summary: "List current balances",
        security: [{ cookieAuth: [] }],
        responses: {
          "200": {
            description:
              "Balances for every currency with a starter balance or an active income or expense transaction.",
            content: json(balanceListResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(errorResponseSchema),
          },
          "409": {
            description:
              "A balance is outside the supported safe integer range.",
            content: json(errorResponseSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
    },
    "/balances/starter": {
      put: {
        tags: ["balances"],
        operationId: "setStarterBalance",
        summary: "Set a starter balance",
        security: [{ cookieAuth: [] }],
        requestBody: {
          required: true,
          content: json(setStarterBalanceRequestSchema),
        },
        responses: {
          "200": {
            description: "Starter balance created or updated.",
            content: json(starterBalanceResponseSchema),
          },
          "400": {
            description: "Invalid currency or starter balance.",
            content: json(errorResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(errorResponseSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
    },
  },
} satisfies DocsModule;
