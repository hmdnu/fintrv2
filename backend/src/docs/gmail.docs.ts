import type {
  ParameterObject,
  SchemaObject,
} from "@scalar/types/openapi/3.1";
import type { DocsModule } from "./docs.types";
import {
  errorDataSchema,
  responseEnvelopeSchema,
  unexpectedErrorResponseSchema,
  withUnexpectedErrorResponse,
} from "./response.docs";

const gmailCredentialsRequestSchema = {
  type: "object",
  required: ["email", "appPassword"],
  properties: {
    email: {
      type: "string",
      format: "email",
      maxLength: 254,
      description: "Gmail address. Normalized to lowercase.",
    },
    appPassword: {
      type: "string",
      minLength: 1,
      maxLength: 128,
      writeOnly: true,
      description: "Google app password used for IMAP authentication.",
    },
  },
} satisfies SchemaObject;

const gmailAccountSchema = {
  type: "object",
  required: [
    "id",
    "gmailAddress",
    "status",
    "lastAttemptAt",
    "lastSuccessfulSyncAt",
    "activeImportedTransactionCount",
    "failedMessageCount",
    "createdAt",
    "updatedAt",
  ],
  properties: {
    id: { type: "string", format: "uuid" },
    gmailAddress: { type: "string", format: "email" },
    status: { type: "string", enum: ["ok", "syncing", "error"] },
    lastAttemptAt: { type: ["string", "null"], format: "date-time" },
    lastSuccessfulSyncAt: {
      type: ["string", "null"],
      format: "date-time",
    },
    activeImportedTransactionCount: {
      type: "integer",
      minimum: 0,
      description:
        "All-time count of non-deleted transactions linked to raw Gmail events from the currently connected address. Not a latest-run count. Changing the mailbox does not inherit counts from the previous address.",
    },
    failedMessageCount: {
      type: "integer",
      minimum: 0,
      description:
        "All-time count of failed raw Gmail events for the currently connected address, including events whose raw email was purged. Not a latest-run count. Changing the mailbox does not inherit counts from the previous address.",
    },
    createdAt: { type: "string", format: "date-time" },
    updatedAt: { type: "string", format: "date-time" },
  },
} satisfies SchemaObject;

const gmailAccountDataSchema = {
  type: "object",
  required: ["account"],
  properties: {
    account: gmailAccountSchema,
  },
} satisfies SchemaObject;

const gmailAccountListDataSchema = {
  type: "object",
  required: ["accounts"],
  properties: {
    accounts: {
      type: "array",
      items: gmailAccountSchema,
    },
  },
} satisfies SchemaObject;

const gmailErrorDataSchema = {
  ...errorDataSchema,
  properties: {
    issues: {
      type: "array",
      items: { type: "object" },
    },
    reason: {
      type: "string",
      enum: [
        "gmail_account_not_found",
        "gmail_account_already_linked",
        "gmail_authentication_failed",
        "gmail_imap_failed",
        "gmail_credential_invalid",
        "gmail_encryption_not_configured",
      ],
    },
  },
} satisfies SchemaObject;

const gmailAccountResponseSchema =
  responseEnvelopeSchema(gmailAccountDataSchema);
const gmailAccountListResponseSchema = responseEnvelopeSchema(
  gmailAccountListDataSchema,
);
const deleteGmailAccountResponseSchema = responseEnvelopeSchema({
  type: "null",
});
const errorResponseSchema = responseEnvelopeSchema(gmailErrorDataSchema);

const json = (schema: SchemaObject) => ({
  "application/json": { schema },
});

const gmailAccountIdParameter = {
  in: "path",
  name: "id",
  required: true,
  schema: { type: "string", minLength: 1 },
} satisfies ParameterObject;

export const gmailDocs = {
  tag: {
    name: "gmail",
    description: "Gmail IMAP account connection and reconnection endpoints.",
  },
  paths: {
    "/gmail/accounts": {
      get: {
        tags: ["gmail"],
        operationId: "listGmailAccounts",
        summary: "List linked Gmail accounts",
        security: [{ cookieAuth: [] }],
        responses: {
          "200": {
            description: "Linked Gmail accounts ordered by creation time and ID.",
            content: json(gmailAccountListResponseSchema),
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
    "/gmail/accounts/connect": {
      post: {
        tags: ["gmail"],
        operationId: "connectGmailAccount",
        summary: "Connect a Gmail account with IMAP credentials",
        security: [{ cookieAuth: [] }],
        requestBody: {
          required: true,
          content: json(gmailCredentialsRequestSchema),
        },
        responses: {
          "201": {
            description: "Gmail account connected.",
            content: json(gmailAccountResponseSchema),
          },
          "400": {
            description: "Invalid request body.",
            content: json(errorResponseSchema),
          },
          "401": {
            description:
              "Missing, invalid, or expired session, or Gmail IMAP authentication failed.",
            content: json(errorResponseSchema),
          },
          "409": {
            description: "Gmail address is already linked.",
            content: json(errorResponseSchema),
          },
          "500": {
            description:
              "Gmail credential encryption is not configured or an unexpected error occurred.",
            content: json(withUnexpectedErrorResponse(errorResponseSchema)),
          },
          "502": {
            description: "Gmail IMAP connection failed.",
            content: json(errorResponseSchema),
          },
        },
      },
    },
    "/gmail/accounts/{id}": {
      get: {
        tags: ["gmail"],
        operationId: "getGmailAccount",
        summary: "Get a linked Gmail account",
        security: [{ cookieAuth: [] }],
        parameters: [gmailAccountIdParameter],
        responses: {
          "200": {
            description: "Gmail account found.",
            content: json(gmailAccountResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(errorResponseSchema),
          },
          "404": {
            description: "Gmail account not found.",
            content: json(errorResponseSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
      delete: {
        tags: ["gmail"],
        operationId: "deleteGmailAccount",
        summary: "Disconnect a Gmail account",
        security: [{ cookieAuth: [] }],
        parameters: [gmailAccountIdParameter],
        responses: {
          "200": {
            description: "Gmail account disconnected.",
            content: json(deleteGmailAccountResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(errorResponseSchema),
          },
          "404": {
            description: "Gmail account not found.",
            content: json(errorResponseSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
    },
    "/gmail/accounts/{id}/reconnect": {
      post: {
        tags: ["gmail"],
        operationId: "reconnectGmailAccount",
        summary: "Reconnect a Gmail account with IMAP credentials",
        security: [{ cookieAuth: [] }],
        parameters: [gmailAccountIdParameter],
        requestBody: {
          required: true,
          content: json(gmailCredentialsRequestSchema),
        },
        responses: {
          "200": {
            description: "Gmail account reconnected.",
            content: json(gmailAccountResponseSchema),
          },
          "400": {
            description: "Invalid account ID or request body.",
            content: json(errorResponseSchema),
          },
          "401": {
            description:
              "Missing, invalid, or expired session, or Gmail IMAP authentication failed.",
            content: json(errorResponseSchema),
          },
          "404": {
            description: "Gmail account not found.",
            content: json(errorResponseSchema),
          },
          "409": {
            description: "Gmail address is already linked.",
            content: json(errorResponseSchema),
          },
          "500": {
            description:
              "Gmail credential encryption is not configured or an unexpected error occurred.",
            content: json(withUnexpectedErrorResponse(errorResponseSchema)),
          },
          "502": {
            description: "Gmail IMAP connection failed.",
            content: json(errorResponseSchema),
          },
        },
      },
    },
  },
} satisfies DocsModule;
