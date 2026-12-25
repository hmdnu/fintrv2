import type { Context, Env } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

export interface ApiResponse<T> {
  readonly code: number;
  readonly message: string;
  readonly data: T;
}

export function apiResponse<E extends Env, T>(
  c: Context<E>,
  status: ContentfulStatusCode,
  message: string,
  data: T,
): Response {
  const body: ApiResponse<T> = { code: status, message, data };
  return c.json(body, status);
}
