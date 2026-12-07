import { Hono } from "hono";
import { StatusCodes } from "http-status-codes";
import { Scalar } from "@scalar/hono-api-reference";
import { ConfigError, type AppConfig } from "./config";
import { createDatabase } from "./database/client";
import { OPENAPI_DOCUMENT } from "./docs";
import { apiResponse } from "./lib/response";
import { createAuthMiddleware } from "./middleware/auth.middleware";
import { configMiddleware } from "./middleware/config.middleware";
import { corsMiddleware } from "./middleware/cors.middleware";
import { docsCorsMiddleware } from "./middleware/docs-cors.middleware";
import type { AppEnv } from "./module";
import {
  AuthModule,
  AuthService,
  GoogleOAuthService,
  SessionService,
  UserService,
} from "./modules/auth";
import type { GoogleOAuthClient } from "./modules/auth";
import { AccountsModule, AccountsService } from "./modules/accounts";
import { CategoriesModule, CategoriesService } from "./modules/categories";
import {
  TransactionsModule,
  TransactionsService,
} from "./modules/transactions";

export interface AppOptions {
  readonly google?: GoogleOAuthClient;
}

export function createApp(options: AppOptions = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use("*", docsCorsMiddleware);

  app.use("*", configMiddleware);

  app.use("*", corsMiddleware);

  app.onError((err, c) => {
    if (err instanceof ConfigError) {
      return apiResponse(
        c,
        StatusCodes.INTERNAL_SERVER_ERROR,
        "Server misconfigured",
        null,
      );
    }

    console.error(err.name);
    return apiResponse(
      c,
      StatusCodes.INTERNAL_SERVER_ERROR,
      "Internal server error",
      null,
    );
  });

  app.notFound((c) =>
    apiResponse(c, StatusCodes.NOT_FOUND, "Route not found", null),
  );

  app.get("/", (c) =>
    apiResponse(c, StatusCodes.OK, "Service is healthy", {
      name: "fintrv2-backend",
      status: "ok",
    }),
  );

  app.route(
    "/docs",
    Scalar.serve<AppEnv>({
      document: OPENAPI_DOCUMENT,
      pageTitle: "fintrv2 API",
    }),
  );

  const createAuthService = (config: AppConfig): AuthService =>
    new AuthService(
      options.google ?? new GoogleOAuthService(config.google),
      new UserService(createDatabase(config.db)),
      new SessionService(createDatabase(config.db)),
    );

  const requireAuthentication = createAuthMiddleware(createAuthService);

  app.use("/transactions", requireAuthentication);
  app.use("/transactions/*", requireAuthentication);
  app.use("/accounts", requireAuthentication);
  app.use("/accounts/*", requireAuthentication);
  app.use("/categories", requireAuthentication);
  app.use("/categories/*", requireAuthentication);

  new AuthModule(createAuthService).register(app);
  new TransactionsModule((config) => {
    const db = createDatabase(config.db);
    return new TransactionsService(db, new AccountsService(db));
  }).register(app);
  new AccountsModule(
    (config) => new AccountsService(createDatabase(config.db)),
  ).register(app);
  new CategoriesModule((config) => {
    const db = createDatabase(config.db);
    return new CategoriesService(
      db,
      new TransactionsService(db, new AccountsService(db)),
    );
  }).register(app);

  return app;
}
