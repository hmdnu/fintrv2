import { and, eq, lte, sql } from "drizzle-orm";
import { createDatabase } from "../../../../../database/client";
import { gmailFetchLock } from "../../../../../database/schema/gmail-fetch-lock.schema";
import type { AuthBindings } from "../../../../types/app-env.types";

const FETCH_LOCK_ID = "default";
// Cron invocations can run for 15 minutes. A longer lease prevents expiry
// during valid work. Abandoned leases become available after 16 minutes.
const FETCH_LOCK_LEASE = "+16 minutes";

export class GmailFetchLockService {
  constructor(private readonly createDb: typeof createDatabase) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  async acquire(bindings: AuthBindings): Promise<string | null> {
    const owner = crypto.randomUUID();
    const now = sql`strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;
    const expiresAt = sql`strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ${FETCH_LOCK_LEASE})`;
    const rows = await this.db(bindings)
      .insert(gmailFetchLock)
      .values({
        id: FETCH_LOCK_ID,
        owner,
        expiresAt,
        acquiredAt: now,
      })
      .onConflictDoUpdate({
        target: gmailFetchLock.id,
        set: { owner, expiresAt, acquiredAt: now },
        setWhere: lte(gmailFetchLock.expiresAt, now),
      })
      .returning({ owner: gmailFetchLock.owner });
    return rows[0]?.owner === owner ? owner : null;
  }

  async release(bindings: AuthBindings, owner: string): Promise<void> {
    await this.db(bindings)
      .delete(gmailFetchLock)
      .where(
        and(
          eq(gmailFetchLock.id, FETCH_LOCK_ID),
          eq(gmailFetchLock.owner, owner),
        ),
      );
  }
}
