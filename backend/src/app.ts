import { Scalar } from "@scalar/hono-api-reference";
import { Hono } from "hono";
import { StatusCodes } from "http-status-codes";
import { OPENAPI_DOCUMENT } from "./docs";
import { createAuthMiddleware } from "./middlewares/auth.middleware";
import { apiResponse } from "./libs/response.lib";
import type { AppEnv } from "./types/app-env.types";
import { AppModule, type AppOptions } from "./app.module";

export function createApp(options: AppOptions): Hono<AppEnv> {
  const appModule = new AppModule(options);
  const authMiddleware = createAuthMiddleware(appModule.authService);
  const app = new Hono<AppEnv>();

  app.onError((_error, c) =>
    apiResponse(
      c,
      StatusCodes.INTERNAL_SERVER_ERROR,
      "Internal Server Error",
      null,
    ),
  );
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
  app.use("/auth/logout", authMiddleware);
  app.use("/categories/*", authMiddleware);
  app.use("/transactions/*", authMiddleware);
  app.use("/balances/*", authMiddleware);
  app.use("/cashflow", authMiddleware);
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
