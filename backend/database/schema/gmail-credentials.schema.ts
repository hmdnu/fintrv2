import {
  index,
  integer,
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
    googleSub: text("google_sub").notNull(),
    gmailAddress: text("gmail_address").notNull(),
    refreshTokenEnc: text("refresh_token_enc").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("gmail_credentials_google_sub_unique").on(table.googleSub),
    index("gmail_credentials_user_idx").on(table.userId),
  ],
);
