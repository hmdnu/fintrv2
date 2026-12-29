import { sql } from "drizzle-orm";
import {
  index,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { categories } from "./categories.schema";
import { users } from "./users.schema";

export const merchantRules = sqliteTable(
  "merchant_rules",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    categoryId: text("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    merchant: text("merchant").notNull(),
    normalizedMerchant: text("normalized_merchant").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    deletedAt: text("deleted_at"),
  },
  (table) => [
    uniqueIndex("merchant_rules_user_normalized_merchant_active_unique")
      .on(table.userId, table.normalizedMerchant)
      .where(sql`${table.deletedAt} is null`),
    index("merchant_rules_user_category_active_idx")
      .on(table.userId, table.categoryId)
      .where(sql`${table.deletedAt} is null`),
  ],
);
