import type {
  ParameterObject,
  SchemaObject,
} from "@scalar/types/openapi/3.1";
import type { DocsModule } from "./docs.types";
import {
  errorDataSchema,
  responseEnvelopeSchema,
} from "./response.docs";

const gmailAccountSchema = {
  type: "object",
  required: ["id", "gmailAddress", "createdAt", "updatedAt"],
  properties: {
    id: { type: "string", format: "uuid" },
    gmailAddress: { type: "string", format: "email" },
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

const authorizationDataSchema = {
  type: "object",
  required: ["authorizationUrl"],
  properties: {
    authorizationUrl: { type: "string", format: "uri" },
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
        "invalid_gmail_oauth_state",
        "gmail_refresh_token_missing",
        "gmail_account_not_found",
        "gmail_account_already_linked",
        "gmail_oauth_not_configured",
        "gmail_credential_invalid",
        "gmail_oauth_failed",
        "gmail_revocation_failed",
      ],
    },
  },
} satisfies SchemaObject;

const gmailAccountResponseSchema =
  responseEnvelopeSchema(gmailAccountDataSchema);
const gmailAccountListResponseSchema = responseEnvelopeSchema(
  gmailAccountListDataSchema,
);
const authorizationResponseSchema = responseEnvelopeSchema(
  authorizationDataSchema,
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

const callbackParameters = [
  {
    in: "query",
    name: "code",
    required: true,
    schema: { type: "string", minLength: 1 },
  },
  {
    in: "query",
    name: "state",
    required: true,
    schema: { type: "string", minLength: 1 },
  },
] satisfies ParameterObject[];

export const gmailDocs = {
  tag: {
    name: "gmail",
    description: "Gmail account connection and reconnection endpoints.",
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
            content: json(errorResponseSchema),
          },
        },
      },
    },
    "/gmail/accounts/connect": {
      post: {
        tags: ["gmail"],
        operationId: "startGmailAccountConnection",
        summary: "Start connecting a Gmail account",
        security: [{ cookieAuth: [] }],
        responses: {
          "200": {
            description: "Google authorization URL created.",
            content: json(authorizationResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(errorResponseSchema),
          },
          "500": {
            description: "Gmail OAuth is not configured or an unexpected error occurred.",
            content: json(errorResponseSchema),
          },
        },
      },
    },
    "/gmail/oauth/callback": {
      get: {
        tags: ["gmail"],
        operationId: "completeGmailAccountOAuth",
        summary: "Complete Gmail account connection or reconnection",
        parameters: callbackParameters,
        responses: {
          "201": {
            description: "Gmail account connected.",
            content: json(gmailAccountResponseSchema),
          },
          "200": {
            description: "Gmail account reconnected.",
            content: json(gmailAccountResponseSchema),
          },
          "400": {
            description: "Invalid callback, OAuth state, or missing refresh token.",
            content: json(errorResponseSchema),
          },
          "404": {
            description: "Gmail account no longer exists.",
            content: json(errorResponseSchema),
          },
          "409": {
            description: "Google account is already linked.",
            content: json(errorResponseSchema),
          },
          "500": {
            description: "Gmail OAuth is not configured, credential decryption failed, or an unexpected error occurred.",
            content: json(errorResponseSchema),
          },
          "502": {
            description: "Google authentication, profile verification, or token revocation failed.",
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
            content: json(errorResponseSchema),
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
            description: "Gmail OAuth is not configured, credential decryption failed, or an unexpected error occurred.",
            content: json(errorResponseSchema),
          },
          "502": {
            description: "Google token revocation failed.",
            content: json(errorResponseSchema),
          },
        },
      },
    },
    "/gmail/accounts/{id}/reconnect": {
      post: {
        tags: ["gmail"],
        operationId: "startGmailAccountReconnection",
        summary: "Start reconnecting a Gmail account",
        security: [{ cookieAuth: [] }],
        parameters: [gmailAccountIdParameter],
        responses: {
          "200": {
            description: "Google authorization URL created.",
            content: json(authorizationResponseSchema),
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
            description: "Gmail OAuth is not configured or an unexpected error occurred.",
            content: json(errorResponseSchema),
          },
        },
      },
    },
  },
} satisfies DocsModule;
