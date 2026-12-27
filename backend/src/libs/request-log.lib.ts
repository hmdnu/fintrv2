import type { Context } from "hono";
import { StatusCodes } from "http-status-codes";
import type { AppEnv } from "../types/app-env.types";
import { apiResponse } from "./response.lib";

const UNEXPECTED_ERROR_MESSAGE = "Something went wrong while processing this request";

export function unexpectedErrorResponse(c: Context<AppEnv>): Response {
  return apiResponse(
    c,
    StatusCodes.INTERNAL_SERVER_ERROR,
    UNEXPECTED_ERROR_MESSAGE,
    { requestId: c.get("requestId") },
  );
}

export function logRequestError(c: Context<AppEnv>, error: unknown): void {
  const detail = {
    name: error instanceof Error ? error.name : "NonError",
  };
  console.error(
    JSON.stringify({
      type: "error",
      requestId: c.get("requestId"),
      method: c.req.method,
      path: c.req.path,
      error: detail,
    }),
  );
}

export async function logRequestSummary(c: Context<AppEnv>): Promise<void> {
  const status = c.res.status;
  const entry: Record<string, unknown> = {
    type: "request",
    requestId: c.get("requestId"),
    method: c.req.method,
    path: c.req.path,
    status,
  };
  const line = JSON.stringify(entry);
  if (status >= 400) {
    console.error(line);
  } else {
    console.log(line);
  }
}
