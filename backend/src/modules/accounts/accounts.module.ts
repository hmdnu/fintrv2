import type { Context, Hono } from "hono";
import { StatusCodes } from "http-status-codes";
import type { ZodError } from "zod";

import type { AppConfig } from "../../config";
import { apiResponse } from "../../lib/response";
import type { AppEnv, FeatureModule } from "../../module";
import { createAccountSchema, updateAccountSchema } from "./accounts.dto";
import { AccountFlowError } from "./accounts.types";
import type { AccountErrorCode } from "./accounts.types";
import type { AccountsService } from "./accounts.service";

export class AccountsModule implements FeatureModule<AppEnv> {
  readonly name = "accounts";

  constructor(
    private readonly createService: (config: AppConfig) => AccountsService,
  ) {}

  register(app: Hono<AppEnv>): void {
    app.post("/accounts", (c) => this.create(c));
    app.get("/accounts", (c) => this.list(c));
    app.get("/accounts/:id", (c) => this.findOne(c));
    app.patch("/accounts/:id", (c) => this.update(c));
    app.delete("/accounts/:id", (c) => this.remove(c));
  }

  private async create(c: Context<AppEnv>): Promise<Response> {
    const parsed = createAccountSchema.safeParse(
      await c.req.json().catch(() => undefined),
    );
    if (!parsed.success) {
      return this.validationError(c, parsed.error);
    }

    try {
      const account = await this.createService(c.get("config")).create(
        c.get("userId"),
        parsed.data,
      );
      return apiResponse(c, StatusCodes.CREATED, "Account created", {
        account,
      });
    } catch (err) {
      return this.handleError(c, err);
    }
  }

  private async list(c: Context<AppEnv>): Promise<Response> {
    const accounts = await this.createService(c.get("config")).list(
      c.get("userId"),
    );

    return apiResponse(c, StatusCodes.OK, "Accounts", { accounts });
  }

  private async findOne(c: Context<AppEnv>): Promise<Response> {
    const account = await this.createService(c.get("config")).findOne(
      c.get("userId"),
      this.accountId(c),
    );

    if (!account) {
      return this.flowErrorResponse(c, "account_not_found");
    }

    return apiResponse(c, StatusCodes.OK, "Account", { account });
  }

  private async update(c: Context<AppEnv>): Promise<Response> {
    const parsed = updateAccountSchema.safeParse(
      await c.req.json().catch(() => undefined),
    );
    if (!parsed.success) {
      return this.validationError(c, parsed.error);
    }

    try {
      const account = await this.createService(c.get("config")).update(
        c.get("userId"),
        this.accountId(c),
        parsed.data,
      );
      return apiResponse(c, StatusCodes.OK, "Account updated", { account });
    } catch (err) {
      return this.handleError(c, err);
    }
  }

  private async remove(c: Context<AppEnv>): Promise<Response> {
    try {
      await this.createService(c.get("config")).remove(
        c.get("userId"),
        this.accountId(c),
      );
      return apiResponse(c, StatusCodes.OK, "Account deleted", null);
    } catch (err) {
      return this.handleError(c, err);
    }
  }

  private accountId(c: Context<AppEnv>): string {
    return c.req.param("id") ?? "";
  }

  private validationError(c: Context<AppEnv>, error: ZodError): Response {
    return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
      issues: error.issues.map((issue) => ({
        path: issue.path,
        code: issue.code,
        message: issue.message,
      })),
    });
  }

  private handleError(c: Context<AppEnv>, err: unknown): Response {
    if (err instanceof AccountFlowError) {
      return this.flowErrorResponse(c, err.code);
    }

    throw err;
  }

  private flowErrorResponse(
    c: Context<AppEnv>,
    code: AccountErrorCode,
  ): Response {
    switch (code) {
      case "account_not_found":
        return apiResponse(
          c,
          StatusCodes.NOT_FOUND,
          "Account not found",
          { reason: code },
        );
      case "account_name_taken":
        return apiResponse(
          c,
          StatusCodes.CONFLICT,
          "Account name already exists",
          { reason: code },
        );
    }
  }
}
