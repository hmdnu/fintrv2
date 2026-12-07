import type { Context, Hono } from "hono";
import { StatusCodes } from "http-status-codes";
import type { ZodError } from "zod";

import type { AppConfig } from "../../config";
import { apiResponse } from "../../lib/response";
import type { AppEnv, FeatureModule } from "../../module";
import {
  createTransactionSchema,
  listTransactionsQuerySchema,
  updateTransactionSchema,
} from "./transactions.dto";
import { TransactionFlowError } from "./transactions.types";
import type { TransactionErrorCode } from "./transactions.types";
import type { TransactionsService } from "./transactions.service";

export class TransactionsModule implements FeatureModule<AppEnv> {
  readonly name = "transactions";

  constructor(
    private readonly createService: (config: AppConfig) => TransactionsService,
  ) {}

  register(app: Hono<AppEnv>): void {
    app.post("/transactions", (c) => this.create(c));
    app.get("/transactions", (c) => this.list(c));
    app.get("/transactions/:id", (c) => this.findOne(c));
    app.patch("/transactions/:id", (c) => this.update(c));
    app.delete("/transactions/:id", (c) => this.remove(c));
  }

  private async create(c: Context<AppEnv>): Promise<Response> {
    const parsed = createTransactionSchema.safeParse(
      await c.req.json().catch(() => undefined),
    );
    if (!parsed.success) {
      return this.validationError(c, parsed.error);
    }

    try {
      const transaction = await this.createService(c.get("config")).create(
        c.get("userId"),
        parsed.data,
      );
      return apiResponse(
        c,
        StatusCodes.CREATED,
        "Transaction created",
        { transaction },
      );
    } catch (err) {
      return this.handleError(c, err);
    }
  }

  private async list(c: Context<AppEnv>): Promise<Response> {
    const parsed = listTransactionsQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return this.validationError(c, parsed.error);
    }

    const transactions = await this.createService(c.get("config")).list(
      c.get("userId"),
      parsed.data,
    );

    return apiResponse(c, StatusCodes.OK, "Transactions", {
      transactions,
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    });
  }

  private async findOne(c: Context<AppEnv>): Promise<Response> {
    const transaction = await this.createService(c.get("config")).findOne(
      c.get("userId"),
      this.transactionId(c),
    );

    if (!transaction) {
      return this.flowErrorResponse(c, "transaction_not_found");
    }

    return apiResponse(c, StatusCodes.OK, "Transaction", { transaction });
  }

  private async update(c: Context<AppEnv>): Promise<Response> {
    const parsed = updateTransactionSchema.safeParse(
      await c.req.json().catch(() => undefined),
    );
    if (!parsed.success) {
      return this.validationError(c, parsed.error);
    }

    try {
      const transaction = await this.createService(c.get("config")).update(
        c.get("userId"),
        this.transactionId(c),
        parsed.data,
      );
      return apiResponse(
        c,
        StatusCodes.OK,
        "Transaction updated",
        { transaction },
      );
    } catch (err) {
      return this.handleError(c, err);
    }
  }

  private async remove(c: Context<AppEnv>): Promise<Response> {
    try {
      await this.createService(c.get("config")).remove(
        c.get("userId"),
        this.transactionId(c),
      );
      return apiResponse(c, StatusCodes.OK, "Transaction deleted", null);
    } catch (err) {
      return this.handleError(c, err);
    }
  }

  private transactionId(c: Context<AppEnv>): string {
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
    if (err instanceof TransactionFlowError) {
      return this.flowErrorResponse(c, err.code);
    }

    throw err;
  }

  private flowErrorResponse(
    c: Context<AppEnv>,
    code: TransactionErrorCode,
  ): Response {
    switch (code) {
      case "invalid_account":
        return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid account", {
          reason: code,
        });
      case "invalid_category":
        return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid category", {
          reason: code,
        });
      case "category_kind_mismatch":
        return apiResponse(
          c,
          StatusCodes.BAD_REQUEST,
          "Category kind does not match transaction kind",
          { reason: code },
        );
      case "transaction_not_found":
        return apiResponse(
          c,
          StatusCodes.NOT_FOUND,
          "Transaction not found",
          { reason: code },
        );
    }
  }
}
