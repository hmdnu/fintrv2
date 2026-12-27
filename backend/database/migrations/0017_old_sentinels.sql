CREATE TABLE `__new_raw_events` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`source` text DEFAULT 'bca' NOT NULL,
	`external_id` text NOT NULL,
	`received_at` text NOT NULL,
	`raw_email` text,
	`raw_email_purged_at` text,
	`status` text DEFAULT 'received' NOT NULL,
	`parser_id` text NOT NULL,
	`parser_version` text,
	`error_reason` text,
	`processed_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "raw_events_status_check" CHECK("__new_raw_events"."status" in ('received', 'parsed', 'failed')),
	CONSTRAINT "raw_events_parsed_fields_check" CHECK("__new_raw_events"."status" <> 'parsed' or ("__new_raw_events"."parser_version" is not null and "__new_raw_events"."processed_at" is not null)),
	CONSTRAINT "raw_events_failed_reason_check" CHECK("__new_raw_events"."status" <> 'failed' or "__new_raw_events"."error_reason" is not null),
	CONSTRAINT "raw_events_raw_email_check" CHECK((
        ("__new_raw_events"."raw_email" is not null and "__new_raw_events"."raw_email_purged_at" is null)
        or ("__new_raw_events"."raw_email" is null and "__new_raw_events"."raw_email_purged_at" is not null)
        or ("__new_raw_events"."raw_email" is null and "__new_raw_events"."status" = 'failed')
      ))
);
--> statement-breakpoint
INSERT INTO `__new_raw_events`("id", "user_id", "source", "external_id", "received_at", "raw_email", "raw_email_purged_at", "status", "parser_id", "parser_version", "error_reason", "processed_at", "created_at") SELECT "id", "user_id", "source", "external_id", "received_at", "raw_email", NULL, "status", "parser_id", "parser_version", "error_reason", "processed_at", "created_at" FROM `raw_events`;
--> statement-breakpoint
CREATE TABLE `__old_transactions` AS SELECT * FROM `transactions`;
--> statement-breakpoint
DROP TABLE `transactions`;
--> statement-breakpoint
DROP TABLE `raw_events`;
--> statement-breakpoint
ALTER TABLE `__new_raw_events` RENAME TO `raw_events`;
--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`category_id` text,
	`raw_event_id` text,
	`income_schedule_id` text,
	`kind` text NOT NULL,
	`amount` integer NOT NULL,
	`currency` text DEFAULT 'IDR' NOT NULL,
	`merchant` text,
	`posted_at` text NOT NULL,
	`origin` text NOT NULL,
	`parser_id` text,
	`external_ref` text,
	`scheduled_for` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`raw_event_id`) REFERENCES `raw_events`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`income_schedule_id`) REFERENCES `income_schedules`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "transactions_kind_check" CHECK("transactions"."kind" in ('income', 'expense', 'transfer')),
	CONSTRAINT "transactions_amount_check" CHECK("transactions"."amount" > 0),
	CONSTRAINT "transactions_origin_check" CHECK("transactions"."origin" in ('manual', 'gmail', 'scheduled')),
	CONSTRAINT "transactions_origin_consistency_check" CHECK((
        (
          "transactions"."origin" = 'manual'
          and "transactions"."kind" in ('income', 'expense')
          and "transactions"."parser_id" is null
          and "transactions"."raw_event_id" is null
          and "transactions"."income_schedule_id" is null
          and "transactions"."scheduled_for" is null
          and "transactions"."external_ref" is null
        )
        or (
          "transactions"."origin" = 'gmail'
          and "transactions"."kind" in ('income', 'expense', 'transfer')
          and "transactions"."parser_id" is not null
          and "transactions"."raw_event_id" is not null
          and "transactions"."income_schedule_id" is null
          and "transactions"."scheduled_for" is null
        )
        or (
          "transactions"."origin" = 'scheduled'
          and "transactions"."kind" = 'income'
          and "transactions"."parser_id" is null
          and "transactions"."income_schedule_id" is not null
          and "transactions"."scheduled_for" is not null
          and "transactions"."raw_event_id" is null
          and "transactions"."external_ref" is null
        )
      ))
);
--> statement-breakpoint
INSERT INTO `transactions`("id", "user_id", "category_id", "raw_event_id", "income_schedule_id", "kind", "amount", "currency", "merchant", "posted_at", "origin", "parser_id", "external_ref", "scheduled_for", "created_at", "updated_at", "deleted_at") SELECT "id", "user_id", "category_id", "raw_event_id", "income_schedule_id", "kind", "amount", "currency", "merchant", "posted_at", "origin", "parser_id", "external_ref", "scheduled_for", "created_at", "updated_at", "deleted_at" FROM `__old_transactions`;
--> statement-breakpoint
DROP TABLE `__old_transactions`;
--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_user_parser_external_ref_unique` ON `transactions` (`user_id`,`parser_id`,`external_ref`) WHERE "transactions"."external_ref" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_raw_event_external_ref_unique` ON `transactions` (`raw_event_id`,`external_ref`) WHERE "transactions"."raw_event_id" is not null and "transactions"."external_ref" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_schedule_occurrence_unique` ON `transactions` (`income_schedule_id`,`scheduled_for`) WHERE "transactions"."income_schedule_id" is not null;
--> statement-breakpoint
CREATE INDEX `transactions_user_posted_idx` ON `transactions` (`user_id`,`posted_at`);
--> statement-breakpoint
CREATE INDEX `transactions_user_kind_posted_idx` ON `transactions` (`user_id`,`kind`,`posted_at`);
--> statement-breakpoint
CREATE INDEX `transactions_user_category_idx` ON `transactions` (`user_id`,`category_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `raw_events_user_source_external_unique` ON `raw_events` (`user_id`,`source`,`external_id`);
--> statement-breakpoint
CREATE INDEX `raw_events_user_status_idx` ON `raw_events` (`user_id`,`status`);
--> statement-breakpoint
CREATE INDEX `raw_events_user_received_idx` ON `raw_events` (`user_id`,`received_at`);
--> statement-breakpoint
CREATE INDEX `raw_events_raw_email_created_idx` ON `raw_events` (`created_at`) WHERE "raw_events"."raw_email" is not null;
