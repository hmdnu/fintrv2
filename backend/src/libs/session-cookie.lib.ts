import { setCookie } from "hono/cookie";
import type { Context } from "hono";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  STAY_LOGGED_IN_TTL_SECONDS,
} from "../constants/auth.constants";
import type { AppEnv } from "../types/app-env.types";

export function setSessionCookie(
  c: Context<AppEnv>,
  value: string,
  options: { stayLoggedIn?: boolean; maxAge?: number },
): void {
  const maxAge =
    options.maxAge ??
    (options.stayLoggedIn === true
      ? STAY_LOGGED_IN_TTL_SECONDS
      : SESSION_TTL_SECONDS);
  setCookie(c, SESSION_COOKIE_NAME, value, {
    httpOnly: true,
    sameSite: "Lax",
    secure: new URL(c.req.url).protocol === "https:",
    path: "/",
    maxAge,
  });
}
