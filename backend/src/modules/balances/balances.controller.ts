import type { Context } from "hono";
import { StatusCodes } from "http-status-codes";
import type { AppEnv } from "../../types/app-env.types";
import { formatMoney } from "../../libs/money.lib";
import { apiResponse } from "../../libs/response.lib";
import { logRequestError } from "../../libs/request-log.lib";
import { setStarterBalanceSchema } from "./balances.dto";
import {
  BalanceError,
  type BalancesService,
} from "./balances.service";

export class BalancesController {
  constructor(private readonly service: BalancesService) {}

  private errorResponse(c: Context<AppEnv>, error: unknown): Response {
    if (!(error instanceof BalanceError)) {
      throw error;
    }
    logRequestError(c, error);
    return apiResponse(
      c,
      StatusCodes.CONFLICT,
      "Balance is outside the supported integer range",
      { reason: error.code },
    );
  }

  async list(c: Context<AppEnv>): Promise<Response> {
    try {
      const balances = await this.service.list(
        c.env,
        c.get("user").id,
      );
      return apiResponse(c, StatusCodes.OK, "Balances", {
        balances: balances.map((balance) => ({
          ...balance,
          starterBalanceFormatted: formatMoney(
            balance.starterBalance,
            balance.currency,
          ),
          currentBalanceFormatted: formatMoney(
            balance.currentBalance,
            balance.currency,
          ),
        })),
      });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async setStarter(c: Context<AppEnv>): Promise<Response> {
    const body = await c.req.json().catch(() => undefined);
    const parsedBody = setStarterBalanceSchema.safeParse(body);
    if (!parsedBody.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsedBody.error.issues,
      });
    }

    const balance = await this.service.setStarter(
      c.env,
      c.get("user").id,
      parsedBody.data,
    );
    return apiResponse(c, StatusCodes.OK, "Starter balance updated", {
      balance: {
        ...balance,
        starterBalanceFormatted: formatMoney(
          balance.starterBalance,
          balance.currency,
        ),
      },
    });
  }
}
