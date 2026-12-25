import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";
import { categories } from "./categories.schema";
import { users } from "./users.schema";

export const incomeSchedules = sqliteTable(
  "income_schedules",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    categoryId: text("category_id").references(() => categories.id, {
      onDelete: "restrict",
    }),
    amount: integer("amount").notNull(),
    currency: text("currency").notNull().default("IDR"),
    description: text("description").notNull(),
    dayOfMonth: integer("day_of_month").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("income_schedules_user_idx").on(table.userId),
    index("income_schedules_day_idx").on(table.dayOfMonth),
    check("income_schedules_amount_check", sql`${table.amount} > 0`),
    check(
      "income_schedules_day_of_month_check",
      sql`${table.dayOfMonth} between 1 and 31`,
    ),
  ],
);
