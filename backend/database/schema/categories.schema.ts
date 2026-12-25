import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { users } from "./users.schema";

export const categories = sqliteTable(
  "categories",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    kind: text("kind").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    deletedAt: integer("deleted_at"),
  },
  (table) => [
    uniqueIndex("categories_user_name_active_unique")
      .on(table.userId, table.name)
      .where(sql`${table.deletedAt} is null`),
    index("categories_user_kind_active_idx")
      .on(table.userId, table.kind)
      .where(sql`${table.deletedAt} is null`),
    check(
      "categories_kind_check",
      sql`${table.kind} in ('income', 'expense')`,
    ),
  ],
);
