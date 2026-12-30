import type {
  HeaderObject,
  SchemaObject,
} from "@scalar/types/openapi/3.1";
import type { DocsModule } from "./docs.types";
import {
  errorDataSchema,
  responseEnvelopeSchema,
  unexpectedErrorResponseSchema,
  withUnexpectedErrorResponse,
} from "./response.docs";

const messageSchema = responseEnvelopeSchema(errorDataSchema);
const validationMessageSchema = responseEnvelopeSchema({
  ...errorDataSchema,
  properties: {
    issues: {
      type: "array",
      items: { type: "object" },
    },
  },
});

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

const sessionRenewalHeader = {
  description:
    "Present when this authenticated request renews the session. The cookie keeps the same token and uses HttpOnly, SameSite=Lax, Path=/, and Secure on HTTPS. Standard sessions use Max-Age=3600 and slide one hour during the final 15 minutes. Stay-logged-in sessions use Max-Age=2592000, expire after 30 days of inactivity, and renew after each day of activity.",
  schema: { type: "string" },
} satisfies HeaderObject;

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
        parameters: [
          {
            in: "query",
            name: "stayLoggedIn",
            required: false,
            description:
              "Keep the session on this device with a sliding 30-day lifetime. Defaults to false.",
            schema: { type: "boolean", default: false },
          },
        ],
        responses: {
          "200": {
            description: "Authorization URL created.",
            content: json(authorizationResponseSchema),
          },
          "400": {
            description: "Invalid stayLoggedIn query.",
            content: json(validationMessageSchema),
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
          "303": {
            description:
              "Success: session cookie set with Max-Age=3600 by default or Max-Age=2592000 when stayLoggedIn=true; Location: /auth/callback. Redirected 4xx/502 failure: authentication failed; Location: /auth/callback?error=auth_failed; no sensitive details are included.",
            headers: {
              Location: {
                description: "Callback redirect destination.",
                schema: {
                  type: "string",
                  enum: ["/auth/callback", "/auth/callback?error=auth_failed"],
                },
              },
            },
          },
          "500": {
            description: "OAuth is not configured or an unexpected error occurred.",
            content: json(withUnexpectedErrorResponse(messageSchema)),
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
            headers: { "Set-Cookie": sessionRenewalHeader },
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
            headers: { "Set-Cookie": sessionRenewalHeader },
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
            description:
              "Session revoked and cookie expired. Logout does not renew the session.",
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
