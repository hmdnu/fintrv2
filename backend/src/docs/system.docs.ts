import type { DocsModule } from "./docs.types";
import { responseEnvelopeSchema } from "./response.docs";

export const systemDocs = {
  tag: {
    name: "system",
    description: "Scaffold status endpoints.",
  },
  paths: {
    "/": {
      get: {
        tags: ["system"],
        operationId: "getSystemStatus",
        summary: "Get scaffold status",
        responses: {
          "200": {
            description: "Scaffold is running.",
            content: {
              "application/json": {
                schema: responseEnvelopeSchema({
                  type: "object",
                  required: ["name", "status"],
                  properties: {
                    name: { type: "string", example: "fintrv2-backend" },
                    status: { type: "string", example: "ok" },
                  },
                }),
              },
            },
          },
        },
      },
    },
  },
} satisfies DocsModule;
