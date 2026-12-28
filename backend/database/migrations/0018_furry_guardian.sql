PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_gmail_credentials` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`gmail_address` text NOT NULL,
	`app_password_enc` text NOT NULL,
	`status` text DEFAULT 'ok' NOT NULL,
	`last_attempt_at` text,
	`last_successful_sync_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "gmail_credentials_status_check" CHECK("__new_gmail_credentials"."status" in ('ok', 'syncing', 'error'))
);
--> statement-breakpoint
INSERT INTO `__new_gmail_credentials`("id", "user_id", "gmail_address", "app_password_enc", "status", "last_attempt_at", "last_successful_sync_at", "created_at", "updated_at") SELECT "id", "user_id", "gmail_address", "app_password_enc", 'ok', NULL, NULL, "created_at", "updated_at" FROM `gmail_credentials`;--> statement-breakpoint
DROP TABLE `gmail_credentials`;--> statement-breakpoint
ALTER TABLE `__new_gmail_credentials` RENAME TO `gmail_credentials`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `gmail_credentials_gmail_address_unique` ON `gmail_credentials` (`gmail_address`);--> statement-breakpoint
CREATE INDEX `gmail_credentials_user_idx` ON `gmail_credentials` (`user_id`);--> statement-breakpoint
ALTER TABLE `transactions` ADD `local_modified_at` text;