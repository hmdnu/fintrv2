import type {
  ParameterObject,
  SchemaObject,
} from "@scalar/types/openapi/3.1";
import type { DocsModule } from "./docs.types";
import {
  errorDataSchema,
  responseEnvelopeSchema,
  unexpectedErrorResponseSchema,
} from "./response.docs";

const categoryNameSchema = {
  type: "string",
  minLength: 1,
  maxLength: 128,
} satisfies SchemaObject;

const categoryKindSchema = {
  type: "string",
  enum: ["income", "expense"],
} satisfies SchemaObject;

const categorySchema = {
  type: "object",
  required: ["id", "name", "kind", "createdAt", "updatedAt"],
  properties: {
    id: { type: "string", format: "uuid" },
    name: categoryNameSchema,
    kind: categoryKindSchema,
    createdAt: { type: "string", format: "date-time" },
    updatedAt: { type: "string", format: "date-time" },
  },
} satisfies SchemaObject;

const createCategoryRequestSchema = {
  type: "object",
  required: ["name", "kind"],
  properties: {
    name: categoryNameSchema,
    kind: categoryKindSchema,
  },
} satisfies SchemaObject;

const updateCategoryRequestSchema = {
  type: "object",
  minProperties: 1,
  properties: {
    name: categoryNameSchema,
    kind: categoryKindSchema,
  },
} satisfies SchemaObject;

const categoryDataSchema = {
  type: "object",
  required: ["category"],
  properties: {
    category: categorySchema,
  },
} satisfies SchemaObject;

const categoryListDataSchema = {
  type: "object",
  required: ["categories"],
  properties: {
    categories: {
      type: "array",
      items: categorySchema,
    },
  },
} satisfies SchemaObject;

const categoryErrorDataSchema = {
  ...errorDataSchema,
  properties: {
    issues: {
      type: "array",
      items: { type: "object" },
    },
    reason: {
      type: "string",
      enum: ["category_not_found", "category_name_taken", "category_in_use"],
    },
  },
} satisfies SchemaObject;

const categoryResponseSchema = responseEnvelopeSchema(categoryDataSchema);
const categoryListResponseSchema = responseEnvelopeSchema(categoryListDataSchema);
const deleteCategoryResponseSchema = responseEnvelopeSchema({ type: "null" });
const errorResponseSchema = responseEnvelopeSchema(categoryErrorDataSchema);

const json = (schema: SchemaObject) => ({
  "application/json": { schema },
});

const categoryIdParameter = {
  in: "path",
  name: "id",
  required: true,
  schema: { type: "string", minLength: 1 },
} satisfies ParameterObject;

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
        security: [{ cookieAuth: [] }],
        requestBody: {
          required: true,
          content: json(createCategoryRequestSchema),
        },
        responses: {
          "201": {
            description: "Category created.",
            content: json(categoryResponseSchema),
          },
          "400": {
            description: "Invalid category input.",
            content: json(errorResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(errorResponseSchema),
          },
          "409": {
            description: "Active category name already exists.",
            content: json(errorResponseSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
      get: {
        tags: ["categories"],
        operationId: "listCategories",
        summary: "List active categories",
        security: [{ cookieAuth: [] }],
        responses: {
          "200": {
            description: "Active categories ordered by name and ID.",
            content: json(categoryListResponseSchema),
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
    "/categories/{id}": {
      get: {
        tags: ["categories"],
        operationId: "getCategory",
        summary: "Get a category",
        security: [{ cookieAuth: [] }],
        parameters: [categoryIdParameter],
        responses: {
          "200": {
            description: "Category found.",
            content: json(categoryResponseSchema),
          },
          "400": {
            description: "Invalid category ID.",
            content: json(errorResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(errorResponseSchema),
          },
          "404": {
            description: "Category not found.",
            content: json(errorResponseSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
      patch: {
        tags: ["categories"],
        operationId: "updateCategory",
        summary: "Update a category",
        security: [{ cookieAuth: [] }],
        parameters: [categoryIdParameter],
        requestBody: {
          required: true,
          content: json(updateCategoryRequestSchema),
        },
        responses: {
          "200": {
            description: "Category updated.",
            content: json(categoryResponseSchema),
          },
          "400": {
            description: "Invalid category ID or input.",
            content: json(errorResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(errorResponseSchema),
          },
          "404": {
            description: "Category not found.",
            content: json(errorResponseSchema),
          },
          "409": {
            description: "Category name is taken or category is in use.",
            content: json(errorResponseSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
      delete: {
        tags: ["categories"],
        operationId: "deleteCategory",
        summary: "Soft-delete a category",
        security: [{ cookieAuth: [] }],
        parameters: [categoryIdParameter],
        responses: {
          "200": {
            description: "Category deleted.",
            content: json(deleteCategoryResponseSchema),
          },
          "400": {
            description: "Invalid category ID.",
            content: json(errorResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(errorResponseSchema),
          },
          "404": {
            description: "Category not found.",
            content: json(errorResponseSchema),
          },
          "409": {
            description:
              "Category is referenced by an active income schedule.",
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
