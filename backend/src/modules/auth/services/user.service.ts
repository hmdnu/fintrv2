import { createDatabase } from "../../../../database/client";
import { users } from "../../../../database/schema/users.schema";
import type { AuthBindings } from "../../../types/app-env.types";
import type { GoogleProfile } from "../../../libs/auth.lib";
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
}
