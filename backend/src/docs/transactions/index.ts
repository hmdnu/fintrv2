export const transactionsDocs = {
  tag: {
    name: "transactions",
    description: "Manual income and expense entries.",
  },
  paths: {
    "/transactions": {
      post: {
        tags: ["transactions"],
        operationId: "createTransaction",
        summary: "Create a manual transaction",
        description:
          "Creates a manual income or expense entry. `amountIdr` is a positive magnitude; `kind` carries direction. The server assigns `postedAt`, `status`, and `merchant`.",
        security: [{ bearerAuth: [] }, { sessionCookie: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/TransactionCreateRequest",
              },
              example: {
                accountId: "acct-1",
                categoryId: "cat-exp",
                amountIdr: 15000,
                kind: "expense",
                description: "Lunch",
              },
            },
          },
        },
        responses: {
          "201": {
            description: "Transaction created.",
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/TransactionResponse",
                },
                example: {
                  code: "Created",
                  message: "Transaction created",
                  data: {
                    transaction: {
                      id: "00000000-0000-4000-8000-000000000000",
                      accountId: "acct-1",
                      amountIdr: 15000,
                      kind: "expense",
                      currency: "IDR",
                      description: "Lunch",
                      categoryId: "cat-exp",
                      origin: "manual",
                      createdAt: "2026-12-07T03:31:00.000Z",
                      updatedAt: "2026-12-07T03:31:00.000Z",
                    },
                  },
                },
              },
            },
          },
          "400": {
            description:
              "Invalid body, account, category, or category-kind mismatch.",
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
                            path: ["amountIdr"],
                            code: "too_small",
                            message:
                              "Too small: expected number to be >=1",
                          },
                        ],
                      },
                    },
                  },
                  invalidAccount: {
                    value: {
                      code: "Bad Request",
                      message: "Invalid account",
                      data: { reason: "invalid_account" },
                    },
                  },
                  kindMismatch: {
                    value: {
                      code: "Bad Request",
                      message:
                        "Category kind does not match transaction kind",
                      data: { reason: "category_kind_mismatch" },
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
        },
      },
      get: {
        tags: ["transactions"],
        operationId: "listTransactions",
        summary: "List transactions",
        description:
          "Lists the caller's transactions ordered by ledger time descending.",
        security: [{ bearerAuth: [] }, { sessionCookie: [] }],
        parameters: [
          {
            name: "limit",
            in: "query",
            required: false,
            schema: {
              type: "integer",
              minimum: 1,
              maximum: 100,
              default: 50,
            },
          },
          {
            name: "offset",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 0, default: 0 },
          },
          {
            name: "accountId",
            in: "query",
            required: false,
            schema: { type: "string" },
          },
          {
            name: "categoryId",
            in: "query",
            required: false,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description: "Transactions for the caller.",
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/TransactionListResponse",
                },
                example: {
                  code: "OK",
                  message: "Transactions",
                  data: {
                    transactions: [
                      {
                        id: "00000000-0000-4000-8000-000000000020",
                        accountId: "acct-1",
                        amountIdr: 15000,
                        kind: "expense",
                        currency: "IDR",
                        description: "Lunch",
                        categoryId: "cat-exp",
                        origin: "manual",
                        createdAt: "2026-12-07T03:31:00.000Z",
                        updatedAt: "2026-12-07T03:31:00.000Z",
                      },
                    ],
                    limit: 50,
                    offset: 0,
                  },
                },
              },
            },
          },
          "400": {
            description: "Invalid query parameters.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Bad Request",
                  message: "Invalid request",
                  data: {
                    issues: [
                      {
                        path: ["limit"],
                        code: "too_big",
                        message:
                          "Too big: expected number to be <=100",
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
    "/transactions/{id}": {
      get: {
        tags: ["transactions"],
        operationId: "getTransaction",
        summary: "Get a transaction",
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
            description: "Transaction for the caller.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/TransactionResponse" },
                example: {
                  code: "OK",
                  message: "Transaction",
                  data: {
                    transaction: {
                      id: "00000000-0000-4000-8000-000000000020",
                      accountId: "acct-1",
                      amountIdr: 15000,
                      kind: "expense",
                      currency: "IDR",
                      description: "Lunch",
                      categoryId: "cat-exp",
                      origin: "manual",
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
            description: "Transaction not found.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Not Found",
                  message: "Transaction not found",
                  data: { reason: "transaction_not_found" },
                },
              },
            },
          },
        },
      },
      patch: {
        tags: ["transactions"],
        operationId: "updateTransaction",
        summary: "Update a manual transaction",
        description:
          "Updates a manual transaction owned by the caller. `amountIdr` and `kind` are independent; omitted fields keep their current values.",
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
                $ref: "#/components/schemas/TransactionUpdateRequest",
              },
              example: { amountIdr: 20000, kind: "expense" },
            },
          },
        },
        responses: {
          "200": {
            description: "Transaction updated.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/TransactionResponse" },
                example: {
                  code: "OK",
                  message: "Transaction updated",
                  data: {
                    transaction: {
                      id: "00000000-0000-4000-8000-000000000020",
                      accountId: "acct-1",
                      amountIdr: 20000,
                      kind: "expense",
                      currency: "IDR",
                      description: "Lunch",
                      categoryId: "cat-exp",
                      origin: "manual",
                      createdAt: "2026-12-07T03:31:00.000Z",
                      updatedAt: "2026-12-07T04:00:00.000Z",
                    },
                  },
                },
              },
            },
          },
          "400": {
            description:
              "Invalid body, account, category, or category-kind mismatch.",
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
                            path: ["amountIdr"],
                            code: "too_small",
                            message:
                              "Too small: expected number to be >=1",
                          },
                        ],
                      },
                    },
                  },
                  invalidAccount: {
                    value: {
                      code: "Bad Request",
                      message: "Invalid account",
                      data: { reason: "invalid_account" },
                    },
                  },
                  kindMismatch: {
                    value: {
                      code: "Bad Request",
                      message:
                        "Category kind does not match transaction kind",
                      data: { reason: "category_kind_mismatch" },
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
            description:
              "Manual transaction not found for the caller.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Not Found",
                  message: "Transaction not found",
                  data: { reason: "transaction_not_found" },
                },
              },
            },
          },
        },
      },
      delete: {
        tags: ["transactions"],
        operationId: "deleteTransaction",
        summary: "Delete a manual transaction",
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
            description: "Transaction deleted.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "OK",
                  message: "Transaction deleted",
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
            description:
              "Manual transaction not found for the caller.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Not Found",
                  message: "Transaction not found",
                  data: { reason: "transaction_not_found" },
                },
              },
            },
          },
        },
      },
    },
  },
  schemas: {
    TransactionKind: {
      type: "string",
      enum: ["income", "expense"],
    },
    Transaction: {
      type: "object",
      required: [
        "id",
        "accountId",
        "amountIdr",
        "kind",
        "currency",
        "description",
        "categoryId",
        "origin",
        "createdAt",
        "updatedAt",
      ],
      properties: {
        id: { type: "string", format: "uuid" },
        accountId: { type: "string" },
        amountIdr: {
          type: "integer",
          minimum: 1,
          description:
            "Positive amount magnitude in whole rupiah; direction is carried by `kind`.",
        },
        kind: { $ref: "#/components/schemas/TransactionKind" },
        currency: { type: "string", example: "IDR" },
        description: { type: "string" },
        categoryId: { type: "string" },
        origin: {
          type: "string",
          enum: ["auto", "manual", "imported"],
        },
        createdAt: { type: "string", format: "date-time" },
        updatedAt: { type: "string", format: "date-time" },
      },
    },
    TransactionCreateRequest: {
      type: "object",
      required: [
        "accountId",
        "categoryId",
        "amountIdr",
        "kind",
        "description",
      ],
      properties: {
        accountId: { type: "string" },
        categoryId: { type: "string" },
        amountIdr: { type: "integer", minimum: 1 },
        kind: { $ref: "#/components/schemas/TransactionKind" },
        description: { type: "string", minLength: 1, maxLength: 500 },
      },
    },
    TransactionUpdateRequest: {
      type: "object",
      minProperties: 1,
      properties: {
        accountId: { type: "string" },
        categoryId: { type: "string" },
        amountIdr: { type: "integer", minimum: 1 },
        kind: { $ref: "#/components/schemas/TransactionKind" },
        description: { type: "string", minLength: 1, maxLength: 500 },
      },
    },
    TransactionData: {
      type: "object",
      required: ["transaction"],
      properties: {
        transaction: { $ref: "#/components/schemas/Transaction" },
      },
    },
    TransactionResponse: {
      allOf: [
        { $ref: "#/components/schemas/ApiResponse" },
        {
          type: "object",
          properties: {
            data: { $ref: "#/components/schemas/TransactionData" },
          },
        },
      ],
    },
    TransactionListData: {
      type: "object",
      required: ["transactions", "limit", "offset"],
      properties: {
        transactions: {
          type: "array",
          items: { $ref: "#/components/schemas/Transaction" },
        },
        limit: { type: "integer" },
        offset: { type: "integer" },
      },
    },
    TransactionListResponse: {
      allOf: [
        { $ref: "#/components/schemas/ApiResponse" },
        {
          type: "object",
          properties: {
            data: { $ref: "#/components/schemas/TransactionListData" },
          },
        },
      ],
    },
  },
};
