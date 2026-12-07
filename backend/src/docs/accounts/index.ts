export const accountsDocs = {
  tag: {
    name: "accounts",
    description: "Bank, wallet, and cash accounts.",
  },
  paths: {
    "/accounts": {
      post: {
        tags: ["accounts"],
        operationId: "createAccount",
        summary: "Create an account",
        description:
          "Creates a bank, wallet, or cash account. `currency` is a three-letter code normalized to uppercase; it defaults to `IDR`.",
        security: [{ bearerAuth: [] }, { sessionCookie: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/AccountCreateRequest",
              },
              example: {
                name: "BCA",
                kind: "bank",
                currency: "IDR",
              },
            },
          },
        },
        responses: {
          "201": {
            description: "Account created.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/AccountResponse" },
                example: {
                  code: "Created",
                  message: "Account created",
                  data: {
                    account: {
                      id: "00000000-0000-4000-8000-000000000000",
                      name: "BCA",
                      kind: "bank",
                      currency: "IDR",
                      createdAt: "2026-12-07T03:31:00.000Z",
                      updatedAt: "2026-12-07T03:31:00.000Z",
                    },
                  },
                },
              },
            },
          },
          "400": {
            description: "Invalid body.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Bad Request",
                  message: "Invalid request",
                  data: {
                    issues: [
                      {
                        path: ["name"],
                        code: "invalid_type",
                        message: "Invalid input",
                      },
                    ],
                  },
                },
              },
            },
          },
          "401": {
            description: "Missing or invalid session.",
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
          "409": {
            description: "Account name already exists for the caller.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Conflict",
                  message: "Account name already exists",
                  data: { reason: "account_name_taken" },
                },
              },
            },
          },
        },
      },
      get: {
        tags: ["accounts"],
        operationId: "listAccounts",
        summary: "List accounts",
        description: "Lists the caller's accounts ordered by name.",
        security: [{ bearerAuth: [] }, { sessionCookie: [] }],
        responses: {
          "200": {
            description: "Accounts for the caller.",
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/AccountListResponse",
                },
                example: {
                  code: "OK",
                  message: "Accounts",
                  data: {
                    accounts: [
                      {
                        id: "00000000-0000-4000-8000-000000000001",
                        name: "BCA",
                        kind: "bank",
                        currency: "IDR",
                        createdAt: "2026-12-07T03:31:00.000Z",
                        updatedAt: "2026-12-07T03:31:00.000Z",
                      },
                      {
                        id: "00000000-0000-4000-8000-000000000002",
                        name: "Cash",
                        kind: "cash",
                        currency: "IDR",
                        createdAt: "2026-12-07T03:32:00.000Z",
                        updatedAt: "2026-12-07T03:32:00.000Z",
                      },
                    ],
                  },
                },
              },
            },
          },
          "401": {
            description: "Missing or invalid session.",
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
    "/accounts/{id}": {
      get: {
        tags: ["accounts"],
        operationId: "getAccount",
        summary: "Get an account",
        security: [{ bearerAuth: [] }, { sessionCookie: [] }],
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description: "Account for the caller.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/AccountResponse" },
                example: {
                  code: "OK",
                  message: "Account",
                  data: {
                    account: {
                      id: "00000000-0000-4000-8000-000000000001",
                      name: "BCA",
                      kind: "bank",
                      currency: "IDR",
                      createdAt: "2026-12-07T03:31:00.000Z",
                      updatedAt: "2026-12-07T03:31:00.000Z",
                    },
                  },
                },
              },
            },
          },
          "401": {
            description: "Missing or invalid session.",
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
          "404": {
            description: "Account not found.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Not Found",
                  message: "Account not found",
                  data: { reason: "account_not_found" },
                },
              },
            },
          },
        },
      },
      patch: {
        tags: ["accounts"],
        operationId: "updateAccount",
        summary: "Update an account",
        description:
          "Updates account fields; omitted fields keep their current values.",
        security: [{ bearerAuth: [] }, { sessionCookie: [] }],
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/AccountUpdateRequest",
              },
              example: { currency: "USD" },
            },
          },
        },
        responses: {
          "200": {
            description: "Account updated.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/AccountResponse" },
                example: {
                  code: "OK",
                  message: "Account updated",
                  data: {
                    account: {
                      id: "00000000-0000-4000-8000-000000000001",
                      name: "BCA",
                      kind: "bank",
                      currency: "USD",
                      createdAt: "2026-12-07T03:31:00.000Z",
                      updatedAt: "2026-12-07T04:00:00.000Z",
                    },
                  },
                },
              },
            },
          },
          "400": {
            description: "Invalid body.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Bad Request",
                  message: "Invalid request",
                  data: {
                    issues: [
                      {
                        path: ["name"],
                        code: "invalid_type",
                        message: "Invalid input",
                      },
                    ],
                  },
                },
              },
            },
          },
          "401": {
            description: "Missing or invalid session.",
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
          "404": {
            description: "Account not found.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Not Found",
                  message: "Account not found",
                  data: { reason: "account_not_found" },
                },
              },
            },
          },
          "409": {
            description: "Account name already exists for the caller.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Conflict",
                  message: "Account name already exists",
                  data: { reason: "account_name_taken" },
                },
              },
            },
          },
        },
      },
      delete: {
        tags: ["accounts"],
        operationId: "deleteAccount",
        summary: "Delete an account",
        security: [{ bearerAuth: [] }, { sessionCookie: [] }],
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description: "Account deleted.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "OK",
                  message: "Account deleted",
                  data: null,
                },
              },
            },
          },
          "401": {
            description: "Missing or invalid session.",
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
          "404": {
            description: "Account not found.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Not Found",
                  message: "Account not found",
                  data: { reason: "account_not_found" },
                },
              },
            },
          },
        },
      },
    },
  },
  schemas: {
    AccountKind: {
      type: "string",
      enum: ["bank", "wallet", "cash"],
    },
    Account: {
      type: "object",
      required: [
        "id",
        "name",
        "kind",
        "currency",
        "createdAt",
        "updatedAt",
      ],
      properties: {
        id: { type: "string", format: "uuid" },
        name: { type: "string" },
        kind: { $ref: "#/components/schemas/AccountKind" },
        currency: { type: "string", example: "IDR" },
        createdAt: { type: "string", format: "date-time" },
        updatedAt: { type: "string", format: "date-time" },
      },
    },
    AccountCreateRequest: {
      type: "object",
      required: ["name", "kind"],
      properties: {
        name: { type: "string", minLength: 1, maxLength: 128 },
        kind: { $ref: "#/components/schemas/AccountKind" },
        currency: {
          type: "string",
          pattern: "^[A-Za-z]{3}$",
          description:
            "Three-letter currency code; normalized to uppercase. Defaults to IDR.",
        },
      },
    },
    AccountUpdateRequest: {
      type: "object",
      minProperties: 1,
      properties: {
        name: { type: "string", minLength: 1, maxLength: 128 },
        kind: { $ref: "#/components/schemas/AccountKind" },
        currency: {
          type: "string",
          pattern: "^[A-Za-z]{3}$",
          description: "Three-letter currency code; normalized to uppercase.",
        },
      },
    },
    AccountData: {
      type: "object",
      required: ["account"],
      properties: {
        account: { $ref: "#/components/schemas/Account" },
      },
    },
    AccountResponse: {
      allOf: [
        { $ref: "#/components/schemas/ApiResponse" },
        {
          type: "object",
          properties: {
            data: { $ref: "#/components/schemas/AccountData" },
          },
        },
      ],
    },
    AccountListData: {
      type: "object",
      required: ["accounts"],
      properties: {
        accounts: {
          type: "array",
          items: { $ref: "#/components/schemas/Account" },
        },
      },
    },
    AccountListResponse: {
      allOf: [
        { $ref: "#/components/schemas/ApiResponse" },
        {
          type: "object",
          properties: {
            data: { $ref: "#/components/schemas/AccountListData" },
          },
        },
      ],
    },
  },
};
