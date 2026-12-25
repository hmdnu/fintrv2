import { Scalar } from "@scalar/hono-api-reference";
import { Hono } from "hono";
import { StatusCodes } from "http-status-codes";
import { createDatabase } from "../database/client";
import { OPENAPI_DOCUMENT } from "./docs";
import { AuthController } from "./modules/auth/auth.controller";
import { AuthModule } from "./modules/auth/auth.module";
import { AuthService } from "./modules/auth/auth.service";
import { GoogleOAuthService } from "./modules/auth/services/google-oauth.service";
import { CategoriesController } from "./modules/categories/categories.controller";
import { CategoriesModule } from "./modules/categories/categories.module";
import { CategoriesService } from "./modules/categories/categories.service";
import { TransactionsController } from "./modules/transactions/transactions.controller";
import { TransactionsModule } from "./modules/transactions/transactions.module";
import { TransactionsService } from "./modules/transactions/transactions.service";
import type { GoogleEndpoints } from "./constants/auth.constants";
import type { GmailEndpoints } from "./constants/gmail.constants";
import { GmailController } from "./modules/gmail/gmail.controller";
import { GmailModule } from "./modules/gmail/gmail.module";
import { GmailService } from "./modules/gmail/gmail.service";
import { GmailOAuthFlowService } from "./modules/gmail/services/gmail-oauth-flow.service";
import { GmailOAuthService } from "./modules/gmail/services/gmail-oauth.service";
import { OAuthFlowService } from "./modules/auth/services/oauth-flow.service";
import { SessionService } from "./modules/auth/services/session.service";
import { UserService } from "./modules/auth/services/user.service";
import { createAuthMiddleware } from "./middlewares/auth.middleware";
import type { AppEnv } from "./libs/app-env";
import { apiResponse } from "./libs/response.lib";

export interface AppOptions {
  googleEndpoints?: GoogleEndpoints;
  gmailEndpoints?: GmailEndpoints;
}

export function createApp(options: AppOptions = {}): Hono<AppEnv> {
  const googleOAuthService = new GoogleOAuthService(options.googleEndpoints);
  const oauthFlowService = new OAuthFlowService(createDatabase);
  const sessionService = new SessionService(createDatabase);
  const userService = new UserService(createDatabase);
  const authService = new AuthService(
    googleOAuthService,
    oauthFlowService,
    sessionService,
    userService,
  );
  const authController = new AuthController(authService);
  const authModule = new AuthModule(authController);
  const gmailOAuthService = new GmailOAuthService(options.gmailEndpoints);
  const gmailOAuthFlowService = new GmailOAuthFlowService(createDatabase);
  const gmailService = new GmailService(
    createDatabase,
    gmailOAuthFlowService,
    gmailOAuthService,
  );
  const gmailController = new GmailController(gmailService);
  const gmailModule = new GmailModule(gmailController);
  const categoriesService = new CategoriesService(createDatabase);
  const categoriesController = new CategoriesController(categoriesService);
  const categoriesModule = new CategoriesModule(categoriesController);
  const transactionsService = new TransactionsService(createDatabase);
  const transactionsController = new TransactionsController(transactionsService);
  const transactionsModule = new TransactionsModule(transactionsController);
  const authMiddleware = createAuthMiddleware(authService);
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
  app.use("/gmail/accounts/*", authMiddleware);
  authModule.register(app);
  gmailModule.register(app);
  categoriesModule.register(app);
  transactionsModule.register(app);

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
      pageTitle: "FINTR V2 API",
    }),
  );

  return app;
}
