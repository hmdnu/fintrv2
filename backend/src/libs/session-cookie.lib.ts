import { setCookie } from "hono/cookie";
import type { Context } from "hono";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
} from "../constants/auth.constants";
import type { AppEnv } from "../types/app-env.types";

export function setSessionCookie(
  c: Context<AppEnv>,
  value: string,
  maxAge: number = SESSION_TTL_SECONDS,
): void {
  setCookie(c, SESSION_COOKIE_NAME, value, {
    httpOnly: true,
    sameSite: "Lax",
    secure: new URL(c.req.url).protocol === "https:",
    path: "/",
    maxAge,
  });
}
