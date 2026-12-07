import { accountsDocs } from "./accounts";
import { authDocs } from "./auth";
import { categoriesDocs } from "./categories";
import { sharedSchemas } from "./shared/schemas";
import { systemDocs } from "./system";
import { transactionsDocs } from "./transactions";

export const OPENAPI_DOCUMENT = {
  openapi: "3.1.0",
  info: {
    title: "fintrv2 API",
    version: "0.1.0",
    description:
      "HTTP API for fintrv2. JSON responses use the `{ code, message, data }` envelope; `code` is the HTTP reason phrase.\n\n**Authentication**\n\n1. Call `GET /auth/google` to get the Google authorization URL.\n2. Open `data.authorizationUrl` in the same browser.\n3. Copy `data.token` from the callback JSON response.\n4. In Scalar, open Authentication, choose HTTP Bearer (`Authorization: Bearer`), and paste the token.",
  },
  tags: [
    systemDocs.tag,
    authDocs.tag,
    transactionsDocs.tag,
    accountsDocs.tag,
    categoriesDocs.tag,
  ],
  paths: {
    ...systemDocs.paths,
    ...authDocs.paths,
    ...transactionsDocs.paths,
    ...accountsDocs.paths,
    ...categoriesDocs.paths,
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "opaque",
        description:
          "Opaque session token returned by the Google OAuth callback.",
      },
      sessionCookie: {
        type: "apiKey",
        in: "cookie",
        name: "fin_session",
        description:
          "Opaque session cookie created by the Google OAuth callback.",
      },
    },
    schemas: {
      ...sharedSchemas,
      ...systemDocs.schemas,
      ...authDocs.schemas,
      ...transactionsDocs.schemas,
      ...accountsDocs.schemas,
      ...categoriesDocs.schemas,
    },
  },
};
