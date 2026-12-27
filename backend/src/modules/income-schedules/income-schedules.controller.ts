import type { Context } from "hono";
import { StatusCodes } from "http-status-codes";
import type { AppEnv } from "../../types/app-env.types";
import { formatMoney } from "../../libs/money.lib";
import { apiResponse } from "../../libs/response.lib";
import { logRequestError } from "../../libs/request-log.lib";
import {
  createIncomeScheduleSchema,
  incomeScheduleParamsSchema,
  updateIncomeScheduleSchema,
} from "./income-schedules.dto";
import {
  IncomeScheduleError,
  type IncomeSchedule,
  type IncomeSchedulesService,
} from "./income-schedules.service";

export class IncomeSchedulesController {
  constructor(private readonly service: IncomeSchedulesService) {}

  private presentSchedule(schedule: IncomeSchedule) {
    return {
      ...schedule,
      amountFormatted: formatMoney(schedule.amount, schedule.currency),
    };
  }

  private async readBody(c: Context<AppEnv>): Promise<unknown> {
    const raw: unknown = await c.req.json().catch(() => undefined);
    return typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? raw
      : {};
  }

  private errorResponse(c: Context<AppEnv>, error: unknown): Response {
    if (!(error instanceof IncomeScheduleError)) {
      throw error;
    }
    logRequestError(c, error);
    if (error.code === "invalid_category") {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid category", {
        reason: "invalid_category",
      });
    }
    if (error.code === "category_kind_mismatch") {
      return apiResponse(
        c,
        StatusCodes.BAD_REQUEST,
        "Category must be an income category",
        { reason: "category_kind_mismatch" },
      );
    }
    return apiResponse(
      c,
      StatusCodes.NOT_FOUND,
      "Income schedule not found",
      { reason: "income_schedule_not_found" },
    );
  }

  async create(c: Context<AppEnv>): Promise<Response> {
    const parsed = createIncomeScheduleSchema.safeParse(
      await this.readBody(c),
    );
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      const schedule = await this.service.create(
        c.env,
        c.get("user").id,
        parsed.data,
      );
      return apiResponse(
        c,
        StatusCodes.CREATED,
        "Income schedule created",
        { schedule: this.presentSchedule(schedule) },
      );
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async list(c: Context<AppEnv>): Promise<Response> {
    try {
      const schedules = await this.service.list(
        c.env,
        c.get("user").id,
      );
      return apiResponse(c, StatusCodes.OK, "Income schedules", {
        schedules: schedules.map((schedule) =>
          this.presentSchedule(schedule),
        ),
      });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async findOne(c: Context<AppEnv>): Promise<Response> {
    const parsed = incomeScheduleParamsSchema.safeParse(c.req.param());
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      const schedule = await this.service.findOne(
        c.env,
        c.get("user").id,
        parsed.data.id,
      );
      if (!schedule) {
        return apiResponse(
          c,
          StatusCodes.NOT_FOUND,
          "Income schedule not found",
          { reason: "income_schedule_not_found" },
        );
      }
      return apiResponse(c, StatusCodes.OK, "Income schedule", {
        schedule: this.presentSchedule(schedule),
      });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async update(c: Context<AppEnv>): Promise<Response> {
    const parsedParams = incomeScheduleParamsSchema.safeParse(
      c.req.param(),
    );
    if (!parsedParams.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsedParams.error.issues,
      });
    }

    const parsedBody = updateIncomeScheduleSchema.safeParse(
      await this.readBody(c),
    );
    if (!parsedBody.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsedBody.error.issues,
      });
    }

    try {
      const schedule = await this.service.update(
        c.env,
        c.get("user").id,
        parsedParams.data.id,
        parsedBody.data,
      );
      return apiResponse(
        c,
        StatusCodes.OK,
        "Income schedule updated",
        { schedule: this.presentSchedule(schedule) },
      );
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async remove(c: Context<AppEnv>): Promise<Response> {
    const parsed = incomeScheduleParamsSchema.safeParse(c.req.param());
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      await this.service.remove(
        c.env,
        c.get("user").id,
        parsed.data.id,
      );
      return apiResponse(
        c,
        StatusCodes.OK,
        "Income schedule deleted",
        null,
      );
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }
}
