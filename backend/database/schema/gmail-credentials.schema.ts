import { sql } from "drizzle-orm";
import {
  check,
  index,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { users } from "./users.schema";

export const gmailCredentials = sqliteTable(
  "gmail_credentials",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    gmailAddress: text("gmail_address").notNull(),
    appPasswordEnc: text("app_password_enc").notNull(),
    status: text("status").notNull().default("ok"),
    lastAttemptAt: text("last_attempt_at"),
    lastSuccessfulSyncAt: text("last_successful_sync_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("gmail_credentials_gmail_address_unique").on(
      table.gmailAddress,
    ),
    index("gmail_credentials_user_idx").on(table.userId),
    check(
      "gmail_credentials_status_check",
      sql`${table.status} in ('ok', 'syncing', 'error')`,
    ),
  ],
);
