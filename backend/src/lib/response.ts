import type { Context, Env } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { getReasonPhrase } from "http-status-codes";

export interface ApiResponse<T> {
  readonly code: string;
  readonly message: string;
  readonly data: T;
}

export function apiResponse<E extends Env, T>(
  c: Context<E>,
  status: Exclude<ContentfulStatusCode, -1>,
  message: string,
  data: T,
): Response {
  const body: ApiResponse<T> = {
    code: getReasonPhrase(status),
    message,
    data,
  };

  return c.json(body, status);
}
