import type { SchemaObject } from "@scalar/types/openapi/3.1";
import type { DocsModule } from "./docs.types";
import {
  errorDataSchema,
  responseEnvelopeSchema,
  unexpectedErrorResponseSchema,
  withUnexpectedErrorResponse,
} from "./response.docs";

const messageSchema = responseEnvelopeSchema(errorDataSchema);

const userSchema = {
  type: "object",
  required: ["id", "email", "timezone"],
  properties: {
    id: { type: "string" },
    email: { type: "string", format: "email" },
    timezone: {
      type: "string",
      description: "IANA timezone identifier. Defaults to Asia/Jakarta.",
    },
  },
} satisfies SchemaObject;

const updateTimezoneRequestSchema = {
  type: "object",
  required: ["timezone"],
  properties: {
    timezone: {
      type: "string",
      minLength: 1,
      maxLength: 100,
      description: "IANA timezone identifier.",
    },
  },
} satisfies SchemaObject;

const userResponseSchema = responseEnvelopeSchema({
  type: "object",
  required: ["user"],
  properties: {
    user: userSchema,
  },
});

const callbackResponseSchema = responseEnvelopeSchema({
  type: "object",
  required: ["user", "token"],
  properties: {
    user: userSchema,
    token: { type: "string" },
  },
});

const authorizationResponseSchema = responseEnvelopeSchema({
  type: "object",
  required: ["authorizationUrl"],
  properties: {
    authorizationUrl: { type: "string", format: "uri" },
  },
});

const json = (schema: SchemaObject) => ({
  "application/json": { schema },
});

export const authDocs = {
  tag: {
    name: "auth",
    description: "Google OAuth SSO and session endpoints.",
  },
  paths: {
    "/auth/google": {
      get: {
        tags: ["auth"],
        operationId: "startGoogleOAuth",
        summary: "Start Google OAuth",
        responses: {
          "200": {
            description: "Authorization URL created.",
            content: json(authorizationResponseSchema),
          },
          "500": {
            description: "OAuth is not configured or an unexpected error occurred.",
            content: json(withUnexpectedErrorResponse(messageSchema)),
          },
        },
      },
    },
    "/auth/google/callback": {
      get: {
        tags: ["auth"],
        operationId: "completeGoogleOAuth",
        summary: "Complete Google OAuth",
        parameters: [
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
        ],
        responses: {
          "200": {
            description: "User authenticated, session cookie set, and session token returned.",
            content: json(callbackResponseSchema),
          },
          "400": {
            description: "Invalid callback or OAuth state.",
            content: json(messageSchema),
          },
          "500": {
            description: "OAuth is not configured or an unexpected error occurred.",
            content: json(withUnexpectedErrorResponse(messageSchema)),
          },
          "502": {
            description: "Google authentication failed.",
            content: json(messageSchema),
          },
        },
      },
    },
    "/auth/me": {
      get: {
        tags: ["auth"],
        operationId: "getAuthenticatedUser",
        summary: "Get the authenticated user",
        security: [{ cookieAuth: [] }],
        responses: {
          "200": {
            description: "Authenticated user.",
            content: json(userResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(messageSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
      patch: {
        tags: ["auth"],
        operationId: "updateAuthenticatedUserTimezone",
        summary: "Update the authenticated user's timezone",
        security: [{ cookieAuth: [] }],
        requestBody: {
          required: true,
          content: json(updateTimezoneRequestSchema),
        },
        responses: {
          "200": {
            description: "Timezone updated.",
            content: json(userResponseSchema),
          },
          "400": {
            description: "Invalid timezone.",
            content: json(messageSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(messageSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
    },
    "/auth/logout": {
      post: {
        tags: ["auth"],
        operationId: "logoutUser",
        summary: "Revoke the current session",
        security: [{ cookieAuth: [] }],
        responses: {
          "200": {
            description: "Session revoked and cookie expired.",
            content: json(messageSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(messageSchema),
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
