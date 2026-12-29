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
        summary: "Get scaffold status or the frontend shell",
        responses: {
          "200": {
            description:
              "JSON requests receive the service health envelope. Browser HTML navigations receive the frontend index.html.",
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
              "text/html": {
                schema: {
                  type: "string",
                  description: "Frontend SPA index.html for browser navigation.",
                },
              },
            },
          },
        },
      },
    },
  },
} satisfies DocsModule;
