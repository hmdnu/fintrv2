import type { Hono } from "hono";
import type { AppEnv } from "../../types/app-env.types";
import type { CategoriesController } from "./categories.controller";

export class CategoriesModule {
  constructor(private readonly controller: CategoriesController) {}

  register(app: Hono<AppEnv>): void {
    app.post("/categories", (c) => this.controller.create(c));
    app.get("/categories", (c) => this.controller.list(c));
    app.get("/categories/:id", (c) => this.controller.findOne(c));
    app.patch("/categories/:id", (c) => this.controller.update(c));
    app.delete("/categories/:id", (c) => this.controller.remove(c));
    app.get("/categories/:id/merchant-rules", (c) =>
      this.controller.listMerchantRules(c),
    );
    app.post("/categories/:id/merchant-rules", (c) =>
      this.controller.createMerchantRule(c),
    );
    app.patch("/categories/:id/merchant-rules/:ruleId", (c) =>
      this.controller.updateMerchantRule(c),
    );
    app.delete("/categories/:id/merchant-rules/:ruleId", (c) =>
      this.controller.deleteMerchantRule(c),
    );
  }
}
