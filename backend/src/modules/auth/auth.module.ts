import type { Hono } from "hono";
import type { AppEnv } from "../../types/app-env.types";
import type { AuthController } from "./auth.controller";

export class AuthModule {
  constructor(private readonly controller: AuthController) {}

  register(app: Hono<AppEnv>): void {
    app.get("/auth/google", (c) => this.controller.start(c));
    app.get("/auth/google/callback", (c) => this.controller.callback(c));
    app.get("/auth/me", (c) => this.controller.me(c));
    app.patch("/auth/me", (c) => this.controller.updateTimezone(c));
    app.post("/auth/logout", (c) => this.controller.logout(c));
  }
}
