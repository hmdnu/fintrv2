import { Hono } from "hono";
import { StatusCodes } from "http-status-codes";
import { createDatabase } from "../database/client";
import type { GoogleEndpoints } from "./constants/auth.constants";
import { APP_VERSION } from "./constants/app.constants";
import { apiResponse } from "./libs/response.lib";
import { AuthController } from "./modules/auth/auth.controller";
import { AuthModule } from "./modules/auth/auth.module";
import { AuthService } from "./modules/auth/auth.service";
import { BalancesController } from "./modules/balances/balances.controller";
import { BalancesModule } from "./modules/balances/balances.module";
import { BalancesService } from "./modules/balances/balances.service";
import { GoogleOAuthService } from "./modules/auth/services/google-oauth.service";
import { OAuthFlowService } from "./modules/auth/services/oauth-flow.service";
import { SessionService } from "./modules/auth/services/session.service";
import { UserService } from "./modules/auth/services/user.service";
import { CategoriesController } from "./modules/categories/categories.controller";
import { CategoriesModule } from "./modules/categories/categories.module";
import { CategoriesService } from "./modules/categories/categories.service";
import { IncomeSchedulesController } from "./modules/income-schedules/income-schedules.controller";
import { IncomeSchedulesModule } from "./modules/income-schedules/income-schedules.module";
import { IncomeSchedulesService } from "./modules/income-schedules/income-schedules.service";
import { IncomePostingService } from "./modules/income-schedules/services/income-posting.service";
import { CashflowController } from "./modules/cashflow/cashflow.controller";
import { CashflowModule } from "./modules/cashflow/cashflow.module";
import { CashflowService } from "./modules/cashflow/cashflow.service";
import { GmailController } from "./modules/gmail/gmail.controller";
import { GmailModule } from "./modules/gmail/gmail.module";
import { GmailService } from "./modules/gmail/engine/gmail.service";
import { EmailParserRegistry } from "./modules/gmail/engine/email-parser-registry";
import { EMAIL_PARSER_PLUGINS } from "./modules/gmail/parsers";
import type { EmailParserPlugin } from "./modules/gmail/engine/email-parser-plugin";
import type { ImapClient } from "./modules/gmail/engine/services/imap-client.service";
import { GmailFetchLockService } from "./modules/gmail/engine/services/gmail-fetch-lock.service";
import { TransactionsController } from "./modules/transactions/transactions.controller";
import { TransactionsModule } from "./modules/transactions/transactions.module";
import { TransactionsService } from "./modules/transactions/transactions.service";
import { ReportsController } from "./modules/reports/reports.controller";
import { ReportsModule } from "./modules/reports/reports.module";
import { ReportsService } from "./modules/reports/reports.service";
import { TimezonesController } from "./modules/timezones/timezones.controller";
import { TimezonesModule } from "./modules/timezones/timezones.module";
import { TimezonesService } from "./modules/timezones/timezones.service";
import type { AppEnv } from "./types/app-env.types";

export interface AppOptions {
  googleEndpoints?: GoogleEndpoints;
  imapClient: ImapClient;
  now?: () => number;
  parserPlugins?: readonly EmailParserPlugin[];
  timezoneCatalog?: readonly string[];
}

export function createIncomePostingService(
  options: AppOptions,
): IncomePostingService {
  return new IncomePostingService(
    createDatabase,
    options.now ?? Date.now,
  );
}

export function createGmailService(options: AppOptions): GmailService {
  const parsers = new EmailParserRegistry(
    options.parserPlugins ?? EMAIL_PARSER_PLUGINS,
  );
  return new GmailService(
    createDatabase,
    options.imapClient,
    new GmailFetchLockService(createDatabase),
    parsers,
  );
}

function createAuthModule(options: AppOptions): {
  authModule: AuthModule;
  authService: AuthService;
} {
  const googleOAuthService = new GoogleOAuthService(options.googleEndpoints);
  const oauthFlowService = new OAuthFlowService(createDatabase);
  const sessionService = new SessionService(
    createDatabase,
    options.now ?? Date.now,
  );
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

function createBalancesModule(): BalancesModule {
  const balancesService = new BalancesService(createDatabase);
  const balancesController = new BalancesController(balancesService);
  return new BalancesModule(balancesController);
}

function createCashflowModule(options: AppOptions): CashflowModule {
  const cashflowService = new CashflowService(
    createDatabase,
    options.now ?? Date.now,
  );
  const cashflowController = new CashflowController(cashflowService);
  return new CashflowModule(cashflowController);
}

function createCategoriesModule(): CategoriesModule {
  const categoriesService = new CategoriesService(createDatabase);
  const categoriesController = new CategoriesController(categoriesService);
  return new CategoriesModule(categoriesController);
}

function createIncomeSchedulesModule(options: AppOptions): IncomeSchedulesModule {
  const incomeSchedulesService = new IncomeSchedulesService(
    createDatabase,
    options.now ?? Date.now,
  );
  const incomeSchedulesController = new IncomeSchedulesController(
    incomeSchedulesService,
  );
  return new IncomeSchedulesModule(incomeSchedulesController);
}

function createTransactionsModule(): TransactionsModule {
  const transactionsService = new TransactionsService(createDatabase);
  const transactionsController = new TransactionsController(transactionsService);
  return new TransactionsModule(transactionsController);
}

function createReportsModule(options: AppOptions): ReportsModule {
  const reportsService = new ReportsService(
    createDatabase,
    options.now ?? Date.now,
  );
  const reportsController = new ReportsController(reportsService);
  return new ReportsModule(reportsController);
}

function createTimezonesModule(options: AppOptions): TimezonesModule {
  const timezonesService = new TimezonesService(options.timezoneCatalog);
  const timezonesController = new TimezonesController(timezonesService);
  return new TimezonesModule(timezonesController);
}

export class AppModule {
  readonly authService: AuthService;
  private readonly authModule: AuthModule;
  private readonly gmailModule: GmailModule;
  private readonly balancesModule: BalancesModule;
  private readonly cashflowModule: CashflowModule;
  private readonly categoriesModule: CategoriesModule;
  private readonly incomeSchedulesModule: IncomeSchedulesModule;
  private readonly transactionsModule: TransactionsModule;
  private readonly reportsModule: ReportsModule;
  private readonly timezonesModule: TimezonesModule;

  constructor(options: AppOptions) {
    const { authModule, authService } = createAuthModule(options);
    this.authModule = authModule;
    this.authService = authService;
    this.gmailModule = createGmailModule(options);
    this.balancesModule = createBalancesModule();
    this.cashflowModule = createCashflowModule(options);
    this.categoriesModule = createCategoriesModule();
    this.incomeSchedulesModule = createIncomeSchedulesModule(options);
    this.transactionsModule = createTransactionsModule();
    this.reportsModule = createReportsModule(options);
    this.timezonesModule = createTimezonesModule(options);
  }

  register(app: Hono<AppEnv>): void {
    this.authModule.register(app);
    this.gmailModule.register(app);
    this.balancesModule.register(app);
    this.cashflowModule.register(app);
    this.categoriesModule.register(app);
    this.incomeSchedulesModule.register(app);
    this.transactionsModule.register(app);
    this.reportsModule.register(app);
    this.timezonesModule.register(app);

    app.get("/", (c) =>
      apiResponse(c, StatusCodes.OK, "Service is healthy", {
        name: "kasv2-backend",
        status: "ok",
        version: APP_VERSION,
      }),
    );
  }
}
