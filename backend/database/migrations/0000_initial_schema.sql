CREATE TABLE `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "categories_kind_check" CHECK("categories"."kind" in ('income', 'expense'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `categories_user_name_active_unique` ON `categories` (`user_id`,`name`) WHERE "categories"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `categories_user_kind_active_idx` ON `categories` (`user_id`,`kind`) WHERE "categories"."deleted_at" is null;--> statement-breakpoint
CREATE TABLE `gmail_credentials` (
	`user_id` text PRIMARY KEY NOT NULL,
	`gmail_address` text NOT NULL,
	`app_password_enc` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE TABLE `income_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`category_id` text,
	`amount` integer NOT NULL,
	`currency` text DEFAULT 'IDR' NOT NULL,
	`description` text NOT NULL,
	`day_of_month` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "income_schedules_amount_check" CHECK("income_schedules"."amount" > 0),
	CONSTRAINT "income_schedules_day_of_month_check" CHECK("income_schedules"."day_of_month" between 1 and 31)
);
--> statement-breakpoint
CREATE INDEX `income_schedules_user_idx` ON `income_schedules` (`user_id`);--> statement-breakpoint
CREATE INDEX `income_schedules_day_idx` ON `income_schedules` (`day_of_month`);--> statement-breakpoint
CREATE TABLE `raw_events` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`source` text DEFAULT 'bca' NOT NULL,
	`external_id` text NOT NULL,
	`received_at` integer NOT NULL,
	`raw_email` text,
	`status` text DEFAULT 'received' NOT NULL,
	`parser_version` text,
	`error_reason` text,
	`processed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "raw_events_status_check" CHECK("raw_events"."status" in ('received', 'parsed', 'failed')),
	CONSTRAINT "raw_events_parsed_fields_check" CHECK("raw_events"."status" <> 'parsed' or ("raw_events"."parser_version" is not null and "raw_events"."processed_at" is not null)),
	CONSTRAINT "raw_events_failed_reason_check" CHECK("raw_events"."status" <> 'failed' or "raw_events"."error_reason" is not null),
	CONSTRAINT "raw_events_raw_email_check" CHECK("raw_events"."raw_email" is not null or "raw_events"."status" = 'failed')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `raw_events_user_source_external_unique` ON `raw_events` (`user_id`,`source`,`external_id`);--> statement-breakpoint
CREATE INDEX `raw_events_user_status_idx` ON `raw_events` (`user_id`,`status`);--> statement-breakpoint
CREATE INDEX `raw_events_user_received_idx` ON `raw_events` (`user_id`,`received_at`);--> statement-breakpoint
CREATE TABLE `sync_state` (
	`user_id` text NOT NULL,
	`source` text DEFAULT 'bca' NOT NULL,
	`cursor` text,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `source`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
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
	`description` text NOT NULL,
	`merchant` text,
	`posted_at` integer NOT NULL,
	`origin` text NOT NULL,
	`external_ref` text,
	`scheduled_for` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`raw_event_id`) REFERENCES `raw_events`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`income_schedule_id`) REFERENCES `income_schedules`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "transactions_kind_check" CHECK("transactions"."kind" in ('income', 'expense')),
	CONSTRAINT "transactions_amount_check" CHECK("transactions"."amount" > 0),
	CONSTRAINT "transactions_origin_check" CHECK("transactions"."origin" in ('manual', 'gmail', 'scheduled')),
	CONSTRAINT "transactions_origin_consistency_check" CHECK((
        (
          "transactions"."origin" = 'manual'
          and "transactions"."raw_event_id" is null
          and "transactions"."income_schedule_id" is null
          and "transactions"."scheduled_for" is null
          and "transactions"."external_ref" is null
        )
        or (
          "transactions"."origin" = 'gmail'
          and "transactions"."kind" = 'expense'
          and "transactions"."raw_event_id" is not null
          and "transactions"."income_schedule_id" is null
          and "transactions"."scheduled_for" is null
        )
        or (
          "transactions"."origin" = 'scheduled'
          and "transactions"."kind" = 'income'
          and "transactions"."income_schedule_id" is not null
          and "transactions"."scheduled_for" is not null
          and "transactions"."raw_event_id" is null
          and "transactions"."external_ref" is null
        )
      ))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_user_external_ref_unique` ON `transactions` (`user_id`,`external_ref`) WHERE "transactions"."external_ref" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_raw_event_unique` ON `transactions` (`raw_event_id`) WHERE "transactions"."raw_event_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_schedule_occurrence_unique` ON `transactions` (`income_schedule_id`,`scheduled_for`) WHERE "transactions"."income_schedule_id" is not null;--> statement-breakpoint
CREATE INDEX `transactions_user_posted_idx` ON `transactions` (`user_id`,`posted_at`);--> statement-breakpoint
CREATE INDEX `transactions_user_kind_posted_idx` ON `transactions` (`user_id`,`kind`,`posted_at`);--> statement-breakpoint
CREATE INDEX `transactions_user_category_idx` ON `transactions` (`user_id`,`category_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`google_sub` text NOT NULL,
	`email` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_google_sub_unique` ON `users` (`google_sub`);