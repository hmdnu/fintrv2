PRAGMA defer_foreign_keys = true;--> statement-breakpoint
CREATE TABLE `__new_categories` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "categories_kind_check" CHECK("__new_categories"."kind" in ('income', 'expense'))
);
--> statement-breakpoint
INSERT INTO `__new_categories`("id", "user_id", "name", "kind", "created_at", "updated_at", "deleted_at") SELECT "id", "user_id", "name", "kind", "created_at", "updated_at", "deleted_at" FROM `categories`;--> statement-breakpoint
CREATE TABLE `__new_gmail_credentials` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`google_sub` text NOT NULL,
	`gmail_address` text NOT NULL,
	`refresh_token_enc` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
INSERT INTO `__new_gmail_credentials`("id", "user_id", "google_sub", "gmail_address", "refresh_token_enc", "created_at", "updated_at") SELECT "id", "user_id", "google_sub", "gmail_address", "refresh_token_enc", "created_at", "updated_at" FROM `gmail_credentials`;--> statement-breakpoint
CREATE TABLE `__new_gmail_oauth_flow_states` (
	`id` text PRIMARY KEY NOT NULL,
	`state_hash` text NOT NULL,
	`browser_hash` text NOT NULL,
	`nonce` text NOT NULL,
	`code_verifier` text NOT NULL,
	`user_id` text NOT NULL,
	`gmail_account_id` text,
	`purpose` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`gmail_account_id`) REFERENCES `gmail_credentials`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "gmail_oauth_flow_states_purpose_check" CHECK("__new_gmail_oauth_flow_states"."purpose" in ('connect', 'reconnect')),
	CONSTRAINT "gmail_oauth_flow_states_account_check" CHECK(("__new_gmail_oauth_flow_states"."purpose" = 'connect' and "__new_gmail_oauth_flow_states"."gmail_account_id" is null) or ("__new_gmail_oauth_flow_states"."purpose" = 'reconnect' and "__new_gmail_oauth_flow_states"."gmail_account_id" is not null))
);
--> statement-breakpoint
INSERT INTO `__new_gmail_oauth_flow_states`("id", "state_hash", "browser_hash", "nonce", "code_verifier", "user_id", "gmail_account_id", "purpose", "expires_at", "created_at") SELECT "id", "state_hash", "browser_hash", "nonce", "code_verifier", "user_id", "gmail_account_id", "purpose", "expires_at", "created_at" FROM `gmail_oauth_flow_states`;--> statement-breakpoint
CREATE TABLE `__new_income_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`category_id` text,
	`amount` integer NOT NULL,
	`currency` text DEFAULT 'IDR' NOT NULL,
	`description` text NOT NULL,
	`day_of_month` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "income_schedules_amount_check" CHECK("__new_income_schedules"."amount" > 0),
	CONSTRAINT "income_schedules_day_of_month_check" CHECK("__new_income_schedules"."day_of_month" between 1 and 31)
);
--> statement-breakpoint
INSERT INTO `__new_income_schedules`("id", "user_id", "category_id", "amount", "currency", "description", "day_of_month", "created_at", "updated_at") SELECT "id", "user_id", "category_id", "amount", "currency", "description", "day_of_month", "created_at", "updated_at" FROM `income_schedules`;--> statement-breakpoint
CREATE TABLE `__new_oauth_flow_states` (
	`id` text PRIMARY KEY NOT NULL,
	`state_hash` text NOT NULL,
	`browser_hash` text NOT NULL,
	`nonce` text NOT NULL,
	`code_verifier` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_oauth_flow_states`("id", "state_hash", "browser_hash", "nonce", "code_verifier", "expires_at", "created_at") SELECT "id", "state_hash", "browser_hash", "nonce", "code_verifier", "expires_at", "created_at" FROM `oauth_flow_states`;--> statement-breakpoint
