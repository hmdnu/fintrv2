import { eq } from "drizzle-orm";

import type { Database } from "../../../database/client";
import { users } from "../../../database/schema/auth.schema";
import { AuthFlowError } from "../auth.types";
import type { GoogleIdentity } from "../auth.types";

export type UserRow = typeof users.$inferSelect;

export class UserService {
  constructor(private readonly db: Database) {}

  async findOrCreate(identity: GoogleIdentity, now: Date): Promise<UserRow> {
    const email = identity.email.trim().toLowerCase();
    let user = await this.findByGoogleSub(identity.sub);

    if (!user) {
      const userByEmail = await this.findByEmail(email);
      if (userByEmail && userByEmail.googleSub !== identity.sub) {
        throw new AuthFlowError("account_conflict");
      }

      const created = await this.createIfAbsent({
        id: crypto.randomUUID(),
        googleSub: identity.sub,
        email,
        authProvider: "google",
        name: identity.name ?? null,
        pictureUrl: identity.picture ?? null,
        status: "active",
        createdAt: now,
        lastLoginAt: now,
      });

      if (created) {
        user = created;
      } else {
        user = await this.findByGoogleSub(identity.sub);
        if (!user) {
          const conflicting = await this.findByEmail(email);
          if (conflicting) {
            throw new AuthFlowError("account_conflict");
          }
          throw new Error("user insert conflicted without a matching row");
        }
      }
    }

    if (user.status !== "active") {
      throw new AuthFlowError("account_disabled");
    }

    await this.db.update(users).set({ lastLoginAt: now }).where(eq(users.id, user.id));

    return user;
  }

  private async findByGoogleSub(googleSub: string): Promise<UserRow | undefined> {
    const rows = await this.db
      .select()
      .from(users)
      .where(eq(users.googleSub, googleSub))
      .limit(1);

    return rows.at(0);
  }

  private async findByEmail(email: string): Promise<UserRow | undefined> {
    const rows = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    return rows.at(0);
  }

  private async createIfAbsent(
    values: typeof users.$inferInsert,
  ): Promise<UserRow | undefined> {
    const rows = await this.db
      .insert(users)
      .values(values)
      .onConflictDoNothing()
      .returning();

    return rows.at(0);
  }
}
