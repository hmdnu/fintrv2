import type { Context } from "hono";
import { StatusCodes } from "http-status-codes";
import type { AppEnv } from "../../types/app-env.types";
import { formatMoney } from "../../libs/money.lib";
import { apiResponse } from "../../libs/response.lib";
import { logRequestError } from "../../libs/request-log.lib";
import {
  createTransactionSchema,
  listTransactionsQuerySchema,
  transactionParamsSchema,
  updateTransactionSchema,
} from "./transactions.dto";
import {
  TransactionError,
  type Transaction,
  type TransactionsService,
} from "./transactions.service";

export class TransactionsController {
  constructor(private readonly service: TransactionsService) {}

  private presentTransaction(transaction: Transaction) {
    return {
      ...transaction,
      amountFormatted: formatMoney(transaction.amount, transaction.currency),
    };
  }

  private errorResponse(c: Context<AppEnv>, error: unknown): Response {
    if (!(error instanceof TransactionError)) {
      throw error;
    }
    logRequestError(c, error);
    if (error.code === "transaction_read_only") {
      return apiResponse(c, StatusCodes.CONFLICT, "Transaction is read-only", {
        reason: "transaction_read_only",
      });
    }
    if (error.code === "invalid_category") {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid category", {
        reason: "invalid_category",
      });
    }
    if (error.code === "category_kind_mismatch") {
      return apiResponse(
        c,
        StatusCodes.BAD_REQUEST,
        "Category kind does not match transaction kind",
        { reason: "category_kind_mismatch" },
      );
    }
    if (error.code === "invalid_transaction_kind") {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid transaction kind", {
        reason: "invalid_transaction_kind",
      });
    }
    return apiResponse(c, StatusCodes.NOT_FOUND, "Transaction not found", {
      reason: "transaction_not_found",
    });
  }

  async create(c: Context<AppEnv>): Promise<Response> {
    const body = await c.req.json().catch(() => undefined);
    const parsed = createTransactionSchema.safeParse(body);
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      const transaction = await this.service.create(
        c.env,
        c.get("user").id,
        parsed.data,
      );
      return apiResponse(c, StatusCodes.CREATED, "Transaction created", {
        transaction: this.presentTransaction(transaction),
      });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async list(c: Context<AppEnv>): Promise<Response> {
    const parsedQuery = listTransactionsQuerySchema.safeParse(c.req.query());
    if (!parsedQuery.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsedQuery.error.issues,
      });
    }

    try {
      const transactions = await this.service.list(
        c.env,
        c.get("user").id,
        c.get("user").timezone,
        parsedQuery.data,
      );
      return apiResponse(c, StatusCodes.OK, "Transactions", {
        transactions: transactions.map((transaction) =>
          this.presentTransaction(transaction),
        ),
        limit: parsedQuery.data.limit,
        offset: parsedQuery.data.offset,
      });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async findOne(c: Context<AppEnv>): Promise<Response> {
    const parsed = transactionParamsSchema.safeParse(c.req.param());
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      const transaction = await this.service.findOne(
        c.env,
        c.get("user").id,
        parsed.data.id,
      );
      if (!transaction) {
        return apiResponse(c, StatusCodes.NOT_FOUND, "Transaction not found", {
          reason: "transaction_not_found",
        });
      }
      return apiResponse(c, StatusCodes.OK, "Transaction", {
        transaction: this.presentTransaction(transaction),
      });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async update(c: Context<AppEnv>): Promise<Response> {
    const parsedParams = transactionParamsSchema.safeParse(c.req.param());
    if (!parsedParams.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsedParams.error.issues,
      });
    }

    const body = await c.req.json().catch(() => undefined);
    const parsedBody = updateTransactionSchema.safeParse(body);
    if (!parsedBody.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsedBody.error.issues,
      });
    }

    try {
      const transaction = await this.service.update(
        c.env,
        c.get("user").id,
        parsedParams.data.id,
        parsedBody.data,
      );
      return apiResponse(c, StatusCodes.OK, "Transaction updated", {
        transaction: this.presentTransaction(transaction),
      });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async remove(c: Context<AppEnv>): Promise<Response> {
    const parsed = transactionParamsSchema.safeParse(c.req.param());
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      await this.service.remove(c.env, c.get("user").id, parsed.data.id);
      return apiResponse(c, StatusCodes.OK, "Transaction deleted", null);
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }
}
