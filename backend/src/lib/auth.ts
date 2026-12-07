import type { Context, Env } from "hono";
import { getCookie } from "hono/cookie";

import { AUTH_SESSION_COOKIE } from "../constants/auth.constants";

export function readBearerToken(header: string | undefined): string | undefined {
  if (!header) {
    return undefined;
  }

  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1];
}

export function readSessionToken<E extends Env>(
  c: Context<E>,
): string | undefined {
  return (
    readBearerToken(c.req.header("Authorization")) ??
    getCookie(c, AUTH_SESSION_COOKIE)
  );
}
