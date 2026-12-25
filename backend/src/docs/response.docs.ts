import type { SchemaObject } from "@scalar/types/openapi/3.1";

export const responseEnvelopeSchema = (
  data: SchemaObject,
): SchemaObject => ({
  type: "object",
  required: ["code", "message", "data"],
  properties: {
    code: { type: "integer" },
    message: { type: "string" },
    data,
  },
});

export const errorDataSchema = {
  type: ["object", "null"],
  description: "Detailed error information or null when no details are available.",
} satisfies SchemaObject;
