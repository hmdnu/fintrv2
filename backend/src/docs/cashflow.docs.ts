import type {
  ParameterObject,
  SchemaObject,
} from "@scalar/types/openapi/3.1";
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

const totalSchema = {
  type: "integer",
  minimum: 0,
  maximum: Number.MAX_SAFE_INTEGER,
  description: "Total in the currency's existing integer units.",
} satisfies SchemaObject;

const cashflowSummarySchema = {
  type: "object",
  required: [
    "currency",
    "income",
    "incomeFormatted",
    "spending",
    "spendingFormatted",
  ],
  properties: {
    currency: currencySchema,
    income: totalSchema,
    incomeFormatted: formattedMoneySchema,
    spending: totalSchema,
    spendingFormatted: formattedMoneySchema,
  },
} satisfies SchemaObject;

const cashflowDataSchema = {
  type: "object",
  required: ["summary"],
  properties: {
    summary: cashflowSummarySchema,
  },
} satisfies SchemaObject;

const cashflowErrorDataSchema = {
  ...errorDataSchema,
  properties: {
    issues: {
      type: "array",
      items: { type: "object" },
    },
    reason: {
      type: "string",
      enum: ["cashflow_out_of_range"],
    },
  },
} satisfies SchemaObject;

const cashflowResponseSchema = responseEnvelopeSchema(cashflowDataSchema);
const errorResponseSchema = responseEnvelopeSchema(cashflowErrorDataSchema);

const json = (schema: SchemaObject) => ({
  "application/json": { schema },
});

const periodParameter = {
  in: "query",
  name: "period",
  required: true,
  schema: {
    type: "string",
    enum: ["all", "today", "week", "month"],
    description: "Cashflow calendar period, or all for activity through now.",
  },
} satisfies ParameterObject;

const currencyParameter = {
  in: "query",
  name: "currency",
  required: false,
  schema: {
    type: "string",
    pattern: "^[A-Za-z]{3}$",
    default: "IDR",
    description: "Case-insensitive three-letter currency code. Defaults to IDR.",
  },
} satisfies ParameterObject;

const responses = {
  "200": {
    description:
      "Income and spending totals for the selected period in the authenticated user's IANA timezone. All includes activity through now. Own-wallet transfer principal is excluded; admin-fee expenses are included.",
    content: json(cashflowResponseSchema),
  },
  "400": {
    description: "Missing or invalid period, or invalid currency query parameter.",
    content: json(errorResponseSchema),
  },
  "401": {
    description: "Missing, invalid, or expired session.",
    content: json(errorResponseSchema),
  },
  "409": {
    description: "A cashflow total is outside the supported safe integer range.",
    content: json(errorResponseSchema),
  },
  "500": {
    description: "Unexpected error.",
    content: json(unexpectedErrorResponseSchema),
  },
};

export const cashflowDocs = {
  tag: {
    name: "cashflow",
    description:
      "Income and spending totals for calendar periods in the authenticated user's IANA timezone.",
  },
  paths: {
    "/cashflow": {
      get: {
        tags: ["cashflow"],
        operationId: "getCashflow",
        summary: "Get cashflow for a period",
        security: [{ cookieAuth: [] }],
        parameters: [periodParameter, currencyParameter],
        responses,
      },
    },
  },
} satisfies DocsModule;
