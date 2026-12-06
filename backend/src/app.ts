import { Hono } from "hono";
import { StatusCodes } from "http-status-codes";
import { Scalar } from "@scalar/hono-api-reference";
import { ConfigError, loadConfig } from "./config";
import { createDatabase } from "./database/client";
import { OPENAPI_DOCUMENT } from "./constants/openapi.constants";
import { apiResponse } from "./lib/response";
import type { AppEnv } from "./module";
import {
  AuthModule,
  AuthService,
  GoogleOAuthService,
  SessionService,
  UserService,
} from "./modules/auth";
import type { GoogleOAuthClient } from "./modules/auth";

export interface AppOptions {
  readonly google?: GoogleOAuthClient;
}

export function createApp(options: AppOptions = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use("*", async (c, next) => {
    const path = c.req.path;
    if (path === "/docs" || path.startsWith("/docs/")) {
      // Scalar's web client imports the public document from another origin.
      c.header("Access-Control-Allow-Origin", "*");
    }
    await next();
  });

  app.use("*", async (c, next) => {
    const config = loadConfig(c.env);
    c.set("config", config);

    if (
      c.req.path === "/auth/google" ||
      c.req.path === "/auth/google/callback"
    ) {
      console.log("[auth-env]", {
        GOOGLE_CLIENT_ID: config.google.clientId,
        GOOGLE_CLIENT_SECRET: Boolean(config.google.clientSecret),
        WEB_APP_URL: config.webAppUrl,
        DB: Boolean(config.db),
      });
    }

    await next();
  });

  app.use("*", async (c, next) => {
    const origin = c.req.header("Origin");
    const allowedOrigin = c.get("config").webAppUrl;
    c.header("Vary", "Origin");

    if (origin === allowedOrigin) {
      c.header("Access-Control-Allow-Origin", allowedOrigin);
      c.header("Access-Control-Allow-Credentials", "true");
    }

    if (c.req.method === "OPTIONS") {
      c.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      c.header("Access-Control-Allow-Headers", "Content-Type");
      c.header("Access-Control-Max-Age", "600");
      return c.body(null, StatusCodes.NO_CONTENT);
    }

    await next();
  });

  app.onError((err, c) => {
    if (err instanceof ConfigError) {
      return apiResponse(
        c,
        StatusCodes.INTERNAL_SERVER_ERROR,
        "Server misconfigured",
        null,
      );
    }

    console.error(err.name);
    return apiResponse(
      c,
      StatusCodes.INTERNAL_SERVER_ERROR,
      "Internal server error",
      null,
    );
  });

  app.notFound((c) =>
    apiResponse(c, StatusCodes.NOT_FOUND, "Route not found", null),
  );

  app.get("/", (c) =>
    apiResponse(c, StatusCodes.OK, "Service is healthy", {
      name: "fintrv2-backend",
      status: "ok",
    }),
  );

  app.route(
    "/docs",
    Scalar.serve<AppEnv>({
      document: OPENAPI_DOCUMENT,
      pageTitle: "fintrv2 API",
    }),
  );

  new AuthModule((config) => {
    const db = createDatabase(config.db);
    const google = options.google ?? new GoogleOAuthService(config.google);
    return new AuthService(
      google,
      new UserService(db),
      new SessionService(db),
    );
  }).register(app);

  return app;
}
