import { Scalar } from "@scalar/hono-api-reference";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { StatusCodes } from "http-status-codes";
import { OPENAPI_DOCUMENT } from "./docs";
import { createAuthMiddleware } from "./middlewares/auth.middleware";
import { createRequestLogMiddleware } from "./middlewares/request-log.middleware";
import {
  logRequestError,
  unexpectedErrorResponse,
} from "./libs/request-log.lib";
import { apiResponse } from "./libs/response.lib";
import type { AppEnv } from "./types/app-env.types";
import { AppModule, type AppOptions } from "./app.module";

export function createApp(options: AppOptions): Hono<AppEnv> {
  const appModule = new AppModule(options);
  const authMiddleware = createAuthMiddleware(appModule.authService);
  const logoutAuthMiddleware = createAuthMiddleware(appModule.authService, {
    renewSession: false,
  });
  const app = new Hono<AppEnv>();

  app.use(
    "*",
    cors({
      origin: (origin, c) => {
        const allowedOrigin = c.env.FRONTEND_ORIGIN || "http://localhost:5173";
        return origin === allowedOrigin ? origin : null;
      },
      allowHeaders: ["Accept", "Content-Type"],
      credentials: true,
    }),
  );
  app.use("*", createRequestLogMiddleware());
  app.onError((error, c) => {
    logRequestError(c, error);
    return unexpectedErrorResponse(c);
  });
  app.notFound((c) =>
    apiResponse(c, StatusCodes.NOT_FOUND, "Route not found", null),
  );

  app.use("/auth/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });
  app.use("/gmail/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });
  app.use("/auth/me", authMiddleware);
  app.use("/auth/logout", logoutAuthMiddleware);
  app.use("/categories/*", authMiddleware);
  app.use("/income-schedules/*", authMiddleware);
  app.use("/transactions/*", authMiddleware);
  app.use("/balances/*", authMiddleware);
  app.use("/cashflow", authMiddleware);
  app.use("/reports/*", authMiddleware);
  app.use("/gmail/accounts", authMiddleware);
  app.use("/gmail/accounts/*", authMiddleware);
  appModule.register(app);

  app.route(
    "/docs",
    Scalar.serve<AppEnv>({
      document: OPENAPI_DOCUMENT,
      pageTitle: "FINTR V2 API",
    }),
  );

  return app;
}