CREATE TABLE `__new_raw_events` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`source` text DEFAULT 'bca' NOT NULL,
	`external_id` text NOT NULL,
	`received_at` text NOT NULL,
	`raw_email` text,
	`status` text DEFAULT 'received' NOT NULL,
	`parser_version` text,
	`error_reason` text,
	`processed_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "raw_events_status_check" CHECK("__new_raw_events"."status" in ('received', 'parsed', 'failed')),
	CONSTRAINT "raw_events_parsed_fields_check" CHECK("__new_raw_events"."status" <> 'parsed' or ("__new_raw_events"."parser_version" is not null and "__new_raw_events"."processed_at" is not null)),
	CONSTRAINT "raw_events_failed_reason_check" CHECK("__new_raw_events"."status" <> 'failed' or "__new_raw_events"."error_reason" is not null),
	CONSTRAINT "raw_events_raw_email_check" CHECK("__new_raw_events"."raw_email" is not null or "__new_raw_events"."status" = 'failed')
);
--> statement-breakpoint
INSERT INTO `__new_raw_events`("id", "user_id", "source", "external_id", "received_at", "raw_email", "status", "parser_version", "error_reason", "processed_at", "created_at") SELECT "id", "user_id", "source", "external_id", "received_at", "raw_email", "status", "parser_version", "error_reason", "processed_at", "created_at" FROM `raw_events`;--> statement-breakpoint
CREATE TABLE `__new_sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
INSERT INTO `__new_sessions`("token_hash", "user_id", "expires_at", "created_at") SELECT "token_hash", "user_id", "expires_at", "created_at" FROM `sessions`;--> statement-breakpoint
CREATE TABLE `__new_sync_state` (
	`user_id` text NOT NULL,
	`source` text DEFAULT 'bca' NOT NULL,
	`cursor` text,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `source`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
INSERT INTO `__new_sync_state`("user_id", "source", "cursor", "updated_at") SELECT "user_id", "source", "cursor", "updated_at" FROM `sync_state`;--> statement-breakpoint
CREATE TABLE `__new_transactions` (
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
	CONSTRAINT "transactions_kind_check" CHECK("__new_transactions"."kind" in ('income', 'expense')),
	CONSTRAINT "transactions_amount_check" CHECK("__new_transactions"."amount" > 0),
	CONSTRAINT "transactions_origin_check" CHECK("__new_transactions"."origin" in ('manual', 'gmail', 'scheduled')),
	CONSTRAINT "transactions_origin_consistency_check" CHECK((
        (
          "__new_transactions"."origin" = 'manual'
          and "__new_transactions"."raw_event_id" is null
          and "__new_transactions"."income_schedule_id" is null
          and "__new_transactions"."scheduled_for" is null
          and "__new_transactions"."external_ref" is null
        )
        or (
          "__new_transactions"."origin" = 'gmail'
          and "__new_transactions"."kind" = 'expense'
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
INSERT INTO `__new_transactions`("id", "user_id", "category_id", "raw_event_id", "income_schedule_id", "kind", "amount", "currency", "description", "merchant", "posted_at", "origin", "external_ref", "scheduled_for", "created_at", "updated_at", "deleted_at") SELECT "id", "user_id", "category_id", "raw_event_id", "income_schedule_id", "kind", "amount", "currency", "description", "merchant", "posted_at", "origin", "external_ref", "scheduled_for", "created_at", "updated_at", "deleted_at" FROM `transactions`;--> statement-breakpoint
CREATE TABLE `__new_users` (
	`id` text PRIMARY KEY NOT NULL,
	`google_sub` text NOT NULL,
	`email` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_users`("id", "google_sub", "email", "created_at", "updated_at") SELECT "id", "google_sub", "email", "created_at", "updated_at" FROM `users`;--> statement-breakpoint
DROP TABLE `categories`;--> statement-breakpoint
DROP TABLE `gmail_credentials`;--> statement-breakpoint
DROP TABLE `gmail_oauth_flow_states`;--> statement-breakpoint
DROP TABLE `income_schedules`;--> statement-breakpoint
DROP TABLE `oauth_flow_states`;--> statement-breakpoint
DROP TABLE `raw_events`;--> statement-breakpoint
DROP TABLE `sessions`;--> statement-breakpoint
DROP TABLE `sync_state`;--> statement-breakpoint
DROP TABLE `transactions`;--> statement-breakpoint
DROP TABLE `users`;--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`google_sub` text NOT NULL,
	`email` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `users`("id", "google_sub", "email", "created_at", "updated_at") SELECT "id", "google_sub", "email", "created_at", "updated_at" FROM `__new_users`;--> statement-breakpoint
DROP TABLE `__new_users`;--> statement-breakpoint
CREATE UNIQUE INDEX `users_google_sub_unique` ON `users` (`google_sub`);--> statement-breakpoint
CREATE TABLE `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "categories_kind_check" CHECK("categories"."kind" in ('income', 'expense'))
);
--> statement-breakpoint
INSERT INTO `categories`("id", "user_id", "name", "kind", "created_at", "updated_at", "deleted_at") SELECT "id", "user_id", "name", "kind", "created_at", "updated_at", "deleted_at" FROM `__new_categories`;--> statement-breakpoint
DROP TABLE `__new_categories`;--> statement-breakpoint
CREATE UNIQUE INDEX `categories_user_name_active_unique` ON `categories` (`user_id`,`name`) WHERE "categories"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `categories_user_kind_active_idx` ON `categories` (`user_id`,`kind`) WHERE "categories"."deleted_at" is null;--> statement-breakpoint
CREATE TABLE `gmail_credentials` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`google_sub` text NOT NULL,
	`gmail_address` text NOT NULL,
	`refresh_token_enc` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
INSERT INTO `gmail_credentials`("id", "user_id", "google_sub", "gmail_address", "refresh_token_enc", "created_at", "updated_at") SELECT "id", "user_id", "google_sub", "gmail_address", "refresh_token_enc", "created_at", "updated_at" FROM `__new_gmail_credentials`;--> statement-breakpoint
DROP TABLE `__new_gmail_credentials`;--> statement-breakpoint
CREATE UNIQUE INDEX `gmail_credentials_google_sub_unique` ON `gmail_credentials` (`google_sub`);--> statement-breakpoint
CREATE INDEX `gmail_credentials_user_idx` ON `gmail_credentials` (`user_id`);--> statement-breakpoint
CREATE TABLE `raw_events` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`source` text DEFAULT 'bca' NOT NULL,
	`external_id` text NOT NULL,
	`received_at` text NOT NULL,
	`raw_email` text,
	`status` text DEFAULT 'received' NOT NULL,
	`parser_version` text,
	`error_reason` text,
	`processed_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "raw_events_status_check" CHECK("raw_events"."status" in ('received', 'parsed', 'failed')),
	CONSTRAINT "raw_events_parsed_fields_check" CHECK("raw_events"."status" <> 'parsed' or ("raw_events"."parser_version" is not null and "raw_events"."processed_at" is not null)),
	CONSTRAINT "raw_events_failed_reason_check" CHECK("raw_events"."status" <> 'failed' or "raw_events"."error_reason" is not null),
	CONSTRAINT "raw_events_raw_email_check" CHECK("raw_events"."raw_email" is not null or "raw_events"."status" = 'failed')
);
--> statement-breakpoint
INSERT INTO `raw_events`("id", "user_id", "source", "external_id", "received_at", "raw_email", "status", "parser_version", "error_reason", "processed_at", "created_at") SELECT "id", "user_id", "source", "external_id", "received_at", "raw_email", "status", "parser_version", "error_reason", "processed_at", "created_at" FROM `__new_raw_events`;--> statement-breakpoint
DROP TABLE `__new_raw_events`;--> statement-breakpoint
CREATE UNIQUE INDEX `raw_events_user_source_external_unique` ON `raw_events` (`user_id`,`source`,`external_id`);--> statement-breakpoint
CREATE INDEX `raw_events_user_status_idx` ON `raw_events` (`user_id`,`status`);--> statement-breakpoint
CREATE INDEX `raw_events_user_received_idx` ON `raw_events` (`user_id`,`received_at`);--> statement-breakpoint
CREATE TABLE `income_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`category_id` text,
	`amount` integer NOT NULL,
	`currency` text DEFAULT 'IDR' NOT NULL,
	`description` text NOT NULL,
	`day_of_month` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "income_schedules_amount_check" CHECK("income_schedules"."amount" > 0),
	CONSTRAINT "income_schedules_day_of_month_check" CHECK("income_schedules"."day_of_month" between 1 and 31)
);
--> statement-breakpoint
INSERT INTO `income_schedules`("id", "user_id", "category_id", "amount", "currency", "description", "day_of_month", "created_at", "updated_at") SELECT "id", "user_id", "category_id", "amount", "currency", "description", "day_of_month", "created_at", "updated_at" FROM `__new_income_schedules`;--> statement-breakpoint
DROP TABLE `__new_income_schedules`;--> statement-breakpoint
CREATE INDEX `income_schedules_user_idx` ON `income_schedules` (`user_id`);--> statement-breakpoint
CREATE INDEX `income_schedules_day_idx` ON `income_schedules` (`day_of_month`);--> statement-breakpoint
CREATE TABLE `oauth_flow_states` (
	`id` text PRIMARY KEY NOT NULL,
	`state_hash` text NOT NULL,
	`browser_hash` text NOT NULL,
	`nonce` text NOT NULL,
	`code_verifier` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `oauth_flow_states`("id", "state_hash", "browser_hash", "nonce", "code_verifier", "expires_at", "created_at") SELECT "id", "state_hash", "browser_hash", "nonce", "code_verifier", "expires_at", "created_at" FROM `__new_oauth_flow_states`;--> statement-breakpoint
DROP TABLE `__new_oauth_flow_states`;--> statement-breakpoint
CREATE UNIQUE INDEX `oauth_flow_states_state_hash_unique` ON `oauth_flow_states` (`state_hash`);--> statement-breakpoint
CREATE INDEX `oauth_flow_states_expiry_idx` ON `oauth_flow_states` (`expires_at`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
INSERT INTO `sessions`("token_hash", "user_id", "expires_at", "created_at") SELECT "token_hash", "user_id", "expires_at", "created_at" FROM `__new_sessions`;--> statement-breakpoint
DROP TABLE `__new_sessions`;--> statement-breakpoint
CREATE INDEX `sessions_user_id_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_expiry_idx` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `sync_state` (
	`user_id` text NOT NULL,
	`source` text DEFAULT 'bca' NOT NULL,
	`cursor` text,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `source`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
INSERT INTO `sync_state`("user_id", "source", "cursor", "updated_at") SELECT "user_id", "source", "cursor", "updated_at" FROM `__new_sync_state`;--> statement-breakpoint
DROP TABLE `__new_sync_state`;--> statement-breakpoint
CREATE TABLE `gmail_oauth_flow_states` (
	`id` text PRIMARY KEY NOT NULL,
	`state_hash` text NOT NULL,
	`browser_hash` text NOT NULL,
	`nonce` text NOT NULL,
	`code_verifier` text NOT NULL,
	`user_id` text NOT NULL,
	`gmail_account_id` text,
	`purpose` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`gmail_account_id`) REFERENCES `gmail_credentials`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "gmail_oauth_flow_states_purpose_check" CHECK("gmail_oauth_flow_states"."purpose" in ('connect', 'reconnect')),
	CONSTRAINT "gmail_oauth_flow_states_account_check" CHECK(("gmail_oauth_flow_states"."purpose" = 'connect' and "gmail_oauth_flow_states"."gmail_account_id" is null) or ("gmail_oauth_flow_states"."purpose" = 'reconnect' and "gmail_oauth_flow_states"."gmail_account_id" is not null))
);
--> statement-breakpoint
INSERT INTO `gmail_oauth_flow_states`("id", "state_hash", "browser_hash", "nonce", "code_verifier", "user_id", "gmail_account_id", "purpose", "expires_at", "created_at") SELECT "id", "state_hash", "browser_hash", "nonce", "code_verifier", "user_id", "gmail_account_id", "purpose", "expires_at", "created_at" FROM `__new_gmail_oauth_flow_states`;--> statement-breakpoint
DROP TABLE `__new_gmail_oauth_flow_states`;--> statement-breakpoint
CREATE UNIQUE INDEX `gmail_oauth_flow_states_state_hash_unique` ON `gmail_oauth_flow_states` (`state_hash`);--> statement-breakpoint
CREATE INDEX `gmail_oauth_flow_states_expiry_idx` ON `gmail_oauth_flow_states` (`expires_at`);--> statement-breakpoint
CREATE INDEX `gmail_oauth_flow_states_user_idx` ON `gmail_oauth_flow_states` (`user_id`);--> statement-breakpoint
CREATE INDEX `gmail_oauth_flow_states_account_idx` ON `gmail_oauth_flow_states` (`gmail_account_id`);--> statement-breakpoint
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
INSERT INTO `transactions`("id", "user_id", "category_id", "raw_event_id", "income_schedule_id", "kind", "amount", "currency", "description", "merchant", "posted_at", "origin", "external_ref", "scheduled_for", "created_at", "updated_at", "deleted_at") SELECT "id", "user_id", "category_id", "raw_event_id", "income_schedule_id", "kind", "amount", "currency", "description", "merchant", "posted_at", "origin", "external_ref", "scheduled_for", "created_at", "updated_at", "deleted_at" FROM `__new_transactions`;--> statement-breakpoint
DROP TABLE `__new_transactions`;--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_user_external_ref_unique` ON `transactions` (`user_id`,`external_ref`) WHERE "transactions"."external_ref" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_raw_event_unique` ON `transactions` (`raw_event_id`) WHERE "transactions"."raw_event_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_schedule_occurrence_unique` ON `transactions` (`income_schedule_id`,`scheduled_for`) WHERE "transactions"."income_schedule_id" is not null;--> statement-breakpoint
CREATE INDEX `transactions_user_posted_idx` ON `transactions` (`user_id`,`posted_at`);--> statement-breakpoint
CREATE INDEX `transactions_user_kind_posted_idx` ON `transactions` (`user_id`,`kind`,`posted_at`);--> statement-breakpoint
CREATE INDEX `transactions_user_category_idx` ON `transactions` (`user_id`,`category_id`);
