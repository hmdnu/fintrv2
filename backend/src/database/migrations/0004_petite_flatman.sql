DROP INDEX `accounts_user_name_unique`;--> statement-breakpoint
ALTER TABLE `accounts` ADD `deleted_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_user_name_unique` ON `accounts` (`user_id`,`name`) WHERE "accounts"."deleted_at" is null;--> statement-breakpoint
DROP INDEX `categories_user_name_unique`;--> statement-breakpoint
ALTER TABLE `categories` ADD `deleted_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `categories_user_name_unique` ON `categories` (`user_id`,`name`) WHERE "categories"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE `transactions` ADD `deleted_at` integer;