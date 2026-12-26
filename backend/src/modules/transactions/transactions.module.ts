import type { Hono } from "hono";
import type { AppEnv } from "../../types/app-env.types";
import type { TransactionsController } from "./transactions.controller";

export class TransactionsModule {
  constructor(private readonly controller: TransactionsController) {}

  register(app: Hono<AppEnv>): void {
    app.post("/transactions", (c) => this.controller.create(c));
    app.get("/transactions", (c) => this.controller.list(c));
    app.get("/transactions/:id", (c) => this.controller.findOne(c));
    app.patch("/transactions/:id", (c) => this.controller.update(c));
    app.delete("/transactions/:id", (c) => this.controller.remove(c));
  }
}
