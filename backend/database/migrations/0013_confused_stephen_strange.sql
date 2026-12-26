PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_transactions` (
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
	`external_ref` text,
	`scheduled_for` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`raw_event_id`) REFERENCES `raw_events`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`income_schedule_id`) REFERENCES `income_schedules`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "transactions_kind_check" CHECK("__new_transactions"."kind" in ('income', 'expense', 'transfer')),
	CONSTRAINT "transactions_amount_check" CHECK("__new_transactions"."amount" > 0),
	CONSTRAINT "transactions_origin_check" CHECK("__new_transactions"."origin" in ('manual', 'gmail', 'scheduled')),
	CONSTRAINT "transactions_origin_consistency_check" CHECK((
        (
          "__new_transactions"."origin" = 'manual'
          and "__new_transactions"."kind" in ('income', 'expense')
          and "__new_transactions"."raw_event_id" is null
          and "__new_transactions"."income_schedule_id" is null
          and "__new_transactions"."scheduled_for" is null
          and "__new_transactions"."external_ref" is null
        )
        or (
          "__new_transactions"."origin" = 'gmail'
          and "__new_transactions"."kind" in ('expense', 'transfer')
          and "__new_transactions"."raw_event_id" is not null
          and "__new_transactions"."income_schedule_id" is null
          and "__new_transactions"."scheduled_for" is null
        )
        or (
          "__new_transactions"."origin" = 'scheduled'
          and "__new_transactions"."kind" = 'income'
          and "__new_transactions"."income_schedule_id" is not null
          and "__new_transactions"."scheduled_for" is not null
          and "__new_transactions"."raw_event_id" is null
          and "__new_transactions"."external_ref" is null
        )
      ))
);
--> statement-breakpoint
INSERT INTO `__new_transactions`("id", "user_id", "category_id", "raw_event_id", "income_schedule_id", "kind", "amount", "currency", "merchant", "posted_at", "origin", "external_ref", "scheduled_for", "created_at", "updated_at", "deleted_at") SELECT "id", "user_id", "category_id", "raw_event_id", "income_schedule_id", "kind", "amount", "currency", "merchant", "posted_at", "origin", "external_ref", "scheduled_for", "created_at", "updated_at", "deleted_at" FROM `transactions`;--> statement-breakpoint
DROP TABLE `transactions`;--> statement-breakpoint
ALTER TABLE `__new_transactions` RENAME TO `transactions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_user_external_ref_unique` ON `transactions` (`user_id`,`external_ref`) WHERE "transactions"."external_ref" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_raw_event_external_ref_unique` ON `transactions` (`raw_event_id`,`external_ref`) WHERE "transactions"."raw_event_id" is not null and "transactions"."external_ref" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_schedule_occurrence_unique` ON `transactions` (`income_schedule_id`,`scheduled_for`) WHERE "transactions"."income_schedule_id" is not null;--> statement-breakpoint
CREATE INDEX `transactions_user_posted_idx` ON `transactions` (`user_id`,`posted_at`);--> statement-breakpoint
CREATE INDEX `transactions_user_kind_posted_idx` ON `transactions` (`user_id`,`kind`,`posted_at`);--> statement-breakpoint
CREATE INDEX `transactions_user_category_idx` ON `transactions` (`user_id`,`category_id`);