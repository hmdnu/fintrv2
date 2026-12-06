import { eq } from "drizzle-orm";

import { AUTH_SESSION_TTL_SECONDS } from "../../../constants/auth.constants";
import type { Database } from "../../../database/client";
import { sessions, users } from "../../../database/schema/auth.schema";
import { AuthHelper } from "../auth.helper";
import type { AuthenticatedUser } from "../auth.types";

export class SessionService {
  constructor(private readonly db: Database) {}

  async create(userId: string, now: Date): Promise<string> {
    const token = AuthHelper.randomToken();
    await this.db.insert(sessions).values({
      tokenHash: await AuthHelper.sha256Hex(token),
      userId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + AUTH_SESSION_TTL_SECONDS * 1000),
    });

    return token;
  }

  async resolve(token: string | undefined): Promise<AuthenticatedUser | null> {
    if (!token) {
      return null;
    }

    const tokenHash = await AuthHelper.sha256Hex(token);
    const rows = await this.db
      .select({ session: sessions, user: users })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(eq(sessions.tokenHash, tokenHash))
      .limit(1);

    const found = rows.at(0);
    if (!found) {
      return null;
    }

    const { session, user } = found;
    if (session.expiresAt.getTime() <= Date.now() || user.status !== "active") {
      await this.db.delete(sessions).where(eq(sessions.tokenHash, session.tokenHash));
      return null;
    }

    return AuthHelper.toAuthenticatedUser(user);
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) {
      return;
    }

    await this.db
      .delete(sessions)
      .where(eq(sessions.tokenHash, await AuthHelper.sha256Hex(token)));
  }
}
