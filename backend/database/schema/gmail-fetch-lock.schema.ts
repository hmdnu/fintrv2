import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const gmailFetchLock = sqliteTable("gmail_fetch_lock", {
  id: text("id").primaryKey(),
  owner: text("owner").notNull(),
  expiresAt: text("expires_at").notNull(),
  acquiredAt: text("acquired_at").notNull(),
});
