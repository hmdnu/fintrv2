import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { users } from "./users.schema";

export const sessions = sqliteTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    stayLoggedIn: integer("stay_logged_in", { mode: "boolean" })
      .notNull()
      .default(false),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("sessions_user_id_idx").on(table.userId),
    index("sessions_expiry_idx").on(table.expiresAt),
  ],
);
