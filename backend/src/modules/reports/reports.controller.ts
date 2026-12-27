import type { Context } from "hono";
import { StatusCodes } from "http-status-codes";
import type { AppEnv } from "../../types/app-env.types";
import { formatMoney } from "../../libs/money.lib";
import { apiResponse } from "../../libs/response.lib";
import { logRequestError } from "../../libs/request-log.lib";
import { reportsQuerySchema } from "./reports.dto";
import {
  ReportError,
  type ReportKind,
  type ReportResult,
  type ReportsService,
} from "./reports.service";

export class ReportsController {
  constructor(private readonly service: ReportsService) {}

  private presentReport(report: ReportResult) {
    return {
      ...report,
      totalFormatted: formatMoney(report.total, report.currency),
      points: report.points.map((point) => ({
        ...point,
        amountFormatted: formatMoney(point.amount, report.currency),
      })),
    };
  }

  private errorResponse(c: Context<AppEnv>, error: unknown): Response {
    if (!(error instanceof ReportError)) {
      throw error;
    }
    logRequestError(c, error);
    return apiResponse(
      c,
      StatusCodes.CONFLICT,
      "Report total is outside the supported integer range",
      { reason: error.code },
    );
  }

  private async getReport(
    c: Context<AppEnv>,
    kind: ReportKind,
    message: string,
  ): Promise<Response> {
    const parsedQuery = reportsQuerySchema.safeParse(c.req.query());
    if (!parsedQuery.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsedQuery.error.issues,
      });
    }

    try {
      const report = await this.service.getReport(
        c.env,
        c.get("user").id,
        c.get("user").timezone,
        kind,
        parsedQuery.data,
      );
      return apiResponse(c, StatusCodes.OK, message, {
        report: this.presentReport(report),
      });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  getSpending(c: Context<AppEnv>): Promise<Response> {
    return this.getReport(c, "expense", "Spending report");
  }

  getIncome(c: Context<AppEnv>): Promise<Response> {
    return this.getReport(c, "income", "Income report");
  }
}
