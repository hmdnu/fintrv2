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

const timezoneListDataSchema = {
  type: "object",
  required: ["timezones", "limit", "offset", "total", "hasMore"],
  properties: {
    timezones: {
      type: "array",
      items: { type: "string" },
      description: "Matching IANA timezone identifiers in stable page order.",
    },
    limit: { type: "integer", minimum: 1, maximum: 50, default: 50 },
    offset: { type: "integer", minimum: 0, default: 0 },
    total: {
      type: "integer",
      minimum: 0,
      description: "Number of matches before pagination.",
    },
    hasMore: {
      type: "boolean",
      description: "Whether another offset can return more matches.",
    },
  },
} satisfies SchemaObject;

const timezoneErrorDataSchema = {
  ...errorDataSchema,
  properties: {
    issues: {
      type: "array",
      items: { type: "object" },
    },
  },
} satisfies SchemaObject;

const timezoneListResponseSchema = responseEnvelopeSchema(
  timezoneListDataSchema,
);
const timezoneErrorResponseSchema = responseEnvelopeSchema(
  timezoneErrorDataSchema,
);

const json = (schema: SchemaObject) => ({
  "application/json": { schema },
});

const searchParameter = {
  in: "query",
  name: "search",
  required: false,
  schema: { type: "string", maxLength: 100, default: "" },
  description: "Case-insensitive substring matched against timezone identifiers.",
} satisfies ParameterObject;

const offsetParameter = {
  in: "query",
  name: "offset",
  required: false,
  schema: { type: "integer", minimum: 0, default: 0 },
} satisfies ParameterObject;

const limitParameter = {
  in: "query",
  name: "limit",
  required: false,
  schema: { type: "integer", minimum: 1, maximum: 50, default: 50 },
} satisfies ParameterObject;

const includeParameter = {
  in: "query",
  name: "include",
  required: false,
  schema: { type: "string", minLength: 1, maxLength: 100 },
  description:
    "Valid IANA timezone to add to the catalog and place first when it matches search.",
} satisfies ParameterObject;

export const timezonesDocs = {
  tag: {
    name: "timezones",
    description: "IANA timezone reference data with search and offset pagination.",
  },
  paths: {
    "/timezones": {
      get: {
        tags: ["timezones"],
        operationId: "listTimezones",
        summary: "List timezones",
        parameters: [
          searchParameter,
          offsetParameter,
          limitParameter,
          includeParameter,
        ],
        responses: {
          "200": {
            description: "A bounded page of matching timezone identifiers.",
            content: json(timezoneListResponseSchema),
          },
          "400": {
            description: "Invalid search, pagination, or include value.",
            content: json(timezoneErrorResponseSchema),
          },
          "500": {
            description: "Unexpected error or unavailable runtime catalog.",
            content: json(unexpectedErrorResponseSchema),
          },
        },
      },
    },
  },
} satisfies DocsModule;
