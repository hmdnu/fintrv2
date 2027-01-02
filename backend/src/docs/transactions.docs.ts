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

const transactionKindSchema = {
  type: "string",
  enum: ["income", "expense", "transfer"],
} satisfies SchemaObject;

const manualTransactionKindSchema = {
  type: "string",
  enum: ["income", "expense"],
} satisfies SchemaObject;

const transactionOriginSchema = {
  type: "string",
  enum: ["manual", "gmail", "scheduled"],
} satisfies SchemaObject;

const currencySchema = {
  type: "string",
  pattern: "^[A-Z]{3}$",
} satisfies SchemaObject;

const merchantSchema = {
  type: ["string", "null"],
  minLength: 1,
  maxLength: 500,
} satisfies SchemaObject;

const categoryIdSchema = {
  type: ["string", "null"],
  minLength: 1,
  maxLength: 128,
} satisfies SchemaObject;

const dateTimeSchema = {
  type: "string",
  format: "date-time",
} satisfies SchemaObject;

const amountSchema = {
  type: "integer",
  minimum: 1,
} satisfies SchemaObject;

const transactionSchema = {
  type: "object",
  required: [
    "id",
    "categoryId",
    "kind",
    "amount",
    "amountFormatted",
    "currency",
    "merchant",
    "postedAt",
    "origin",
    "createdAt",
    "updatedAt",
  ],
  properties: {
    id: { type: "string", format: "uuid" },
    categoryId: categoryIdSchema,
    kind: transactionKindSchema,
    amount: amountSchema,
    amountFormatted: formattedMoneySchema,
    currency: currencySchema,
    merchant: merchantSchema,
    postedAt: dateTimeSchema,
    origin: transactionOriginSchema,
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema,
  },
} satisfies SchemaObject;

const createTransactionRequestSchema = {
  type: "object",
  required: ["kind", "amount", "postedAt"],
  properties: {
    categoryId: categoryIdSchema,
    kind: manualTransactionKindSchema,
    amount: amountSchema,
    currency: { ...currencySchema, default: "IDR" },
    merchant: merchantSchema,
    postedAt: dateTimeSchema,
  },
} satisfies SchemaObject;

const updateTransactionRequestSchema = {
  type: "object",
  minProperties: 1,
  description:
    "Manual rows accept income/expense only. Gmail rows also accept transfer; transfer category is normalized to a null category, and unknown transfer categories default to Uncategorized.",
  properties: {
    categoryId: categoryIdSchema,
    kind: transactionKindSchema,
    amount: amountSchema,
    currency: currencySchema,
    merchant: merchantSchema,
    postedAt: dateTimeSchema,
  },
} satisfies SchemaObject;

const transactionDataSchema = {
  type: "object",
  required: ["transaction"],
  properties: {
    transaction: transactionSchema,
  },
} satisfies SchemaObject;

const transactionListDataSchema = {
  type: "object",
  required: ["transactions", "limit", "offset"],
  properties: {
    transactions: {
      type: "array",
      items: transactionSchema,
    },
    limit: { type: "integer", minimum: 1, maximum: 100, default: 50 },
    offset: { type: "integer", minimum: 0, default: 0 },
  },
} satisfies SchemaObject;

const transactionErrorReasonSchema = {
  type: "string",
  enum: [
    "transaction_not_found",
    "transaction_read_only",
    "invalid_category",
    "category_kind_mismatch",
  ],
} satisfies SchemaObject;

const transactionErrorDataSchema = {
  ...errorDataSchema,
  properties: {
    issues: {
      type: "array",
      items: { type: "object" },
    },
    reason: transactionErrorReasonSchema,
  },
} satisfies SchemaObject;

const updateTransactionErrorDataSchema = {
  ...transactionErrorDataSchema,
  properties: {
    ...transactionErrorDataSchema.properties,
    reason: {
      ...transactionErrorReasonSchema,
      enum: [
        ...transactionErrorReasonSchema.enum,
        "invalid_transaction_kind",
      ],
    },
  },
} satisfies SchemaObject;

const transactionResponseSchema = responseEnvelopeSchema(transactionDataSchema);
const transactionListResponseSchema = responseEnvelopeSchema(
  transactionListDataSchema,
);
const deleteTransactionResponseSchema = responseEnvelopeSchema({
  type: "null",
});
const errorResponseSchema = responseEnvelopeSchema(transactionErrorDataSchema);
const updateErrorResponseSchema = responseEnvelopeSchema(
  updateTransactionErrorDataSchema,
);

const json = (schema: SchemaObject) => ({
  "application/json": { schema },
});

const transactionIdParameter = {
  in: "path",
  name: "id",
  required: true,
  schema: { type: "string", minLength: 1 },
} satisfies ParameterObject;

