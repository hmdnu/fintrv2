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

export const rawEvents = sqliteTable(
  "raw_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    source: text("source").notNull().default("bca"),
    externalId: text("external_id").notNull(),
    receivedAt: integer("received_at").notNull(),
    rawEmail: text("raw_email"),
    status: text("status").notNull().default("received"),
    parserVersion: text("parser_version"),
    errorReason: text("error_reason"),
    processedAt: integer("processed_at"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("raw_events_user_source_external_unique").on(
      table.userId,
      table.source,
      table.externalId,
    ),
    index("raw_events_user_status_idx").on(table.userId, table.status),
    index("raw_events_user_received_idx").on(table.userId, table.receivedAt),
    check(
      "raw_events_status_check",
      sql`${table.status} in ('received', 'parsed', 'failed')`,
    ),
    check(
      "raw_events_parsed_fields_check",
      sql`${table.status} <> 'parsed' or (${table.parserVersion} is not null and ${table.processedAt} is not null)`,
    ),
    check(
      "raw_events_failed_reason_check",
      sql`${table.status} <> 'failed' or ${table.errorReason} is not null`,
    ),
    check(
      "raw_events_raw_email_check",
      sql`${table.rawEmail} is not null or ${table.status} = 'failed'`,
    ),
  ],
);
