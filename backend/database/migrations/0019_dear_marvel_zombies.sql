CREATE TABLE `merchant_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`category_id` text NOT NULL,
	`merchant` text NOT NULL,
	`normalized_merchant` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `merchant_rules_user_normalized_merchant_active_unique` ON `merchant_rules` (`user_id`,`normalized_merchant`) WHERE "merchant_rules"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `merchant_rules_user_category_active_idx` ON `merchant_rules` (`user_id`,`category_id`) WHERE "merchant_rules"."deleted_at" is null;