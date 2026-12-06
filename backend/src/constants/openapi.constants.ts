export const OPENAPI_DOCUMENT = {
  openapi: "3.1.0",
  info: {
    title: "fintrv2 API",
    version: "0.1.0",
    description:
      "HTTP API for fintrv2. JSON responses use the `{ code, message, data }` envelope; `code` is the HTTP reason phrase.\n\n**Authentication**\n\n1. Call `GET /auth/google` to get the Google authorization URL.\n2. Open `data.authorizationUrl` in the same browser.\n3. Copy `data.token` from the callback JSON response.\n4. In Scalar, open Authentication, choose HTTP Bearer (`Authorization: Bearer`), and paste the token.",
  },
  tags: [
    { name: "system", description: "Service health and metadata." },
    {
      name: "auth",
      description:
        "Google OAuth login and session lifecycle. Use the manual Bearer token flow in the introduction.",
    },
  ],
  paths: {
    "/": {
      get: {
        tags: ["system"],
        operationId: "getHealth",
        summary: "Health check",
        responses: {
          "200": {
            description: "Service is running.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/HealthResponse" },
                example: {
                  code: "OK",
                  message: "Service is healthy",
                  data: { name: "fintrv2-backend", status: "ok" },
                },
              },
            },
          },
        },
      },
    },
    "/auth/google": {
      get: {
        tags: ["auth"],
        operationId: "startGoogleLogin",
        summary: "Get Google authorization URL",
        description:
          "Creates the short-lived `fin_oauth` state/PKCE cookie and returns the Google authorization URL. Open the URL in the same browser to complete the OAuth flow.",
        responses: {
          "200": {
            description: "Google authorization URL.",
            headers: {
              "Set-Cookie": {
                description: "The `fin_oauth` state/PKCE cookie.",
                schema: { type: "string" },
              },
            },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/AuthorizationUrlResponse",
                },
                example: {
                  code: "OK",
                  message: "Google authorization URL",
                  data: {
                    authorizationUrl:
                      "https://accounts.google.com/o/oauth2/v2/auth?client_id=...&state=...",
                  },
                },
              },
            },
          },
        },
      },
    },
    "/auth/google/callback": {
      get: {
        tags: ["auth"],
        operationId: "completeGoogleLogin",
        summary: "Complete Google OAuth login",
        description:
          "Google redirects here after consent. Exchanges the authorization code, creates or reuses the user, sets `fin_session`, and returns the Bearer token. This endpoint is completed by the browser; do not call it directly.",
        parameters: [
          {
            name: "code",
            in: "query",
            required: false,
            description: "Google authorization code.",
            schema: { type: "string" },
          },
          {
            name: "state",
            in: "query",
            required: false,
            description: "OAuth state; must match the `fin_oauth` cookie.",
            schema: { type: "string" },
          },
          {
            name: "error",
            in: "query",
            required: false,
            description: "Google error code, for example `access_denied`.",
            schema: { type: "string" },
          },
          {
            name: "fin_oauth",
            in: "cookie",
            required: false,
            description:
              "OAuth state and PKCE verifier set by the login start endpoint.",
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description: "OAuth completed; token and user returned.",
            headers: {
              "Set-Cookie": {
                description:
                  "Sets the `fin_session` cookie and clears `fin_oauth`.",
                schema: { type: "string" },
              },
            },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/TokenResponse" },
                example: {
                  code: "OK",
                  message: "Authenticated",
                  data: {
                    token: "opaque-session-token",
                    tokenType: "Bearer",
                    expiresIn: 2592000,
                    user: {
                      id: "00000000-0000-4000-8000-000000000000",
                      email: "user@example.com",
                      name: "Test User",
                      pictureUrl: null,
                    },
                  },
                },
              },
            },
          },
          "400": {
            description: "Malformed callback query or OAuth state mismatch.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                examples: {
                  validation: {
                    value: {
                      code: "Bad Request",
                      message: "Invalid request",
                      data: {
                        issues: [
                          {
                            path: ["code"],
                            code: "invalid_type",
                            message: "Invalid input",
                          },
                        ],
                      },
                    },
                  },
                  state: {
                    value: {
                      code: "Bad Request",
                      message: "OAuth state mismatch",
                      data: { reason: "state_mismatch" },
                    },
                  },
                },
              },
            },
          },
          "403": {
            description:
              "Google denied authorization, the email is unverified, or the account is disabled.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Forbidden",
                  message: "Google authorization was denied",
                  data: { reason: "oauth_denied" },
                },
              },
            },
          },
          "409": {
            description: "Email is already linked to another Google account.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Conflict",
                  message: "Account email is already linked",
                  data: { reason: "account_conflict" },
                },
              },
            },
          },
          "502": {
            description: "Google token exchange or userinfo request failed.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Bad Gateway",
                  message: "Google token exchange failed",
                  data: { reason: "token_exchange_failed" },
                },
              },
            },
          },
        },
      },
    },
    "/auth/me": {
      get: {
        tags: ["auth"],
        operationId: "getCurrentUser",
        summary: "Get the current user",
        description:
          "Requires an `Authorization: Bearer` token or the `fin_session` cookie. An explicit Bearer token takes precedence.",
        security: [{ bearerAuth: [] }, { sessionCookie: [] }],
        responses: {
          "200": {
            description: "Current authenticated user.",
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/CurrentUserResponse",
                },
                example: {
                  code: "OK",
                  message: "Current user",
                  data: {
                    user: {
                      id: "00000000-0000-4000-8000-000000000000",
                      email: "user@example.com",
                      name: "Test User",
                      pictureUrl: null,
                    },
                  },
                },
              },
            },
          },
          "401": {
            description:
              "Missing, expired, or invalid Bearer token or session cookie.",
            headers: {
              "Set-Cookie": {
                description: "Clears an invalid `fin_session` cookie.",
                schema: { type: "string" },
              },
            },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Unauthorized",
                  message: "Authentication required",
                  data: null,
                },
              },
            },
          },
        },
      },
    },
    "/auth/logout": {
      post: {
        tags: ["auth"],
        operationId: "logout",
        summary: "Log out",
        description:
          "Invalidates the presented Bearer token and/or session cookie. The operation is idempotent.",
        security: [{ bearerAuth: [] }, { sessionCookie: [] }],
        responses: {
          "200": {
            description: "Session cleared; the operation is idempotent.",
            headers: {
              "Set-Cookie": {
                description: "Clears the `fin_session` cookie.",
                schema: { type: "string" },
              },
            },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "OK",
                  message: "Logged out",
                  data: null,
                },
              },
            },
          },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "opaque",
        description:
          "Opaque session token returned by the Google OAuth callback.",
      },
      sessionCookie: {
        type: "apiKey",
        in: "cookie",
        name: "fin_session",
        description:
          "Opaque session cookie created by the Google OAuth callback.",
      },
    },
    schemas: {
      ApiResponse: {
        type: "object",
        required: ["code", "message", "data"],
        properties: {
          code: {
            type: "string",
            description: "HTTP status reason phrase.",
          },
          message: {
            type: "string",
            description: "Primary success message or error cause.",
          },
          data: {
            description: "Response payload or error details; null when absent.",
          },
        },
      },
      HealthData: {
        type: "object",
        required: ["name", "status"],
        properties: {
          name: { type: "string", example: "fintrv2-backend" },
          status: { type: "string", example: "ok" },
        },
      },
      HealthResponse: {
        allOf: [
          { $ref: "#/components/schemas/ApiResponse" },
          {
            type: "object",
            properties: {
              data: { $ref: "#/components/schemas/HealthData" },
            },
          },
        ],
      },
      AuthorizationUrlData: {
        type: "object",
        required: ["authorizationUrl"],
        properties: {
          authorizationUrl: { type: "string", format: "uri" },
        },
      },
      AuthorizationUrlResponse: {
        allOf: [
          { $ref: "#/components/schemas/ApiResponse" },
          {
            type: "object",
            properties: {
              data: { $ref: "#/components/schemas/AuthorizationUrlData" },
            },
          },
        ],
      },
      User: {
        type: "object",
        required: ["id", "email", "name", "pictureUrl"],
        properties: {
          id: { type: "string", format: "uuid" },
          email: { type: "string", format: "email" },
          name: { type: ["string", "null"] },
          pictureUrl: { type: ["string", "null"], format: "uri" },
        },
      },
      TokenData: {
        type: "object",
        required: ["token", "tokenType", "expiresIn", "user"],
        properties: {
          token: {
            type: "string",
            description: "Opaque session token.",
          },
          tokenType: { type: "string", enum: ["Bearer"] },
          expiresIn: {
            type: "integer",
            description: "Token lifetime in seconds.",
          },
          user: { $ref: "#/components/schemas/User" },
        },
      },
      TokenResponse: {
        allOf: [
          { $ref: "#/components/schemas/ApiResponse" },
          {
            type: "object",
            properties: {
              data: { $ref: "#/components/schemas/TokenData" },
            },
          },
        ],
      },
      CurrentUserData: {
        type: "object",
        required: ["user"],
        properties: {
          user: { $ref: "#/components/schemas/User" },
        },
      },
      CurrentUserResponse: {
        allOf: [
          { $ref: "#/components/schemas/ApiResponse" },
          {
            type: "object",
            properties: {
              data: { $ref: "#/components/schemas/CurrentUserData" },
            },
          },
        ],
      },
      ValidationIssue: {
        type: "object",
        required: ["path", "code", "message"],
        properties: {
          path: {
            type: "array",
            items: { oneOf: [{ type: "string" }, { type: "integer" }] },
          },
          code: { type: "string" },
          message: { type: "string" },
        },
      },
      ValidationErrorData: {
        type: "object",
        required: ["issues"],
        properties: {
          issues: {
            type: "array",
            items: { $ref: "#/components/schemas/ValidationIssue" },
          },
        },
      },
      ValidationErrorResponse: {
        allOf: [
          { $ref: "#/components/schemas/ApiResponse" },
          {
            type: "object",
            properties: {
              data: { $ref: "#/components/schemas/ValidationErrorData" },
            },
          },
        ],
      },
    },
  },
};
