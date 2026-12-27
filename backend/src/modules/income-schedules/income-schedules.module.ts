import type { Hono } from "hono";
import type { AppEnv } from "../../types/app-env.types";
import type { IncomeSchedulesController } from "./income-schedules.controller";

export class IncomeSchedulesModule {
  constructor(private readonly controller: IncomeSchedulesController) {}

  register(app: Hono<AppEnv>): void {
    app.post("/income-schedules", (c) => this.controller.create(c));
    app.get("/income-schedules", (c) => this.controller.list(c));
    app.get("/income-schedules/:id", (c) => this.controller.findOne(c));
    app.patch("/income-schedules/:id", (c) => this.controller.update(c));
    app.delete("/income-schedules/:id", (c) => this.controller.remove(c));
  }
}
