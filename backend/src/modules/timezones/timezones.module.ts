import type { Hono } from "hono";
import type { AppEnv } from "../../types/app-env.types";
import type { TimezonesController } from "./timezones.controller";

export class TimezonesModule {
  constructor(private readonly controller: TimezonesController) {}

  register(app: Hono<AppEnv>): void {
    app.get("/timezones", (c) => this.controller.list(c));
  }
}
