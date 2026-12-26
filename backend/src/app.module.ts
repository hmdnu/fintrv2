import { Hono } from "hono";
import { StatusCodes } from "http-status-codes";
import { createDatabase } from "../database/client";
import type { GoogleEndpoints } from "./constants/auth.constants";
import { apiResponse } from "./libs/response.lib";
import { AuthController } from "./modules/auth/auth.controller";
import { AuthModule } from "./modules/auth/auth.module";
import { AuthService } from "./modules/auth/auth.service";
import { GoogleOAuthService } from "./modules/auth/services/google-oauth.service";
import { OAuthFlowService } from "./modules/auth/services/oauth-flow.service";
import { SessionService } from "./modules/auth/services/session.service";
import { UserService } from "./modules/auth/services/user.service";
import { CategoriesController } from "./modules/categories/categories.controller";
import { CategoriesModule } from "./modules/categories/categories.module";
import { CategoriesService } from "./modules/categories/categories.service";
import { GmailController } from "./modules/gmail/gmail.controller";
import { GmailModule } from "./modules/gmail/gmail.module";
import { GmailService } from "./modules/gmail/gmail.service";
import type { ImapClient } from "./modules/gmail/services/imap-client.service";
import { GmailFetchLockService } from "./modules/gmail/services/gmail-fetch-lock.service";
import { TransactionsController } from "./modules/transactions/transactions.controller";
import { TransactionsModule } from "./modules/transactions/transactions.module";
import { TransactionsService } from "./modules/transactions/transactions.service";
import type { AppEnv } from "./types/app-env.types";

export interface AppOptions {
  googleEndpoints?: GoogleEndpoints;
  imapClient: ImapClient;
}

export function createGmailService(options: AppOptions): GmailService {
  return new GmailService(
    createDatabase,
    options.imapClient,
    new GmailFetchLockService(createDatabase),
  );
}

function createAuthModule(options: AppOptions): {
  authModule: AuthModule;
  authService: AuthService;
} {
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
  return { authModule, authService };
}

function createGmailModule(options: AppOptions): GmailModule {
  const gmailService = createGmailService(options);
  const gmailController = new GmailController(gmailService);
  return new GmailModule(gmailController);
}

function createCategoriesModule(): CategoriesModule {
  const categoriesService = new CategoriesService(createDatabase);
  const categoriesController = new CategoriesController(categoriesService);
  return new CategoriesModule(categoriesController);
}

function createTransactionsModule(): TransactionsModule {
  const transactionsService = new TransactionsService(createDatabase);
  const transactionsController = new TransactionsController(transactionsService);
  return new TransactionsModule(transactionsController);
}

export class AppModule {
  readonly authService: AuthService;
  private readonly authModule: AuthModule;
  private readonly gmailModule: GmailModule;
  private readonly categoriesModule: CategoriesModule;
  private readonly transactionsModule: TransactionsModule;

  constructor(options: AppOptions) {
    const { authModule, authService } = createAuthModule(options);
    this.authModule = authModule;
    this.authService = authService;
    this.gmailModule = createGmailModule(options);
    this.categoriesModule = createCategoriesModule();
    this.transactionsModule = createTransactionsModule();
  }

  register(app: Hono<AppEnv>): void {
    this.authModule.register(app);
    this.gmailModule.register(app);
    this.categoriesModule.register(app);
    this.transactionsModule.register(app);

    app.get("/", (c) =>
      apiResponse(c, StatusCodes.OK, "Service is healthy", {
        name: "fintrv2-backend",
        status: "ok",
      }),
    );
  }
}
