import { eq } from "drizzle-orm";
import { createDatabase } from "../../../../database/client";
import { users } from "../../../../database/schema/users.schema";
import { DEFAULT_USER_TIMEZONE } from "../../../constants/user.constants";
import type { AuthBindings } from "../../../types/app-env.types";
import type { GoogleProfile, PublicUser } from "../../../libs/auth.lib";
import { nowIso } from "../../../libs/time.lib";
export class UserService {
  constructor(private readonly createDb: typeof createDatabase) {}

  async upsertGoogleUser(bindings: AuthBindings, profile: GoogleProfile) {
    const now = nowIso();
    const rows = await this.createDb(bindings.DB)
      .insert(users)
      .values({
        id: crypto.randomUUID(),
        googleSub: profile.sub,
        email: profile.email,
        timezone: DEFAULT_USER_TIMEZONE,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: users.googleSub,
        set: {
          email: profile.email,
          updatedAt: now,
        },
      })
      .returning();
    const user = rows[0];
    if (!user) {
      throw new Error("User upsert returned no row");
    }
    return user;
  }

  async updateTimezone(
    bindings: AuthBindings,
    userId: string,
    timezone: string,
  ): Promise<PublicUser> {
    const rows = await this.createDb(bindings.DB)
      .update(users)
      .set({ timezone, updatedAt: nowIso() })
      .where(eq(users.id, userId))
      .returning({
        id: users.id,
        email: users.email,
        timezone: users.timezone,
      });
    const user = rows[0];
    if (!user) {
      throw new Error("User timezone update returned no row");
    }
    return user;
  }
}
