import type {
  ParameterObject,
  SchemaObject,
} from "@scalar/types/openapi/3.1";
import type { DocsModule } from "./docs.types";
import {
  formattedMoneySchema,
  responseEnvelopeSchema,
  unexpectedErrorResponseSchema,
} from "./response.docs";

const moneySchema = {
  type: "integer",
  minimum: 0,
  maximum: Number.MAX_SAFE_INTEGER,
} satisfies SchemaObject;

const reportPointSchema = {
  type: "object",
  required: ["key", "label", "amount", "amountFormatted"],
  properties: {
    key: { type: "string" },
    label: { type: "string" },
    amount: moneySchema,
    amountFormatted: formattedMoneySchema,
  },
} satisfies SchemaObject;

const reportSchema = {
  type: "object",
  description:
    "Report for the resolved range in the authenticated user's timezone. Finite ranges and the default current month include one zero-filled bucket per day, week, or month. An All-time period returns only day, week, and month buckets that contain matching transactions, in chronological order; an empty All-time trend returns no points and sets from and to to the current local date. Category points are ordered by amount descending.",
  required: [
    "currency",
    "groupBy",
    "from",
    "to",
    "total",
    "totalFormatted",
    "points",
  ],
  properties: {
    currency: { type: "string", pattern: "^[A-Z]{3}$" },
    groupBy: {
      type: "string",
      enum: ["day", "week", "month", "category"],
    },
    from: { type: "string", format: "date" },
    to: { type: "string", format: "date" },
    total: moneySchema,
    totalFormatted: formattedMoneySchema,
    points: { type: "array", items: reportPointSchema },
  },
} satisfies SchemaObject;

const reportDataSchema = {
  type: "object",
  required: ["report"],
  properties: { report: reportSchema },
} satisfies SchemaObject;

const reportErrorDataSchema = {
  type: ["object", "null"],
  properties: {
    issues: {
      type: "array",
      items: { type: "object", additionalProperties: true },
    },
    reason: { type: "string", enum: ["report_out_of_range"] },
  },
} satisfies SchemaObject;

const reportResponseSchema = responseEnvelopeSchema(reportDataSchema);
const errorResponseSchema = responseEnvelopeSchema(reportErrorDataSchema);

const json = (schema: SchemaObject) => ({
  "application/json": { schema },
});

const groupByParameter = {
  in: "query",
  name: "groupBy",
  required: true,
  schema: {
    type: "string",
    enum: ["day", "week", "month", "category"],
  },
} satisfies ParameterObject;

const currencyParameter = {
  in: "query",
  name: "currency",
  required: false,
  schema: {
    type: "string",
    pattern: "^[A-Z]{3}$",
    default: "IDR",
  },
  description: "Case-insensitive three-letter currency code. Defaults to IDR.",
} satisfies ParameterObject;

const periodParameter = {
  in: "query",
  name: "period",
  required: false,
  schema: {
    type: "string",
    enum: ["all", "today", "week", "month"],
  },
  description:
    "Optional period in the authenticated user's timezone. Cannot be combined with from or to. all includes matching history through now; other periods exclude future-dated rows.",
} satisfies ParameterObject;

const fromParameter = {
  in: "query",
  name: "from",
  required: false,
  schema: {
    type: "string",
    format: "date",
    pattern: "^\\d{4}-\\d{2}-\\d{2}$",
  },
  description:
    "Inclusive start date in the authenticated user's IANA timezone. Provide both from and to, or neither for the current month when period is omitted.",
} satisfies ParameterObject;

const toParameter = {
  in: "query",
  name: "to",
  required: false,
  schema: {
    type: "string",
    format: "date",
    pattern: "^\\d{4}-\\d{2}-\\d{2}$",
  },
  description:
    "Inclusive end date in the authenticated user's IANA timezone. Maximum range is 366 calendar days.",
} satisfies ParameterObject;

const parameters = [
  groupByParameter,
  currencyParameter,
  periodParameter,
  fromParameter,
  toParameter,
];

const responses = {
  "200": {
    description:
      "Graph-ready report. Week and month edge keys can precede from; amounts include only rows inside the requested range.",
    content: json(reportResponseSchema),
  },
  "400": {
    description: "Invalid query parameters.",
    content: json(errorResponseSchema),
  },
  "401": {
    description: "Missing, invalid, or expired session.",
    content: json(errorResponseSchema),
  },
  "409": {
    description: "Report total is outside the supported safe integer range.",
    content: json(errorResponseSchema),
  },
  "500": {
    description: "Unexpected error.",
    content: json(unexpectedErrorResponseSchema),
  },
};

export const reportsDocs = {
  tag: {
    name: "reports",
    description: "Graph-ready spending and income reports.",
  },
  paths: {
    "/reports/spending": {
      get: {
        tags: ["reports"],
        operationId: "getSpendingReport",
        summary: "Get a spending report",
        security: [{ cookieAuth: [] }],
        parameters,
        responses,
      },
    },
    "/reports/income": {
      get: {
        tags: ["reports"],
        operationId: "getIncomeReport",
        summary: "Get an income report",
        security: [{ cookieAuth: [] }],
        parameters,
        responses,
      },
    },
  },
} satisfies DocsModule;
