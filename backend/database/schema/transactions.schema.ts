import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { categories } from "./categories.schema";
import { incomeSchedules } from "./income-schedules.schema";
import { rawEvents } from "./raw-events.schema";
import { users } from "./users.schema";

export const transactions = sqliteTable(
  "transactions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    categoryId: text("category_id").references(() => categories.id, {
      onDelete: "restrict",
    }),
    rawEventId: text("raw_event_id").references(() => rawEvents.id, {
      onDelete: "restrict",
    }),
    incomeScheduleId: text("income_schedule_id").references(
      () => incomeSchedules.id,
      { onDelete: "restrict" },
    ),
    kind: text("kind").notNull(),
    amount: integer("amount").notNull(),
    currency: text("currency").notNull().default("IDR"),
    description: text("description").notNull(),
    merchant: text("merchant"),
    postedAt: integer("posted_at").notNull(),
    origin: text("origin").notNull(),
    externalRef: text("external_ref"),
    scheduledFor: text("scheduled_for"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    deletedAt: integer("deleted_at"),
  },
  (table) => [
    uniqueIndex("transactions_user_external_ref_unique")
      .on(table.userId, table.externalRef)
      .where(sql`${table.externalRef} is not null`),
    uniqueIndex("transactions_raw_event_unique")
      .on(table.rawEventId)
      .where(sql`${table.rawEventId} is not null`),
    uniqueIndex("transactions_schedule_occurrence_unique")
      .on(table.incomeScheduleId, table.scheduledFor)
      .where(sql`${table.incomeScheduleId} is not null`),
    index("transactions_user_posted_idx").on(table.userId, table.postedAt),
    index("transactions_user_kind_posted_idx").on(
      table.userId,
      table.kind,
      table.postedAt,
    ),
    index("transactions_user_category_idx").on(table.userId, table.categoryId),
    check(
      "transactions_kind_check",
      sql`${table.kind} in ('income', 'expense')`,
    ),
    check("transactions_amount_check", sql`${table.amount} > 0`),
    check(
      "transactions_origin_check",
      sql`${table.origin} in ('manual', 'gmail', 'scheduled')`,
    ),
    check(
      "transactions_origin_consistency_check",
      sql`(
        (
          ${table.origin} = 'manual'
          and ${table.rawEventId} is null
          and ${table.incomeScheduleId} is null
          and ${table.scheduledFor} is null
          and ${table.externalRef} is null
        )
        or (
          ${table.origin} = 'gmail'
          and ${table.kind} = 'expense'
          and ${table.rawEventId} is not null
          and ${table.incomeScheduleId} is null
          and ${table.scheduledFor} is null
        )
        or (
          ${table.origin} = 'scheduled'
          and ${table.kind} = 'income'
          and ${table.incomeScheduleId} is not null
          and ${table.scheduledFor} is not null
          and ${table.rawEventId} is null
          and ${table.externalRef} is null
        )
      )`,
    ),
  ],
);
