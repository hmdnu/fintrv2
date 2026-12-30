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

const merchantSchema = {
  type: "string",
  minLength: 1,
  maxLength: 500,
} satisfies SchemaObject;

const merchantRuleSchema = {
  type: "object",
  required: ["id", "categoryId", "merchant", "createdAt", "updatedAt"],
  properties: {
    id: { type: "string", format: "uuid" },
    categoryId: { type: "string", format: "uuid" },
    merchant: merchantSchema,
    createdAt: { type: "string", format: "date-time" },
    updatedAt: { type: "string", format: "date-time" },
  },
} satisfies SchemaObject;

const createMerchantRuleRequestSchema = {
  type: "object",
  required: ["merchant"],
  properties: {
    merchant: merchantSchema,
  },
} satisfies SchemaObject;

const updateMerchantRuleRequestSchema = {
  type: "object",
  minProperties: 1,
  properties: {
    merchant: merchantSchema,
  },
} satisfies SchemaObject;

const merchantRuleDataSchema = {
  type: "object",
  required: ["merchantRule"],
  properties: {
    merchantRule: merchantRuleSchema,
  },
} satisfies SchemaObject;

const merchantRuleListDataSchema = {
  type: "object",
  required: ["merchantRules"],
  properties: {
    merchantRules: {
      type: "array",
      items: merchantRuleSchema,
    },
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

const merchantRuleErrorDataSchema = {
  ...errorDataSchema,
  properties: {
    issues: {
      type: "array",
      items: { type: "object" },
    },
    reason: {
      type: "string",
      enum: [
        "category_not_found",
        "merchant_rule_not_found",
        "merchant_rule_taken",
        "merchant_rule_income",
      ],
    },
  },
} satisfies SchemaObject;

const categoryResponseSchema = responseEnvelopeSchema(categoryDataSchema);
const categoryListResponseSchema = responseEnvelopeSchema(categoryListDataSchema);
const deleteCategoryResponseSchema = responseEnvelopeSchema({ type: "null" });
const errorResponseSchema = responseEnvelopeSchema(categoryErrorDataSchema);
const merchantRuleResponseSchema = responseEnvelopeSchema(merchantRuleDataSchema);
const merchantRuleListResponseSchema = responseEnvelopeSchema(
  merchantRuleListDataSchema,
);
const deleteMerchantRuleResponseSchema = responseEnvelopeSchema({ type: "null" });
const merchantRuleErrorResponseSchema = responseEnvelopeSchema(
  merchantRuleErrorDataSchema,
);

const json = (schema: SchemaObject) => ({
  "application/json": { schema },
});

const categoryIdParameter = {
  in: "path",
  name: "id",
  required: true,
  schema: { type: "string", minLength: 1 },
} satisfies ParameterObject;

const merchantRuleIdParameter = {
  in: "path",
  name: "ruleId",
  required: true,
  schema: { type: "string", minLength: 1 },
} satisfies ParameterObject;

const searchParameter = {
  in: "query",
  name: "search",
  required: false,
  schema: { type: "string", maxLength: 100, default: "" },
  description:
    "Case-insensitive literal substring matched against active category names and active merchant-rule text.",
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
        parameters: [searchParameter],
        responses: {
          "200": {
            description: "Active categories ordered by name and ID.",
            content: json(categoryListResponseSchema),
          },
          "400": {
            description: "Invalid query parameters.",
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
    "/categories/{id}/merchant-rules": {
      get: {
        tags: ["categories"],
        operationId: "listMerchantRules",
        summary: "List merchant rules",
        security: [{ cookieAuth: [] }],
        parameters: [categoryIdParameter],
        responses: {
          "200": {
            description: "Merchant rules ordered by merchant and ID.",
            content: json(merchantRuleListResponseSchema),
          },
          "400": {
            description: "Invalid category ID.",
            content: json(merchantRuleErrorResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(merchantRuleErrorResponseSchema),
          },
          "404": {
            description: "Category not found.",
            content: json(merchantRuleErrorResponseSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
      post: {
        tags: ["categories"],
        operationId: "createMerchantRule",
        summary: "Create a merchant rule",
        security: [{ cookieAuth: [] }],
        parameters: [categoryIdParameter],
        requestBody: {
          required: true,
          content: json(createMerchantRuleRequestSchema),
        },
        responses: {
          "201": {
            description: "Merchant rule created.",
            content: json(merchantRuleResponseSchema),
          },
          "400": {
            description: "Invalid category ID or merchant input.",
            content: json(merchantRuleErrorResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(merchantRuleErrorResponseSchema),
          },
          "404": {
            description: "Category not found.",
            content: json(merchantRuleErrorResponseSchema),
          },
          "409": {
            description: "Duplicate merchant or income category.",
            content: json(merchantRuleErrorResponseSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
    },
    "/categories/{id}/merchant-rules/{ruleId}": {
      patch: {
        tags: ["categories"],
        operationId: "updateMerchantRule",
        summary: "Update a merchant rule",
        security: [{ cookieAuth: [] }],
        parameters: [categoryIdParameter, merchantRuleIdParameter],
        requestBody: {
          required: true,
          content: json(updateMerchantRuleRequestSchema),
        },
        responses: {
          "200": {
            description: "Merchant rule updated.",
            content: json(merchantRuleResponseSchema),
          },
          "400": {
            description: "Invalid category ID, rule ID, or merchant input.",
            content: json(merchantRuleErrorResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(merchantRuleErrorResponseSchema),
          },
          "404": {
            description: "Category or merchant rule not found.",
            content: json(merchantRuleErrorResponseSchema),
          },
          "409": {
            description: "Duplicate merchant or income category.",
            content: json(merchantRuleErrorResponseSchema),
          },
          "500": {
            description: "Unexpected error.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
      delete: {
        tags: ["categories"],
        operationId: "deleteMerchantRule",
        summary: "Delete a merchant rule",
        security: [{ cookieAuth: [] }],
        parameters: [categoryIdParameter, merchantRuleIdParameter],
        responses: {
          "200": {
            description: "Merchant rule deleted.",
            content: json(deleteMerchantRuleResponseSchema),
          },
          "400": {
            description: "Invalid category ID or rule ID.",
            content: json(merchantRuleErrorResponseSchema),
          },
          "401": {
            description: "Missing, invalid, or expired session.",
            content: json(merchantRuleErrorResponseSchema),
          },
          "404": {
            description: "Category or merchant rule not found.",
            content: json(merchantRuleErrorResponseSchema),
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
