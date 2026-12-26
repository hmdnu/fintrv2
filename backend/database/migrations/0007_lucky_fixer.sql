DROP TABLE `gmail_oauth_flow_states`;--> statement-breakpoint
DROP INDEX `gmail_credentials_google_sub_unique`;--> statement-breakpoint
ALTER TABLE `gmail_credentials` ADD `app_password_enc` text;--> statement-breakpoint
CREATE UNIQUE INDEX `gmail_credentials_gmail_address_unique` ON `gmail_credentials` (`gmail_address`);--> statement-breakpoint
ALTER TABLE `gmail_credentials` DROP COLUMN `google_sub`;--> statement-breakpoint
ALTER TABLE `gmail_credentials` DROP COLUMN `refresh_token_enc`;