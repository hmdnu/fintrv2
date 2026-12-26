import type { Hono } from "hono";
import type { AppEnv } from "../../types/app-env.types";
import type { GmailController } from "./gmail.controller";

export class GmailModule {
  constructor(private readonly controller: GmailController) {}

  register(app: Hono<AppEnv>): void {
    app.get("/gmail/accounts", (c) => this.controller.list(c));
    app.post("/gmail/accounts/connect", (c) => this.controller.connect(c));
    app.post("/gmail/accounts/:id/reconnect", (c) =>
      this.controller.reconnect(c),
    );
    app.get("/gmail/accounts/:id", (c) => this.controller.findOne(c));
    app.delete("/gmail/accounts/:id", (c) => this.controller.remove(c));
  }
}
