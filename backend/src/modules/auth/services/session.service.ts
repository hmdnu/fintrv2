import { and, eq, gt, lte } from "drizzle-orm";
import { createDatabase } from "../../../../database/client";
import { sessions } from "../../../../database/schema/sessions.schema";
import { users } from "../../../../database/schema/users.schema";
import type { AuthBindings } from "../../../types/app-env.types";
import { SESSION_TTL_MS } from "../../../constants/auth.constants";
import {
  randomBase64Url,
  sha256Hex,
  type PublicUser,
} from "../../../libs/auth.lib";
import { isoFromEpoch, nowIso } from "../../../libs/time.lib";

export class SessionService {
  constructor(private readonly createDb: typeof createDatabase) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  async deleteExpired(bindings: AuthBindings): Promise<void> {
    await this.db(bindings)
      .delete(sessions)
      .where(lte(sessions.expiresAt, nowIso()));
  }

  async create(
    bindings: AuthBindings,
    userId: string,
  ): Promise<{ token: string }> {
    const token = randomBase64Url();
    const tokenHash = await sha256Hex(token);
    const now = Date.now();
    await this.db(bindings).insert(sessions).values({
      tokenHash,
      userId,
      expiresAt: isoFromEpoch(now + SESSION_TTL_MS),
      createdAt: isoFromEpoch(now),
    });
    return { token };
  }

  async authenticate(
    bindings: AuthBindings,
    token: string,
  ): Promise<PublicUser | null> {
    const tokenHash = await sha256Hex(token);
    const rows = await this.db(bindings)
      .select({ id: users.id, email: users.email, timezone: users.timezone })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          gt(sessions.expiresAt, nowIso()),
        ),
      )
      .limit(1);

    return rows[0] ?? null;
  }

  async revoke(bindings: AuthBindings, token: string): Promise<void> {
    const tokenHash = await sha256Hex(token);
    await this.db(bindings)
      .delete(sessions)
      .where(eq(sessions.tokenHash, tokenHash));
  }
}
