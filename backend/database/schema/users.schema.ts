import { sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { DEFAULT_USER_TIMEZONE } from "../../src/constants/user.constants";

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    googleSub: text("google_sub").notNull(),
    email: text("email").notNull(),
    timezone: text("timezone").notNull().default(DEFAULT_USER_TIMEZONE),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("users_google_sub_unique").on(table.googleSub),
  ],
);
