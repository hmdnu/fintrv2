export const systemDocs = {
  tag: {
    name: "system",
    description: "Service health and metadata.",
  },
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
  },
  schemas: {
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
  },
};
