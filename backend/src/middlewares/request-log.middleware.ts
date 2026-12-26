import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../types/app-env.types";
import {
  logRequestError,
  logRequestSummary,
  unexpectedErrorResponse,
} from "../libs/request-log.lib";

export function createRequestLogMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set("requestId", crypto.randomUUID());
    try {
      await next();
    } catch (error) {
      logRequestError(c, error);
      c.res = unexpectedErrorResponse(c);
    }
    await logRequestSummary(c);
    return c.res;
  };
}