const limitParameter = {
  in: "query",
  name: "limit",
  required: false,
  schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
} satisfies ParameterObject;

const offsetParameter = {
  in: "query",
  name: "offset",
  required: false,
  schema: { type: "integer", minimum: 0, default: 0 },
} satisfies ParameterObject;

const monthParameter = {
  in: "query",
  name: "month",
  required: false,
  schema: { type: "string", pattern: "^\\d{4}-(0[1-9]|1[0-2])$" },
  description:
    "Exact calendar month in the authenticated user's IANA timezone, YYYY-MM format. Combines with date when both are provided.",
} satisfies ParameterObject;

const dateParameter = {
  in: "query",
  name: "date",
  required: false,
  schema: {
    type: "string",
    format: "date",
    pattern: "^\\d{4}-\\d{2}-\\d{2}$",
  },
  description:
    "Single calendar day in the authenticated user's IANA timezone, YYYY-MM-DD format. Combines with month when both are provided.",
} satisfies ParameterObject;

const orderParameter = {
  in: "query",
  name: "order",
  required: false,
  schema: { type: "string", enum: ["asc", "desc"], default: "desc" },
  description:
    "Transaction date ordering. asc returns oldest first; desc returns newest first. Ties use transaction ID in the same direction. Defaults to desc.",
} satisfies ParameterObject;

const searchParameter = {
  in: "query",
  name: "search",
  required: false,
  schema: { type: "string", maxLength: 100, default: "" },
  description:
    "Case-insensitive literal substring matched against visible transaction values: merchant, category, kind, origin, formatted amount, and timezone-formatted date/time. Combines with month and date using AND.",
} satisfies ParameterObject;

export const transactionsDocs = {
  tag: {
    name: "transactions",
    description: "Income, expense, and transfer entries, including imported transactions.",
  },
  paths: {
    "/transactions": {
      post: {
        tags: ["transactions"],
        operationId: "createTransaction",
        summary: "Create a manual transaction",
        security: [{ cookieAuth: [] }],
        requestBody: {
          required: true,
          content: json(createTransactionRequestSchema),
        },
        responses: {
          "201": {
            description: "Transaction created.",
            content: json(transactionResponseSchema),
          },
          "400": {
            description: "Invalid body or category.",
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
      get: {
        tags: ["transactions"],
        operationId: "listTransactions",
        summary: "List transactions",
        security: [{ cookieAuth: [] }],
        parameters: [
          limitParameter,
          offsetParameter,
          monthParameter,
          dateParameter,
          orderParameter,
          searchParameter,
        ],
        responses: {
          "200": {
            description: "Paginated transactions.",
            content: json(transactionListResponseSchema),
          },
          "400": {
            description: "Invalid query parameters.",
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
    "/transactions/{id}": {
      get: {
        tags: ["transactions"],
        operationId: "getTransaction",
        summary: "Get a transaction",
        security: [{ cookieAuth: [] }],
        parameters: [transactionIdParameter],
        responses: {
          "200": {
            description: "Transaction found.",
            content: json(transactionResponseSchema),
          },
          "400": {
            description: "Invalid transaction ID.",
            content: json(errorResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(errorResponseSchema),
          },
          "404": {
            description: "Transaction not found.",
            content: json(errorResponseSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
      patch: {
        tags: ["transactions"],
        operationId: "updateTransaction",
        summary: "Update a manual, Gmail, or scheduled income transaction",
        security: [{ cookieAuth: [] }],
        parameters: [transactionIdParameter],
        requestBody: {
          required: true,
          content: json(updateTransactionRequestSchema),
        },
        responses: {
          "200": {
            description: "Transaction updated.",
            content: json(transactionResponseSchema),
          },
          "400": {
            description:
              "Invalid transaction ID, body, kind, or category. Scheduled occurrences must remain income.",
            content: json(updateErrorResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(updateErrorResponseSchema),
          },
          "404": {
            description: "Transaction not found.",
            content: json(updateErrorResponseSchema),
          },
          "409": {
            description: "Transaction is read-only for this origin.",
            content: json(updateErrorResponseSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
      delete: {
        tags: ["transactions"],
        operationId: "deleteTransaction",
        summary: "Soft-delete a manual or Gmail transaction",
        security: [{ cookieAuth: [] }],
        parameters: [transactionIdParameter],
        responses: {
          "200": {
            description: "Transaction deleted.",
            content: json(deleteTransactionResponseSchema),
          },
          "400": {
            description: "Invalid transaction ID.",
            content: json(errorResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(errorResponseSchema),
          },
          "404": {
            description: "Transaction not found.",
            content: json(errorResponseSchema),
          },
          "409": {
            description:
              "Transaction is read-only because it has a scheduled origin.",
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
