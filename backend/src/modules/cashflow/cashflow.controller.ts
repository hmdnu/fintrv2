import type { Context } from "hono";
import { StatusCodes } from "http-status-codes";
import { formatMoney } from "../../libs/money.lib";
import { apiResponse } from "../../libs/response.lib";
import { logRequestError } from "../../libs/request-log.lib";
import type { AppEnv } from "../../types/app-env.types";
import { cashflowSummaryQuerySchema } from "./cashflow.dto";
import {
  CashflowError,
  type CashflowService,
} from "./cashflow.service";

export class CashflowController {
  constructor(private readonly service: CashflowService) {}

  async getSummary(c: Context<AppEnv>): Promise<Response> {
    const parsedQuery = cashflowSummaryQuerySchema.safeParse(c.req.query());
    if (!parsedQuery.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsedQuery.error.issues,
      });
    }

    try {
      const summary = await this.service.getSummary(
        c.env,
        c.get("user").id,
        c.get("user").timezone,
        parsedQuery.data.period,
        parsedQuery.data.currency,
      );
      return apiResponse(c, StatusCodes.OK, "Cashflow summary", {
        summary: {
          ...summary,
          incomeFormatted: formatMoney(summary.income, summary.currency),
          spendingFormatted: formatMoney(summary.spending, summary.currency),
        },
      });
    } catch (error) {
      if (!(error instanceof CashflowError)) {
        throw error;
      }
      logRequestError(c, error);
      return apiResponse(
        c,
        StatusCodes.CONFLICT,
        "Cashflow total is outside the supported integer range",
        { reason: error.code },
      );
    }
  }
}
