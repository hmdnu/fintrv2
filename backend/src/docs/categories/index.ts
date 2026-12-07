export const categoriesDocs = {
  tag: {
    name: "categories",
    description: "Income and expense categories.",
  },
  paths: {
    "/categories": {
      post: {
        tags: ["categories"],
        operationId: "createCategory",
        summary: "Create a category",
        description:
          "Creates an income or expense category. Names are trimmed and unique per user among active categories.",
        security: [{ bearerAuth: [] }, { sessionCookie: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/CategoryCreateRequest",
              },
              example: {
                name: "Food",
                kind: "expense",
              },
            },
          },
        },
        responses: {
          "201": {
            description: "Category created.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/CategoryResponse" },
                example: {
                  code: "Created",
                  message: "Category created",
                  data: {
                    category: {
                      id: "00000000-0000-4000-8000-000000000000",
                      name: "Food",
                      kind: "expense",
                      createdAt: "2026-12-07T03:31:00.000Z",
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
                        path: ["kind"],
                        code: "invalid_value",
                        message: "Invalid option",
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
            description: "Category name already exists for the caller.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Conflict",
                  message: "Category name already exists",
                  data: { reason: "category_name_taken" },
                },
              },
            },
          },
        },
      },
      get: {
        tags: ["categories"],
        operationId: "listCategories",
        summary: "List categories",
        description:
          "Lists the caller's active categories ordered by name.",
        security: [{ bearerAuth: [] }, { sessionCookie: [] }],
        responses: {
          "200": {
            description: "Categories for the caller.",
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/CategoryListResponse",
                },
                example: {
                  code: "OK",
                  message: "Categories",
                  data: {
                    categories: [
                      {
                        id: "00000000-0000-4000-8000-000000000010",
                        name: "Food",
                        kind: "expense",
                        createdAt: "2026-12-07T03:31:00.000Z",
                      },
                      {
                        id: "00000000-0000-4000-8000-000000000011",
                        name: "Salary",
                        kind: "income",
                        createdAt: "2026-12-07T03:32:00.000Z",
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
    "/categories/{id}": {
      get: {
        tags: ["categories"],
        operationId: "getCategory",
        summary: "Get a category",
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
            description: "Category for the caller.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/CategoryResponse" },
                example: {
                  code: "OK",
                  message: "Category",
                  data: {
                    category: {
                      id: "00000000-0000-4000-8000-000000000010",
                      name: "Food",
                      kind: "expense",
                      createdAt: "2026-12-07T03:31:00.000Z",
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
            description: "Category not found.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Not Found",
                  message: "Category not found",
                  data: { reason: "category_not_found" },
                },
              },
            },
          },
        },
      },
      patch: {
        tags: ["categories"],
        operationId: "updateCategory",
        summary: "Update a category",
        description:
          "Updates category fields; omitted fields keep their current values. `kind` can change only when no active transactions reference the category.",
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
                $ref: "#/components/schemas/CategoryUpdateRequest",
              },
              example: { kind: "income" },
            },
          },
        },
        responses: {
          "200": {
            description: "Category updated.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/CategoryResponse" },
                example: {
                  code: "OK",
                  message: "Category updated",
                  data: {
                    category: {
                      id: "00000000-0000-4000-8000-000000000010",
                      name: "Food",
                      kind: "income",
                      createdAt: "2026-12-07T03:31:00.000Z",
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
                        path: ["kind"],
                        code: "invalid_value",
                        message: "Invalid option",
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
            description: "Category not found.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Not Found",
                  message: "Category not found",
                  data: { reason: "category_not_found" },
                },
              },
            },
          },
          "409": {
            description:
              "Category name already exists or the category is referenced by active transactions.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                examples: {
                  nameTaken: {
                    value: {
                      code: "Conflict",
                      message: "Category name already exists",
                      data: { reason: "category_name_taken" },
                    },
                  },
                  inUse: {
                    value: {
                      code: "Conflict",
                      message: "Category is in use",
                      data: { reason: "category_in_use" },
                    },
                  },
                },
              },
            },
          },
        },
      },
      delete: {
        tags: ["categories"],
        operationId: "deleteCategory",
        summary: "Delete a category",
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
            description: "Category deleted.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "OK",
                  message: "Category deleted",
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
            description: "Category not found.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiResponse" },
                example: {
                  code: "Not Found",
                  message: "Category not found",
                  data: { reason: "category_not_found" },
                },
              },
            },
          },
        },
      },
    },
  },
  schemas: {
    CategoryKind: {
      type: "string",
      enum: ["income", "expense"],
    },
    Category: {
      type: "object",
      required: ["id", "name", "kind", "createdAt"],
      properties: {
        id: { type: "string", format: "uuid" },
        name: { type: "string" },
        kind: { $ref: "#/components/schemas/CategoryKind" },
        createdAt: { type: "string", format: "date-time" },
      },
    },
    CategoryCreateRequest: {
      type: "object",
      required: ["name", "kind"],
      properties: {
        name: { type: "string", minLength: 1, maxLength: 128 },
        kind: { $ref: "#/components/schemas/CategoryKind" },
      },
    },
    CategoryUpdateRequest: {
      type: "object",
      minProperties: 1,
      properties: {
        name: { type: "string", minLength: 1, maxLength: 128 },
        kind: { $ref: "#/components/schemas/CategoryKind" },
      },
    },
    CategoryData: {
      type: "object",
      required: ["category"],
      properties: {
        category: { $ref: "#/components/schemas/Category" },
      },
    },
    CategoryResponse: {
      allOf: [
        { $ref: "#/components/schemas/ApiResponse" },
        {
          type: "object",
          properties: {
            data: { $ref: "#/components/schemas/CategoryData" },
          },
        },
      ],
    },
    CategoryListData: {
      type: "object",
      required: ["categories"],
      properties: {
        categories: {
          type: "array",
          items: { $ref: "#/components/schemas/Category" },
        },
      },
    },
    CategoryListResponse: {
      allOf: [
        { $ref: "#/components/schemas/ApiResponse" },
        {
          type: "object",
          properties: {
            data: { $ref: "#/components/schemas/CategoryListData" },
          },
        },
      ],
    },
  },
};
