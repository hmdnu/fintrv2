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

const amountSchema = {
  type: "integer",
  minimum: 1,
  description: "Positive integer amount in the schedule currency.",
} satisfies SchemaObject;

const currencySchema = {
  type: "string",
  pattern: "^[A-Z]{3}$",
  default: "IDR",
  description: "Three-letter uppercase currency code.",
} satisfies SchemaObject;

const descriptionSchema = {
  type: "string",
  minLength: 1,
  maxLength: 500,
} satisfies SchemaObject;

const dayOfMonthSchema = {
  type: "integer",
  minimum: 1,
  maximum: 31,
  description: "Preferred day; shorter months use their last day.",
} satisfies SchemaObject;

const timeOfDaySchema = {
  type: "string",
  pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d$",
  description: "Local posting time in HH:mm format.",
} satisfies SchemaObject;

const categoryIdSchema = {
  type: ["string", "null"],
  minLength: 1,
  maxLength: 128,
} satisfies SchemaObject;

const scheduleSchema = {
  type: "object",
  required: [
    "id",
    "categoryId",
    "amount",
    "amountFormatted",
    "currency",
    "description",
    "dayOfMonth",
    "timeOfDay",
    "createdAt",
    "updatedAt",
    "nextPostingAt",
    "missedOccurrenceCount",
  ],
  properties: {
    id: { type: "string", format: "uuid" },
    categoryId: categoryIdSchema,
    amount: amountSchema,
    amountFormatted: formattedMoneySchema,
    currency: { type: "string", pattern: "^[A-Z]{3}$" },
    description: descriptionSchema,
    dayOfMonth: dayOfMonthSchema,
    timeOfDay: timeOfDaySchema,
    createdAt: { type: "string", format: "date-time" },
    updatedAt: { type: "string", format: "date-time" },
    nextPostingAt: {
      type: ["string", "null"],
      format: "date-time",
      description:
        "Current local day's unposted occurrence, even when its instant is already due now, or the first future unposted occurrence when today is already posted or not the schedule day. Null when the bounded monthly search finds no candidate. A current-day due occurrence remains postable on the next cron run.",
    },
    missedOccurrenceCount: {
      type: "integer",
      minimum: 0,
      description:
        "Occurrences from the schedule update forward that are strictly more than five minutes old and have no matching posted transaction. Today's due payout can still post on the next cron run; earlier-day history is report-only with no catch-up.",
    },
  },
} satisfies SchemaObject;

const createScheduleRequestSchema = {
  type: "object",
  required: ["amount", "description", "dayOfMonth", "timeOfDay"],
  properties: {
    categoryId: categoryIdSchema,
    amount: amountSchema,
    currency: currencySchema,
    description: descriptionSchema,
    dayOfMonth: dayOfMonthSchema,
    timeOfDay: timeOfDaySchema,
  },
} satisfies SchemaObject;

const updateScheduleRequestSchema = {
  type: "object",
  minProperties: 1,
  properties: {
    categoryId: categoryIdSchema,
    amount: amountSchema,
    currency: { type: "string", pattern: "^[A-Z]{3}$" },
    description: descriptionSchema,
    dayOfMonth: dayOfMonthSchema,
    timeOfDay: timeOfDaySchema,
  },
} satisfies SchemaObject;

const scheduleDataSchema = {
  type: "object",
  required: ["schedule"],
  properties: { schedule: scheduleSchema },
} satisfies SchemaObject;

const scheduleListDataSchema = {
  type: "object",
  required: ["schedules"],
  properties: {
    schedules: {
      type: "array",
      items: scheduleSchema,
    },
  },
} satisfies SchemaObject;

const scheduleErrorDataSchema = {
  ...errorDataSchema,
  properties: {
    issues: {
      type: "array",
      items: { type: "object" },
    },
    reason: {
      type: "string",
      enum: [
        "invalid_category",
        "category_kind_mismatch",
        "income_schedule_not_found",
      ],
    },
  },
} satisfies SchemaObject;

const scheduleResponseSchema = responseEnvelopeSchema(scheduleDataSchema);
const scheduleListResponseSchema = responseEnvelopeSchema(
  scheduleListDataSchema,
);
const deleteScheduleResponseSchema = responseEnvelopeSchema({ type: "null" });
const errorResponseSchema = responseEnvelopeSchema(scheduleErrorDataSchema);

const json = (schema: SchemaObject) => ({
  "application/json": { schema },
});

const scheduleIdParameter = {
  in: "path",
  name: "id",
  required: true,
  schema: { type: "string", minLength: 1 },
} satisfies ParameterObject;

export const incomeSchedulesDocs = {
  tag: {
    name: "income-schedules",
    description:
      "Monthly income schedules. Active schedules post at their local time in the authenticated user's IANA timezone.",
  },
  paths: {
    "/income-schedules": {
      post: {
        tags: ["income-schedules"],
        operationId: "createIncomeSchedule",
        summary: "Create an income schedule",
        security: [{ cookieAuth: [] }],
        requestBody: {
          required: true,
          content: json(createScheduleRequestSchema),
        },
        responses: {
          "201": {
            description: "Income schedule created.",
            content: json(scheduleResponseSchema),
          },
          "400": {
            description: "Invalid schedule input or category.",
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
        tags: ["income-schedules"],
        operationId: "listIncomeSchedules",
        summary: "List active income schedules",
        security: [{ cookieAuth: [] }],
        responses: {
          "200": {
            description:
              "Active schedules ordered by day, local time, and ID.",
            content: json(scheduleListResponseSchema),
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
    "/income-schedules/{id}": {
      get: {
        tags: ["income-schedules"],
        operationId: "getIncomeSchedule",
        summary: "Get an income schedule",
        security: [{ cookieAuth: [] }],
        parameters: [scheduleIdParameter],
        responses: {
          "200": {
            description: "Income schedule found.",
            content: json(scheduleResponseSchema),
          },
          "400": {
            description: "Invalid schedule ID.",
            content: json(errorResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(errorResponseSchema),
          },
          "404": {
            description: "Income schedule not found.",
            content: json(errorResponseSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
      patch: {
        tags: ["income-schedules"],
        operationId: "updateIncomeSchedule",
        summary: "Update an income schedule",
        security: [{ cookieAuth: [] }],
        parameters: [scheduleIdParameter],
        requestBody: {
          required: true,
          content: json(updateScheduleRequestSchema),
        },
        responses: {
          "200": {
            description: "Income schedule updated.",
            content: json(scheduleResponseSchema),
          },
          "400": {
            description: "Invalid schedule ID, input, or category.",
            content: json(errorResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(errorResponseSchema),
          },
          "404": {
            description: "Income schedule not found.",
            content: json(errorResponseSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
      delete: {
        tags: ["income-schedules"],
        operationId: "deleteIncomeSchedule",
        summary: "Soft-delete an income schedule",
        security: [{ cookieAuth: [] }],
        parameters: [scheduleIdParameter],
        responses: {
          "200": {
            description: "Income schedule deleted.",
            content: json(deleteScheduleResponseSchema),
          },
          "400": {
            description: "Invalid schedule ID.",
            content: json(errorResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(errorResponseSchema),
          },
          "404": {
            description: "Income schedule not found.",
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
