import type { Hono } from "hono";
import type { AppEnv } from "../../types/app-env.types";
import type { BalancesController } from "./balances.controller";

export class BalancesModule {
  constructor(private readonly controller: BalancesController) {}

  register(app: Hono<AppEnv>): void {
    app.get("/balances", (c) => this.controller.list(c));
    app.put("/balances/starter", (c) => this.controller.setStarter(c));
  }
}
