export const sharedSchemas = {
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
};
