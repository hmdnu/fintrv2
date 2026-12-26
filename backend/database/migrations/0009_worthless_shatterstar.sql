PRAGMA defer_foreign_keys = true;--> statement-breakpoint
DELETE FROM `sync_state` WHERE `source` IN (
	SELECT 'gmail:' || lower(`gmail_address`) FROM `gmail_credentials` WHERE `app_password_enc` IS NULL
);--> statement-breakpoint
DELETE FROM `gmail_credentials` WHERE `app_password_enc` IS NULL;--> statement-breakpoint
CREATE TABLE `__new_gmail_credentials` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`gmail_address` text NOT NULL,
	`app_password_enc` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);--> statement-breakpoint
INSERT INTO `__new_gmail_credentials`("id", "user_id", "gmail_address", "app_password_enc", "created_at", "updated_at") SELECT "id", "user_id", "gmail_address", "app_password_enc", "created_at", "updated_at" FROM `gmail_credentials`;--> statement-breakpoint
DROP TABLE `gmail_credentials`;--> statement-breakpoint
CREATE TABLE `gmail_credentials` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`gmail_address` text NOT NULL,
	`app_password_enc` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);--> statement-breakpoint
INSERT INTO `gmail_credentials`("id", "user_id", "gmail_address", "app_password_enc", "created_at", "updated_at") SELECT "id", "user_id", "gmail_address", "app_password_enc", "created_at", "updated_at" FROM `__new_gmail_credentials`;--> statement-breakpoint
DROP TABLE `__new_gmail_credentials`;--> statement-breakpoint
CREATE UNIQUE INDEX `gmail_credentials_gmail_address_unique` ON `gmail_credentials` (`gmail_address`);--> statement-breakpoint
CREATE INDEX `gmail_credentials_user_idx` ON `gmail_credentials` (`user_id`);
