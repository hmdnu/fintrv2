import type { Context } from "hono";
import { StatusCodes } from "http-status-codes";
import { apiResponse } from "../../libs/response.lib";
import type { AppEnv } from "../../types/app-env.types";
import { listTimezonesQuerySchema } from "./timezones.dto";
import type { TimezonesService } from "./timezones.service";

export class TimezonesController {
  constructor(private readonly service: TimezonesService) {}

  list(c: Context<AppEnv>): Response {
    const parsedQuery = listTimezonesQuerySchema.safeParse(c.req.query());
    if (!parsedQuery.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsedQuery.error.issues,
      });
    }

    const result = this.service.list(parsedQuery.data);
    return apiResponse(c, StatusCodes.OK, "Timezones", result);
  }
}
