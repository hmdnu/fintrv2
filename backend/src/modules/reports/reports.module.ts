import type { Hono } from "hono";
import type { AppEnv } from "../../types/app-env.types";
import type { ReportsController } from "./reports.controller";

export class ReportsModule {
  constructor(private readonly controller: ReportsController) {}

  register(app: Hono<AppEnv>): void {
    app.get("/reports/spending", (c) => this.controller.getSpending(c));
    app.get("/reports/income", (c) => this.controller.getIncome(c));
  }
}
