CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`currency` text DEFAULT 'IDR' NOT NULL,
	`masked_number` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_user_name_unique` ON `accounts` (`user_id`,`name`);--> statement-breakpoint
CREATE TABLE `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `categories_user_name_unique` ON `categories` (`user_id`,`name`);--> statement-breakpoint
CREATE TABLE `raw_events` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`received_at` integer NOT NULL,
	`raw_email` text,
	`status` text DEFAULT 'received' NOT NULL,
	`parser_version` text,
	`error_reason` text,
	`processed_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `raw_events_user_source_external_id_unique` ON `raw_events` (`user_id`,`source`,`external_id`);--> statement-breakpoint
CREATE INDEX `raw_events_user_status_idx` ON `raw_events` (`user_id`,`status`);--> statement-breakpoint
CREATE INDEX `raw_events_user_received_at_idx` ON `raw_events` (`user_id`,`received_at`);--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`account_id` text NOT NULL,
	`posted_at` integer NOT NULL,
	`amount_idr` integer NOT NULL,
	`currency` text DEFAULT 'IDR' NOT NULL,
	`description` text NOT NULL,
	`merchant` text,
	`category_id` text,
	`transfer_group_id` text,
	`raw_event_id` text,
	`external_ref` text,
	`parser_version` text,
	`origin` text NOT NULL,
	`status` text DEFAULT 'parsed' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`transfer_group_id`) REFERENCES `transfer_groups`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`raw_event_id`) REFERENCES `raw_events`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_user_external_ref_unique` ON `transactions` (`user_id`,`external_ref`);--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_raw_event_id_unique` ON `transactions` (`raw_event_id`);--> statement-breakpoint
CREATE INDEX `transactions_user_posted_at_idx` ON `transactions` (`user_id`,`posted_at`);--> statement-breakpoint
CREATE INDEX `transactions_user_account_posted_at_idx` ON `transactions` (`user_id`,`account_id`,`posted_at`);--> statement-breakpoint
CREATE INDEX `transactions_user_status_idx` ON `transactions` (`user_id`,`status`);--> statement-breakpoint
CREATE INDEX `transactions_user_category_id_idx` ON `transactions` (`user_id`,`category_id`);--> statement-breakpoint
CREATE INDEX `transactions_account_id_idx` ON `transactions` (`account_id`);--> statement-breakpoint
CREATE INDEX `transactions_category_id_idx` ON `transactions` (`category_id`);--> statement-breakpoint
CREATE INDEX `transactions_transfer_group_id_idx` ON `transactions` (`transfer_group_id`);--> statement-breakpoint
CREATE TABLE `transfer_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `transfer_groups_user_id_idx` ON `transfer_groups` (`user_id`);