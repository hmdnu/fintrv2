import type { Hono } from "hono";
import type { AppEnv } from "../../types/app-env.types";
import type { CashflowController } from "./cashflow.controller";

export class CashflowModule {
  constructor(private readonly controller: CashflowController) {}

  register(app: Hono<AppEnv>): void {
    app.get("/cashflow", (c) => this.controller.getSummary(c));
  }
}
