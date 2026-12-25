import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { users } from "./users.schema";

export const gmailCredentials = sqliteTable(
  "gmail_credentials",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    gmailAddress: text("gmail_address").notNull(),
    appPasswordEnc: text("app_password_enc").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId] }),
  ],
);
